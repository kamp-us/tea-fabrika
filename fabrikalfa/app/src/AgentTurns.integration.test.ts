// T1, T3 and W1 of ticket 4349: a job of the real `pickup` script reserves a filed ticket, and pays for turns through the project's own
// turns, as the app installs them, on a real file. No harness runs, and no installed program buys a turn yet: this law does what such a host will do.
import { createRequire } from "node:module";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import type { Reserve } from "@kalfa/fabrika/work/reserve";
import { AgentId, AgentName, Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { child, EntryId, EntryName, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { SendDoor, type TurnRefused } from "@kalfa/os";
import type { ListedHost } from "@kalfa/os/command";
import type { PayingHost } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Context,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  type Scope,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { agentTurns, turnFor } from "./AgentTurns.ts";
import { computer, database, key, place, project, read } from "./CI.test-support.ts";
import { programs } from "./Programs.ts";
import { texts, versionOf } from "./RoleBriefs.test-support.ts";
import { livesOn } from "./Runner.test-support.ts";
import { history } from "./TicketHistory.ts";
import type * as Start from "./TicketStart.test-support.ts";
import type { tracker } from "./Tracker.ts";

const load = createRequire(import.meta.url);
const { scene }: typeof Start = load("./TicketStart.test-support.ts");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

const FILE = "/packs/fabrika/tickets/file_ticket";
const PICKUP = "/packs/fabrika/work/pickup";
const line = 'file_ticket --title "Help link" --body "Link to support" --criteria "[]" as filing';
const BUDGET = 7;

type Tickets = ReturnType<typeof tracker>;
type Asked = Parameters<Reserve["Service"]["call"]>[0];
type Turns = ListedHost["turns"];

/** The project's host with its turns ready made by the app's own `turns`, as each host in its list gets it. */
const listed = Effect.fnUntraced(function* (host: PayingHost, settings: string) {
  const { turns } = programs;
  if (!turns) return yield* Effect.die("the app says nothing of its turns");
  const answers = host.turns(
    yield* turns({
      project,
      computer: computer.place,
      repository: "sample/one" as never,
      settings,
      git: join(settings, "repository.git"),
    }).pipe(Effect.orDie),
  );
  const { own } = answers;
  if (!own) return yield* Effect.die("the project was not opened with one key");
  return { ...host, turns: { ...answers, own } } satisfies ListedHost;
});

/** What a host that buys does first, inside the step that asks: it takes the work for the job and keeps the step's saved request. */
const take = Effect.fnUntraced(function* (
  host: ListedHost,
  tickets: Tickets,
  { args, brief, id }: Asked,
) {
  const asking = yield* ProcessLedger.currentDelivery;
  if (!asking) return yield* Effect.die("nobody asks");
  const { row, held } = yield* host.ledger.transaction((tx) => ({
    row: Option.getOrThrow(tx.get(InboxLedger.streamOf(asking.name), EntryId.make(id))),
    held: Result.getOrThrow(ProcessLedger.registration(tx, asking.name)).holder,
  }));
  if (!held?.version) return yield* Effect.die("no step");
  const { send, to, message } = yield* Schema.decodeUnknownEffect(ProcessLedger.Addressed)(
    row.body,
  );
  const request: Parameters<Turns["ask"]>[0] = [held.program, held.version, id, message];
  const { recipient, senders } = yield* host.bind(...request);
  const scope = {
    project,
    computer: place,
    room: to.room,
    recipient,
    writer: ProgramVersion.make(held.version),
    sentAt: row.arrivedAt,
    request: { issuer: send.issuer, local: EntryId.make(send.local) },
  };
  const live = Context.make(Ledger, host.ledger).pipe(
    Context.add(SendDoor, SendDoor.bound(project, place, senders)),
  );
  const { ticket, revision } = brief;
  const job = { id: send.issuer, step: asking.name, project, ticket, revision };
  const { reserving } = yield* tickets
    .bind({ ...scope, senders, _tag: "reserve", job, args, brief })
    .pipe(Effect.provideContext(live));
  const answer = yield* reserving.call({
    args,
    brief,
    id: Program.DeliveryId.make(child(EntryName.make(send.issuer), scope.request.local)),
    metadata: {
      identity: { _tag: "stamped", senders },
      tickets: { ...scope, operation: "reserve" },
    },
  });
  expect(answer).toEqual({ _tag: "held", brief });
  const slot = Option.getOrThrow(
    yield* host.ledger
      .transaction((tx) => tickets.current(tx, { project, ticket, work: args.work }))
      .pipe(Effect.flatMap(Effect.fromResult)),
  );
  /** Later requests of the same step, with ids of their own. */
  const again = () => ({
    ...scope,
    senders,
    request: { ...scope.request, local: EntryId.make(crypto.randomUUID()) },
  });
  const inStep = yield* Effect.context<never>();
  const today = host.ledger
    .transaction((tx) => history(tx, { project, computer: place }))
    .pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.map((state) => state.tickets.get(ticket)!.brief),
    );
  const moves = {
    /** Somebody adds a line to the ticket. */
    reword: Effect.gen(function* () {
      const { revision: expected } = yield* today;
      const edit = { _tag: "add", ticket, expected, words: "One more" } as const;
      const answer = yield* tickets.editCriterion(again(), edit);
      expect(answer).toMatchObject({ revision: expected + 1 });
    }).pipe(Effect.provideContext(live)),
    /** Somebody gives the ticket to the project's first member, or on to the second one. */
    assign: Effect.gen(function* () {
      const { assignee: before, assignmentVersion, revision } = yield* today;
      const id = before?.id === "member" ? "friend" : "member";
      const assignee = { _tag: "human", id } as const;
      const expected = { assignmentVersion, ...(before ? { assignee: before } : {}) };
      const change = { _tag: "assign", ticket, expected, assignee } as const;
      const { senders: chain, ...origin } = again();
      const { assigning } = yield* tickets.bind({
        ...origin,
        senders: chain,
        _tag: "assign_ticket",
        change,
      });
      const answer = yield* assigning
        .call({
          change,
          id: Program.DeliveryId.make(
            child(EntryName.make(origin.request.issuer), origin.request.local),
          ),
          metadata: {
            identity: { _tag: "stamped", senders: chain },
            tickets: { ...origin, operation: "assign_ticket" },
          },
        })
        .pipe(Effect.provideContext(inStep));
      expect(answer).toMatchObject({ _tag: "assigned" });
      expect((yield* today).revision).toBe(revision + 1);
    }).pipe(Effect.provideContext(live)),
    /** The job is over, so its work is free. Its step does not know that yet. */
    release: livesOn(host.ledger, senders).kill({
      name: slot.name,
      id: slot.holder,
      owner: send.issuer,
    }),
  };
  return {
    request,
    recipient,
    moves,
    /** What the step asks to be paid for: the work it holds and the words it accepted. */
    turn: turnFor(brief, { work: args.work, version: slot.version }, versionOf(texts.builder)),
  };
});
type Taken = Effect.Success<ReturnType<typeof take>>;

const ids = () => {
  const reference = crypto.randomUUID();
  return { reference, turn: "turn:" + reference, attempt: crypto.randomUUID() };
};
/** The step saves its request for one turn of this agent. */
const buy = Effect.fnUntraced(function* (
  host: ListedHost,
  { request, recipient, turn }: Taken,
  agent: typeof Sender.cases.agent.Type,
) {
  const mine = ids();
  yield* host.turns
    .ask(request, { reference: mine.reference, agent, ...turn })
    .pipe(Effect.provideService(ProcessLedger.Recipient, recipient));
  return mine;
});
const answersOf = (host: ListedHost) => agentTurns(host, (cause: TurnRefused) => cause);

/** A project with a second member. Each of the two has an agent that was summoned here, so without a key of its own. */
const world = Effect.fnUntraced(function* () {
  const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(join(folder, ".kalfa"));
  yield* fs.writeFileString(join(folder, ".kalfa/kalfa.toml"), `[turns]\nbudget = ${BUDGET}\n`);
  const file = join(folder, "project.db");
  const taken = yield* Queue.unbounded<Taken>();
  let host: ListedHost | undefined;
  /** The job keeps its work while its step waits here. A project that opens again first runs that step again. */
  let hold: Effect.Effect<unknown> = Effect.never;
  /** What a law does in the middle of the next opening. */
  let during: (host: ListedHost) => Effect.Effect<void> = () => Effect.void;
  const f = yield* scene(file, pack, undefined, (opened, tickets) =>
    Effect.gen(function* () {
      const given = yield* listed(opened, folder);
      host = given;
      yield* during(given);
      return (asked: Asked) =>
        take(given, tickets, asked).pipe(
          Effect.flatMap((one) => Queue.offer(taken, one)),
          Effect.orDie,
          Effect.andThen(Effect.suspend(() => hold)),
          Effect.as({ _tag: "held", brief: asked.brief } as const),
        );
    }).pipe(Effect.orDie),
  );
  const { device } = f;
  if (!device) return yield* Effect.die("no device");
  const friend = HumanId.make("friend");
  const agentOf = (actsFor: HumanId) =>
    Sender.cases.agent.make({
      id: AgentId.make("of-" + actsFor),
      name: AgentName.make("of-" + actsFor),
      actsFor,
    });
  const agents = { first: agentOf(f.caller.actsFor), second: agentOf(friend) };
  yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)))),
    );
    const [other, sheet, invite] = [yield* key("d2"), yield* key("s2"), yield* key("i")];
    const submit = (change: Change.Change, signer = device) =>
      Effect.flatMap(Signed.make(change, signer), (signed) => members.submit(signed));
    const brings = { _tag: "newHuman" } as const;
    yield* submit(Change.Invited.make({ project, human: friend, invite: invite.key, brings }));
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: sheet.key }, other, invite),
    );
    yield* submit(
      Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
    );
    for (const [{ id, name }, signer] of [
      [agents.first, device],
      [agents.second, other],
    ] as const)
      yield* submit(Change.Joined.make({ project, agent: { id, name } }), signer);
  }).pipe(Effect.scoped);
  /** One life of the project. A job that is taken back asks for its work again, and gets the same. */
  const life = Effect.gen(function* () {
    const opened = yield* f.open;
    return { ...opened, host: host! };
  });
  const step = Queue.take(taken).pipe(Effect.timeout("20 seconds"));
  const start = Effect.fnUntraced(function* (at: Effect.Success<typeof life>) {
    const filing = yield* at.type(FILE, line, "one");
    expect((yield* at.look(FILE, filing.target)).events).toHaveLength(1);
    yield* at.type(PICKUP, "pickup --ticket 1 as job", "two");
    return yield* step;
  });
  return {
    ...agents,
    friend,
    life,
    start,
    letGo: () => void (hold = Effect.void),
    during: (act: typeof during) => void (during = act),
  };
});
const lab = <A, E>(
  law: (w: Effect.Success<ReturnType<typeof world>>) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.flatMap(world(), law).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
    TestClock.withLive,
  );
const depth = {
  arbitrary: { runs: runsFor({ fast: 3, full: 6 }), maxShrinks: 3 },
  timeout: 180_000,
};

// Plants: read the facts of another project's tickets; answer for the newest words alone; count any revision as new words.
it.effect.prop(
  "T1 a turn is for the reserved ticket and the words its job accepted, whatever happens to the ticket in between",
  {
    moves: Arbitrary.schema(
      Schema.Array(Schema.Literals(["assign", "reword", "release"])).check(Schema.isMaxLength(2)),
    ),
  },
  ({ moves }) =>
    lab((w) =>
      Effect.gen(function* () {
        const { host, ...at } = yield* w.life;
        const job = yield* w.start({ host, ...at });
        const { admit, record } = answersOf(host);
        const now = Effect.gen(function* () {
          const mine = yield* buy(host, job, w.first);
          const answer = yield* admit(mine);
          // It never ran, so the next one does not wait for it.
          if (answer._tag === "yes") yield* record({ _tag: "refused", ...mine });
          return answer;
        });
        expect(yield* now).toEqual({ _tag: "yes" });
        const done = new Set<string>();
        // Every run hears each of the three answers, unless its job ended early.
        for (const move of ["assign", "assign", ...moves, "reword", "release"] as const) {
          yield* job.moves[move];
          done.add(move);
          expect(yield* now).toEqual(
            done.has("release")
              ? { _tag: "no", why: "lost" }
              : done.has("reword")
                ? { _tag: "no", why: "changed" }
                : { _tag: "yes" },
          );
        }
      }),
    ),
  depth,
);

const Row = Schema.Struct({ payer: Schema.String, person: Schema.String });
// Plants: pass the first member as the payer; let the project's computer ask for its own member's agents alone; leave the budget at its default.
it.effect(
  "T3 a turn of a second member's agent, summoned here, is paid by that member, out of the job's one budget",
  () =>
    lab((w) =>
      Effect.gen(function* () {
        const { host, ...at } = yield* w.life;
        const job = yield* w.start({ host, ...at });
        const { admit, record } = answersOf(host);
        const theirs = yield* buy(host, job, w.second);
        expect(yield* admit(theirs)).toEqual({ _tag: "yes" });
        yield* record({ _tag: "ended", ...theirs, reason: "end_turn" });
        const cost = { amount: BUDGET, currency: "USD" };
        yield* record({ _tag: "cost", ...theirs, count: 0, cost });
        const rows = (yield* read(host.ledger, "os/turns")).filter(
          ({ id }) => id === theirs.reference,
        );
        expect(rows.map(({ body }) => Schema.decodeUnknownSync(Row)(body))).toEqual([
          { payer: w.friend, person: "member" },
        ]);
        const next = yield* buy(host, job, w.first);
        expect(yield* admit(next)).toMatchObject({
          _tag: "wait",
          why: "spent",
          line: expect.stringMatching(`^\\$${BUDGET} of \\$${BUDGET} is spent\\.`),
        });
      }),
    ),
  180_000,
);

// Plants: answer at once; leave out the end when the project does not open.
it.effect(
  "W1 a project that starts again answers a worker once it is open, and not at all when it does not open",
  () =>
    lab((w) =>
      Effect.gen(function* () {
        const mine = yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* w.life;
            const mine = yield* buy(at.host, yield* w.start(at), w.first);
            expect(yield* answersOf(at.host).admit(mine)).toEqual({ _tag: "yes" });
            return mine;
          }),
        );
        // The worker never heard that yes, and asks again.
        w.letGo();
        const test = yield* Effect.scope;
        /** Opens the project with a worker that asks while its hosts are made. */
        const ask = Effect.fnUntraced(function* (opens: boolean) {
          let waiting: Fiber.Fiber<unknown, unknown> | undefined;
          let early: unknown;
          w.during((host) =>
            Effect.gen(function* () {
              const { admit } = answersOf(host);
              waiting = yield* admit(mine).pipe(Effect.forkIn(test));
              yield* Effect.sleep("50 millis");
              early = waiting.pollUnsafe();
              if (!opens) return yield* Effect.die("a host is broken");
            }),
          );
          const life = yield* w.life.pipe(
            Effect.andThen(Effect.suspend(() => Fiber.await(waiting!))),
            Effect.scoped,
            Effect.exit,
          );
          expect([Exit.isSuccess(life), early]).toEqual([opens, undefined]);
          return yield* Fiber.await(waiting!).pipe(Effect.timeout("10 seconds"));
        });
        expect(yield* ask(false)).toMatchObject({
          _tag: "Failure",
          cause: { reasons: [{ _tag: "Interrupt" }] },
        });
        expect(yield* ask(true)).toEqual(Exit.succeed({ _tag: "yes" }));
      }),
    ),
  180_000,
);
