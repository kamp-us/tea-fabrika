// A paid turn from a job's step to its cost, over real files: the project's own, and the private book of the computer that pays.
// A crash closes both at once, and the next life has only what they saved. The harness is a stand-in, so nothing here costs money.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable, UnknownTurn } from "@kalfa/agents/ledger";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { computer as containers, handshake, type hold, image, peer } from "@kalfa/agents/test/peer";
import * as ci from "@kalfa/fabrika/ci";
import * as edit from "@kalfa/fabrika/work/edit";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, Membership, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { child, EntryId, EntryName, Ledger, RemoteLedger, StorageFailed } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Asker, askers, BranchHosts, type ControlAuthority, Tree, type TurnHosts } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Queue,
  Redacted,
  Result,
  Schedule,
  Schema,
  Scope,
} from "effect";
import { Digest } from "effect/crypto";

import { agentTurns, turnFor } from "./AgentTurns.ts";
import {
  computer,
  database,
  mounted,
  place as thisComputer,
  project,
  read,
} from "./CI.test-support.ts";
import { editing, rulesOf } from "./Edits.ts";
import { filed, guards } from "./EditsRunner.test-support.ts";
import { briefs, texts, versionOf } from "./RoleBriefs.test-support.ts";
import { handsOn } from "./Runner.test-support.ts";
import { sources, target } from "./SessionFiles.test-support.ts";

// The reviewed program itself, under a fixed version, so every life installs the same one.
const version = ProgramVersion.make("c".repeat(64));

type Wire = Effect.Success<ReturnType<typeof hold>["wire"]>;
const program = Agent.supervise(Schedule.spaced("50 millis"));
const place = Process.Place.make("payer");
const authority: ControlAuthority = {
  verify: () => Result.fail("denied"),
  policy: () => ({ project: "allow" }),
};
const Row = Schema.Struct({ _tag: Schema.String, reference: Schema.optional(Schema.String) });
const Saved = Schema.Struct({ cost: Schema.Struct({ amount: Schema.Literal(0.5) }) });
const Told = Schema.Struct({
  _tag: Schema.Literal("told"),
  report: Schema.Struct({
    _tag: Schema.String,
    reference: Schema.String,
    cost: Schema.optional(Schema.NullOr(Schema.Struct({ amount: Schema.Finite }))),
  }),
});

/** One project and one paying computer with `names` prepared workers, across any number of lives. */
const world = Effect.fnUntraced(function* (names: readonly string[], dollars: number) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped();
  const file = join(home, "project.db");
  const pack = yield* assemble("fabrika", [
    { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  ]);
  const { caller, alternate, device } = yield* mounted(file, pack, true);
  if (!device) return yield* Effect.die("no device");
  const { program: step, name: named } = yield* Effect.scoped(
    Effect.gen(function* () {
      const saved = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
      const tree = Tree.layer({ project, computer: computer.place, senders: [caller] });
      return yield* Effect.flatMap(pack.inspect("/packs/fabrika", "ci"), pack.resolve).pipe(
        Effect.provide(tree.pipe(Layer.provide(saved))),
      );
    }),
  );
  /** Each agent, with one harness for each home that its sessions got, oldest first. */
  const workers = names.map((name) => ({
    agent: Sender.cases.agent.make({
      id: AgentId.make(name),
      name: AgentName.make(name),
      actsFor: caller.actsFor,
    }),
    homes: [] as ReturnType<typeof peer>[],
    prompts: Effect.runSync(Queue.unbounded<Wire>()),
  }));
  const box = containers();
  /** The code that a new session is refused with, while there is one, and each session's wire. */
  const opening = { refuses: undefined as number | undefined, wires: [] as Wire[] };
  /** The harness that works in each folder. */
  const folders = new Map<string, ReturnType<typeof peer>>();
  /** A new session's home gets a harness of its own, whose prompts go to its agent. */
  const furnish = (id: string, folder: string) => {
    const { homes, prompts } = workers.find(({ agent }) => agent.id === id)!;
    const n = 10 + folders.size * 10;
    const p = peer(n, [
      { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } },
      (wire: Wire) => {
        opening.wires.push(wire);
        if (opening.refuses === undefined) wire.respond(handshake(n)[1]!);
        else wire.reject(opening.refuses);
      },
      ...Array.from({ length: 9 }, () => (wire: Wire) => {
        Queue.offerUnsafe(prompts, wire);
      }),
    ]);
    homes.push(p);
    folders.set(folder, p);
  };
  const nameOf = (name: string) => Process.Name.make(caller.actsFor + "/" + name);
  /** What the tickets would say. The test moves it by hand, since no installed project holds tickets yet. */
  const work = { holder: "" as string, version: 1, about: "brief 1" };
  const hosts: TurnHosts = {
    current: (_tx, asked) =>
      Result.succeed({
        reservation: { holder: Process.Id.make(work.holder), version: work.version },
        about: work.about,
        same: asked.about === work.about,
      }),
    budget: () => Result.succeed(dollars),
  };
  /** What each saved request of a step is for. Its commit is only a name here. */
  const orders = new Map<
    string,
    {
      worker: number;
      version: number;
      reference?: string;
      raise?: (id: string) => object;
      /** What the step does with its saved request, instead of asking for a turn itself. */
      use?: (request: Request) => Effect.Effect<unknown, unknown>;
    }
  >();
  type Request = Parameters<ReturnType<Node.PayingHost["turns"]>["ask"]>[0];
  /** The saved request each turn was asked with, and its step. */
  const requests = new Map<string, { request: Request; step: typeof Process.Id.Type }>();
  const origins = new Map<string, Parameters<Mac.Sessions["current"]>[0]>();
  const refused: unknown[] = [];
  const soon = <A>(what: string, look: Effect.Effect<A | undefined, unknown>) =>
    Effect.repeat(look, {
      until: (found) => found !== undefined,
      schedule: Schedule.spaced("10 millis"),
    }).pipe(
      Effect.timeoutOrElse({
        duration: "12 seconds",
        orElse: () => Effect.die(["never: " + what, ...refused]),
      }),
      Effect.map((found) => found!),
    );
  /** Lose this many of the project's next yeses on their way to the worker. */
  const lose = { yes: 0 };
  let heldYes = 0;
  /**
   * What happens after a turn is asked for and before its prompt is sent, whether anyone may still use the agents, and what a container
   * waits for before it opens: an open is the proof that nothing a life before started still runs in it.
   */
  const between: {
    send: (worker: number) => Effect.Effect<unknown, unknown>;
    access: boolean;
    proof: Effect.Effect<unknown>;
  } = { send: () => Effect.void, access: true, proof: Effect.void };

  const life = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const up = yield* Deferred.make<{
      issue: (worker: number, job: string) => Effect.Effect<string, unknown>;
      send: (worker: number, reference: string) => Effect.Effect<unknown, unknown>;
    }>();
    const opened = Effect.gen(function* () {
      let host: Node.PayingHost | undefined;
      const runner = yield* Node.openWith(
        {
          file,
          computer,
          programs: [step],
          versions: new Map([[step, version]]),
          senders: [caller],
          authority,
        },
        (given) => {
          host = given;
          const turns = given.turns(hosts);
          return Effect.succeed(
            Context.make(ci.Observe, { contract: ci.observe, call: () => Effect.void }).pipe(
              Context.add(ci.Check, {
                contract: ci.check,
                call: ({ commit, id }) =>
                  Effect.gen(function* () {
                    const order = orders.get(commit)!;
                    const request: Request = [
                      named,
                      version,
                      id,
                      { _tag: "check", data: { commit } },
                    ];
                    if (order.use) return yield* order.use(request);
                    if (order.raise) return yield* turns.raise(request, order.raise(id));
                    const { issue, send } = yield* Deferred.await(up);
                    const job = yield* ProcessLedger.Recipient;
                    order.reference ??= yield* issue(order.worker, String(job));
                    if (job) requests.set(order.reference, { request, step: job });
                    yield* turns.ask(request, {
                      reference: order.reference,
                      agent: workers[order.worker]!.agent,
                      work: "work",
                      reservation: order.version,
                      about: "brief 1",
                    });
                    yield* between.send(order.worker);
                    return yield* send(order.worker, order.reference);
                  }).pipe(
                    Effect.catchCause((cause) => Effect.sync(() => refused.push(cause))),
                    Effect.asVoid,
                  ),
              }),
            ),
          );
        },
      );
      const { turns } = host!;
      // The paying computer has two files of its own: its processes, and what it may not show the project.
      const own = (name: string) =>
        Effect.flatMap(database(join(home, name)), (db) =>
          Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db)))),
        );
      const ledger = yield* own("computer.db");
      const members = yield* Membership.make.pipe(
        Effect.provide(Identity.layer),
        Effect.provideService(RemoteLedger, host!.ledger),
      );
      const book = yield* own("book.db");
      const context = yield* Layer.build(
        Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
          Layer.provide(Layer.succeed(RemoteLedger, ledger)),
        ),
      );
      /**
       * The processes of this life, once each one that was there runs again. A step that a crash cut off runs again before that and asks the
       * agents host, so the host is there first and finds nobody yet.
       */
      let registry: Effect.Success<ReturnType<typeof ProcessLedger.recoverOn<[typeof program]>>>;
      const recovered = yield* Deferred.make<void>();
      const early = Process.of({
        ...({} as Process["Service"]),
        whereis: (name) =>
          Effect.flatMap(Deferred.isDone(recovered), (done) =>
            done ? registry.whereis(name) : Effect.succeedNone,
          ),
      });
      const paid = agentTurns(
        { opened: host!.opened, turns: { own: turns(hosts).own! } },
        (cause) =>
          new AgentsUnavailable({ reason: new StorageFailed({ cause: Redacted.make(cause) }) }),
      );
      const mac = yield* Mac.make(
        book,
        {
          lookup: (input) => {
            const origin = origins.get(input.reference);
            return origin ? Effect.succeed({ ...input, ...origin }) : new NoSession();
          },
          authorize: (origin) => Effect.succeed(origin.work),
          look: (origin) => Effect.succeed(origin.work),
          systemPrompt: () => Effect.succeed(null),
          open: (origin) => ({
            permissions: { _tag: "reject" },
            declaration: Program.make(origin.work.role, {
              args: {},
              inputs: {},
              outputs: {},
              events: {},
              startup: { actions: [] },
              needs: [],
            }),
            caller: {
              sender: origin.work.agent,
              check: () => Effect.succeed(true),
              send: () => Effect.void,
            },
          }),
          transport: () => Effect.succeed([]),
          send: (receipt, message) =>
            Effect.andThen(
              Deferred.await(recovered),
              Effect.suspend(() =>
                Effect.isSuccess(
                  registry.send(nameOf(receipt.work.role), message, { id: receipt.token.id }),
                ),
              ),
            ),
          waits: { cancel: "50 millis", cost: "50 millis" },
          failure: (cause) =>
            Effect.sync(() => {
              // After a crash the worker says once that it does not know a turn. Then it finds out.
              if (!Option.exists(Cause.findErrorOption(cause), Schema.is(UnknownTurn)))
                refused.push(cause);
            }),
          project: {
            ...paid,
            admit: (ask) =>
              Effect.tap(paid.admit(ask), (decision) => {
                if (decision._tag !== "yes" || lose.yes === 0) return Effect.void;
                lose.yes--;
                heldYes++;
                return Effect.never;
              }),
          },
        },
        {
          // A law may keep back the proof that a container stopped.
          containers: box.process((moment) =>
            moment === "before open" ? Effect.suspend(() => between.proof) : Effect.void,
          ),
          spec: { image },
          fill: (origin, { folder }) => Effect.sync(() => furnish(origin.work.agent, folder)),
          unpublished: () => Effect.succeed("unread"),
          harnesses: {
            first: {
              harness: {
                start: (folder) => Effect.suspend(() => folders.get(folder)!.row.start(folder)),
              },
            },
          },
          current: (origin) =>
            Effect.succeed({
              origin,
              owner: caller.actsFor,
              payer: caller.actsFor,
              senders: [caller],
              refuse: () => Effect.void,
            }),
          mayUse: () => Effect.sync(() => between.access),
        },
      ).pipe(
        Effect.provideContext(context),
        Effect.provideService(Ledger, ledger),
        Effect.provideService(Process, early),
        Effect.provideService(Membership, members),
      );
      registry = yield* ProcessLedger.recoverOn(ledger, { programs: [program], place }).pipe(
        Effect.provideContext(context),
        Effect.provideService(Agent.Turns, mac.provider),
      );
      yield* Deferred.succeed(recovered, undefined);
      const services = context.pipe(
        Context.add(Ledger, ledger),
        Context.add(Process, registry),
        Context.add(Membership, members),
        Context.add(Agent.Turns, mac.provider),
      );
      const calls = Agent.make({
        signer: device,
        error: Schema.Never,
        program,
        home: {
          caller: { name: "root", pid: Process.Pid.make(crypto.randomUUID()) },
          root: host!.root,
          room: () => Effect.succeed("team"),
          free: () => true,
        },
      });
      const starts = yield* Effect.forEach(workers, ({ agent }) =>
        calls
          .summon(
            {
              name: agent.name,
              project,
              harness: "first",
              model: { typed: null, resolved: null },
              effort: { typed: null, resolved: null },
            },
            agent.id,
          )
          .pipe(Effect.provideContext(services)),
      );
      const originOf = (index: number, job: string) => {
        const { agent } = workers[index]!;
        return {
          start: starts[index]!.id,
          work: { agent: agent.id, starter: caller.actsFor, room: "team", role: agent.name, job },
          caller: "signed",
        };
      };
      const issue = Effect.fnUntraced(function* (...given: Parameters<typeof mac.issue>) {
        const message = yield* mac.issue(...given);
        origins.set(message.reference, given[0]);
        return message;
      });
      const send = (index: number, reference: string) =>
        registry.send(
          nameOf(workers[index]!.agent.name),
          { _tag: "prompt", data: { reference } },
          { id: reference },
        );
      yield* Deferred.succeed(up, {
        issue: (index, job) =>
          Effect.map(
            issue(originOf(index, job), { _tag: "prompt", text: "work" }),
            ({ reference }) => reference,
          ),
        send,
      });
      const hands = handsOn({
        runner,
        ledger: host!.ledger,
        pack,
        name: "ci",
        program: step,
        version,
        sender: caller,
        alternate,
        device,
      });
      return {
        runner,
        ledger: host!.ledger,
        own: ledger,
        book,
        hands,
        turns: turns(hosts),
        outcome: mac.outcome,
        state: mac.state,
        origin: mac.origin,
        /** Whether a turn's session takes another prompt. One whose connection is gone is opened again, once its agent's process is up. */
        resume: Effect.fnUntraced(function* (reference: string) {
          if ((yield* mac.state(reference))._tag !== "closed") return true;
          const origin = yield* mac.origin(reference);
          if (Option.isNone(yield* registry.whereis(nameOf(origin.work.role))))
            return yield* new AgentsUnavailable({
              reason: new StorageFailed({ cause: Redacted.make("the agent is not up yet") }),
            });
          const no = () => Effect.succeed(false);
          return yield* mac.reopen(origin, reference).pipe(
            Effect.as(true),
            Effect.catchTags({
              CannotReopen: no,
              HarnessFailed: no,
              InvalidProgram: no,
              NotListable: no,
              NotOffered: no,
              ServersDiffer: no,
              SignedOut: no,
              SummonRefused: no,
              SystemPromptDiffers: no,
              SystemPromptUnsupported: no,
              UnknownTurn: no,
            }),
          );
        }, Effect.provideContext(services)),
        originOf,
        issue,
        send,
        jobOf: host!.jobOf,
        /** Ends an agent for good, as its person does. */
        dismiss: (worker: number) =>
          calls.stop(workers[worker]!.agent.id).pipe(Effect.provideContext(services)),
      };
    });
    const now = yield* opened.pipe(Scope.provide(scope));
    return { ...now, crash: Scope.close(scope, Exit.void) };
  });
  type Life = Effect.Success<typeof life>;
  type Job = Effect.Success<ReturnType<Life["hands"]["start"]>>;

  let serial = 0;
  const put = Effect.fnUntraced(function* (
    at: Life,
    job: Job,
    order: NonNullable<ReturnType<typeof orders.get>>,
  ) {
    const commit = String(++serial).padStart(40, "0");
    orders.set(commit, order);
    yield* at.hands.submit(job.to, "order-" + serial, { _tag: "check", data: { commit } });
    return commit;
  });
  /** The step asks for one turn of a worker. */
  const ask = Effect.fnUntraced(function* (at: Life, job: Job, worker = 0) {
    const commit = yield* put(at, job, { worker, version: work.version });
    const asked = yield* rowsUntil(at, "a saved request", (rows) =>
      rows.find(
        ({ _tag, reference }) => _tag === "job" && reference === orders.get(commit)!.reference,
      ),
    );
    return asked.reference!;
  });
  const rowsOf = (at: Life) =>
    Effect.map(read(at.ledger, "os/turns"), (rows) =>
      rows.map(({ body }) => Schema.decodeUnknownSync(Row)(body)),
    );
  const rowsUntil = <A>(
    at: Life,
    what: string,
    find: (rows: readonly (typeof Row.Type)[]) => A | undefined,
  ) => soon(what, Effect.map(rowsOf(at), find));
  /** How each turn went, as the project saved it. */
  const told = (at: Life, reference: string) =>
    Effect.map(read(at.ledger, "os/turns"), (rows) =>
      rows
        .map(({ body }) => body)
        .filter(Schema.is(Told))
        .map(({ report }) => report)
        .filter((report) => report.reference === reference),
    );
  const costOf = (at: Life, reference: string) =>
    Effect.map(told(at, reference), (all) =>
      Math.max(-1, ...all.flatMap((r) => (r.cost ? [r.cost.amount] : []))),
    );
  const over = (at: Life, reference: string, tag = "ended") =>
    soon(
      `${tag} and its cost`,
      Effect.map(told(at, reference), (all) =>
        all.some((r) => r._tag === tag) && all.some((r) => r._tag === "cost") ? all : undefined,
      ),
    );
  /** What the project shows of a turn to whoever asked for it. */
  const shown = (at: Life, reference: string) =>
    Effect.suspend(() => {
      const { request, step } = requests.get(reference)!;
      return Effect.provideService(
        at.turns.status(request, reference),
        ProcessLedger.Recipient,
        step,
      );
    });
  const wait = (at: Life, reference: string, why: string) =>
    soon(
      "waits because " + why,
      shown(at, reference).pipe(
        Effect.map((now) => (now?._tag === "wait" && now.why === why ? now : undefined)),
      ),
    );
  /** The step asks for a turn it already asked for, in the same words. */
  const again = (at: Life, reference: string) => {
    const { request, step } = requests.get(reference)!;
    const [order] = [...orders.values()].filter((each) => each.reference === reference);
    const { agent } = workers[order!.worker]!;
    const asked = { agent, work: "work", reservation: order!.version, about: "brief 1" };
    return Effect.provideService(
      at.turns.ask(request, { reference, ...asked }),
      ProcessLedger.Recipient,
      step,
    );
  };
  /** The harness has the prompt. */
  const prompted = (worker = 0) =>
    Queue.take(workers[worker]!.prompts).pipe(
      Effect.timeoutOrElse({
        duration: "12 seconds",
        orElse: () => Effect.die(["no prompt", ...refused]),
      }),
    );
  const spend = (wire: Wire, amount: number) =>
    wire.notify({
      sessionUpdate: "usage_update",
      used: 1,
      size: 2,
      cost: { amount, currency: "USD" },
    });
  const finish = (wire: Wire, amount: number) => {
    spend(wire, amount);
    wire.respond({ stopReason: "end_turn" });
  };
  /** What each home of the first agent was asked, oldest first: to open a session, to take one up again, and each prompt's text. */
  const harness = () =>
    workers[0]!.homes.map(({ calls }) =>
      calls.flatMap(({ method, params }) =>
        method === "session/prompt"
          ? [JSON.stringify(params)]
          : method.startsWith("session/")
            ? [method]
            : [],
      ),
    );
  /** How many prompts each agent was sent. */
  const sent = () =>
    workers.map(
      ({ homes }) =>
        homes.flatMap(({ calls }) => calls).filter((c) => c.method === "session/prompt").length,
    );
  /** The answers the step's agent was sent about one turn, once there is one. */
  const answers = (at: Life, reference: string, worker = 0) =>
    soon(
      "the step's answer",
      Effect.map(
        read(at.own, InboxLedger.streamOf(nameOf(workers[worker]!.agent.name))),
        (rows) => {
          const found = rows.filter(
            ({ type, body }) =>
              type !== "prompt" &&
              JSON.stringify(body).includes('"ended"') &&
              JSON.stringify(body).includes(reference),
          );
          return found.length ? found.length : undefined;
        },
      ),
    );
  const start = Effect.fnUntraced(function* (at: Life, alias: string) {
    const job = yield* at.hands.start("ci as " + alias, "/public/team");
    work.holder ||= job.target.id;
    return job;
  });
  return {
    soon,
    life,
    start,
    ask,
    again,
    shown,
    put,
    over,
    wait,
    prompted,
    spend,
    finish,
    sent,
    harness,
    answers,
    costOf,
    rowsOf,
    work,
    lose,
    between,
    opening,
    /** The harness that this turn asked for last ends, and the agents host has seen it. */
    hangUp: (at: Life, reference: string) =>
      Effect.suspend(() => {
        opening.wires.at(-1)!.respond("eof");
        return soon(
          "a lost connection",
          Effect.map(at.state(reference), ({ _tag }) => _tag === "closed" || undefined),
        );
      }),
    refused,
    heldYes: () => heldYes,
    caller,
    file,
    agent: workers[0]!.agent,
  };
});

const run = <A, E>(
  law: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof NodeServices.layer> | Digest.Digest>,
) =>
  law.pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)));

// Plants: answer yes to every turn; keep an answer in memory alone; drop a report when the job has lost its room.
it.live(
  "C1 a crash after the yes or in the middle of a turn sends no second prompt, and loses no cost and no answer",
  () =>
    run(
      Effect.gen(function* () {
        const w = yield* world(["scout", "forge"], 20);
        let at = yield* w.life;
        yield* at.hands.team.add;
        const job = yield* w.start(at, "after");
        // The project's yes is lost on its way, and both sides go down.
        w.lose.yes = 1;
        const first = yield* w.ask(at, job);
        yield* w.soon(
          "a lost yes",
          Effect.sync(() => w.heldYes() || undefined),
        );
        expect(w.sent()).toEqual([0, 0]);
        yield* at.crash;
        at = yield* w.life;
        const wire = yield* w.prompted();
        w.finish(wire, 1.25);
        yield* w.over(at, first);
        expect(yield* w.costOf(at, first)).toBe(1.25);
        expect(yield* w.answers(at, first)).toBe(1);
        // The next one is cut while it runs. What its harness said until then is still a cost: the session's total grew by 0.5.
        const second = yield* w.ask(at, job);
        w.spend(yield* w.prompted(), 1.75);
        yield* w.soon(
          "the amount on the paying computer",
          Effect.map(read(at.book, "agents/spending"), (rows) =>
            rows.find(({ body }) => Schema.is(Saved)(body)),
          ),
        );
        yield* at.crash;
        at = yield* w.life;
        yield* w.over(at, second, "stuck");
        expect(yield* w.costOf(at, second)).toBe(0.5);
        expect(yield* w.answers(at, second)).toBe(1);
        // The room closes while the last one runs. What it cost is still a fact.
        const third = yield* w.ask(at, job, 1);
        const last = yield* w.prompted(1);
        yield* at.hands.team.close;
        w.finish(last, 0.75);
        yield* w.over(at, third);
        expect(yield* w.costOf(at, third)).toBe(0.75);
        expect(yield* w.answers(at, third, 1)).toBe(1);
        expect(w.sent()).toEqual([2, 1]);
        const yeses = (yield* read(at.ledger, "os/turns")).filter(({ type }) => type === "yes");
        // The worker asked again under a new attempt after it lost the first yes. Only one of the two sent a prompt.
        expect(yeses.map(({ body }) => body)).toMatchObject([
          { reference: first, evidence: { spend: { known: 0, missing: 0 } } },
          { reference: first, evidence: { spend: { known: 0, missing: 0 } } },
          { reference: second, evidence: { spend: { known: 1.25, missing: 0 } } },
          { reference: third, evidence: { spend: { known: 1.75, missing: 0 } } },
        ]);
        expect(w.refused).toEqual([]);
      }),
    ),
  60_000,
);

// Plants: leave `outside` out of what a project gets in node.ts; start with the spent budget; let the raise change nothing.
it.live(
  "C2 a spent budget holds the next turn until its person raises it, and a stop shows the open turn",
  () =>
    run(
      Effect.gen(function* () {
        const w = yield* world(["scout"], 1);
        const at = yield* w.life;
        yield* at.hands.team.add;
        const job = yield* w.start(at, "after");
        const first = yield* w.ask(at, job);
        w.finish(yield* w.prompted(), 1.5);
        yield* w.over(at, first);
        const second = yield* w.ask(at, job);
        const held = yield* w.wait(at, second, "spent");
        expect(held.line).toBe(
          "$1.50 of $1 is spent. No further turn starts until member raises the budget, or someone stops the job.",
        );
        expect(w.sent()).toEqual([1]);
        const { budget, mixed, missing, unpriced } = (yield* at.turns.facts(
          [w.caller],
          job.target.id,
        ))!;
        yield* w.put(at, job, {
          worker: 0,
          version: 1,
          raise: () => ({
            job: job.target.id,
            from: budget!.row,
            amount: 3,
            mixed: mixed.at,
            missing,
            unpriced: unpriced.at,
          }),
        });
        const wire = yield* w.prompted();
        const asked = yield* at.runner.control("stop @after", "prompt", {
          _tag: "job",
          action: "stop",
          name: Process.Name.make("after"),
          to: job.to,
          local: Program.DeliveryId.make("stop"),
          choice: { _tag: "ask" },
        });
        expect(asked).toMatchObject({
          _tag: "confirmationRequired",
          question: {
            details: expect.arrayContaining([
              `Turn ${second} · member · not reported · a later charge is possible`,
            ]),
          },
        });
        w.finish(wire, 0.25);
        yield* w.over(at, second);
        expect(w.sent()).toEqual([2]);
        expect(w.refused).toEqual([]);
      }),
    ),
  60_000,
);

// Plants: `current` always says the job still holds the work; hold a new turn by its budget alone.
it.live(
  "C3 when the work moves, the old job's waiting turn never starts, and the new job's waits for the old one's end",
  () =>
    run(
      Effect.gen(function* () {
        const w = yield* world(["scout", "forge", "smith"], 20);
        const at = yield* w.life;
        yield* at.hands.team.add;
        const old = yield* w.start(at, "after");
        const next = yield* w.start(at, "second");
        const open = yield* w.ask(at, old, 0);
        const wire = yield* w.prompted(0);
        const waiting = yield* w.ask(at, old, 1);
        yield* w.wait(at, waiting, "running");
        Object.assign(w.work, { holder: next.target.id, version: 2 });
        const taken = yield* w.ask(at, next, 2);
        yield* w.wait(at, taken, "running");
        expect(yield* w.answers(at, waiting, 1)).toBe(1);
        expect(w.sent()).toEqual([1, 0, 0]);
        w.finish(wire, 2);
        yield* w.over(at, open);
        w.finish(yield* w.prompted(2), 1);
        yield* w.over(at, taken);
        expect(w.sent()).toEqual([1, 0, 1]);
        const rows = yield* w.rowsOf(at);
        expect(rows.filter((r) => r.reference === waiting).map((r) => r._tag)).toContain("no");
        expect(yield* w.costOf(at, waiting)).toBe(-1);
        expect(w.refused).toEqual([]);
      }),
    ),
  60_000,
);

// Plants, in PaidTurns.ts: refuse an ask whose people may not use the room; judge an ask by the facts of now.
it.live(
  "C5 the same ask again is no refusal and saves nothing, also after the work and its ticket moved, the budget is spent, the agent was stopped and the asker lost the room",
  () =>
    run(
      Effect.gen(function* () {
        const w = yield* world(["scout"], 1);
        let at = yield* w.life;
        yield* at.hands.team.add;
        const job = yield* w.start(at, "after");
        const turn = yield* w.ask(at, job);
        const wire = yield* w.prompted();
        const repeat = Effect.fnUntraced(function* (when: string) {
          expect(yield* Effect.exit(w.again(at, turn)), when).toEqual(Exit.succeed(undefined));
          const asked = (yield* w.rowsOf(at)).filter(({ _tag }) => _tag === "job");
          expect(asked, when).toHaveLength(1);
        });
        yield* repeat("while it runs");
        Object.assign(w.work, { holder: crypto.randomUUID(), version: 2, about: "brief 2" });
        yield* repeat("the work and its ticket moved");
        w.finish(wire, 1.5);
        yield* w.over(at, turn);
        yield* repeat("the budget is spent");
        yield* at.dismiss(0);
        yield* repeat("the agent was stopped");
        expect(yield* w.shown(at, turn)).toBeDefined();
        yield* at.hands.team.close;
        expect(yield* w.shown(at, turn)).toBeUndefined();
        yield* repeat("the asker lost the room");
        yield* at.crash;
        at = yield* w.life;
        yield* repeat("after a restart");
        expect(w.sent()).toEqual([1]);
      }),
    ),
  60_000,
);

/** What takes a turn away after its prompt was issued and before it starts, with the state it was in. */
const losses = {
  "its access goes before it is delivered": "undelivered",
  "its agent is stopped before it is delivered": "undelivered",
  "its room closes while it waits": "queued",
  "its job ends while it waits": "queued",
  "its job ends while its budget is spent": "spent",
} as const;
// Plants: drop a prompt nobody may send without a word; wait for a saved reply alone; hold a queued turn by the turn before it alone.
for (const [what, stood] of Object.entries(losses))
  it.live(
    "C4 a turn that can never start is refused for whoever waits for its end, also after a crash: " +
      what,
    () =>
      run(
        Effect.gen(function* () {
          const w = yield* world(["scout", "forge"], 1);
          let at = yield* w.life;
          yield* at.hands.team.add;
          const job = yield* w.start(at, "after");
          let open: Wire | undefined;
          if (stood !== "undelivered") {
            const first = yield* w.ask(at, job);
            open = yield* w.prompted();
            if (stood === "spent") {
              w.finish(open, 1.5);
              yield* w.over(at, first);
            }
          }
          if (stood === "undelivered") {
            const { dismiss } = at;
            w.between.send = what.startsWith("its agent")
              ? dismiss
              : () => Effect.sync(() => (w.between.access = false));
          }
          const lost = yield* w.ask(at, job, 1);
          if (stood !== "undelivered") {
            yield* w.wait(at, lost, stood === "spent" ? "spent" : "running");
            expect(yield* at.outcome(lost)).toBeUndefined();
            if (what.startsWith("its room")) yield* at.hands.team.close;
            else yield* at.hands.close(job.target);
          }
          const ended = (life: typeof at) => w.soon("an end for the turn", life.outcome(lost));
          expect(yield* ended(at)).toEqual({ how: "refused" });
          yield* at.crash;
          at = yield* w.life;
          expect(yield* ended(at)).toEqual({ how: "refused" });
          expect(w.sent()[1]).toBe(0);
        }),
      ),
    60_000,
  );

type World = Effect.Success<ReturnType<typeof world>>;
type Asked = Parameters<Effect.Success<World["life"]>["turns"]["ask"]>[0];
type Ask = (typeof edit.write.input.Type)["ask"];
const sentAs = edit.write.input.fields.ask.match({
  write: ({ brief, plan }) =>
    Schema.encodeSync(
      Schema.toCodecJson(
        Schema.TaggedStruct("write", { data: Schema.Struct(edit.declaration.inputs.write.fields) }),
      ),
    )({ _tag: "write", data: { brief, plan } }),
  fix: ({ notes }) =>
    Schema.encodeSync(
      Schema.toCodecJson(
        Schema.TaggedStruct("fix", { data: Schema.Struct(edit.declaration.inputs.fix.fields) }),
      ),
    )({ _tag: "fix", data: { notes } }),
});
/** What `edit` works on, over any number of lives: one repository in memory and the sessions' files. The home of a session is never there. */
const editsOn = Effect.gen(function* () {
  const { files } = yield* guards;
  const { git, commits, move, branches } = yield* sources;
  yield* move(commits[0]);
  /** The service behind `edit` in one life, on that life's own turns. The steps here are `ci`, so each is shown its own request as `edit` has it. */
  const serve = Effect.fnUntraced(function* (
    w: World,
    at: Effect.Success<World["life"]>,
    job: Effect.Success<ReturnType<World["start"]>>["target"],
    name: string,
  ) {
    const asks = new Map<string, { readonly request: Asked; readonly ask: Ask }>();
    const work = yield* editing({
      project,
      computer: thisComputer,
      builders: {
        find: (_, holder) => Effect.succeed({ agent: w.agent, origin: at.originOf(0, holder) }),
        issue: at.issue,
        send: (_, reference) =>
          Effect.asVoid(Effect.andThen(w.between.send(0), at.send(0, reference))) as never,
        origin: at.origin,
        outcome: at.outcome,
        resume: at.resume,
        home: () => Effect.fail(new NoSession()),
      },
      tickets: {
        current: () =>
          Result.succeed(
            Option.some({
              holder: job.id,
              name: job.name,
              version: 1,
              project,
              ticket: 1,
              work: "land",
            }),
          ),
        files,
      },
      target,
      briefs,
      rules: {
        first: rulesOf({ commits: { least: 2, most: 2 }, tests: [] }),
        fix: rulesOf({ commits: { least: 1, most: 4 }, tests: [] }),
      },
      limit: { bytes: 1_000, time: Duration.minutes(1), commits: 10 },
      tries: 0,
      pause: Duration.millis(20),
      poll: Duration.millis(20),
    }).pipe(Effect.provideService(Repository, git), Effect.provideService(BranchHosts, branches));
    const services = yield* work({
      ledger: at.ledger,
      turns: { ask: ([, , id], input) => at.turns.ask(asks.get(id)!.request, input) },
      asker: (name, version) => {
        const look = askers(at.ledger, { project, place: thisComputer }, { name, version });
        return (id) =>
          Effect.map(look(id), (asker) =>
            asker._tag === "Live" ? Asker.Live({ message: sentAs(asks.get(id)!.ask) }) : asker,
          );
      },
      // Nobody asks for a check here.
      waiting: Effect.succeed([]),
      jobOf: ([, , id]) => at.jobOf(asks.get(id)!.request),
      bind: () =>
        Effect.succeed({
          recipient: job.id,
          senders: [w.caller],
          answer: () => Effect.succeed(true),
        }),
    })({ edit: { name, version }, verify: { name: "none", version } });
    /** A step's request, as one to write or to fix. */
    return (ask: Ask) => (request: Asked) => {
      asks.set(request[2], { request, ask });
      return Context.get(services, edit.Write).call({
        args: { ticket: 1, by: { name: "scout" } },
        ask,
        id: Program.DeliveryId.make(request[2]),
        token: Schema.decodeUnknownSync(edit.edited.token)({
          tool: "edit.write",
          id: crypto.randomUUID(),
        }),
      });
    };
  });
  return { commits, files, serve };
});
const editRows = (at: Effect.Success<World["life"]>) =>
  Effect.map(read(at.ledger, "edits/" + project), (all) =>
    all.map(
      ({ body }) =>
        body as {
          readonly _tag: string;
          readonly request: string;
          readonly reference: string;
          readonly why?: string;
        },
    ),
  );
/** Where an earlier write stopped, with its process gone for good. */
const STOPS = {
  "before it asked": { asked: false, noted: false },
  "before it saved that its ask was taken": { asked: true, noted: false },
  "before it sent its prompt": { asked: true, noted: true },
} as const;
// Plants: send the prompt of a gone write that has no row for its ask; leave that row out, and end every gone write as refused.
for (const [when, { asked, noted }] of Object.entries(STOPS))
  it.live(
    "C6 a write that stopped for good " +
      when +
      " is ended by the job's next one, pays for nothing, and the builder's next turn gets its prompt",
    () =>
      run(
        Effect.gen(function* () {
          const w = yield* world(["scout"], 20);
          const brief = yield* filed(w.file, [w.caller]);
          const { commits, serve } = yield* editsOn;
          const at = yield* w.life;
          yield* at.hands.team.add;
          const first = yield* w.start(at, "after");
          const second = yield* w.start(at, "second");
          const job = second.target;
          const roleBrief = versionOf(texts.builder);
          const about = turnFor(brief, { work: "land", version: 1 }, roleBrief);
          Object.assign(w.work, { holder: job.id, about: about.about });

          // The earlier step got as far as this law says. Its row is the one a write leaves.
          const origin = at.originOf(0, job.id);
          const { reference } = yield* at.issue(origin, { _tag: "prompt", text: "work" });
          const ask = { reference, agent: w.agent, ...about };
          const reached = yield* Deferred.make<Parameters<typeof at.turns.ask>[0]>();
          yield* w.put(at, first, {
            worker: 0,
            version: 1,
            use: (request) =>
              Effect.andThen(
                asked ? at.turns.ask(request, ask) : Effect.void,
                Deferred.succeed(reached, request),
              ),
          });
          const stopped = yield* Deferred.await(reached);
          const save = (tag: string, body: object) =>
            at.ledger.append(
              "edits/" + project,
              child(EntryName.make(tag), EntryId.make(stopped[2])),
              {
                type: tag,
                body: { _tag: tag, request: stopped[2], ...body },
              },
            );
          yield* save("asked", {
            job: job.id,
            step: first.target.id,
            agent: Schema.encodeSync(Sender.cases.agent)(w.agent),
            ticket: 1,
            revision: brief.revision,
            version: 1,
            reference,
            parent: commits[0],
            roleBrief,
          });
          if (noted) yield* save("taken", {});
          yield* at.hands.close(first.target);
          // The ended step cannot ask again, not even for a turn that is there. So its row alone says whether the project took its ask.
          expect(
            Exit.isFailure(
              yield* at.turns
                .ask(stopped, ask)
                .pipe(Effect.provideService(ProcessLedger.Recipient, first.target.id), Effect.exit),
            ),
          ).toBe(true);

          const work = yield* serve(w, at, job, stopped[0]);
          yield* w.put(at, second, {
            worker: 0,
            version: 1,
            use: work({ _tag: "write", brief, plan: brief.plan! }),
          });
          w.finish(yield* w.prompted(), 0.5);
          const all = yield* w.soon(
            "both ends",
            Effect.map(editRows(at), (all) =>
              all.filter(({ _tag }) => _tag === "stuck").length === 2 ? all : undefined,
            ),
          );
          expect(all.map(({ _tag }) => _tag)).toEqual([
            "asked",
            ...(noted ? ["taken"] : []),
            "stuck",
            "asked",
            "taken",
            "stuck",
          ]);
          // The second one's worktree is not there in this law, so that is how it ends.
          expect(all.filter(({ _tag }) => _tag === "stuck")).toMatchObject([
            { request: stopped[2], why: "refused" },
            { why: "worktree" },
          ]);
          expect(w.sent()).toEqual([1]);
          expect(yield* w.costOf(at, reference)).toBe(-1);
          // Whether the earlier one was asked for or not, it holds no money and no other turn.
          const [yes, ...more] = (yield* read(at.ledger, "os/turns")).filter(
            ({ type }) => type === "yes",
          );
          expect(more).toEqual([]);
          expect(yes!.body).toMatchObject({
            evidence: { open: [], spend: { known: 0, missing: 0 } },
          });
        }),
      ),
    60_000,
  );

// Plants: a fresh session for each request; go on in the session of a turn that was cut off; begin a fix beside a turn that has no end.
it.live(
  "C7 a write and its fixes are paid turns of one session, also after the agents process starts again, and a turn whose end nobody knows makes the next fix wait with no prompt, no row and no pay",
  () =>
    run(
      Effect.gen(function* () {
        const w = yield* world(["scout"], 20);
        const brief = yield* filed(w.file, [w.caller]);
        const { serve } = yield* editsOn;
        let at = yield* w.life;
        yield* at.hands.team.add;
        const step = yield* w.start(at, "after");
        const job = step.target;
        const about = turnFor(brief, { work: "land", version: 1 }, versionOf(texts.builder));
        Object.assign(w.work, { holder: job.id, about: about.about });
        /** A request handed over again after a restart waits for the service of that life. */
        type Use = Effect.Success<ReturnType<typeof serve>>;
        let work = yield* Deferred.make<Use>();
        yield* Deferred.succeed(work, yield* serve(w, at, job, "/packs/fabrika/ci"));
        const put = (ask: Ask) =>
          w.put(at, step, {
            worker: 0,
            version: 1,
            use: (request) => Effect.flatMap(Deferred.await(work), (use) => use(ask)(request)),
          });
        const fix = (notes: string) => put({ _tag: "fix", notes });
        const tags = Effect.map(
          Effect.suspend(() => editRows(at)),
          (all) => all.map(({ _tag, why }) => (why ? `${_tag} ${why}` : _tag)),
        );
        /** The rows, once there are so many. */
        const until = (count: number) =>
          w.soon(
            count + " rows",
            Effect.map(tags, (all) => (all.length >= count ? all : undefined)),
          );
        const yeses = Effect.suspend(() =>
          Effect.map(
            read(at.ledger, "os/turns"),
            (all) => all.filter(({ type }) => type === "yes").length,
          ),
        );
        const crash = Effect.gen(function* () {
          work = yield* Deferred.make<Use>();
          yield* at.crash;
          at = yield* w.life;
          yield* Deferred.succeed(work, yield* serve(w, at, job, "/packs/fabrika/ci"));
        });
        const done = ["asked", "taken", "stuck worktree"];

        yield* put({ _tag: "write", brief, plan: brief.plan! });
        w.finish(yield* w.prompted(), 0.5);
        expect(yield* until(3)).toEqual(done);
        yield* fix("first notes");
        w.finish(yield* w.prompted(), 0.75);
        expect(yield* until(6)).toEqual([...done, ...done]);
        // The connection of a session ends with the agents process.
        yield* crash;
        yield* fix("second notes");
        const wire = yield* w.prompted();
        const went = () =>
          w.harness().map((calls) => calls.map((call) => (call.startsWith("{") ? "prompt" : call)));
        const before = ["session/new", "prompt", "prompt", "session/resume", "prompt"];
        expect(went()).toEqual([before]);
        const [first] = w.harness();
        expect(first![2]).toContain("first notes");
        expect(first![4]).toContain("second notes");
        expect(yield* yeses).toBe(3);

        // The computer goes down while that turn runs, and nobody can say whether its agent still works.
        w.spend(wire, 1);
        const proof = yield* Deferred.make<void>();
        w.between.proof = Deferred.await(proof);
        yield* crash;
        yield* fix("third notes");
        yield* Effect.sleep("6 seconds");
        expect(yield* tags).toEqual([...done, ...done, "asked", "taken"]);
        expect(went()).toEqual([before]);
        expect(yield* yeses).toBe(3);

        // Then there is proof that it is gone, so that turn was cut off, and the fix that waited takes a session of its own.
        yield* Deferred.succeed(proof, undefined);
        const last = yield* w.prompted();
        expect(yield* tags).toEqual([
          ...done,
          ...done,
          "asked",
          "taken",
          "stuck cut",
          "asked",
          "taken",
        ]);
        expect(went()).toEqual([before, ["session/new", "prompt"]]);
        expect(w.harness()[1]![1]).toContain("third notes");
        w.finish(last, 0.25);
        yield* until(12);
        expect(yield* yeses).toBe(4);
        expect(w.sent()).toEqual([4]);
      }),
    ),
  60_000,
);

/** Why a write that the project took was never sent its prompt. Until the agents process starts again the host keeps all but the first closed. */
const UNSENT = {
  "the project said no once its session was open": { refuses: undefined, lost: false },
  "nobody was signed in": { refuses: -32_000, lost: false },
  "its harness failed": { refuses: -32_603, lost: false },
  "the project said no and then its connection was lost": { refuses: undefined, lost: true },
} as const;
// Plant: count only the turns that ran in the name of a fresh session.
for (const [what, { refuses, lost }] of Object.entries(UNSENT))
  for (const [when, cut, crashes] of [
    ["", false, false],
    [", after a turn that was cut off", true, false],
    [", and the agents process starts again", false, true],
  ] as const)
    it.live(
      "C7 the first request gets its prompt, in a session of its own, after a turn that got none because " +
        what +
        when,
      () =>
        run(
          Effect.gen(function* () {
            const w = yield* world(["scout"], 20);
            const brief = yield* filed(w.file, [w.caller]);
            const { serve } = yield* editsOn;
            let at = yield* w.life;
            yield* at.hands.team.add;
            const step = yield* w.start(at, "after");
            const job = step.target;
            Object.assign(w.work, {
              holder: job.id,
              about: turnFor(brief, { work: "land", version: 1 }, versionOf(texts.builder)).about,
            });
            /** A request handed over again after a restart waits for the service of that life. */
            type Use = Effect.Success<ReturnType<typeof serve>>;
            let work = yield* Deferred.make<Use>();
            yield* Deferred.succeed(work, yield* serve(w, at, job, "/packs/fabrika/ci"));
            const crash = Effect.gen(function* () {
              work = yield* Deferred.make<Use>();
              yield* at.crash;
              at = yield* w.life;
              yield* Deferred.succeed(work, yield* serve(w, at, job, "/packs/fabrika/ci"));
            });
            const put = (ask: Ask) =>
              w.put(at, step, {
                worker: 0,
                version: 1,
                use: (request) => Effect.flatMap(Deferred.await(work), (use) => use(ask)(request)),
              });
            const write = { _tag: "write", brief, plan: brief.plan! } as const;
            const next = cut ? ({ _tag: "fix", notes: "notes" } as const) : write;
            const until = (count: number) =>
              w.soon(
                count + " rows",
                Effect.map(
                  Effect.suspend(() => editRows(at)),
                  (all) => (all.length >= count ? all : undefined),
                ),
              );
            if (cut) {
              yield* put(write);
              w.spend(yield* w.prompted(), 1);
              yield* crash;
              expect((yield* until(3)).at(-1)).toMatchObject({ _tag: "stuck", why: "cut" });
            }
            const before = cut ? 1 : 0;

            w.opening.refuses = refuses;
            // The work moves on between the ask and the prompt, so the project says no at the last moment.
            if (refuses === undefined)
              w.between.send = () => Effect.sync(() => (w.work.version = 2));
            yield* put(next);
            const rows = yield* until(before * 3 + 3);
            expect(rows.at(-1)).toMatchObject({ _tag: "stuck", why: "refused" });
            if (lost) yield* w.hangUp(at, rows.at(-3)!.reference);
            w.opening.refuses = undefined;
            w.between.send = () => Effect.void;
            w.work.version = 1;
            if (crashes) yield* crash;

            yield* put(next);
            w.finish(yield* w.prompted(), 0.5);
            expect((yield* until(before * 3 + 6)).at(-1)).toMatchObject({
              _tag: "stuck",
              why: "worktree",
            });
            expect(w.sent()).toEqual([before + 1]);
            expect(w.harness().map((calls) => calls.length)).toEqual([...(cut ? [2] : []), 1, 2]);
          }),
        ),
      60_000,
    );
