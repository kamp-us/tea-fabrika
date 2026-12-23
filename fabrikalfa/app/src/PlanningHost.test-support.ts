// The planner's host inside a real project host: the decided `plan` script typed by a person, over one real project file, with the tickets and
// the reservation in that same file. Only the agent is a stand-in. It asks to be paid as its owner's computer does, and nothing here costs
// money. No installed project guards its tickets yet (4206), so this file's host puts the guard on every write itself.
import { NoSession } from "@kalfa/agents";
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, Change, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  child,
  EntryId,
  EntryName,
  Ledger,
  LedgerMiddleware,
  RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Option, Result, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";

import { turnHosts } from "./AgentTurns.ts";
import { computer, database, mounted, place, project } from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { installPlanning, NoPlanner, type Planners } from "./Planning.ts";
import { nameScribe, publishedOn, questionOn } from "./Published.test-support.ts";
import { sources, target } from "./SessionFiles.test-support.ts";
import { tracker } from "./Tracker.ts";

/** The id that the tickets know a request by. */
const idOf = ({ issuer, local }: { issuer: string; local: EntryId }) =>
  Program.DeliveryId.make(child(EntryName.make(issuer), local));
const START = Process.Id.make("00000000-0000-4000-8000-0000000000aa");
type Said = Effect.Success<ReturnType<Planners["said"]>>;
type Pack = Effect.Success<ReturnType<typeof buildPacks>>;
type Mounted = Effect.Success<ReturnType<typeof mounted>>;
type Issued = Parameters<Planners["issue"]>;
/** Every row of one stream of the file. */
const rowsOf = (ledger: Ledger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));

/** The agent `scribe` joins the project in this file, for the person who asks, and may use the room. */
export const joined = Effect.fnUntraced(function* (
  path: string,
  caller: Mounted["caller"],
  device: NonNullable<Mounted["device"]>,
) {
  const senders = [caller] as const;
  const named = { id: AgentId.make("scribe"), name: AgentName.make("scribe") };
  const agent = Sender.cases.agent.make({ ...named, actsFor: caller.actsFor });
  yield* Effect.gen(function* () {
    const layer = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(path)));
    const ledger = yield* Ledger.pipe(Effect.provide(layer));
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    );
    yield* members.submit(
      yield* Signed.make(Change.Joined.make({ project, agent: named }), device),
    );
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed(senders)),
    );
    yield* ledger.append(
      Permissions.STREAM,
      EntryId.make("scribe"),
      stamp({
        type: "Write",
        body: { object: "room:public", relation: "agentUser", subject: "agent:scribe" },
        metadata: { tree: { project, sentAt: 1 } },
      }),
    );
  }).pipe(Effect.scoped);
  return agent;
});

/** The real host of `plan_work`, to be installed over the project's own tracker and code, and a scripted agent that ends each turn with `says`. */
export const planning = (
  pack: Pack,
  {
    tracker: host,
    caller,
    agent,
    says,
    opened,
  }: {
    readonly tracker: ReturnType<typeof tracker>;
    readonly caller: Mounted["caller"];
    readonly agent: Effect.Success<ReturnType<typeof joined>>;
    readonly says: string;
    /** The project that is open now. */
    readonly opened: () => Node.PayingHost;
  },
) => {
  /** What the agent's side was asked, and what it said at the end of each turn. */
  const issued = new Map<string, Issued>();
  const said = new Map<string, Said>();
  const planners: Planners = {
    find: ({ name }) =>
      name === agent.name
        ? Effect.succeed({ agent, origin: { start: START, caller: "signed" } })
        : new NoPlanner(),
    issue: (...asked) =>
      Effect.sync(() => {
        const reference = crypto.randomUUID();
        issued.set(reference, asked);
        return { reference };
      }),
    send: (_session, reference) =>
      Effect.gen(function* () {
        if (said.has(reference)) return;
        const turns = opened().turns(turnHosts(host, 20));
        const attempt = {
          reference,
          turn: "turn:" + reference,
          attempt: reference.replace(/^./u, (c) => (c === "0" ? "1" : "0")),
        };
        const decision = yield* turns.admit(caller, attempt);
        if (decision._tag !== "yes") return said.set(reference, { how: "refused" });
        yield* turns.record(caller, { _tag: "ended", ...attempt, reason: "end_turn" });
        const cost = { amount: 0.5, currency: "USD" };
        yield* turns.record(caller, { _tag: "cost", ...attempt, count: 0, cost });
        said.set(reference, { how: "ended", reason: "end_turn", whole: true, text: says });
      }).pipe(
        Effect.mapError((cause) => {
          throw cause;
        }),
      ),
    said: (reference) =>
      issued.has(reference) ? Effect.succeed(said.get(reference)) : new NoSession(),
  };
  const install = installPlanning(pack, {
    tracker: host,
    target,
    planners,
    inputs: () =>
      Effect.succeed({ settings: "s1", harness: "claude", model: "opus", effort: "high" }),
    role: () => Effect.succeed({ text: "You plan one ticket.", version: "role-1" }),
    settings: { bytes: 400, part: 60, choices: 5, files: 5, poll: Duration.seconds(1) },
    budget: 20,
  }).pipe(Effect.provide(Digest.layerWebCrypto));
  return { install, issued };
};

export const scene = Effect.fnUntraced(function* (path: string, pack: Pack, says: string) {
  const { caller, device } = yield* mounted(path, pack, true);
  if (!device) return yield* Effect.die("no device");
  const senders = [caller] as const;
  const agent = yield* joined(path, caller, device);
  const host = tracker();
  const source = yield* sources;
  yield* source.move(source.commits[0]);
  let reading: Tree["Service"];
  const readBy = Tree.pipe(
    Effect.provide(Tree.layer({ project, computer: place, senders })),
    Effect.map((built) => void (reading = built)),
  );
  // One tree for the prepared script and for the host, which holds the file alone while it is open.
  const tree = Tree.of({
    open: (path) => Effect.suspend(() => reading.open(path)),
    resume: (read) => Effect.suspend(() => reading.resume(read)),
    check: (...args) => Effect.suspend(() => reading.check(...args)),
  });
  let trusted: Node.PayingHost | undefined;
  const planner = planning(pack, { tracker: host, caller, agent, says, opened: () => trusted! });
  const { prepared, installed } = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(path));
    yield* readBy.pipe(Effect.provide(Sqlite.layer(db)));
    return {
      prepared: yield* Script.prepare(pack, "/packs/fabrika", "plan"),
      installed: yield* planner.install.pipe(
        Effect.provideService(BranchHosts, source.branches),
        Effect.provideService(Repository, source.git),
      ),
    };
  }).pipe(Effect.provideService(Tree, tree), Effect.scoped);

  const door = SendDoor.bound(project, place, senders);
  /** The project's Ledger with the guard that a real one gets from its installation. */
  const guard = (ledger: Ledger["Service"]) =>
    Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx, before) =>
          step(
            {
              ...tx,
              append: (stream, id, entry) => {
                const { body, type, metadata = {} } = entry;
                const answer = host.admission.admit(
                  { stream, id, body, type, metadata },
                  tx,
                  before,
                );
                if (Result.isFailure(answer)) throw new Error(answer.failure);
                return tx.append(stream, id, entry);
              },
            },
            before,
          ),
        ),
    });
  /** The saved request of a step of the script, bound as the app's ticket services bind it. */
  const origin = Effect.fnUntraced(function* (operation: string, id: Program.DeliveryId) {
    const { ledger } = trusted!;
    const delivery = yield* ProcessLedger.currentDelivery;
    const recipient = yield* ProcessLedger.Recipient;
    if (!delivery || !recipient) return yield* Effect.die("no delivery");
    const row = yield* ledger.transaction((tx) =>
      Option.getOrThrow(tx.get(InboxLedger.streamOf(delivery.name), EntryId.make(id))),
    );
    const { send, to, message } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
    const [, version] = [...prepared.versions].find(
      ([program]) => Program.binding(program).name === operation,
    )!;
    const scope = {
      project,
      computer: place,
      room: to.room,
      recipient,
      writer: ProgramVersion.make(version),
      sentAt: row.arrivedAt,
      request: { issuer: send.issuer, local: EntryId.make(send.local) },
    };
    const tickets = { ...scope, operation: operation.slice(operation.lastIndexOf("/") + 1) };
    return {
      bound: { ...scope, senders },
      id: idOf(scope.request),
      metadata: { identity: { _tag: "stamped", senders }, tickets },
      job: yield* trusted!.jobOf([operation, tickets.writer, id, message]),
      step: delivery.name,
    } as const;
  });
  const trackerOn = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    use.pipe(
      Effect.provideService(Ledger, guard(trusted!.ledger)),
      Effect.provideService(SendDoor, door),
      Effect.orDie,
    );
  const services = (opened: Node.PayingHost) =>
    Effect.map(installed.services({ ...opened, ledger: guard(opened.ledger) }), (services) =>
      services.pipe(
        Context.add(ReadTicket, {
          contract: read,
          call: ({ args, id: use }) =>
            trackerOn(
              Effect.gen(function* () {
                const { bound, ...given } = yield* origin(
                  "/packs/fabrika/tickets/read_ticket",
                  use,
                );
                const { reading } = yield* host.bind({ ...bound, _tag: "read_ticket", args });
                return yield* reading.call({ args, id: given.id, metadata: given.metadata });
              }),
            ),
        }),
        Context.add(Reserve, {
          contract: reserve,
          call: ({ args, brief, id: use }) =>
            trackerOn(
              Effect.gen(function* () {
                const { bound, id, metadata, job, step } = yield* origin(
                  "/packs/fabrika/work/reserve",
                  use,
                );
                const { ticket, revision } = brief;
                const { reserving } = yield* host.bind({
                  ...bound,
                  _tag: "reserve",
                  job: { id: job, step, project, ticket, revision },
                  args,
                  brief,
                });
                return yield* reserving.call({ args, brief, id, metadata });
              }),
            ),
        }),
      ),
    );
  const versions = new Map<Program.Any, string>(prepared.versions);
  const runner = yield* Node.openWith(
    { file: path, computer, programs: prepared.programs, versions, senders },
    (opened) => {
      trusted = opened;
      return Effect.andThen(
        readBy.pipe(Effect.provideService(Ledger, opened.ledger)),
        Effect.map(services(opened), Context.add(Tree, tree)),
      );
    },
  ).pipe(Effect.provideService(Tree, tree));
  const { ledger } = trusted!;

  // One ticket, filed by the same person in the room the plan is asked in.
  const request = { issuer: START, local: EntryId.make("file") };
  const scope = {
    project,
    computer: place,
    room: "public",
    recipient: START,
    writer: ProgramVersion.make("a".repeat(64)),
    sentAt: 1,
    request,
  };
  const args = { title: "Help link", body: "Nobody finds help.", criteria: ["Help opens a page."] };
  yield* trackerOn(
    Effect.gen(function* () {
      const { filing } = yield* host.bind({ ...scope, senders, _tag: "file_ticket", args });
      yield* filing.call({
        args,
        id: idOf(request),
        metadata: {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation: "file_ticket" },
        },
      });
    }),
  );
  const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
  const prompt = yield* live(
    runner
      .fabsh({
        packs: new Map([["fabrika", pack]]),
        script: () => Effect.succeed(prepared.declaration),
      })
      .prompt("/public"),
  );
  const type = (line: string, id: string, question?: string) =>
    live(
      prompt.submit({ source: line, ...(question && { question }) }, Program.DeliveryId.make(id)),
    );
  const asks = questionOn((line) => live(prompt.submit({ source: line, look: true })));
  yield* nameScribe(type, ledger);
  const rows = (stream: string) => rowsOf(ledger, stream);
  return {
    type,
    asks,
    published: publishedOn(ledger),
    rows,
    issued: planner.issued,
    caller,
  };
});
