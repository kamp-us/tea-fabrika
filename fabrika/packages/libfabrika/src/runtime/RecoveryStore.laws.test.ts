// Ticket 2753, fabrika/: a recovery store makes its tables once. L1 and L2 count the `CREATE`
// statements a counting `Sql` is sent, never wall time, on an in-memory node:sqlite database. A fresh
// store on the same rows is the oracle for every read the long-lived store answers.
//
// Ticket 2852: a save costs what changed. T2852 L1 to L5 walk saves made the way the supervisor makes
// them; a twin database where a fresh store makes every save is the oracle, and `vi.spyOn(JSON, ...)`
// counts the encodes and decodes around one save.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import * as Arr from "effect/Array";
import { vi } from "vitest";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql } from "../Sql.ts";
import { Receipt } from "./internal/recovery.ts";
import { recoveryStore, Storage } from "./RecoveryStore.ts";

/** The key of each Msg these laws write, made by a schema. */
const Tag = Schema.TaggedUnion({
  save: {},
});

const NAME = "writer:1";

const PROCESS = "process_0000000000e008000000000001";

const CAPACITY = 1024 ** 3;

/** A journal as the runner saves it: its own fields beside every receipt it holds. */
const Journal = Schema.Struct({
  name: Schema.String,
  n: Schema.Int,
  receipts: Schema.Array(Receipt),
});

const store = (sql: Sql) => recoveryStore(sql, { name: NAME, capacity: CAPACITY, schema: Journal });

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** One call on the store. A few letters only, so receipts and inputs are often found. */
const Call = Schema.Struct({
  move: Schema.Literals(["load", "save", "receipt", "input"]),
  letter: small(3),
  n: small(2),
  receipts: Schema.Array(small(3)).check(Schema.isMaxLength(3)),
});

type Call = typeof Call.Type;

/** Generator (a): 1 to 24 calls on one store. */
const Tape = Arbitrary.array(Arbitrary.schema(Call), { minLength: 1, maxLength: 24 });

const letter = (i: number) => `letter-${i}`;

const journal = (call: Call) => ({
  name: NAME,
  n: call.n,
  receipts: Arr.map(Arr.dedupe(call.receipts), (i) => ({
    letter: letter(i),
    input: { ...Tag.cases.save.make({}), value: call.n },
    errors: [],
    tries: 1,
    result: null,
    process: PROCESS,
  })),
});

/** What one call answers on `on`: the read's value, or nothing for a save. */
const answer = (on: ReturnType<typeof store>, call: Call) => {
  switch (call.move) {
    case "load":
      return on.load;
    case "save":
      return on.save(journal(call));
    case "receipt":
      return on.receipt(letter(call.letter));
    case "input":
      return on.input(letter(call.letter));
  }
};

const isCreate = (query: string) => /^\s*CREATE\b/i.test(query);

/** The store's Sql, counting every `CREATE` it is sent, and throwing the `throwAt`-th one (from 0) once. */
const counting = (sql: Sql, options: { readonly throwAt: number | null }) => {
  const count = { creates: 0, thrown: false };

  const wrapped: Sql = {
    exec: (query, ...params) => {
      if (isCreate(query)) {
        count.creates++;

        if (options.throwAt !== null && count.creates === options.throwAt + 1 && !count.thrown) {
          count.thrown = true;
          throw new Error("SQLITE_IOERR planted at one of the store's CREATE statements");
        }
      }

      return sql.exec(query, ...params);
    },
    transaction: (step) => sql.transaction(step),
    size: () => sql.size(),
  };

  return { sql: wrapped, count };
};

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

/** Runs `call` on the long-lived store, then on a fresh store over the same rows, and compares. */
const sameAsFresh = Effect.fnUntraced(function* (
  kept: ReturnType<typeof store>,
  raw: Sql,
  call: Call,
) {
  const mine = yield* Effect.exit(answer(kept, call));
  expect(Exit.isSuccess(mine), `${call.move} answers: ${String(mine)}`).toBe(true);

  if (call.move !== "save") {
    expect(mine).toEqual(yield* Effect.exit(answer(store(raw), call)));
  }
});

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) },
  timeout: 120_000,
};

it.effect.prop(
  "L1: a recovery store sends each of its CREATE statements once, on its first call, whatever the tape; every read answers as a fresh store's",
  { tape: Tape },
  ({ tape }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const { sql, count } = counting(raw, { throwAt: null });
      const kept = store(sql);

      for (const [i, call] of tape.entries()) {
        yield* sameAsFresh(kept, raw, call);
        expect(count.creates, `CREATE statements sent after call ${i + 1} (${call.move})`).toBe(3);
      }
    }),
  options,
);

it.effect.prop(
  "L2: a call whose CREATE throws fails with Storage; the next call sends the CREATE statements again and answers as a fresh store",
  // Generator (b): the tape, and which of the 3 CREATE statements throws, so the tables before it exist.
  { tape: Tape, throwAt: Arbitrary.schema(small(2)) },
  ({ tape, throwAt }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const { sql, count } = counting(raw, { throwAt });
      const kept = store(sql);
      const [first, ...rest] = tape;

      if (first === undefined) {
        return;
      }

      const failed = yield* Effect.flip(answer(kept, first));
      expect(failed.reason).toBeInstanceOf(Storage);
      expect(
        count.creates,
        "the failed call sent the CREATE statements up to the one that threw",
      ).toBe(throwAt + 1);

      // The next call goes first, before any fresh store makes the tables for it.
      for (const [i, call] of [first, ...rest].entries()) {
        yield* sameAsFresh(kept, raw, call);
        expect(
          count.creates,
          `CREATE statements sent after retry call ${i + 1} (${call.move})`,
        ).toBe(throwAt + 1 + 3);
      }
    }),
  options,
);

/** One save of a T2852 walk, made from the last the way the supervisor makes it. */
const Move = Schema.Struct({
  /** add a new receipt; change one to a new object with other content; copy one to a new equal object; change the head only. */
  move: Schema.Literals(["add", "change", "same", "head"]),
  letter: small(5),
  pick: small(1000),
  n: small(3),
  /** Generator (b): the new receipt object carries a key the schema drops. */
  extra: Schema.Boolean,
  /** Generator (c): a successor store over the same rows saves first, with this head. */
  other: Schema.NullOr(small(3)),
  /** Generator (e): this save's transaction is cut at its first write. */
  cut: Schema.Boolean,
});

type Move = typeof Move.Type;

/** Generator (a): 1 to 16 saves on one store. */
const Moves = Arbitrary.array(Arbitrary.schema(Move), { minLength: 1, maxLength: 16 });

/** Generator (d): an old single-row snapshot, its receipts inline, and whether the store loads it first. */
const Legacy = Schema.Struct({
  letters: Schema.Array(small(5)).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  load: Schema.Boolean,
});

/** The receipts the walk's supervisor holds, in order, and its own head field. */
type Held = { readonly n: number; readonly receipts: ReadonlyArray<Receipt> };

const failing = (i: number, value: number): Receipt => ({
  letter: letter(i),
  input: { ...Tag.cases.save.make({}), value },
  errors: [],
  tries: 1,
  result: null,
  process: PROCESS,
});

/** The same letter with other content: an accepted receipt drops its input, a failed one is tried again. */
const changed = (r: Receipt): Receipt =>
  r.input === null
    ? { ...r, input: { ...Tag.cases.save.make({}), value: r.tries }, tries: r.tries + 1 }
    : { ...r, input: null, digest: `digest-${r.letter}`, tries: 0, result: null };

/** The next value the supervisor holds: every changed receipt is a new object; the rest stay the same objects. */
const next = (held: Held, m: Move, extra: boolean): Held => {
  const made = (r: Receipt): Receipt =>
    extra && m.extra ? Object.assign({ note: "a key the schema drops" }, r) : r;
  const target =
    held.receipts.length === 0 || m.move === "add" ? null : choose(held.receipts, m.pick);

  if (m.move === "head") {
    return { n: held.n + 1 + m.n, receipts: held.receipts };
  }

  if (target === null) {
    const added = made(failing(m.letter, m.n));

    return {
      n: held.n,
      receipts: [...Arr.filter(held.receipts, (r) => r.letter !== added.letter), added],
    };
  }

  const replaced = made(m.move === "same" ? { ...target } : changed(target));

  return { n: held.n, receipts: Arr.map(held.receipts, (r) => (r === target ? replaced : r)) };
};

const journalOf = (held: Held) => ({ name: NAME, n: held.n, receipts: held.receipts });

const choose = <A>(items: ReadonlyArray<A>, pick: number): A => {
  const item = items[pick % items.length];

  if (item === undefined) {
    throw new Error("a move chose from an empty list");
  }

  return item;
};

/** Every recovery row, in one order, so two databases compare byte for byte. */
const everyRow = (sql: Sql) => ({
  recovery: sql.exec("SELECT name, value FROM process_recovery ORDER BY name"),
  receipts: sql.exec("SELECT name, letter, value FROM process_receipts ORDER BY name, letter"),
  generation: sql.exec("SELECT name, generation FROM process_recovery_generation ORDER BY name"),
});

const encodeJournal = Schema.encodeSync(Schema.fromJsonString(Journal));

/** Writes an old single-row snapshot by hand: its receipts inline, no receipt rows and no generation. */
const writeLegacy = (sql: Sql, letters: ReadonlyArray<number>) => {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS process_recovery (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  sql.exec(
    "INSERT INTO process_recovery (name,value) VALUES (?,?)",
    NAME,
    encodeJournal({
      name: NAME,
      n: 0,
      receipts: Arr.map(Arr.dedupe(letters), (i) => failing(i, 7)),
    }),
  );
};

/** The journal row's text, or null when there is none. */
const journalText = (sql: Sql) => {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS process_recovery (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  const [row] = sql.exec("SELECT value FROM process_recovery WHERE name=?", NAME);

  return row === undefined ? null : String(row.value);
};

/** The calls a spy saw while `effect` ran. */
const callsDuring = Effect.fnUntraced(function* <A, E>(
  spy: { readonly mock: { readonly calls: ReadonlyArray<unknown> } },
  effect: Effect.Effect<A, E>,
) {
  const before = spy.mock.calls.length;
  yield* effect;

  return spy.mock.calls.length - before;
});

const spyStringify = Effect.acquireRelease(
  Effect.sync(() => vi.spyOn(JSON, "stringify")),
  (spy) => Effect.sync(() => spy.mockRestore()),
);

const spyParse = Effect.acquireRelease(
  Effect.sync(() => vi.spyOn(JSON, "parse")),
  (spy) => Effect.sync(() => spy.mockRestore()),
);

/** A successor store over `sql` saves the walk's receipts under another head, as a new life would. */
const successor = (sql: Sql, held: Held, other: number) =>
  store(sql).save(journalOf({ ...held, n: held.n + 100 + other }));

/** The store's Sql, throwing at its first INSERT once armed, once. */
const cutting = (sql: Sql) => {
  const fault = { armed: false, hit: false };

  const wrapped: Sql = {
    exec: (query, ...params) => {
      if (fault.armed && /^\s*INSERT\b/i.test(query)) {
        fault.armed = false;
        fault.hit = true;
        throw new Error("SQLITE_FULL planted at the first write inside the save's transaction");
      }

      return sql.exec(query, ...params);
    },
    transaction: (step) => sql.transaction(step),
    size: () => sql.size(),
  };

  return { sql: wrapped, fault };
};

it.effect.prop(
  "T2852 L1: after every save, a long-lived store's rows and its load equal a twin's where a fresh store made each save, with successors saving between",
  { moves: Moves },
  ({ moves }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      const kept = store(raw);
      let held: Held = { n: 0, receipts: [] };

      for (const [i, m] of moves.entries()) {
        if (m.other !== null) {
          yield* successor(raw, held, m.other);
          yield* successor(twin, held, m.other);
        }

        held = next(held, m, true);
        yield* kept.save(journalOf(held));
        yield* store(twin).save(journalOf(held));
        expect(everyRow(raw), `rows after save ${i + 1} (${m.move})`).toEqual(everyRow(twin));
      }

      expect(yield* kept.load).toEqual(yield* store(twin).load);
    }),
  options,
);

it.effect.prop(
  "T2852 L2: a save makes as many JSON.stringify calls as a save with no receipts, plus one per receipt object this store has not saved before",
  { moves: Moves },
  ({ moves }) =>
    Effect.gen(function* () {
      const kept = store(nodeSql(yield* memory));
      const scratch = store(nodeSql(yield* memory));
      const stringify = yield* spyStringify;
      const saved = new WeakSet<Receipt>();
      let held: Held = { n: 0, receipts: [] };

      for (const [i, m] of moves.entries()) {
        held = next(held, m, true);
        const bare = yield* callsDuring(
          stringify,
          scratch.save(journalOf({ n: held.n, receipts: [] })),
        );
        const unseen = Arr.filter(held.receipts, (r) => !saved.has(r)).length;
        const calls = yield* callsDuring(stringify, kept.save(journalOf(held)));

        expect(
          calls,
          `JSON.stringify calls in save ${i + 1} (${m.move}), ${unseen} new receipt objects`,
        ).toBe(bare + unseen);

        for (const r of held.receipts) {
          saved.add(r);
        }
      }
    }),
  options,
);

it.effect.prop(
  "T2852 L3: a save parses the journal row only when the row is not the text this store last wrote or loaded, and then once",
  { moves: Moves, legacy: Arbitrary.schema(Schema.NullOr(Legacy)) },
  ({ moves, legacy }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);

      if (legacy !== null) {
        writeLegacy(raw, legacy.letters);
      }

      const kept = store(raw);
      const parse = yield* spyParse;
      let known: string | null = null;

      if (legacy?.load === true) {
        yield* kept.load;
        known = journalText(raw);
      }

      let held: Held = { n: 0, receipts: [] };

      for (const [i, m] of moves.entries()) {
        if (m.other !== null) {
          yield* successor(raw, held, m.other);
        }

        held = next(held, m, true);
        const row = journalText(raw);
        const parses = yield* callsDuring(parse, kept.save(journalOf(held)));

        expect(
          parses,
          `JSON.parse calls in save ${i + 1} (${m.move}, successor: ${m.other !== null})`,
        ).toBe(row === null || row === known ? 0 : 1);
        known = journalText(raw);
      }
    }),
  options,
);

it.effect.prop(
  "T2852 L4: an old snapshot's inline receipts are in every later load, whether or not the store loaded it before its first save",
  { moves: Moves, legacy: Arbitrary.schema(Legacy) },
  ({ moves, legacy }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      writeLegacy(raw, legacy.letters);
      writeLegacy(twin, legacy.letters);
      const kept = store(raw);

      if (legacy.load) {
        yield* kept.load;
      }

      let held: Held = { n: 0, receipts: [] };

      for (const [i, m] of moves.entries()) {
        held = next(held, m, false);
        yield* kept.save(journalOf(held));
        yield* store(twin).save(journalOf(held));
        const loaded = yield* store(raw).load;

        expect(loaded, `load after save ${i + 1} (${m.move})`).toEqual(yield* store(twin).load);
        expect(Arr.map(loaded?.receipts ?? [], (r) => r.letter)).toEqual(
          expect.arrayContaining(Arr.map(Arr.dedupe(legacy.letters), letter)),
        );
      }
    }),
  options,
);

it.effect.prop(
  "T2852 L5: after a save cut inside its transaction, the store's next saves write what a fresh store's write",
  { moves: Moves },
  ({ moves }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      const { sql, fault } = cutting(raw);
      const kept = store(sql);
      // A load makes the twin's tables, so a first save that is cut has rows to compare with.
      yield* store(twin).load;
      let held: Held = { n: 0, receipts: [] };

      for (const [i, m] of moves.entries()) {
        held = next(held, m, true);
        fault.armed = m.cut;
        fault.hit = false;
        const saved = yield* Effect.exit(kept.save(journalOf(held)));
        fault.armed = false;

        if (fault.hit) {
          expect(Exit.isFailure(saved), `save ${i + 1} was cut`).toBe(true);
        } else {
          expect(Exit.isSuccess(saved), `save ${i + 1} answers: ${String(saved)}`).toBe(true);
          yield* store(twin).save(journalOf(held));
        }

        expect(everyRow(raw), `rows after save ${i + 1} (${m.move}, cut: ${fault.hit})`).toEqual(
          everyRow(twin),
        );
      }

      expect(yield* kept.load).toEqual(yield* store(twin).load);
    }),
  options,
);
