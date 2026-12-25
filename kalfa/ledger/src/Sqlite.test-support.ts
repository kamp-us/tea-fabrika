// What the SQLite ledger's laws share (ticket 2087): the two drivers and how a law opens one, the subjects the shared suites run on, the port wrappers a law
// watches or breaks the database with, the charging admissions, and the generators of the plan's classes (a) to (g). Each law applies, to each drawn value,
// one value made for every class it names, so every class is reached in every run.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import BetterSqlite3 from "better-sqlite3";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";

import { EntryId } from "./EntryId.ts";
import type { StorageFailed } from "./Errors.ts";
import {
  between,
  NAME_CHARS,
  secretTexture,
  type Service,
  take,
  textBetween,
} from "./Ledger.test-support.ts";
import { Ledger } from "./Ledger.ts";
import type { LedgerAdmission } from "./LedgerAdmission.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as LedgerTest from "./LedgerTest.test-support.ts";
import { defaults } from "./Settings.ts";
import * as SqliteLedger from "./SqliteLedger.ts";

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

// ---- the drivers

/** The two drivers the SQLite ledger has an adapter for. */
export const DRIVERS = ["node:sqlite", "better-sqlite3"] as const;

export type Driver = (typeof DRIVERS)[number];

/** One of the drivers, drawn. */
export const driverTexture: Arbitrary.Arbitrary<Driver> = pick(DRIVERS);

/** One open database: the port the ledger is handed, and how the law closes it. A law reads the table through the same port, healthy. */
interface Opened {
  readonly port: SqliteLedger.Database;
  readonly close: () => void;
}

const openNow = (driver: Driver, path: string): Opened => {
  if (driver === "node:sqlite") {
    const db = new DatabaseSync(path);

    return { port: SqliteLedger.fromNodeSqlite(db), close: () => db.close() };
  }

  const db = new BetterSqlite3(path);

  return { port: SqliteLedger.fromBetterSqlite3(db), close: () => db.close() };
};

/** A database of `driver` at `path`, open for the scope, closed after: `:memory:` is a new, empty one each time. */
export const opened = (driver: Driver, path = ":memory:") =>
  Effect.acquireRelease(
    Effect.sync(() => openNow(driver, path)),
    (db) => Effect.sync(() => db.close()),
  );

/** A temporary folder for the scope, removed after with everything in it. */
export const folder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "kalfa-ledger-"))),
  (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
);

/** The SQLite ledger on a new in-memory database of `driver`, as the shared suites reach it. */
export const subject = (driver: Driver): LedgerTest.Subject<StorageFailed> => ({
  ledger: (settings) =>
    Layer.unwrap(Effect.map(opened(driver), (db) => SqliteLedger.layer(db.port, settings))),
});

/** The same under `wrap()`, as the memory ledger runs `suite`, `transactions` and `spans` (M2). */
const wrappedSubject = (driver: Driver): LedgerTest.Subject<StorageFailed> => ({
  ledger: (settings) =>
    LedgerMiddleware.wrap().pipe(Layer.provide(subject(driver).ledger(settings))),
});

/** The same with the admissions the admission laws hand it. */
const admissionSubject = (driver: Driver): LedgerTest.AdmissionSubject<StorageFailed> => ({
  ledger: (settings, admissions) =>
    Layer.unwrap(
      Effect.map(opened(driver), (db) => SqliteLedger.layer(db.port, settings, admissions)),
    ),
});

/**
 * Every suite of `/test` on the SQLite ledger of one driver, a new in-memory database for each run, and `suite`, `transactions` and `spans` again under `wrap()`,
 * as the memory ledger runs them: Q1 for node:sqlite, Q2 for better-sqlite3. A suite runs 5 cases on a pull request and 100 on main's scheduled run, `follows` 3 and 50.
 */
export const everySuite = (driver: Driver): void => {
  const options = { runs: { fast: 5, full: 100 }, timeout: 60_000 };
  const sqlite = subject(driver);
  const wrapped = wrappedSubject(driver);
  const admitted = admissionSubject(driver);

  LedgerTest.suite(driver, sqlite, options);
  LedgerTest.transactions(driver, sqlite, options);
  LedgerTest.spans(driver, sqlite, options);
  LedgerTest.waits(driver, sqlite, options);
  LedgerTest.follows(driver, sqlite, { runs: { fast: 3, full: 50 }, timeout: 60_000 });
  LedgerTest.streams(driver, sqlite, options);
  LedgerTest.stamps(driver, sqlite, options);
  LedgerTest.admissions(driver, admitted, options);
  LedgerTest.admissionSpans(driver, admitted, options);

  LedgerTest.suite(`${driver} under wrap()`, wrapped, options);
  LedgerTest.transactions(`${driver} under wrap()`, wrapped, options);
  LedgerTest.spans(`${driver} under wrap()`, wrapped, options);
};

// ---- the table, read raw

/** One row of the table as SQLite holds it. */
const RawRow = Schema.Struct({
  position: Schema.Unknown,
  stream: Schema.Unknown,
  revision: Schema.Unknown,
  id: Schema.Unknown,
  arrived_at: Schema.Unknown,
  type: Schema.Unknown,
  body: Schema.Unknown,
  metadata: Schema.Unknown,
});

const readRaw = Schema.decodeUnknownSync(Schema.Array(RawRow));

/** Every row of the ledger's table, in the log's order, read through a healthy port: what a database holds whatever the ledger says. */
export const rowsIn = (port: SqliteLedger.Database) =>
  readRaw(
    port.run(
      "SELECT position, stream, revision, id, arrived_at, type, body, metadata FROM ledger_entries ORDER BY position",
      [],
    ),
  );

// ---- the port wrappers

/** Where a fault is put: the `n`-th `run` after it is armed, the `transaction` before its body, or the `transaction` after its body, at its commit. */
type FaultPoint =
  | { readonly at: "run"; readonly n: number }
  | { readonly at: "begin" }
  | { readonly at: "commit" };

/** A port over a real database that counts its calls and throws once, where it is armed. */
interface Faulty {
  readonly port: SqliteLedger.Database;
  /** The `run` and `transaction` calls since the last arming or reset. */
  readonly counted: () => { readonly runs: number; readonly transactions: number };
  readonly reset: () => void;
  /** Throws `thrown` once, at `point`, counted from now. */
  readonly arm: (point: FaultPoint, thrown: unknown) => void;
  /** Whether the armed fault was thrown. */
  readonly fired: () => boolean;
}

export const faulty = (inner: SqliteLedger.Database): Faulty => {
  let runs = 0;
  let transactions = 0;
  let armed: { readonly point: FaultPoint; readonly thrown: unknown } | undefined = undefined;
  let fired = false;

  /** Throws the armed fault if it is armed at a point `here` accepts. */
  const fireAt = (here: (point: FaultPoint) => boolean) => {
    if (armed !== undefined && here(armed.point)) {
      const { thrown } = armed;

      armed = undefined;
      fired = true;

      throw thrown;
    }
  };

  return {
    port: {
      run: (query, params) => {
        runs += 1;
        fireAt((point) => point.at === "run" && point.n === runs);

        return inner.run(query, params);
      },
      transaction: (body) => {
        transactions += 1;
        fireAt((point) => point.at === "begin");

        return inner.transaction(() => {
          const answer = body();

          fireAt((point) => point.at === "commit");

          return answer;
        });
      },
    },
    counted: () => ({ runs, transactions }),
    reset: () => {
      runs = 0;
      transactions = 0;
    },
    arm: (point, thrown) => {
      runs = 0;
      transactions = 0;
      fired = false;
      armed = { point, thrown };
    },
    fired: () => fired,
  };
};

/** Every fault point of an operation that made `runs` runs and `transactions` transactions on a clean run. */
export const faultPoints = (counted: {
  readonly runs: number;
  readonly transactions: number;
}): ReadonlyArray<FaultPoint> => [
  ...Arr.range(1, counted.runs).map((n) => ({ at: "run" as const, n })),
  ...(counted.transactions > 0 ? [{ at: "begin" as const }, { at: "commit" as const }] : []),
];

/** What a recording port saw: a `transaction` call, or a `run` made inside one or outside. */
type Seen = "transaction" | "run inside" | "run outside";

/** A port that records each `transaction` call and each `run`, inside a transaction or outside. */
export const recorded = (inner: SqliteLedger.Database) => {
  const seen: Array<Seen> = [];
  let depth = 0;

  const port: SqliteLedger.Database = {
    run: (query, params) => {
      seen.push(depth > 0 ? "run inside" : "run outside");

      return inner.run(query, params);
    },
    transaction: (body) => {
      seen.push("transaction");

      return inner.transaction(() => {
        depth += 1;

        try {
          return body();
        } finally {
          depth -= 1;
        }
      });
    },
  };

  return { port, seen };
};

/** How a port wrapper bends one row as it is read: a whole number as a `bigint`, or the body as bytes. */
const TWISTS = ["bigint", "bytes"] as const;

type Twist = (typeof TWISTS)[number];

/** A port that hands back the row with this id bent, as a driver set to other modes would: no row the table holds is changed. */
export const twisted = (
  inner: SqliteLedger.Database,
  id: string,
  twist: Twist,
): SqliteLedger.Database => ({
  run: (query, params) =>
    inner
      .run(query, params)
      .map((row) =>
        row["id"] !== id
          ? row
          : twist === "bigint"
            ? { ...row, revision: BigInt(String(row["revision"])) }
            : { ...row, body: new TextEncoder().encode(String(row["body"])) },
      ),
  transaction: (body) => inner.transaction(body),
});

// ---- the charging admissions

/** The type of a charge. */
const CHARGE = "Charged";

/** The stream a charging admission charges into: one per admission of a list. */
const quotaOf = (place: number): string => `quota/${place}`;

/** The streams no charging admission charges for: a name that starts with this. */
const FREE = "free/";

/** An admission that charges every entry it admits, but one in a free stream, into its own quota stream, under the next revision's id, and lets it in. */
const charging = (place: number): LedgerAdmission => ({
  admit: (entry, tx) => {
    if (entry.stream.startsWith(FREE)) {
      return Result.void;
    }

    const next = tx.head(quotaOf(place)).revision + 1;

    const charged = tx.append(quotaOf(place), EntryId.make(`charge-${next}`), {
      type: CHARGE,
      body: { stream: entry.stream, id: entry.id },
    });

    return Result.isFailure(charged)
      ? Result.fail(`the charge was refused: ${charged.failure._tag}`)
      : Result.void;
  },
});

class ChargeOne extends Context.Service<ChargeOne, LedgerAdmission>()(
  "@kalfa/ledger/test/ChargeOne",
) {}

class ChargeTwo extends Context.Service<ChargeTwo, LedgerAdmission>()(
  "@kalfa/ledger/test/ChargeTwo",
) {}

class ChargeThree extends Context.Service<ChargeThree, LedgerAdmission>()(
  "@kalfa/ledger/test/ChargeThree",
) {}

/** The three charging tags, in their order, and one layer that gives them all. */
export const CHARGES = [ChargeOne, ChargeTwo, ChargeThree] as const;

export const chargesLayer: Layer.Layer<ChargeOne | ChargeTwo | ChargeThree> = Layer.mergeAll(
  Layer.succeed(ChargeOne, ChargeOne.of(charging(1))),
  Layer.succeed(ChargeTwo, ChargeTwo.of(charging(2))),
  Layer.succeed(ChargeThree, ChargeThree.of(charging(3))),
);

/** The streams the charges go to. */
export const QUOTA_STREAMS: ReadonlyArray<string> = [quotaOf(1), quotaOf(2), quotaOf(3)];

// ---- (h) SQLite rolls back by itself

/** The stream a catching admission charges into, and the size of a charge too big for the pages left. */
export const CAUGHT_QUOTA = "quota/caught";

/** How many characters of padding an entry asks the catching admission to charge: none unless its body says. */
const padOf = (body: unknown): number =>
  Predicate.hasProperty(body, "pad") && Predicate.isNumber(body.pad) ? body.pad : 0;

/**
 * An admission that charges every entry, a charge as large as the entry's `pad` asks, and swallows whatever its handle throws, as a careless admission does:
 * when the charge fills the database, SQLite rolls the whole transaction back by itself, and the admission lets the entry in anyway.
 */
export class Catching extends Context.Service<Catching, LedgerAdmission>()(
  "@kalfa/ledger/test/Catching",
) {}

export const catchingLayer: Layer.Layer<Catching> = Layer.succeed(
  Catching,
  Catching.of({
    admit: (entry, tx) => {
      try {
        const next = tx.head(CAUGHT_QUOTA).revision + 1;

        tx.append(CAUGHT_QUOTA, EntryId.make(`charge-${next}`), {
          type: CHARGE,
          body: { pad: "x".repeat(padOf(entry.body)) },
        });
      } catch {
        // Swallowed on purpose: the law is that a swallowed failure of the storage still keeps nothing.
      }

      return Result.void;
    },
  }),
);

/** The ways (h) reaches the full database: a plain append, and a step whose append's admission catches, letting the throw through or catching it too. */
export const ROLLBACK_CASES = [
  "a plain append",
  "a step that lets the throw through",
  "a step that catches",
] as const;

export const rollbackTexture = Arbitrary.all({
  history: between(0, 3),
  pad: between(300_000, 600_000),
  size: between(1, 3),
});

/** Whether a thrown value is SQLite's own "database or disk is full", as either driver reports it: node:sqlite by its number, better-sqlite3 by its code. */
export const isFull = (thrown: unknown): boolean =>
  (Predicate.hasProperty(thrown, "errcode") && thrown.errcode === 13) ||
  (Predicate.hasProperty(thrown, "code") && thrown.code === "SQLITE_FULL");

/** The default page limit SQLite has, which lifts a limit a law set. */
export const NO_PAGE_LIMIT = 1_073_741_823;

// ---- (a) a fault at every call

/** What (a) draws: the history before the fault, the step's appends, and the secret the port's error quotes. */
export const faultTexture = Arbitrary.all({
  history: between(1, 4),
  size: between(1, 4),
  word: textBetween(NAME_CHARS, 1, 12),
  secret: secretTexture,
});

export type FaultTexture = Drawn<typeof faultTexture>;

/** The stream the history and most (a) operations write to, each append charged, and the free stream a plain append writes to. */
export const FAULT_STREAM = "ops/s";

export const FREE_STREAM = `${FREE}s`;

/** The (a) operations, each of which passes every check before the fault. */
export const OPERATIONS = [
  "a plain append",
  "an append its admission charges",
  "a resend",
  "a transaction whose step lets the throw through",
  "a transaction whose step catches every throw and returns",
  "a read",
  "a wait that is past",
  "streams",
] as const;

export type Operation = (typeof OPERATIONS)[number];

/** The operations that write: a fault keeps nothing of them. */
export const WRITES: ReadonlyArray<Operation> = [
  "a plain append",
  "an append its admission charges",
  "a resend",
  "a transaction whose step lets the throw through",
  "a transaction whose step catches every throw and returns",
];

// ---- (b) a bad row

/** How one stored row is made bad, each within the table's types, and what reaches it. */
interface Bad {
  readonly id: string;
  /** The SQL that changes the row with id `?2`, given `?1`; none when a port wrapper bends it. */
  readonly change?: { readonly set: string; readonly value: string | number };
  readonly twist?: Twist;
  /** Whether a read of its stream after 0 decodes it, and whether a lookup by its first id finds it. A row whose stream became empty is reached by neither, and
   * by no list either: no call with a name the checks accept meets it, so the healthy calls must only go on answering beside it. */
  readonly read: boolean;
  readonly found: boolean;
}

/** The bad rows of (b), each with the drawn secret in the text it holds where it holds text. */
export const badRows = (secret: string): ReadonlyArray<Bad> => [
  { id: "body is no JSON", change: { set: "body", value: `{${secret}` }, read: true, found: true },
  {
    id: "body holds a number too big",
    change: { set: "body", value: '{"a":1e400}' },
    read: true,
    found: true,
  },
  {
    id: "metadata holds a number too big",
    change: { set: "metadata", value: '{"a":1e400}' },
    read: true,
    found: true,
  },
  { id: "metadata is a list", change: { set: "metadata", value: "[1]" }, read: true, found: true },
  { id: "metadata is null", change: { set: "metadata", value: "null" }, read: true, found: true },
  {
    id: "metadata is text",
    change: { set: "metadata", value: JSON.stringify(secret) },
    read: true,
    found: true,
  },
  { id: "metadata is a number", change: { set: "metadata", value: "5" }, read: true, found: true },
  {
    id: "id is no EntryId",
    change: { set: "id", value: `a b ${secret}` },
    read: true,
    found: false,
  },
  { id: "type is empty", change: { set: "type", value: "" }, read: true, found: true },
  { id: "revision is 0", change: { set: "revision", value: 0 }, read: false, found: true },
  { id: "stream is empty", change: { set: "stream", value: "" }, read: false, found: false },
  { id: "a whole number read as a bigint", twist: "bigint", read: true, found: true },
  { id: "a body read as bytes", twist: "bytes", read: true, found: true },
];

/** The stream whose row is made bad, and the healthy one beside it. */
export const BAD_STREAM = "bad/s";

export const GOOD_STREAM = "good/s";

/** The id of the row made bad. */
export const BAD_ID = "bad-1";

// ---- (c) odd text

/** The pieces odd names and types are made of: a NUL, the wildcards of LIKE and GLOB, letters that differ in case, and 2-, 3- and 4-byte characters. */
const ODD_PIECES: ReadonlyArray<string> = [
  "\u0000",
  "%",
  "_",
  "*",
  "?",
  "[",
  "a",
  "A",
  "/",
  "é",
  "设",
  "😀",
];

export const oddTexture = Arbitrary.all({
  names: Arbitrary.array(Arbitrary.array(pick(ODD_PIECES), { minLength: 1, maxLength: 5 }), {
    minLength: 1,
    maxLength: 6,
  }),
  types: Arbitrary.array(Arbitrary.array(pick(ODD_PIECES), { minLength: 1, maxLength: 4 }), {
    minLength: 1,
    maxLength: 4,
  }),
  extra: Arbitrary.array(Arbitrary.array(pick(ODD_PIECES), { minLength: 0, maxLength: 4 }), {
    maxLength: 4,
  }),
  kept: Arbitrary.array(between(0, 3), { minLength: 1, maxLength: 3 }),
});

/** Every prefix of a text that ends between two characters: before the first, after each, and so just before, on and after a NUL. */
export const prefixesOf = (text: string): ReadonlyArray<string> => {
  const chars = Array.from(text);

  return Arr.range(0, chars.length).map((end) => chars.slice(0, end).join(""));
};

// ---- (e) a history, closed and opened again

/** One drawn move of a history. */
export type Move =
  | { readonly kind: "append"; readonly stream: number; readonly id: number; readonly body: number }
  | { readonly kind: "refused"; readonly stream: number; readonly id: number }
  | {
      readonly kind: "expected";
      readonly stream: number;
      readonly id: number;
      readonly stale: boolean;
    }
  | { readonly kind: "transaction"; readonly stream: number; readonly ids: ReadonlyArray<number> };

const moveTexture = Arbitrary.all({
  kind: pick(["append", "append", "refused", "expected", "resend"] as const),
  stream: between(0, 3),
  id: between(0, 5),
  body: between(0, 2),
  stale: pick([true, false]),
});

export const historyTexture = Arbitrary.all({
  streams: between(1, 4),
  before: Arbitrary.array(moveTexture, { minLength: 1, maxLength: 12 }),
  transactions: Arbitrary.array(Arbitrary.array(between(0, 5), { minLength: 1, maxLength: 3 }), {
    maxLength: 2,
  }),
  after: Arbitrary.array(moveTexture, { minLength: 1, maxLength: 6 }),
  start: between(1_700_000_000_000, 1_800_000_000_000),
  back: between(-100_000, 100_000),
});

type HistoryTexture = Drawn<typeof historyTexture>;

/** The moves of one drawn part of a history, over `streams` streams: a resend sends an id the stream may already hold with its first body. */
export const movesOf = (drawn: HistoryTexture["before"], streams: number): ReadonlyArray<Move> =>
  drawn.map((each): Move => {
    const stream = each.stream % streams;

    switch (each.kind) {
      case "refused":
        return { kind: "refused", stream, id: each.id };
      case "expected":
        return { kind: "expected", stream, id: each.id, stale: each.stale };
      case "resend":
        return { kind: "append", stream, id: each.id, body: 0 };
      default:
        return { kind: "append", stream, id: each.id, body: each.body };
    }
  });

/** The name of the `n`-th stream of a history. */
export const historyStream = (n: number): string => `hist/${n}`;

// ---- (f) two databases

export const twoTexture = Arbitrary.all({
  moves: Arbitrary.array(
    Arbitrary.all({ side: between(0, 1), stream: between(0, 2), cross: pick([true, false]) }),
    {
      minLength: 1,
      maxLength: 10,
    },
  ),
});

/** The streams both ledgers use, by the same names. */
export const SHARED_STREAMS: ReadonlyArray<string> = ["both/0", "both/1", "both/2"];

// ---- (g) one transaction each

/** The kinds of call (g) draws. */
const CALLS = [
  "append",
  "resend",
  "refused by the checks",
  "id reused",
  "transaction",
  "read",
  "wait that is past",
  "streams",
] as const;

export const callsTexture = Arbitrary.all({
  admissions: between(0, 3),
  calls: Arbitrary.array(
    Arbitrary.all({ kind: pick(CALLS), stream: between(0, 2), size: between(1, 3) }),
    {
      minLength: 1,
      maxLength: 12,
    },
  ),
});

// ---- what the laws' files share

/** The whole numbers 1 to `count`: what a stream of `count` entries reads as its revisions, and a log of `count` as its positions. */
export const upTo = (count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, at) => at + 1);

/** The secret of a drawn texture, whole. */
export const secretOf = (texture: FaultTexture["secret"]): string =>
  `${texture.core}${texture.tail.join("")}`;

/** The SQLite ledger on `port` with the first charging admission, which charges every entry but a free stream's. */
export const charged = (port: SqliteLedger.Database) =>
  SqliteLedger.layer(port, defaults, [ChargeOne]).pipe(Layer.provide(chargesLayer));

/** The ledger a layer gives, for a body that holds it. */
export const on = <A, E, E2>(
  layer: Layer.Layer<Ledger, E2>,
  body: (ledger: Service) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* body(yield* Ledger);
  }).pipe(Effect.provide(layer));

/** The error an exit failed with, when it failed with one. */
export const errorOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** Whether an exit failed with `StorageFailed` whose hidden cause is the very value the port threw. */
export const failedWithCause = (
  exit: Exit.Exit<unknown, unknown>,
  tag: string,
  thrown: unknown,
): boolean => {
  const error = errorOf(exit);

  return (
    Predicate.isTagged(error, tag) &&
    Predicate.hasProperty(error, "cause") &&
    Redacted.isRedacted(error.cause) &&
    Redacted.value(error.cause) === thrown
  );
};

/** The head of a stream, read through the ledger. */
export const headOf = (ledger: Service, stream: string) =>
  Effect.map(take(ledger, stream, 0), (entries) => entries.at(-1)?.revision ?? 0);
