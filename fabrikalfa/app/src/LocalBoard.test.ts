// The laws of the local provider. All three real programs run in the process registry over one Ledger in memory, and the board has a SQLite
// database of its own, which each law reads without asking the provider. The arrows of `sync_tickets` can't run yet, so a law carries each
// event over itself, by the field names the arrows use.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { local } from "@kalfa/fabrika/tickets/providers/local";
import { Receipt, type Update, Why } from "@kalfa/fabrika/tickets/sync_log";
import { EntryId, Ledger } from "@kalfa/ledger";
import { type Database, fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { bindLocal, localBoard } from "./LocalBoard.ts";
import {
  type Bench,
  bench,
  cut,
  Later,
  type Life,
  type Local,
  Move,
  reopen,
  replacement,
  syncing,
  tick,
  unguarded,
  updateFor,
  writer,
} from "./TicketSync.test-support.ts";
import type { MayPublish } from "./TicketSync.ts";
import { project } from "./Tracker.test-support.ts";

type Update = typeof Update.Type;
type Why = typeof Why.Type;
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } };
const denied: Why = { _tag: "refused", reason: "denied" };
const unreachable: Why = { _tag: "refused", reason: "unavailable" };
const always: MayPublish = () => true;

const Row = Schema.Struct({
  provider: Schema.String,
  revision: Schema.Int,
  content: Schema.fromJsonString(Schema.Json),
});
const Ticket = Schema.Struct({
  ...Row.fields,
  number: Schema.Int,
  id: Schema.String,
  ticket: Schema.Int,
});
const Kept = Schema.Struct({
  ...Row.fields,
  update_id: Schema.String,
  receipt: Schema.fromJsonString(Receipt),
});
/** One board's file. It outlives every life of the project, and a law can take it away and bring it back. */
const boardFile = Effect.gen(function* () {
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (db) => Effect.sync(() => db.close()),
  );
  const store = fromNodeSqlite(db);
  const door = { shut: false };
  const guard = () => {
    if (door.shut) throw new Error("the board's file is gone");
  };
  const file: Database = {
    run: (...query) => (guard(), store.run(...query)),
    transaction: (body) => (guard(), store.transaction(body)),
  };
  yield* localBoard(store);
  return {
    file,
    door,
    store,
    /** The board as one life of the project opens it. */
    open: (over: Database = file) => localBoard(over),
    holds: Effect.sync(() => ({
      tickets: store
        .run("SELECT * FROM tickets ORDER BY ticket", [])
        .map((row) => Schema.decodeUnknownSync(Ticket)(row)),
      receipts: store
        .run("SELECT * FROM receipts", [])
        .map((row) => Schema.decodeUnknownSync(Kept)(row)),
    })),
  };
});
const empty = { tickets: [], receipts: [] };
const Synced = Schema.decodeUnknownSync(local.events.synced);
const Failed = Schema.decodeUnknownSync(local.events.failed);
const Pending = Schema.decodeUnknownSync(Schema.Struct({ update: local.input.fields.update }));

/** The three arrows of `sync_tickets` that end or begin at the provider. Each event goes over once, and `lose` drops one. */
const arrows = (b: Bench, names: Partial<Pick<Bench["names"], "updates" | "log">> = {}) => {
  const { updates, log } = { ...b.names, ...names };
  const seen = { updates: 0, board: 0 };
  return Effect.fnUntraced(function* (
    app: Life,
    lose: (update: Update, n: number) => boolean = () => false,
  ) {
    const pending = (yield* b.events("updates", updates)).slice(seen.updates);
    for (const { name, data } of pending) {
      const id = updates + "-" + ++seen.updates;
      if (name === "pending") yield* app.apply(Pending(data).update, id);
    }
    const answers = (yield* b.events("board")).slice(seen.board);
    for (const { name, data } of answers) {
      const n = seen.board++;
      const id = "board-" + n;
      if (name === "synced") {
        const { update, receipt } = Synced(data);
        if (!lose(update, n)) yield* app.confirm(update, receipt, id, log);
      } else if (name === "failed") {
        const { update, why } = Failed(data);
        if (!lose(update, n)) yield* app.fail(update, why, id, log);
      }
    }
    return pending.length + answers.length;
  });
};
/** Lets every event that is there now arrive, with the clock moving by some seconds only. */
const settle = Effect.fnUntraced(function* (app: Life, carry: ReturnType<typeof arrows>) {
  yield* tick;
  while (yield* carry(app)) yield* tick;
});
const failures = (b: Bench) =>
  Effect.map(b.events("board"), (all) =>
    all.flatMap(({ name, data }) => (name === "failed" ? [Failed(data)] : [])),
  );
const types = (b: Bench) => Effect.map(b.facts, (all) => all.map(({ _tag }) => _tag));

/** Where a life of the project ends, each time an update gets there for the first time. */
const points = {
  "before the board's commit": "before",
  "between the ticket and its receipt": "between",
  "after the board's commit": "commit",
  "after the saved answer": "answer",
  "before the event arrives": "event",
} as const;
// Plants: write without a transaction; write the receipt in a second transaction; put the newest content on the board; save no receipt.
for (const [where, point] of Object.entries(points))
  it.effect.prop(
    `L1 a stop ${where} leaves one board ticket for each create, and one receipt for each update that is confirmed once`,
    { moves: Schema.Array(Move).check(Schema.isMinLength(2), Schema.isMaxLength(5)) },
    ({ moves }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        const file = yield* boardFile;
        // What each update must put on the board, read from the ticket right after its change.
        const contents = new Map<string, unknown>();
        for (const move of moves) {
          const { id, ticket } = yield* b.change(move);
          contents.set(id, yield* b.api.brief(ticket));
        }
        /** The updates whose planned stop happened. */
        const stopped = new Set<string>();
        const stops = (id: string) => !stopped.has(id) && !!stopped.add(id);
        let dead = false;
        let applying = "";
        const die = () => {
          dead = true;
          throw new Error("stopped");
        };
        const writes = () => file.store.run("SELECT total_changes() AS n", [])[0]!["n"];
        const table = yield* file.open({
          run: (query, values) => {
            if (point === "between" && query.startsWith("INSERT INTO receipts") && stops(applying))
              die();
            return file.file.run(query, values);
          },
          transaction: (body) => {
            if (dead) die();
            const before = writes();
            const answer = file.file.transaction(body);
            if (point === "commit" && writes() !== before && stops(applying)) die();
            return answer;
          },
        });
        /** What a stop between the two writes left on the board, beside what was there before. */
        const left: (typeof empty | Effect.Success<typeof file.holds>)[][] = [];
        const board: Local["board"] = {
          apply: Effect.fnUntraced(function* (provider, update, ...rest) {
            if (point === "before" && stops(update.id)) return yield* Effect.never;
            applying = update.id;
            const before = yield* file.holds;
            return yield* table
              .apply(provider, update, ...rest)
              .pipe(
                Effect.tapError(() =>
                  Effect.map(file.holds, (after) =>
                    point === "between" ? left.push([after, before]) : 0,
                  ),
                ),
              );
          }),
        };
        const open = Effect.suspend(() => {
          dead = false;
          const wrap = point === "answer" ? { wrap: cut("board", "after") } : {};
          return b.open({ local: { board, mayPublish: always }, ...wrap });
        });
        const carry = arrows(b);
        let app = yield* open;
        let idle = 0;
        while ((yield* types(b)).filter((tag) => tag === "confirmed").length < b.owed.length) {
          expect(idle, "a change was never confirmed").toBeLessThan(4);
          yield* tick;
          for (const [after, before] of left) expect(after, "a stop left a part").toEqual(before);
          if (point === "answer") {
            const told = (yield* b.events("board")).map(({ data }) => Synced(data).update.id);
            for (const { _tag, update } of yield* b.facts)
              if (_tag === "answered" && !told.includes(String(update)))
                stopped.add(String(update));
          }
          if (yield* carry(app, ({ id }) => point === "event" && stops(id))) {
            idle = 0;
            continue;
          }
          // Nothing moves any more, so this life of the project is over. A lost event comes again after its wait.
          yield* app.close;
          app = yield* open;
          if (idle++) yield* TestClock.adjust("70 seconds");
        }
        expect([...stopped].toSorted(), "a planned stop never happened").toEqual(
          b.owed.map(({ id }) => id).toSorted(),
        );
        const { tickets, receipts } = yield* file.holds;
        const provider = app.board;
        const creates = b.owed.filter(({ kind }) => kind === "create");
        expect(tickets).toMatchObject(
          creates.map(({ id, ticket }) => {
            const newest = b.owed.findLast((each) => each.ticket === ticket)!;
            const { revision } = newest;
            return { provider, id, ticket, revision, content: contents.get(newest.id) };
          }),
        );
        const byUpdate = new Map(receipts.map((row) => [row.update_id, row]));
        expect(byUpdate.size).toBe(receipts.length);
        expect(byUpdate.size).toBe(b.owed.length);
        for (const { id, ticket, revision } of b.owed) {
          const { number, id: outside } = tickets.find((each) => each.ticket === ticket)!;
          const row = byUpdate.get(id)!;
          expect(row).toMatchObject({ provider, revision, content: contents.get(id) });
          const link = { provider, id: outside, address: "board/" + number };
          expect(row.receipt).toMatchObject({ update: id, revision, link });
          expect(yield* b.standing(id)).toMatchObject({ _tag: "confirmed", receipt: row.receipt });
        }
        const told = (yield* b.events("log")).map(({ name, data }) => ({ name, ...data }));
        const wanted = b.owed.map(({ ticket, revision }) => ({
          name: "confirmed",
          ticket,
          revision,
        }));
        const order = (all: readonly object[]) =>
          all.map((each) => JSON.stringify(each)).toSorted();
        expect(order(told)).toEqual(order(wanted));
      }).pipe(Effect.scoped),
    depth,
  );

/** One ticket whose oldest owed change is a create, or a later one of the drawn kind, just handed out and not yet applied. */
const offered = Effect.fnUntraced(function* (
  b: Bench,
  board: Local["board"],
  change: typeof Later.Type | null,
  mayPublish: MayPublish = always,
) {
  let owed = yield* b.file();
  const app = yield* b.open({ local: { board, mayPublish } });
  const carry = arrows(b);
  yield* tick;
  if (change) {
    yield* settle(app, carry);
    owed = yield* b.change({ ...change, at: 0 });
    yield* tick;
    yield* tick;
  }
  const update = Pending((yield* b.events("updates")).at(-1)!.data).update;
  expect(update.id).toBe(owed.id);
  return { app, carry, owed, update };
});

// Plants: skip the look at the offer; take an update that was not the offered one.
it.effect.prop(
  "L2 an update nobody offered, sent by hand, writes nothing on the board and is refused",
  { change: Schema.NullOr(Later) },
  ({ change }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const { app, carry, owed, update } = yield* offered(b, yield* file.open(), change);
      const before = yield* file.holds;
      const facts = yield* b.facts;
      const others: Update[] = [
        { ...update, id: update.id + "x" },
        { ...update, ticket: update.ticket + 1 },
        { ...update, revision: update.revision + 1 },
        update._tag === "create"
          ? { ...update, provider: replacement }
          : { ...update, link: { ...update.link, address: "another" } },
      ];
      if (update._tag === "criterion") others.push({ ...update, opening: update.opening + 1 });
      for (const other of others) yield* app.apply(other);
      yield* tick;
      expect(yield* failures(b)).toEqual(others.map((other) => ({ update: other, why: denied })));
      expect(yield* file.holds).toEqual(before);
      expect(yield* b.facts).toEqual(facts);
      // The offered one still goes through.
      yield* settle(app, carry);
      expect((yield* b.standing(owed.id))._tag).toBe("confirmed");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: skip the provider in the look at the offer.
it.effect(
  "L2 an update that went to another process under the provider's name writes nothing on the board",
  () =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const update = updateFor(yield* b.file(), replacement);
      const first = yield* b.open({ by: replacement });
      yield* tick;
      expect(yield* b.sent).toEqual([update]);
      yield* first.close;
      const board = yield* file.open();
      const app = yield* b.open({ local: { board, mayPublish: always } });
      const facts = yield* b.facts;
      yield* app.apply(update);
      yield* tick;
      expect(yield* failures(b)).toEqual([{ update, why: denied }]);
      expect(yield* file.holds).toEqual(empty);
      expect(yield* b.facts).toEqual(facts);
    }).pipe(Effect.scoped),
);

// Plants: put the project's ticket number in the address; leave the bench's `pending_updates` without a provider.
it.effect(
  "L1 scenario: the first ticket of this board is `board/1`, also when an earlier provider holds the project's first ticket",
  () =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const first = yield* b.open({ by: replacement });
      yield* b.file();
      yield* tick;
      const [update] = yield* b.sent;
      yield* b.apply(first, update!, replacement);
      yield* tick;
      yield* first.close;
      const app = yield* b.open({ local: { board: yield* file.open(), mayPublish: always } });
      const owed = yield* b.file();
      expect(owed.ticket).toBe(2);
      const carry = arrows(b);
      // The first pending event went to the earlier provider.
      yield* carry(app, () => true);
      yield* settle(app, carry);
      const link = { provider: app.board, id: owed.id, address: "board/1" };
      expect(yield* b.standing(owed.id)).toMatchObject({ _tag: "confirmed", receipt: { link } });
    }).pipe(Effect.scoped),
);

/** What can be wrong with the process itself, each with an offer that is right. */
const wrong = [
  "another step",
  "a replaced process",
  "a closing process",
  "a stopping process",
  "a process with a bad row",
] as const;
// Plants: leave out each check of the process, one at a time.
for (const what of wrong)
  it.effect(
    `L2 the host of ${what} gets nothing onto the board, though its update was offered`,
    () =>
      Effect.gen(function* () {
        const b = yield* bench();
        const file = yield* boardFile;
        const board = yield* file.open();
        const { app, update } = yield* offered(b, board, null);
        const process = app.board!;
        const name = b.names.board;
        const call = Effect.fnUntraced(
          function* (id: string) {
            const origin = {
              project,
              computer: b.computer,
              process,
              name,
              delivery: Program.DeliveryId.make("step"),
              writer,
            };
            const bound = yield* bindLocal(b.store.host.sync, board, origin, always);
            return yield* bound.call({ id: Program.DeliveryId.make(id), metadata: {}, update });
          },
          Effect.provideService(Ledger, b.store.ledger),
        );
        const stream = ProcessLedger.streamOf(name);
        const put = (type: string, more = {}) =>
          b.store.ledger.append(stream, EntryId.make(type), {
            type,
            body: { _tag: type, process: name, id: process, ...more },
          });
        if (what === "a replaced process") {
          yield* app.end(name);
          yield* app.start("board", name, "again");
        } else yield* app.close;
        if (what === "a closing process") yield* put("closing");
        if (what === "a stopping process") yield* put("stopping", { operation: "stop" });
        if (what === "a process with a bad row") yield* put("broken");
        const answer = yield* what === "another step" ? call("other") : call("step");
        const broken = what === "a process with a bad row";
        expect(answer).toEqual(broken ? { _tag: "unavailable" } : { _tag: "missed", why: denied });
        expect(yield* file.holds).toEqual(empty);
        expect(yield* types(b)).toEqual(["offered"]);
        if (what === "another step") expect(yield* call("step")).toMatchObject({ _tag: "applied" });
      }).pipe(Effect.scoped),
  );

// Plant: return the stored receipt anyway.
it.effect.prop(
  "L3 when the board holds other content under the same update id the answer is `different`, and the board stays as it is",
  {
    change: Schema.NullOr(Later),
    field: Schema.Literals(["title", "body", "status", "criteria", "assignee"]),
  },
  ({ change, field }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const board = yield* file.open();
      const { app, carry, owed, update } = yield* offered(b, board, change);
      const brief = yield* b.api.brief(owed.ticket);
      const other = {
        title: { title: brief.title + "!" },
        body: { body: brief.body + "!" },
        status: { status: brief.status === "done" ? "triage" : "done" },
        criteria: { criteria: brief.criteria.slice(1) },
        assignee: { assignee: { _tag: "human", id: "somebody else" } },
      } as const;
      yield* board.apply(app.board!, update, { ...brief, ...other[field] }, 1);
      const before = yield* file.holds;
      yield* settle(app, carry);
      expect(yield* failures(b)).toEqual([{ update, why: { _tag: "different" } }]);
      expect(yield* file.holds).toEqual(before);
      expect(yield* b.standing(owed.id)).toEqual({ _tag: "different", update });
      expect((yield* b.events("log")).at(-1)).toMatchObject({
        name: "outstanding",
        data: { ticket: owed.ticket, revision: owed.revision, why: { _tag: "different" } },
      });
    }).pipe(Effect.scoped),
  depth,
);

/** A right that is a saved row, as the project keeps it. Each new row turns it over. */
const right = (b: Bench) => {
  let n = 0;
  const asked: string[] = [];
  const mayPublish: MayPublish = (view, program) => {
    asked.push(program);
    return view.head("rights").revision % 2 === 0;
  };
  const turn = Effect.suspend(() =>
    b.store.ledger.append("rights", EntryId.make("turn-" + ++n), { type: "turn", body: {} }),
  );
  return { mayPublish, turn, asked };
};
// Plants: never ask; ask only the first time a process publishes; ask once for all tries of one step.
for (const moment of ["the first try", "a try again", "a new offer", "a run after a stop"] as const)
  it.effect.prop(
    `L4 while the right is gone at ${moment} nothing gets on the board, the update stays owed, and it is written once when the right is back`,
    { change: Schema.NullOr(Later) },
    ({ change }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        const file = yield* boardFile;
        const board = yield* file.open();
        const { mayPublish, turn, asked } = right(b);
        const { app: first, carry, owed, update } = yield* offered(b, board, change, mayPublish);
        let app = first;
        const before = yield* file.holds;
        if (moment === "the first try") yield* turn;
        else file.door.shut = true;
        yield* carry(app);
        yield* tick;
        if (moment !== "the first try") {
          expect(yield* failures(b)).toEqual([]);
          if (moment === "a new offer") {
            yield* TestClock.adjust("65 seconds");
            expect(yield* failures(b)).toEqual([{ update, why: unreachable }]);
          }
          if (moment === "a run after a stop") yield* app.close;
          yield* turn;
          file.door.shut = false;
          if (moment === "a run after a stop")
            app = yield* b.open({ local: { board, mayPublish } });
        }
        yield* TestClock.adjust("6 seconds");
        yield* settle(app, carry);
        yield* TestClock.adjust("5 minutes");
        yield* settle(app, carry);
        expect((yield* failures(b)).at(-1)).toEqual({ update, why: denied });
        expect(yield* file.holds).toEqual(before);
        expect(yield* b.standing(owed.id)).toMatchObject({ _tag: "failed", why: denied });
        yield* turn;
        yield* TestClock.adjust("10 minutes");
        yield* settle(app, carry);
        expect((yield* b.standing(owed.id))._tag).toBe("confirmed");
        const { receipts } = yield* file.holds;
        expect(receipts).toHaveLength(before.receipts.length + 1);
        expect(new Set(asked)).toEqual(new Set(["local"]));
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: ask for the right before the step's own saved answer.
it.effect(
  "L4 a step that saved its answer says the same when it runs again, though the right is gone by then",
  () =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const board = yield* file.open();
      const { mayPublish, turn } = right(b);
      const owed = yield* b.file();
      const local = { board, mayPublish };
      const app = yield* b.open({ local, wrap: cut("board", "after") });
      const carry = arrows(b);
      yield* tick;
      yield* carry(app);
      yield* tick;
      expect(yield* types(b)).toEqual(["offered", "answered"]);
      expect(yield* b.events("board")).toEqual([]);
      yield* app.close;
      yield* turn;
      yield* settle(yield* b.open({ local }), carry);
      expect((yield* b.events("board")).map(({ name }) => name)).toEqual(["synced"]);
      expect((yield* b.standing(owed.id))._tag).toBe("confirmed");
    }).pipe(Effect.scoped),
);

// Plants: let the provider ask whether the process that made the offer still runs; hold an update as soon as `different` is saved.
for (const already of ["nothing", "other content"] as const)
  it.effect(
    `L5 both sync programs end while an apply runs: \`local\` finishes, and new ones settle the update once (the board holds ${already})`,
    () =>
      Effect.gen(function* () {
        const b = yield* bench();
        const file = yield* boardFile;
        const inner = yield* file.open();
        const reached = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const board: Local["board"] = {
          apply: (...given) =>
            Deferred.succeed(reached, undefined).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.andThen(inner.apply(...given)),
            ),
        };
        const owed = yield* b.file();
        const app = yield* b.open({ local: { board, mayPublish: always } });
        const provider = app.board!;
        const update = updateFor(owed, provider);
        const brief = yield* b.api.brief();
        if (already === "other content")
          yield* inner.apply(provider, update, { ...brief, title: "Other" }, 1);
        yield* tick;
        yield* arrows(b)(app);
        yield* Deferred.await(reached);
        yield* app.end(b.names.updates);
        yield* app.end(b.names.log);
        yield* Deferred.succeed(gate, undefined);
        yield* tick;
        const tag = already === "nothing" ? "synced" : "failed";
        expect((yield* b.events("board")).map(({ name }) => name)).toEqual([tag]);
        expect(yield* types(b)).toEqual(["offered", "answered"]);
        const { receipts } = yield* file.holds;
        expect(receipts).toHaveLength(1);
        // That event went nowhere. A new start of the script brings new processes, which know nothing of it.
        const names = { updates: Process.Name.make("updates-2"), log: Process.Name.make("log-2") };
        yield* app.start("updates", names.updates);
        yield* app.start("log", names.log);
        const carry = arrows(b, names);
        const heard = (yield* b.events("board")).length;
        yield* tick;
        yield* carry(app, (_update, n) => n < heard);
        yield* settle(app, carry);
        expect(yield* file.holds).toMatchObject({ receipts });
        const told = yield* b.events("log", names.log);
        if (already === "nothing") {
          expect(told).toMatchObject([{ name: "confirmed", data: { ticket: 1, revision: 1 } }]);
          const { receipt } = receipts[0]!;
          expect(yield* b.standing(owed.id)).toMatchObject({ _tag: "confirmed", receipt });
          return;
        }
        const why = { _tag: "different" };
        expect(told).toMatchObject([{ name: "outstanding", data: { ticket: 1, why } }]);
        expect(yield* b.standing(owed.id)).toEqual({ _tag: "different", update });
        const offers = (yield* types(b)).filter((each) => each === "offered").length;
        yield* TestClock.adjust("3 hours");
        expect((yield* types(b)).filter((each) => each === "offered")).toHaveLength(offers);
      }).pipe(Effect.scoped),
  );

// Plant: say that a change was applied when the board has no such ticket.
it.effect.prop(
  "L3 a change of a ticket the board no longer has is refused as invalid, and writes nothing",
  { change: Later },
  ({ change }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const file = yield* boardFile;
      const { app, carry, owed, update } = yield* offered(b, yield* file.open(), change);
      file.store.run("DELETE FROM tickets", []);
      const before = yield* file.holds;
      yield* settle(app, carry);
      const why: Why = { _tag: "refused", reason: "invalid" };
      expect(yield* failures(b)).toEqual([{ update, why }]);
      expect(yield* file.holds).toEqual(before);
      expect(yield* b.standing(owed.id)).toMatchObject({ _tag: "failed", why });
    }).pipe(Effect.scoped),
  depth,
);

/** What can keep a step of `local` from an answer. */
const outages = ["the board's file", "a bad sync row", "the look at the right"] as const;
for (const what of outages)
  // Plants: take `entered` out of the program's own process; ask for ever; give up at once.
  it.effect(
    `L7 without ${what} a step asks for one minute and then says so, and a project that opens does not wait for it`,
    () =>
      Effect.gen(function* () {
        const { store, door } = yield* unguarded;
        const b = yield* bench(store);
        const file = yield* boardFile;
        const board = yield* file.open();
        let broken = false;
        const mayPublish = () => {
          if (broken) throw new Error("no rights");
          return true;
        };
        const local = { board, mayPublish };
        const { app, carry, update } = yield* offered(b, board, null, mayPublish);
        if (what === "a bad sync row") {
          door.open = true;
          const row = { type: "offered", body: { _tag: "offered" } };
          yield* store.ledger.append(syncing, EntryId.make("x"), row);
          door.open = false;
        } else if (what === "the board's file") file.door.shut = true;
        else broken = true;
        yield* carry(app);
        yield* tick;
        yield* app.close;
        const again = yield* reopen(b, { local });
        yield* TestClock.adjust("50 seconds");
        expect(yield* failures(b)).toEqual([]);
        yield* TestClock.adjust("20 seconds");
        expect(yield* failures(b)).toEqual([{ update, why: unreachable }]);
        expect(yield* file.holds).toEqual(empty);
        if (what === "a bad sync row") return;
        file.door.shut = false;
        broken = false;
        yield* TestClock.adjust("10 minutes");
        yield* settle(again, carry);
        expect((yield* b.standing(update.id))._tag).toBe("confirmed");
      }).pipe(Effect.scoped),
  );
