// The two processes of `AgentsProcess.integration.test.ts`: a project, and the process that runs its agents' turns. Node runs this
// file directly, outside Vitest. The sockets, the files and both processes are real. The agent and its container are stand-ins.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { HarnessFailed } from "@kalfa/agents";
import * as Agent from "@kalfa/agents/program";
import { image } from "@kalfa/agents/test/peer";
import * as Builds from "@kalfa/ci/local";
import { type Containers, type Guest, HOME, Refused } from "@kalfa/container";
import * as ci from "@kalfa/fabrika/ci";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, LedgerMiddleware, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { dial, listen } from "@kalfa/os/socket";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Record,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Socket, SocketServer } from "effect/socket";

import { projectAgents } from "./Agents.ts";
import { sockets } from "./AgentsCalls.ts";
import { readAgents } from "./AgentSettings.ts";
import { agentsHost } from "./AgentsHost.ts";
import { saying } from "./AgentsLines.ts";
import { type AgentsLocal, agentsProcess } from "./AgentsProcess.ts";
import { askAgents, serveAgents } from "./AgentsSocket.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { computer, database, key, mounted, place, project, put, read } from "./CI.test-support.ts";
import { handsOn } from "./Runner.test-support.ts";
import { sources, sourcesIn } from "./SessionFiles.test-support.ts";
import { filling } from "./SessionFill.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";
import { fitting, orUnfit, Unfit } from "./WorktreeGit.test-support.ts";

/** Our own repository, where a law fills homes from it. */
export const storeOf = (folder: string) => join(folder, "store.git");
/** What a law tells one start of a process. */
export const Order = Schema.fromJsonString(
  Schema.Struct({
    side: Schema.Literals(["project", "agents"]),
    /**
     * This side stops answering in the middle of a hand-over: the project at the question who may, until a law lets it go on, and
     * the agents process at the call itself.
     */
    hold: Schema.Boolean,
    /**
     * Null when whoever asks has the turns done by their own agent. Else the agent is somebody else's, who let them use it, and
     * before the turn of this number that right is taken away again: between the hand-over and the check who may.
     */
    until: Schema.NullOr(Schema.Literals([1, 2])),
    /** The project answers this one call of the agents process only once a law lets it: whether a turn may start, or its answer. */
    gate: Schema.NullOr(Schema.Literals(["admit", "send"])),
    /**
     * The project kills itself this many milliseconds after it saved the answer for the agent, or inside the step in which the
     * agent takes it: before the agents process is asked, or right after it said yes.
     */
    dies: Schema.NullOr(Schema.Union([Schema.Int, Schema.Literals(["taking", "taken"])])),
    /**
     * Null where no law looks at an agent's files. Else its home is filled as the installed command does it, from the repository
     * `store.git`. `row` asks the project over the socket for the row it saved. The other two are answers made in the agents process,
     * that there is no row, or that nobody could read it. They do not cross the socket here: W2 and W1 in `AgentsSocket.test.ts` hold
     * that an empty answer to `files` arrives as it was given, and that a fault arrives as "ask again".
     */
    fill: Schema.NullOr(Schema.Literals(["row", "none", "fault"])),
    /**
     * Null where a law brings its own harness, and the project's side by itself. Else the project installs its agents as the installed
     * one does, both sides read the harnesses from the project's file, and the agent is summoned with this one of them.
     */
    harness: Schema.NullOr(Schema.String),
    /** The second turn is for a job of its own. */
    other: Schema.Boolean,
    /** The waits before each new start of the agent program, in milliseconds. */
    restarts: Schema.Array(Schema.Int),
    /**
     * No step of a job asks for the turn, but a person's post that names the agent, in the agent's own room. Then `dies` is about the
     * step that posts the answer. With an `until`, whatever it is, the agent is somebody
     * else's, who let the person who asks use it, and the post is in the project's public room.
     */
    mention: Schema.Boolean,
    /** The settings of the agents process do not name the harness that the agent was summoned with. */
    lacks: Schema.Boolean,
    /** The harness is there and cannot start. */
    broken: Schema.Boolean,
  }),
);
/** The post that asks the agent. */
export const MENTIONS = "@scout which rooms?";
/** The version of both programs. Every start installs the same ones. */
const version = ProgramVersion.make("c".repeat(64));
const people = { member: HumanId.make("member"), ada: HumanId.make("ada") };
const agentOf = (actsFor: HumanId) =>
  Sender.cases.agent.make({ id: AgentId.make("scout-1"), name: AgentName.make("scout"), actsFor });
const processOf = (human: HumanId) => Process.Name.make(human + "/" + agentOf(human).name);

const Told = Schema.Struct({
  _tag: Schema.Literal("told"),
  report: Schema.Struct({
    _tag: Schema.String,
    cost: Schema.optional(Schema.NullOr(Schema.Struct({ amount: Schema.Finite }))),
  }),
});
const Ended = Schema.Struct({
  message: Schema.TaggedStruct("ended", { data: Schema.toCodecJson(Agent.Prompt.answer) }),
});
const ended = Schema.decodeUnknownOption(Ended);
/** What the project saved of the turn: what the agents process told it, and each answer the agent's step was sent. */
export const savedOn = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const turns = yield* read(ledger, "os/turns");
  const inbox = yield* Effect.forEach(Object.values(people), (human) =>
    read(ledger, InboxLedger.streamOf(processOf(human))),
  ).pipe(Effect.map((all) => all.flat()));
  return {
    told: turns
      .map(({ body }) => body)
      .filter(Schema.is(Told))
      .map(({ report: { _tag, cost } }) => (cost ? _tag + " " + cost.amount : _tag)),
    answers: inbox.flatMap(({ body }) =>
      Option.match(ended(body), {
        onNone: () => [],
        onSome: ({ message: { data } }) => [
          data.result._tag === "success" ? data.result.value.outcome : "refused",
        ],
      }),
    ),
  };
});

/** Requests of starts that nobody remembers, so whoever reads the whole book of the agents process is busy for a while. */
export const fillBook = Effect.fnUntraced(function* (ledger: Ledger["Service"], starts: number) {
  for (let n = 0; n < starts; n++)
    yield* ledger.append(
      // Before every start that a law made.
      "agents/queue/00000000-0000-4000-8000-" + String(n).padStart(12, "0"),
      EntryId.make(crypto.randomUUID()),
      { type: "admitted", body: {} },
    );
});

const entry = join(import.meta.dirname, "AgentsProcess.agent.test-support.ts");
/** The project's file with these harnesses. Each is the stand-in, which writes its own name beside each prompt it gets. */
export const approve = (folder: string, harnesses: readonly string[]) => {
  mkdirSync(join(folder, ".kalfa"));
  const rows = harnesses.map((name) => {
    const command = [process.execPath, entry, folder, name];
    return JSON.stringify(name) + " = " + JSON.stringify(command);
  });
  const text = ["[agents]", `image = "${image}"`, "[agents.harnesses]", ...rows, ""].join("\n");
  writeFileSync(join(folder, ".kalfa", "kalfa.toml"), text);
};
/** The process with this id, if it is one of our own agents in this folder. */
export const ours = (pid: number, folder: string) => {
  if (!(pid > 1)) return false;
  try {
    const line = execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
    return line.includes(entry) && line.includes(folder);
  } catch {
    return false;
  }
};

/** Containers that are folders. A process started in one goes on after the process that opened it, until the next open stops it. */
const containers = (
  folder: string,
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  fills: boolean,
  fits: Effect.Success<typeof fitting>,
) => {
  const run = fits(Builds.reader(spawner));
  const at = (name: string) => join(folder, "boxes", name);
  const stop = (name: string) =>
    Effect.promise(async () => {
      const file = join(at(name), "pid");
      if (!existsSync(file)) return;
      const pid = Number(readFileSync(file, "utf8"));
      if (existsSync(join(folder, "slow"))) {
        writeFileSync(join(folder, "stopping"), "");
        await setTimeout(1000);
      }
      if (ours(pid, folder)) process.kill(pid, "SIGKILL");
      while (ours(pid, folder)) await setTimeout(10);
    });
  const none = () => Effect.die("not used here");
  return {
    find: none,
    remove: none,
    keep: none,
    kept: () => {
      throw new Error("not used here");
    },
    make: ({ name }) => Effect.sync(() => void mkdirSync(at(name), { recursive: true })),
    open: Effect.fnUntraced(function* ({ name }) {
      if (!existsSync(at(name)))
        return yield* new Refused({ reason: "lost", detail: "no such folder" });
      yield* stop(name);
      yield* Effect.addFinalizer(() => stop(name));
      const guest: Pick<Guest, "spawner" | "read"> = {
        spawner: ChildProcessSpawner.make((command) =>
          Effect.tap(spawner.spawn(command), ({ pid }) =>
            Effect.sync(() => writeFileSync(join(at(name), "pid"), String(pid))),
          ),
        ),
        read: ([program, ...args], limit, stdin) =>
          fills
            ? run(
                [
                  "/usr/bin/env",
                  "HOME=" + at(name),
                  program,
                  ...args.map((arg) => arg.replaceAll(HOME, at(name))),
                ],
                limit,
                stdin,
              ).pipe(Effect.mapError(({ detail }) => new Refused({ reason: "failed", detail })))
            : Effect.succeed(new Uint8Array()),
      };
      return guest as Guest;
    }),
    stop: () => Effect.void,
  } satisfies Containers;
};
/** The type of each thing in a cause, and never its text: that could hold a prompt. */
const kinds = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) => {
    const inner: unknown =
      reason._tag === "Fail" ? reason.error : reason._tag === "Die" ? reason.defect : undefined;
    const { _tag, name } = Object(inner);
    const deep = Object(Object(inner).reason)._tag;
    return [reason._tag, _tag ?? name, deep].filter(Boolean).join(" ");
  });

const agentsSide = Effect.fnUntraced(function* (
  folder: string,
  { hold, lacks, broken, fill, harness }: typeof Order.Type,
  failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>,
) {
  if (hold)
    return yield* serveAgents(
      {
        call: () => Effect.never,
        retire: () => Effect.never,
        issue: () => Effect.never,
        mention: () => Effect.never,
        reply: () => Effect.never,
        resume: () => Effect.never,
      },
      failure,
    ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.agents)));
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const commands: Effect.Success<ReturnType<typeof readAgents>>["harnesses"] =
    harness === null
      ? { [lacks ? "another" : "first"]: [process.execPath, entry, folder] }
      : (yield* readAgents(folder)).harnesses;
  const local: AgentsLocal = {
    containers: containers(folder, spawner, fill !== null, yield* fitting),
    spec: { image },
    fill: (files) => (origin, home) => {
      if (fill === null) return Effect.void;
      const ours = { store: storeOf(folder), read: Builds.reader(spawner) };
      const answers = {
        row: files,
        none: { of: () => Effect.succeedNone },
        fault: { of: () => Effect.fail("nobody could read it") },
      }[fill];
      const limit = { bytes: 1_000_000, time: Duration.seconds(30) };
      return Effect.flatMap(filling(answers, ours, limit), (fill) => fill(origin, home));
    },
    unpublished: () => Effect.succeed("unread"),
    harnesses: Record.map(commands, ([program, ...args]) => ({
      harness: {
        start: Effect.fnUntraced(function* () {
          if (broken) return yield* new HarnessFailed({ operation: "start" });
          const lines = yield* Queue.unbounded<Uint8Array>();
          const child = yield* ChildProcess.make(program, args, {
            stdin: Stream.fromQueue(lines),
            stderr: "inherit",
          }).pipe(Effect.mapError(() => new HarnessFailed({ operation: "start" })));
          return {
            input: yield* Stream.toReadableStreamEffect(child.stdout),
            output: new WritableStream<Uint8Array>({
              write: (bytes) => void Queue.offerUnsafe(lines, bytes),
            }),
          };
        }),
      },
    })),
  };
  const before = performance.now();
  yield* agentsProcess(folder, local, {
    failure,
    other: Effect.die("another build"),
    away: Effect.void,
    stuck: Effect.void,
    // Short, so that no law waits for a real minute.
    waits: { over: "1 second", cancel: "1 second", cost: "1 second" },
  });
  put(join(folder, "listens"), String(Math.round(performance.now() - before)));
});

type Top = NonNullable<NonNullable<Parameters<typeof Node.openWith>[0]["shell"]>["top"]>;
const projectSide = Effect.fnUntraced(function* (
  folder: string,
  { hold, gate, restarts, dies, until, mention, fill, other, harness }: typeof Order.Type,
  failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>,
) {
  const file = join(folder, "project.db");
  const pack = yield* assemble("fabrika", [
    { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  ]);
  const first = !existsSync(file);
  const { caller, alternate, device } = yield* mounted(file, pack, first);
  const { program: step, name: named } = yield* Effect.scoped(
    Effect.gen(function* () {
      const saved = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
      const tree = Tree.layer({ project, computer: computer.place, senders: [caller] });
      return yield* Effect.flatMap(pack.inspect("/packs/fabrika", "ci"), pack.resolve).pipe(
        Effect.provide(tree.pipe(Layer.provide(saved))),
      );
    }),
  );
  const program = Agent.supervise(ProcessLedger.restartAfter(restarts));
  const tickets = tracker();
  let host: Node.PayingHost | undefined;
  const started = yield* Deferred.make<typeof Process.Id.Type>();
  const asked = yield* Queue.unbounded<string>();
  const facts: Parameters<Node.PayingHost["turns"]>[0] = {
    current: () =>
      Result.succeed({
        // A later start of the project knows it too.
        reservation: {
          holder: Process.Id.make(readFileSync(join(folder, "job"), "utf8")),
          version: 1,
        },
        about: "brief 1",
        same: true,
      }),
    budget: () => Result.succeed(20),
  };
  const agent = agentOf(until === null ? people.member : people.ada);
  const at = (name: string) => join(folder, name);
  const waitFor = (name: string) =>
    Effect.sync(() => existsSync(at(name))).pipe(
      Effect.repeat({ until: (there) => there, schedule: Schedule.spaced("10 millis") }),
    );
  const held = Effect.suspend(() => {
    put(at("held"), "");
    return waitFor("free");
  });
  /** The project reads this once it is asked who may under a prompt's name. */
  const holding = (files: ReturnType<ReturnType<typeof tracker>["files"]>) => ({
    ...files,
    of: (session: Parameters<typeof files.of>[0]) =>
      Effect.suspend(() => {
        if (!hold && !existsSync(at("hold"))) return files.of(session);
        return Effect.andThen(held, files.of(session));
      }),
  });
  const slot = projectAgents({ files: (given) => holding(tickets.files(given)) });
  /** The version of the agent program alone. The installed slot has its own. */
  const agentVersion = harness === null ? version : slot.version;
  /** The installed slot gives an agent its turns, and no way to name a prompt yet. So this asks the agents process for the name. */
  const throughSlot = Effect.fnUntraced(function* (
    listed: Parameters<typeof slot.turns.install>[1],
  ) {
    const at = { project, settings: folder } as Parameters<typeof slot.turns.install>[0];
    const turns = Context.getUnsafe(yield* slot.turns.install(at, listed), Agent.Turns);
    const ask = yield* askAgents(Effect.die("another build")).pipe(
      Effect.provideServiceEffect(Socket.Socket, dial(folder, sockets.agents)),
    );
    const files = tickets.files({ project, jobOf: listed.jobOf });
    const issue = Effect.fnUntraced(function* (
      origin: Agent.Origin,
      request: Agent.PrivateRequest,
    ) {
      const named = yield* ask.issue({ origin, request }).pipe(
        Effect.retry({
          while: ({ _tag }) => _tag === "AgentsUnavailable",
          schedule: Schedule.spaced("250 millis"),
        }),
      );
      yield* files
        .prompt({ ...named, ...origin })
        .pipe(Effect.provideService(Ledger, listed.ledger), Effect.provide(Digest.layerWebCrypto));
      return named;
    });
    return { turns, issue };
  });
  const passes = (call: typeof gate) => (gate === call ? held : Effect.void);
  const die = Effect.andThen(
    Effect.sync(() => process.kill(process.pid, "SIGKILL")),
    Effect.never,
  );
  const dying = <A, E, R>(run: Effect.Effect<A, E, R>) => {
    if (dies === "taking") return die;
    return dies === "taken" ? Effect.andThen(run, die) : run;
  };
  const code =
    fill === null
      ? yield* sources
      : yield* sourcesIn(
          Context.get(
            yield* Layer.build(Git.layer({ path: storeOf(folder), settings: gitSettings })),
            Repository,
          ),
        );
  // The branch is on another commit than the one that the session is asked for with.
  if (fill !== null && first) yield* code.move(code.commits[1]);
  const before = performance.now();
  /** The name of somebody else's agent, as the installer gives it. The project finds only a person's own by itself. */
  let installed: ReturnType<Top>;
  const runner = yield* Node.openWith(
    {
      shell: { top: (name) => (name === agent.name ? installed : undefined) },
      file,
      computer,
      programs: [step, program],
      versions: new Map<Program.Any, string>([
        [step, version],
        [program, agentVersion],
      ]),
      senders: [caller],
      admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
    },
    (given) =>
      Effect.gen(function* () {
        host = given;
        const paid = given.turns(facts);
        const { own } = paid;
        if (!own) return yield* Effect.die("more than one key");
        const listed = {
          ...given,
          turns: {
            ...paid,
            own: {
              ...own,
              admit: (ask: unknown) => Effect.andThen(passes("admit"), own.admit(ask)),
              mentions: {
                ...own.mentions,
                answer: (...said: Parameters<typeof own.mentions.answer>) =>
                  dying(own.mentions.answer(...said)),
              },
            },
          },
          bind: (...asked: Parameters<typeof given.bind>) =>
            Effect.map(given.bind(...asked), (bound) => ({
              ...bound,
              answer: (...told: Parameters<typeof bound.answer>) =>
                Effect.andThen(passes("send"), bound.answer(...told)),
            })),
        };
        const files = tickets.files({ project, jobOf: given.jobOf });
        const direct = agentsHost({ folder, project }, listed, {
          files: holding(files),
          version,
          failure,
          other: Effect.die("another build"),
        });
        const { turns, issue } = yield* harness === null
          ? Effect.orDie(direct)
          : Effect.orDie(throughSlot(listed));
        /** The one step that asks for a turn. The program that will do it is not there yet. */
        const check: ci.Check["Service"]["call"] = ({ commit, id }) =>
          Effect.gen(function* () {
            // A later start of the project hands the same step over again.
            if (!first) return;
            const recipient = yield* ProcessLedger.Recipient;
            const job = String(recipient);
            put(join(folder, "job"), job);
            const origin = {
              start: yield* Deferred.await(started),
              work: {
                agent: agent.id,
                starter: caller.actsFor,
                room: "public",
                role: "scout",
                job,
              },
              caller: "signed",
            };
            const request = [named, version, id, { _tag: "check", data: { commit } }] as const;
            const { reference } = yield* files
              .ask(
                [...request],
                origin,
                { _tag: "prompt", text: "work" },
                { commit: code.commits[0], edits: false, roleBrief: null },
                issue,
              )
              .pipe(
                Effect.provideService(Ledger, given.ledger),
                Effect.provideService(Repository, code.git),
                Effect.provide(Digest.layerWebCrypto),
              );
            yield* paid.ask([...request], {
              reference,
              agent,
              work: "work",
              reservation: 1,
              about: "brief 1",
            });
            yield* Queue.offer(asked, reference);
          }).pipe(Effect.orDie);
        return Context.make(ci.Observe, { contract: ci.observe, call: () => Effect.void }).pipe(
          Context.add(ci.Check, { contract: ci.check, call: check }),
          Context.add(Agent.Turns, {
            ...turns,
            call: (operation) => {
              const asked = turns.call(operation);
              return operation._tag === "consume" ? dying(asked) : asked;
            },
          }),
        );
      }),
  );
  put(join(folder, "opened"), String(Math.round(performance.now() - before)));
  // The file belongs to this process while it is open, so a law that waits for something reads it here.
  const { ledger } = host!;
  yield* savedOn(ledger).pipe(
    Effect.tap((saved) => Effect.sync(() => put(join(folder, "saved"), JSON.stringify(saved)))),
    Effect.andThen(Effect.sleep("50 millis")),
    Effect.forever,
    Effect.forkScoped,
  );
  /** The room of the post, as the person who asks sees it: each post, and how the turn that it asks for stands. */
  const shared = "public";
  const path = until === null ? "/users/" + agent.actsFor + "/agents/" + agent.name : "/" + shared;
  const door = SendDoor.bound(project, place, [caller]);
  const look = Effect.gen(function* () {
    const posts = runner.posts!;
    const pin = yield* posts.open(path);
    const { rows } = yield* posts.page({
      _tag: "personal",
      read: pin,
      after: Revision.make(0),
      answers: true,
    });
    const seen = rows.flatMap((row) =>
      row._tag === "posted"
        ? [
            [
              row.author._tag,
              row.words,
              ...(row.mentions ?? []).map((one) => ("turn" in one ? one.turn : one)),
            ],
          ]
        : [],
    );
    put(at("room"), JSON.stringify(seen));
  }).pipe(Effect.provideService(SendDoor, door));
  if (mention)
    yield* look.pipe(
      Effect.ignore,
      Effect.andThen(Effect.sleep("50 millis")),
      Effect.forever,
      Effect.forkScoped,
    );
  /** The person who asks names the agent in a post. The same `local` again is the same post. */
  const mentions = (local: string) =>
    Effect.gen(function* () {
      const posts = runner.posts!;
      yield* posts.submit(yield* posts.open(path), Program.DeliveryId.make(local), MENTIONS);
    }).pipe(Effect.provideService(SendDoor, door));
  if (mention) yield* waitFor("again").pipe(Effect.andThen(mentions("again")), Effect.forkScoped);
  if (!first) return;
  if (typeof dies === "number") {
    const name = InboxLedger.streamOf(processOf(agent.actsFor));
    yield* read(ledger, name).pipe(
      Effect.repeat({
        until: (inbox) => inbox.some(({ body }) => Option.isSome(ended(body))),
        schedule: Schedule.spaced("1 millis"),
      }),
      Effect.andThen(Effect.sleep(dies)),
      Effect.andThen(Effect.sync(() => process.kill(process.pid, "SIGKILL"))),
      Effect.forkScoped,
    );
  }

  if (!device || !host?.agents) return yield* Effect.die("not the first start");
  const { home, services } = yield* host.agents;
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, host.ledger),
  );
  /** A second person in the project, whose agent the turns are for. */
  const invited = Effect.gen(function* () {
    const [own, link, sheet, command] = [
      yield* key("ada"),
      yield* key("link"),
      yield* key("ada-sheet"),
      yield* key("ada-command"),
    ];
    const submit = (change: Change.Change, by = device) =>
      Effect.flatMap(Signed.make(change, by), members.submit);
    const { ada: human } = people;
    const brings = { _tag: "newHuman" } as const;
    yield* submit(Change.Invited.make({ project, human, invite: link.key, brings }));
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: sheet.key }, own, link),
    );
    yield* submit(Change.Granted.make({ project, key: own.key, kind: "human", invite: link.key }));
    yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }), own);
    const sender = Sender.cases.command.make({ key: command.key, actsFor: human });
    return { signer: own, sender };
  });
  const owner = until === null ? { signer: device, sender: caller } : yield* invited;
  const none = { typed: null, resolved: null };
  const session = Agent.make({
    signer: owner.signer,
    error: Schema.Never,
    program,
    version: agentVersion,
    home,
  });
  const context = services.pipe(
    Context.add(Ledger, host.ledger),
    Context.add(Membership, members),
    Context.add(Agent.Turns, {
      contract: Agent.operation,
      call: () => Effect.die("the turns of whoever summoned"),
      retire: () => Effect.void,
    }),
  );
  const summoned = yield* session
    .summon(
      { name: agent.name, project, harness: harness ?? "first", model: none, effort: none },
      agent.id,
    )
    .pipe(Effect.provideContext(context));
  yield* waitFor("stop").pipe(
    Effect.andThen(
      Effect.suspend(() => {
        const before = performance.now();
        return Effect.andThen(
          session.stop(agent.id),
          Effect.sync(() => put(at("stopped"), String(Math.round(performance.now() - before)))),
        );
      }),
    ),
    Effect.provideContext(context),
    Effect.forkScoped,
  );
  yield* Deferred.succeed(started, summoned.id);
  const room = yield* home.room(agent.id);
  if (until !== null)
    installed = {
      to: { name: summoned.name, id: summoned.id, computer: place, room },
      registration: "agent",
      version,
      declaration: Program.binding(program).declaration!,
    };
  const stampOf = (sender: typeof caller) =>
    LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([sender])),
    );
  const stamps = { own: yield* stampOf(owner.sender), shared: yield* stampOf(caller) };
  /** The agent's owner says whether whoever asks may use it. */
  const right = (
    type: "Write" | "Delete",
    relation = "user",
    subject = "human:" + caller.actsFor,
    of = room,
  ) => {
    const body = { object: "room:" + of, relation, subject };
    const stamp = of === room ? stamps.own : stamps.shared;
    return host!.ledger.append(
      Permissions.STREAM,
      EntryId.make(crypto.randomUUID()),
      stamp({ type, body, metadata: { tree: { project, sentAt: 1 } } }),
    );
  };
  if (mention) {
    if (until !== null) {
      for (const relation of ["agentReader", "agentWriter", "agentUser"])
        yield* right("Write", relation, "agent:" + agent.id, shared);
      yield* right("Write");
    }
    yield* mentions("first");
    // The agent's owner takes the right away, and gives it back.
    yield* waitFor("deny").pipe(
      Effect.andThen(right("Delete")),
      Effect.andThen(waitFor("allow")),
      Effect.andThen(right("Write")),
      Effect.forkScoped,
    );
    return;
  }
  const hands = handsOn({
    runner,
    ledger: host.ledger,
    pack,
    name: "ci",
    program: step,
    version,
    sender: caller,
    alternate,
    device,
  });
  if (until !== null) yield* right("Write");
  const job = yield* hands.start("ci as after");
  /** One turn: a step asks for it, and the project gives its prompt to the agent. */
  const turn = Effect.fnUntraced(function* (n: 1 | 2) {
    if (n === until) put(at("hold"), "");
    const data = { commit: String(n).repeat(40) };
    const { to } = n === 2 && other ? yield* hands.start("ci as other") : job;
    yield* hands.submit(to, "order-" + n, { _tag: "check", data });
    const reference = yield* Queue.take(asked);
    yield* hands.submit(
      { name: summoned.name, id: summoned.id, computer: place, room },
      reference,
      { _tag: "prompt", data: { reference } },
    );
    if (n !== until) return;
    yield* waitFor("held");
    yield* right("Delete");
    put(at("free"), "");
  });
  yield* turn(1);
  if (until !== 1) yield* Effect.andThen(waitFor("again"), turn(2)).pipe(Effect.forkScoped);
});

if (import.meta.main) {
  const [folder = "", text = ""] = process.argv.slice(2);
  const order = Schema.decodeSync(Order)(text);
  process.umask(0o077);
  /** What the installed command would say of it to a person. */
  const says = saying((_state, { say }) =>
    Effect.sync(() => appendFileSync(join(folder, "said-" + order.side), say + "\n")),
  );
  const failure = (cause: Cause.Cause<unknown>) =>
    Effect.andThen(
      Effect.sync(() => {
        for (const kind of kinds(cause))
          appendFileSync(join(folder, "failures"), order.side + " " + kind + "\n");
      }),
      says.failure(cause),
    );
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* order.side === "agents"
        ? agentsSide(folder, order, failure)
        : projectSide(folder, order, failure);
      process.stdout.write("up\n");
      return yield* Effect.never;
    }).pipe(
      orUnfit,
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          const why = Cause.squash(cause);
          if (why instanceof Unfit) put(join(folder, "unfit"), why.message);
        }),
      ),
      Effect.tapCause((cause) => Effect.sync(() => console.error(order.side, kinds(cause)))),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
