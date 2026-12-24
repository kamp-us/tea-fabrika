// What the laws of the project's own tickets share: a real project file with two people and one person's agent, one room that B may not use,
// and the ticket host as the app installs it. One member at a time has the file open, and B may join from another computer.
import { createHash } from "node:crypto";
import { dirname } from "node:path";

import { RepositoryPath } from "@kalfa/codehost";
import { AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
import { FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { type plan, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { RecordEvidence } from "@kalfa/fabrika/tickets/record_evidence";
import { unassign, UnassignTicket } from "@kalfa/fabrika/tickets/unassign_ticket";
import { VerifyLanding } from "@kalfa/fabrika/tickets/verify_landing";
import { CheckPlan } from "@kalfa/fabrika/work/check_plan";
import { Reserve } from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import { AgentId, AgentName, Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  child,
  EntryId,
  EntryName,
  Ledger,
  LedgerMiddleware,
  RemoteLedger,
  Unreachable,
} from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import type { CompiledPack, loadPack } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";

import {
  computer,
  database,
  key,
  place,
  project,
  publicationsOf,
  read,
} from "./CI.test-support.ts";
import { ticketHosts } from "./Tickets.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

/** The programs the ticket host answers, and `unassign_ticket`, which these laws answer themselves. Each has the folder it is in. */
const folders = {
  file_ticket: "tickets",
  read_ticket: "tickets",
  unassign_ticket: "tickets",
  assign_ticket: "tickets",
  verify_landing: "tickets",
  record_evidence: "tickets",
  reserve: "work",
  check_plan: "work",
} as const;
type Asker = keyof typeof folders;
type Name = Asker | "hold";
const folderOf = (name: Name) => "/packs/fabrika" + (name === "hold" ? "" : "/" + folders[name]);
const services = {
  file_ticket: FileTicket,
  read_ticket: ReadTicket,
  unassign_ticket: UnassignTicket,
  assign_ticket: AssignTicket,
  verify_landing: VerifyLanding,
  record_evidence: RecordEvidence,
  reserve: Reserve,
  check_plan: CheckPlan,
};
export const repository = RepositoryPath.RepositoryPath.make("sample/one");
/** One job that can take a ticket's work, give the ticket to its starter and check its plan. It hands on what each step was told. */
export const hold = `from ./work use reserve, check_plan
from ./tickets use assign_ticket

inputs  take slot.take
        name owner.if_empty
        check plan.check
outputs held { brief }
        refused { why }

reserve --work land as slot
assign_ticket as owner
check_plan as plan

@slot: held      -> held!
@slot: busy      -> refused!
@slot: failed    -> refused!
@owner: assigned -> held!
@owner: kept     -> held!
@owner: failed   -> refused!
@plan: ready     -> held!
@plan: blocked   -> refused!
`;
/** The compiled pack, with that script beside the real ones. */
export const withHold = (pack: CompiledPack): CompiledPack => ({
  ...pack,
  files: [...pack.files, { path: "hold.fab", bytes: new TextEncoder().encode(hold) }],
});
export const TRACKER = "tracker/" + project;
export const RESERVATIONS = "reservations/" + project;
export const AGENT = AgentId.make("helper");
/** B may use every room but `/public/desk`. The agent works for A. */
const rooms = {
  desk: ["human:a", "agent:helper"],
  team: ["human:a", "human:b", "agent:helper"],
} as const;
export const text = `[access]
repository = "sample/one"
roles = []
relationships = []
controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }
${Object.entries(rooms)
  .map(([id, who]) => {
    const lists = ["read", "write", "use"].map((list) => `${list} = ${JSON.stringify(who)}`);
    return ["[[access.rooms]]", `id = "${id}"`, `path = "/public/${id}"`, ...lists].join("\n");
  })
  .join("\n")}
`;

/** Two members with a command key each, and an agent that A summoned, as pairing leaves them. */
const joined = Effect.fnUntraced(function* (file: string) {
  const [a, b] = [HumanId.make("a"), HumanId.make("b")];
  const [device, sheet, command] = [yield* key("d"), yield* key("s"), yield* key("c")];
  const [other, otherSheet] = [yield* key("d2"), yield* key("s2")];
  const [invite, guest] = [yield* key("i"), yield* key("c2")];
  const people = {
    a: Sender.cases.command.make({ key: command.key, actsFor: a }),
    b: Sender.cases.command.make({ key: guest.key, actsFor: b }),
    agent: Sender.cases.agent.make({ id: AGENT, name: AgentName.make("helper"), actsFor: a }),
  };
  yield* Effect.scoped(Node.open({ computer, file, programs: [], senders: [people.a] }));
  const db = Sqlite.fromNodeSqlite(yield* database(file));
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)))),
  );
  const submit = (change: Change.Change, signer = device) =>
    Effect.flatMap(Signed.make(change, signer), (signed) => members.submit(signed));
  yield* submit(Change.Created.make({ project, human: a, device: device.key, sheet: sheet.key }));
  yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }));
  yield* submit(
    Change.Joined.make({ project, agent: { id: people.agent.id, name: people.agent.name } }),
  );
  const brings = { _tag: "newHuman" } as const;
  yield* submit(Change.Invited.make({ project, human: b, invite: invite.key, brings }));
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: otherSheet.key }, other, invite),
  );
  yield* submit(
    Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
  );
  yield* submit(Change.Granted.make({ project, key: guest.key, kind: "command" }), other);
  return { people, device: other };
}, Effect.scoped);

export type Who = keyof Effect.Success<ReturnType<typeof joined>>["people"];
type Pack = Effect.Success<ReturnType<typeof loadPack>>;
/** What a law puts between the project and the ticket host, and between a job and the ticket host. */
export interface Between {
  readonly host?: (host: Node.PayingHost) => Node.PayingHost;
  readonly ask?: <A>(asked: Effect.Effect<A>, program: Asker) => Effect.Effect<A>;
  /** What a step asks with, instead of what it was sent. */
  readonly swap?: (input: Asked, program: Asker) => Asked;
}

/** The parts of a call that differ from program to program. Their contracts are the pack's own. */
type Asked = Readonly<Record<string, unknown>>;
interface Answering {
  readonly call: (input: Asked) => Effect.Effect<{ readonly _tag: string }>;
}
/** The version of each program these know, by its name. One that is not here gets a version no program has, which the project refuses. */
export const versionsFrom = (versions: Iterable<readonly [Program.Any, string]>) => {
  const known = new Map(
    Array.from(versions, ([program, version]) => [Program.binding(program).name, version]),
  );
  return (name: string) => ProgramVersion.make(known.get(name) ?? "0".repeat(64));
};
/** The n-th step of a started script, by the order of its lines. */
export const stepOf = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  job: { readonly id: typeof Process.Id.Type },
  slot: number,
) {
  const name = Script.childName(job.id, slot);
  const rows = yield* Effect.repeat(
    Effect.andThen(Effect.sleep("5 millis"), read(ledger, ProcessLedger.streamOf(name))),
    { until: (rows) => rows.some(({ type }) => type === "started") },
  ).pipe(Effect.timeout("20 seconds"));
  const { id } = Schema.decodeUnknownSync(ProcessLedger.Starting)(rows[0]!.body);
  return { name, id, owner: job.id };
});

export const away = () => new Unreachable({ cause: Redacted.make("away") });
/**
 * The project's Ledger, whose answer about the tickets is lost while `lost` says so. What it saved stays saved, and `lost` hears whether this
 * host has saved anything yet.
 */
export const losing =
  (lost: (hasSaved: boolean) => boolean) =>
  (host: Node.PayingHost): Node.PayingHost => {
    let hasSaved = false;
    return {
      ...host,
      ledger: Ledger.of({
        ...host.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            let asked = false;
            return host.ledger
              .transaction((tx, before) =>
                step(
                  {
                    ...tx,
                    head: (name) => {
                      asked ||= name === TRACKER;
                      return tx.head(name);
                    },
                    append: (...row) => {
                      hasSaved = true;
                      return tx.append(...row);
                    },
                  },
                  before,
                ),
              )
              .pipe(
                Effect.flatMap((answer) =>
                  asked && lost(hasSaved) ? Effect.fail(away()) : Effect.succeed(answer),
                ),
              );
          }),
      }),
    };
  };

type Prompt = Effect.Success<ReturnType<ReturnType<Runner["fabsh"]>["prompt"]>>;
type Runner = Pick<Node.Runner<readonly Program.Any[]>, "fabsh">;
/** Everything a member is shown of a room: its rows, its export, the jobs, and their own requests there. */
const look = Effect.fnUntraced(function* (at: Prompt) {
  const display = yield* at.display;
  const { inspect, followJobs } = display;
  if (!inspect || !followJobs) return yield* Effect.die("nothing to look with");
  const query = { follow: Program.DeliveryId.make(crypto.randomUUID()), history: true } as const;
  const exported = (format: "text" | "jsonl", mine: boolean) =>
    Effect.map(at.exportHistory(format, mine), ({ body }) => body);
  return {
    rows: (yield* followJobs(query)).rows,
    posts: yield* display.read,
    notices: yield* display.notices,
    requests: yield* inspect(),
    text: [yield* exported("text", false), yield* exported("text", true)],
    jsonl: [yield* exported("jsonl", false), yield* exported("jsonl", true)],
  };
});

export const stage = Effect.fnUntraced(function* (file: string, pack: Pack) {
  const { people, device } = yield* joined(file);
  const access = yield* Node.setUp({
    file,
    computer,
    sender: people.a,
    installed: pack.changes,
    approved: {
      text,
      revision: CommitId.make("1".repeat(40)),
      digest: createHash("sha256").update(text).digest("hex"),
    },
  });
  /** Works on the closed file, through a connection of its own. */
  const closed = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const db = Sqlite.fromNodeSqlite(yield* database(file));
      return yield* use.pipe(Effect.provide(Sqlite.layer(db)));
    }).pipe(Effect.scoped);
  /** The tree a script reads its sources from. It reads through whoever has the file: a connection of its own first, the open project later. */
  let source: Tree["Service"];
  const readBy = (ledger: Ledger["Service"]) =>
    Tree.pipe(
      Effect.provide(Tree.layer({ project, computer: place, senders: [people.a] })),
      Effect.provideService(Ledger, ledger),
      Effect.map((built) => void (source = built)),
    );
  const tree = Tree.of({
    open: (path) => Effect.suspend(() => source.open(path)),
    resume: (read) => Effect.suspend(() => source.resume(read)),
    check: (...args) => Effect.suspend(() => source.check(...args)),
  });
  const { script, programs } = yield* Effect.gen(function* () {
    yield* readBy(yield* Ledger);
    const script = yield* Script.prepare(pack, "/packs/fabrika", "hold");
    // A script's step and the same program started alone are one program.
    const programs = new Map<string, readonly [Program.Any, ProgramVersion]>();
    for (const [program, version] of script.versions)
      programs.set(Program.binding(program).name, [program, ProgramVersion.make(version)]);
    for (const name of Object.keys(folders) as Asker[]) {
      if (programs.has(folderOf(name) + "/" + name)) continue;
      const { program, version } = yield* Effect.flatMap(
        pack.inspect(folderOf(name), name),
        pack.resolve,
      );
      programs.set(folderOf(name) + "/" + name, [program, version]);
    }
    return { script, programs };
  }).pipe(Effect.provideService(Tree, tree), closed);
  const programOf = (name: Name) => programs.get(folderOf(name) + "/" + name)!;

  /** What the app does not install yet: the tracker's own answer to one `unassign_ticket`, for B in the team's room. */
  const unassigning = (ledger: Ledger["Service"]) =>
    UnassignTicket.of({
      contract: unassign,
      call: ({ change }) => {
        const senders = [people.b] as const;
        const request = {
          issuer: Process.Id.make(crypto.randomUUID()),
          local: EntryId.make(crypto.randomUUID()),
        };
        const operation = "unassign_ticket" as const;
        const scope = {
          project,
          computer: place,
          room: "team",
          recipient: Process.Id.make(crypto.randomUUID()),
          writer: programOf(operation)[1],
          sentAt: 1,
          request,
        };
        const id = Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local));
        const metadata = {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation },
        } as const;
        return tracker()
          .bind({ ...scope, senders, _tag: operation, change })
          .pipe(
            Effect.flatMap((bound) => bound.unassigning.call({ change, id, metadata })),
            Effect.orDie,
            Effect.provideService(Ledger, ledger),
            Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
          );
      },
    });

  /** One life of the project, opened by one member, from here to the end of the scope. */
  const open = Effect.fnUntraced(function* (who: Who, between: Between = {}) {
    const senders = [people[who]] as const;
    // A project that starts again has made its ticket host again.
    const hosts = ticketHosts(
      (path) => Effect.succeed(programs.get("/packs/fabrika/" + path)![1]),
      tracker(),
    );
    /** What the ticket host answered each time a job asked it. */
    const answers: { readonly _tag: string; readonly reason?: string }[] = [];
    /** The host's services, with the law between each of them and the job that asks. One the host lacks stays away. */
    const heard = (given: Context.Context<never>) => {
      let own = given;
      for (const [name, service] of Object.entries(services)) {
        const program = name as Asker;
        // SAFETY: every one of these has a `call` whose answer has a tag, and the input goes through as it came.
        const tag = service as unknown as Context.Key<never, Answering>;
        const { call } = Context.getOrUndefined(given, tag) ?? {};
        if (!call) continue;
        own = Context.add(own, tag, {
          ...Context.getUnsafe(given, tag),
          call: (input) =>
            (between.ask ?? ((same) => same))(
              call(between.swap?.(input, program) ?? input),
              program,
            ).pipe(Effect.tap((answer) => Effect.sync(() => answers.push(answer)))),
        });
      }
      return own;
    };
    const packs = new Map([["fabrika", pack]]);
    const shellOf = { packs, script: () => Effect.succeed(script.declaration) };
    let trusted: Node.PayingHost | undefined;
    const at = { project, computer: place, repository };
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        access,
        programs: [...programs.values()].map(([program]) => program),
        versions: new Map(programs.values()),
        senders,
        admissions: hosts.admissions,
        authorityHome: dirname(file) + "/authority",
        shell: shellOf,
      },
      (host) => {
        trusted = host;
        return Effect.andThen(
          readBy(host.ledger),
          hosts.install(at, { ...host, ...between.host?.(host) }),
        ).pipe(
          Effect.map((given) =>
            Context.add(
              heard(Context.add(given, UnassignTicket, unassigning(host.ledger))),
              Tree,
              tree,
            ),
          ),
          Effect.orDie,
        );
      },
    ).pipe(Effect.provideService(Tree, tree));
    const { ledger, agentLedger } = trusted!;
    if (!agentLedger) return yield* Effect.die("no runner Ledger");
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    const shell = runner.fabsh(shellOf);
    const opened = new Map<string, Effect.Success<ReturnType<typeof shell.prompt>>>();
    /** This member's prompt in a room. It stays open, so a line sent again there is the same request. */
    const prompt = Effect.fnUntraced(function* (room: string) {
      const at = opened.get(room) ?? (yield* live(shell.prompt("/public" + room)));
      opened.set(room, at);
      return at;
    });
    /** The job a sent line started. */
    const jobOf = Effect.fnUntraced(function* (stream: string, entry: string) {
      const { mail } = yield* ledger.transaction((tx) => ({
        mail: tx.get(stream, EntryId.make(entry)),
      }));
      // No row means no request, and that fails here.
      const { send } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(
        Option.getOrThrow(mail).body,
      );
      const saved = yield* live(runner.lookup(send));
      if (saved._tag !== "accepted" || saved.entry !== entry) return yield* Effect.die(saved);
      const step = yield* Effect.repeat(live(runner.step(send)), {
        until: (value) => !!value,
      });
      if (step?.result._tag !== "started") return yield* Effect.die("not started");
      const { name, id } = step.result.to;
      return { name, id, owner: step.to.id };
    });
    type Job = Effect.Success<ReturnType<typeof jobOf>>;
    /** Types one line in a room, and gives its reply and the job it started. */
    const type = Effect.fnUntraced(function* (
      room: string,
      program: Name,
      line: string,
      id: string = crypto.randomUUID(),
    ) {
      const at = yield* prompt(room);
      const imported = yield* live(at.line(`from ${folderOf(program)} use ${program}`));
      if (imported._tag !== "local") return yield* Effect.die(imported);
      const reply = yield* live(at.line(line, Program.DeliveryId.make(id)));
      if (reply._tag !== "accepted") return yield* Effect.die(reply);
      return { reply, job: yield* jobOf(reply.stream, reply.entry) };
    });
    /** Everything a job published, once it said how it ended. */
    const ended = Effect.fnUntraced(function* (program: Name, job: Job) {
      const seen = publicationsOf(ledger, ...programOf(program));
      const events = yield* seen.published(job, 1).pipe(
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.die(`${program} did not end, after: ${JSON.stringify(answers)}`),
        }),
      );
      return events.map(({ event }) => event);
    });
    /** Sends a started process a message, as a script's line or an app's button does. */
    const send = Effect.fnUntraced(function* (
      { name, id }: Pick<Job, "name" | "id">,
      room: string,
      message: { readonly _tag: string; readonly data: unknown },
    ) {
      const to = { name, id, room: room.slice(1) || "public", computer: place };
      const saved = yield* Schema.decodeUnknownEffect(Schema.Json)(message);
      const key = Program.DeliveryId.make(crypto.randomUUID());
      const answer = yield* live(runner.submit(to, key, saved));
      if (answer._tag !== "accepted") return yield* Effect.die(answer);
    });
    /** Types a filing and waits for its result. */
    const files = Effect.fnUntraced(function* (room: string, drawn: Drawn, id?: string) {
      const typed = yield* type(room, "file_ticket", filing(drawn), id);
      return { ...typed, events: yield* ended("file_ticket", typed.job) };
    });
    const reads = Effect.fnUntraced(function* (room: string, ticket: number, more = "") {
      const typed = yield* type(room, "read_ticket", `read_ticket --ticket ${ticket}${more}`);
      return { ...typed, events: yield* ended("read_ticket", typed.job) };
    });
    const shown = (room: string) => Effect.flatMap(prompt(room), (at) => live(look(at)));
    /** B's own computer, joined to this project over its real socket. */
    const laptop = Effect.gen(function* () {
      const { gateway } = runner;
      if (!gateway) return yield* Effect.die("no way in for a member");
      const home = dirname(file) + "/laptop";
      const owner = people.b.actsFor;
      const binding = yield* gateway.register(yield* Node.prepare(project, owner, device, home));
      const at = { name: "tickets", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const setup = JSON.stringify(yield* gateway.setup(at));
      const own = yield* Node.openWith(
        {
          computer: Node.Computer.cases.personal.make({
            project,
            place: Process.Place.make("personal"),
            owner,
          }),
          file: home + "/history.db",
          programs: [],
          senders: [binding.sender],
        },
        () => Effect.succeed(Context.empty()),
      );
      const { door, connect } = yield* own.attach(binding, []);
      const { remote } = yield* connect(setup);
      const joined = Effect.provideService(SendDoor, door);
      return {
        /** Types one line there, which the project takes. */
        line: Effect.fnUntraced(function* (room: string, line: string) {
          return yield* (yield* own.fabsh({ remote }).prompt("/public" + room)).line(line);
        }, joined),
        /** Starts one program there. */
        type: Effect.fnUntraced(function* (room: string, program: Name, line: string) {
          const at = yield* own.fabsh({ remote }).prompt("/public" + room);
          const imported = yield* at.line(`from ${folderOf(program)} use ${program}`);
          if (imported._tag !== "local") return yield* Effect.die(imported);
          const reply = yield* at.line(line);
          if (reply._tag !== "accepted") return yield* Effect.die(reply);
        }, joined),
        shown: (room: string) =>
          own
            .fabsh({ remote })
            .prompt("/public" + room)
            .pipe(Effect.flatMap(look), joined),
      };
    });
    return {
      ledger,
      agentLedger,
      answers,
      prompt,
      live,
      type,
      send,
      stepOf: (job: Job, slot: number) => stepOf(ledger, job, slot),
      ended,
      files,
      reads,
      shown,
      laptop,
      filed: read(ledger, TRACKER),
      reserved: read(ledger, RESERVATIONS),
    };
  });

  /** The saved tickets of the closed project. */
  const saved = closed(Effect.flatMap(Ledger, (ledger) => read(ledger, TRACKER)));
  /** The mail that the jobs of one program got, as the closed file holds it. */
  const mail = (program: Name) =>
    closed(
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const names = yield* Stream.runCollect(ledger.streams("processes/"));
        const facts = yield* Effect.forEach(names, (name) => read(ledger, name));
        const jobs = facts.flat().flatMap(({ body }) => {
          const start = Schema.decodeUnknownOption(ProcessLedger.Starting)(body);
          return start._tag === "Some" && start.value.program === `${folderOf(program)}/${program}`
            ? [start.value.process]
            : [];
        });
        const rows = yield* Effect.forEach(jobs, (job) => read(ledger, InboxLedger.streamOf(job)));
        return rows.flat().map(({ arrivedAt, body }) => ({
          arrivedAt,
          body: Schema.decodeUnknownSync(ProcessLedger.Addressed)(body),
        }));
      }),
    );
  /** Its saved reservations. */
  const reserved = closed(Effect.flatMap(Ledger, (ledger) => read(ledger, RESERVATIONS)));
  /** Damages the closed file: a row of the tickets that no reader understands. It gives back what mends it. */
  const damage = Effect.gen(function* () {
    const id = EntryId.make(crypto.randomUUID());
    yield* closed(
      Effect.flatMap(Ledger, (ledger) =>
        ledger.append(TRACKER, id, { type: "ticket", body: { damaged: true } }),
      ),
    );
    return Effect.scoped(
      Effect.map(database(file), (db) => {
        db.prepare("DELETE FROM ledger_entries WHERE stream=? AND id=?").run(TRACKER, id);
      }),
    );
  });
  /** Takes one right in a room away from B, as A who owns the room may do while the project is open. */
  const take = Effect.fnUntraced(function* (
    ledger: Ledger["Service"],
    room: string,
    relation: "reader" | "writer" | "user",
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([people.a] as const)),
    );
    yield* ledger.append(
      Permissions.STREAM,
      EntryId.make(crypto.randomUUID()),
      stamp({
        type: "Delete",
        body: { object: "room:" + room, relation, subject: "human:b" },
        metadata: { tree: { project, sentAt: 1 } },
      }),
    );
  });
  /** Changes a ticket on the closed file, as one member there, where no installed program can yet. */
  const written = Effect.fnUntraced(function* <A, E>(
    who: Who,
    room: string,
    write: (
      own: ReturnType<typeof tracker>,
      origin: Parameters<ReturnType<typeof tracker>["editCriterion"]>[0],
    ) => Effect.Effect<A, E, Ledger | SendDoor>,
  ) {
    const other = tracker();
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    const senders = [people[who]] as const;
    const origin = {
      project,
      computer: place,
      senders,
      room,
      recipient: Process.Id.make(crypto.randomUUID()),
      writer: programOf("read_ticket")[1],
      sentAt: 1,
      request: {
        issuer: Process.Id.make(crypto.randomUUID()),
        local: EntryId.make(crypto.randomUUID()),
      },
    };
    return yield* write(other, origin).pipe(
      Effect.provide(
        Sqlite.layer(db, undefined, [TicketAdmission]).pipe(
          Layer.provide(Layer.succeed(TicketAdmission, other.admission)),
        ),
      ),
      Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
    );
  }, Effect.scoped);
  /** B adds a criterion to a ticket. */
  const change = (ticket: number, room: string, words: string) =>
    written("b", room, (own, origin) =>
      own.editCriterion(origin, { _tag: "add", ticket, expected: 1, words }),
    );
  /** A records a plan on a ticket nobody has changed, as another kalfa did that has a planner. */
  const planned = (ticket: number, room: string, made: typeof plan.Type) =>
    written("a", room, (own, origin) =>
      own.recordPlan(origin, { ticket, expected: 1, plan: made }),
    );
  return { people, open, saved, reserved, mail, damage, take, change, planned };
});

/** A line holds no line break, and any other printable text can stand between its quotes. */
const letters = [..."abc XYZ019 -_.,:;!?()[]{}<>|&$#@*+=~^%/'`\"\\ğşİıçöüéßЖ中語", "\u{1f375}"];
const words = Schema.Array(Schema.Literals(letters))
  .check(Schema.isMaxLength(12))
  .pipe((letters) => Arbitrary.schema(letters));
const joinedWords = Arbitrary.map(words, (list) => list.join(""));
const spoken = Arbitrary.filter(joinedWords, (said) => /\S/u.test(said));
export const drawn = Arbitrary.all({
  title: spoken,
  body: joinedWords,
  criteria: Arbitrary.array(spoken, { maxLength: 3 }),
});
export type Drawn = {
  readonly title: string;
  readonly body: string;
  readonly criteria: readonly string[];
};
const quoted = (said: string) => `"${said.replaceAll(/["\\]/gu, "\\$&")}"`;
/** The line that files a drawn ticket, as a person types it. */
export const filing = ({ title, body, criteria }: Drawn, more = "") =>
  `file_ticket --title ${quoted(title)} --body ${quoted(body)} --criteria ${quoted(JSON.stringify(criteria))}${more}`;
/** The brief a ticket must have after it was filed, by the contract alone. */
export const briefOf = ({ title, body, criteria }: Drawn, ticket: number, who: Who) => ({
  ticket,
  revision: 1,
  author: who === "agent" ? { _tag: "agent", id: AGENT, owner: "a" } : { _tag: "human", id: who },
  title,
  titleVersion: 1,
  body,
  bodyVersion: 1,
  criteria: criteria.map((words, at) => ({
    id: at + 1,
    words,
    version: 1,
    opening: 1,
    state: "open",
    evidence: [],
  })),
  status: "triage",
  assignmentVersion: 1,
  links: [],
});
export const ending = (name: string, data: Schema.Json) => [{ _tag: "ending", name, data }];
export const refused = [{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }];
