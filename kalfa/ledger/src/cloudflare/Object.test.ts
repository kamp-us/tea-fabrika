// O1 to O6, the Ledger object's laws on the stand-in storage (tickets 2088 and 3221): `LedgerCloudflare.layer` over the platform's own storage as
// `Storage.test-support.ts` stands in for it, with nothing of Alchemy's around it, and `serve` over that ledger, whose calls answer promises. They run in
// Node on every pull request. The real platform runs the same layer in `Laws.integration.test.ts`.
//
// O3, an admission given to `layer` runs inside the append, is O1's `admissions` and `admissionSpans` runs: its plant breaks those.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import {
  answerKind,
  asRevision,
  between,
  defectText,
  needles,
  quoting,
  recording,
  send,
  type Service,
  showsAny,
  spanText,
  take,
  watching,
} from "../Ledger.test-support.ts";
import { Ledger, RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission, LedgerAdmission } from "../LedgerAdmission.ts";
import * as LedgerMiddleware from "../LedgerMiddleware.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults, type Settings } from "../Settings.ts";
import {
  CHARGES,
  chargesLayer,
  type FaultTexture,
  faultTexture,
  OPERATIONS,
  type Operation,
  WRITES,
} from "../Sqlite.test-support.ts";
import { bodyLines } from "./Channel.test-support.ts";
import { type AppendCall, Appended, Line, Name, Waited } from "./internal/wire.ts";
import * as LedgerObject from "./LedgerObject.ts";
import {
  type BreakPoint,
  objectServices,
  type StandIn,
  standInScoped,
} from "./Storage.test-support.ts";

/** The runs of the drawn laws here. */
/** The Ledger object's layer on a new stand-in storage, with these settings and admissions. */
const onStandIn = <const A extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings,
  admissions?: A,
) =>
  Layer.unwrap(
    Effect.map(standInScoped(), (standIn) =>
      LedgerObject.layer(standIn.state, settings, admissions).pipe(
        Layer.provide(objectServices(standIn)),
      ),
    ),
  );

// ---- O1: every suite of LedgerTest.test-support.ts

// O1. Plant: run the adapter's `transaction` as `body()` with no `transactionSync` (the T laws keep a thrown step's appends); send `BEGIN` through `exec`
// (every append fails); answer `exec`'s cursor without `toArray` (A1).
// O3. Plant: run the admissions in a second `transactionSync` after the entry's (the admission laws' all-or-nothing fails).
const object: LedgerTest.Subject<StorageFailed> = { ledger: (settings) => onStandIn(settings) };
const wrapped: LedgerTest.Subject<StorageFailed> = {
  ledger: (settings) => LedgerMiddleware.wrap().pipe(Layer.provide(onStandIn(settings))),
};
const admitted: LedgerTest.AdmissionSubject<StorageFailed> = {
  ledger: (settings, admissions) => onStandIn(settings, admissions),
};
const suiteOptions = { runs: { fast: 5, full: 100 }, timeout: 120_000 };

LedgerTest.suite("O1 the Ledger object", object, suiteOptions);
LedgerTest.transactions("O1 the Ledger object", object, suiteOptions);
LedgerTest.spans("O1 the Ledger object", object, suiteOptions);
LedgerTest.waits("O1 the Ledger object", object, suiteOptions);
LedgerTest.follows("O1 the Ledger object", object, {
  runs: { fast: 3, full: 50 },
  timeout: 120_000,
});
LedgerTest.streams("O1 the Ledger object", object, suiteOptions);
LedgerTest.stamps("O1 the Ledger object", object, suiteOptions);
LedgerTest.admissions("O1 and O3 the Ledger object", admitted, suiteOptions);
LedgerTest.admissionSpans("O1 and O3 the Ledger object", admitted, suiteOptions);
LedgerTest.suite("O1 the Ledger object under wrap()", wrapped, suiteOptions);
LedgerTest.transactions("O1 the Ledger object under wrap()", wrapped, suiteOptions);
LedgerTest.spans("O1 the Ledger object under wrap()", wrapped, suiteOptions);

// ---- O2: a storage that throws

/** The entry the history and the operations send, by its id. */
const entryOf = (id: string) => ({ type: "T", body: { id } });

/** The stream every operation but a plain append writes to, each append there charged, and the free stream a plain append writes to. */
const CHARGED = "ops/s";

const FREE = "free/s";

/** One operation of (f), run to its end. */
const operate = (
  ledger: Service,
  operation: Operation,
  texture: FaultTexture,
): Effect.Effect<unknown, unknown> => {
  const appends = Arr.range(1, texture.size).map((n) => ({
    stream: n % 2 === 0 ? FREE : CHARGED,
    id: EntryId.make(`t-${n}-${texture.word}`),
    entry: entryOf(`t-${n}`),
  }));

  switch (operation) {
    case "a plain append":
      return send(ledger, FREE, `new-${texture.word}`, entryOf("new"));
    case "an append its admission charges":
      return send(ledger, CHARGED, `new-${texture.word}`, entryOf("new"));
    case "a resend":
      return send(ledger, CHARGED, "h-1", entryOf("h-1"));
    case "a transaction whose step lets the throw through":
      return ledger.transaction((tx) => {
        for (const each of appends) {
          const placed = tx.append(each.stream, each.id, each.entry);

          if (Result.isFailure(placed)) {
            throw placed.failure;
          }
        }

        return "returned";
      });
    case "a transaction whose step catches every throw and returns":
      return ledger.transaction((tx) => {
        for (const each of appends) {
          try {
            tx.append(each.stream, each.id, each.entry);
          } catch {
            // The step swallows what the handle threw and goes on, as a careless step does.
          }
        }

        return "caught";
      });
    case "a read":
      return take(ledger, CHARGED, 0);
    case "a wait that is past":
      return ledger.wait(CHARGED, asRevision(0));
    case "streams":
      return Stream.runCollect(ledger.streams(""));
  }
};

/** A new stand-in, the charged Ledger object over it, and the history played: `h-1` to `h-<history>` charged, and one free entry. */
const faultWorld = <A, E>(
  texture: FaultTexture,
  body: (world: { readonly ledger: Service; readonly standIn: StandIn }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const standIn = yield* standInScoped();
      const layer = LedgerObject.layer(standIn.state, defaults, [CHARGES[0]]).pipe(
        Layer.provide(objectServices(standIn)),
        Layer.provide(chargesLayer),
      );

      return yield* Effect.gen(function* () {
        const ledger = yield* Ledger;

        for (const n of Arr.range(1, texture.history)) {
          yield* send(ledger, CHARGED, `h-${n}`, entryOf(`h-${n}`));
        }

        yield* send(ledger, FREE, "f-1", entryOf("f-1"));

        return yield* body({ ledger, standIn });
      }).pipe(Effect.provide(layer));
    }),
  );

/**
 * What an operation did itself on a clean run. The sweep of parked waits after a write is P5's, since a throw there never fails the write: P5 throws this
 * law's kind of secret at each of the sweep's break points and checks that no span or log line holds it (ticket 2089).
 */
const ownCount = (standIn: StandIn) => {
  const queries = standIn.queries();
  const sweep = queries.findIndex((query) => query.includes("ledger_parked"));

  return {
    execs: sweep === -1 ? queries.length : sweep,
    transactions: standIn.counted().transactions,
  };
};

/** Every break point of an operation that made `execs` execs and `transactions` transactions on a clean run. */
const breakPoints = (counted: {
  readonly execs: number;
  readonly transactions: number;
}): ReadonlyArray<BreakPoint> => [
  ...Arr.range(1, counted.execs).map((n) => ({ at: "exec" as const, n })),
  ...(counted.transactions > 0 ? [{ at: "begin" as const }, { at: "commit" as const }] : []),
];

/** The error an exit failed with, when it failed with one. */
const errorOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** Every text a failed answer shows: its pretty cause, its error's text and JSON, and its hidden cause as a caller would print it. */
const renderings = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> => {
  if (Exit.isSuccess(exit)) {
    return [];
  }

  const error = errorOf(exit);

  return [
    Cause.pretty(exit.cause),
    Inspectable.toStringUnknown(error),
    JSON.stringify(error) ?? "",
    String(error),
    ...(Predicate.hasProperty(error, "cause")
      ? [Inspectable.toStringUnknown(error.cause), String(error.cause)]
      : []),
  ];
};

// O2. Plant: rethrow the platform's throw as a new `Error(String(...))` in the adapter (the core's `Failed` mark is lost: a defect, not StorageFailed);
// swallow `transactionSync`'s throw in the adapter (the closure's throw is lost and the step's appends are kept).
it.effect.prop(
  "O2 a storage that throws: a throw at each exec, as transactionSync begins and at its commit, of each operation of (f), fails the call with StorageFailed holding the thrown value itself as its hidden cause, keeps nothing (charges included), lets the next append take the next place, and no span, log line or rendering of the failure holds the secret",
  { texture: faultTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const thrown = quoting(texture.secret);
      const watch = yield* watching;
      const log = recording();
      const seen: Array<string> = [];

      for (const operation of OPERATIONS) {
        const counted = yield* faultWorld(texture, ({ ledger, standIn }) =>
          Effect.gen(function* () {
            standIn.reset();
            expect(
              Exit.isSuccess(yield* Effect.exit(operate(ledger, operation, texture))),
              `${operation}: clean`,
            ).toBe(true);

            return ownCount(standIn);
          }),
        );

        for (const point of breakPoints(counted)) {
          const name = `${operation}, a throw at ${point.at === "exec" ? `exec ${point.n}` : point.at}`;

          yield* faultWorld(texture, ({ ledger, standIn }) =>
            Effect.gen(function* () {
              const before = standIn.rows();
              const stream = operation === "a plain append" ? FREE : CHARGED;
              const head = before.filter((row) => row["stream"] === stream).length;

              standIn.arm(point, thrown);

              const exit = yield* Effect.exit(operate(ledger, operation, texture));
              const error = errorOf(exit);

              expect(standIn.fired(), `${name}: the throw was thrown`).toBe(true);
              expect(answerKind(exit), `${name}: the answer`).toBe("StorageFailed");
              expect(
                Predicate.hasProperty(error, "cause") &&
                  Redacted.isRedacted(error.cause) &&
                  Redacted.value(error.cause) === thrown,
                `${name}: its hidden cause is the thrown value itself`,
              ).toBe(true);
              expect(standIn.rows(), `${name}: the storage holds what it held before`).toEqual(
                before,
              );
              seen.push(...renderings(exit));

              if (WRITES.includes(operation)) {
                const next = yield* Effect.exit(
                  send(ledger, stream, `next-${texture.word}`, entryOf("next")),
                );
                // A charged append keeps its charge first, so its own place is one after it.
                const position = before.length + (stream === CHARGED ? 2 : 1);

                expect(answerKind(next), `${name}: the next append`).toBe("placed");
                expect(
                  Exit.isSuccess(next) ? [next.value.revision, next.value.position] : [],
                  `${name}: the next append takes the next place`,
                ).toEqual([head + 1, position]);
              }
            }),
          ).pipe(Effect.withTracer(watch.tracer), Effect.provide(log.layer));
        }
      }

      expect(
        showsAny([...watch.spans.map(spanText), ...log.lines, ...seen], needles(texture.secret)),
        "no span, log line or rendering holds the secret",
      ).toEqual([]);
    }),
  // 20, not the plan's 100: each run plays every break point of all eight operations (hundreds of builds), about 2 s a run.
  draw({ fast: 3, full: 20 }, 120_000),
);

// ---- O4: the row limit

/** The schema's own bad limits: each dies as every provider's does. */
const SCHEMA_BAD = [0, 1.5, Number.NaN, -1] as const;

/** What a build of `settings` on a new stand-in gave: the exit, whether the table was made, and the answer to one append when it built. */
const built = (settings: Settings) =>
  Effect.scoped(
    Effect.gen(function* () {
      const standIn = yield* standInScoped();
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.gen(function* () {
            const ledger = Context.get(
              yield* Layer.build(
                LedgerObject.layer(standIn.state, settings).pipe(
                  Layer.provide(objectServices(standIn)),
                ),
              ),
              RemoteLedger,
            );

            return answerKind(yield* Effect.exit(send(ledger, "s", "a", { type: "T", body: {} })));
          }),
        ),
      );

      return { exit, table: Result.isSuccess(Result.try(() => standIn.rows())) };
    }),
  );

// O4. Plant: compare with `>=` (the limit itself refuses); check after the database is made (the table is made, then it dies); leave the check out.
it.effect.prop(
  "O4 the row limit: layer with limits.bytes above ROW_LIMIT dies when built, with a defect naming limits.bytes, the value and 2,000,000, and makes no table; a limit at or below it builds and keeps an entry; the schema's bad values die as every provider's do; and the default is at or below the row limit",
  {
    above: between(LedgerObject.ROW_LIMIT + 1, Number.MAX_SAFE_INTEGER),
    within: between(1, LedgerObject.ROW_LIMIT),
  },
  ({ above, within }) =>
    Effect.gen(function* () {
      expect(LedgerObject.ROW_LIMIT, "the platform's row limit").toBe(2_000_000);
      expect(defaults.limits.bytes, "the default fits a row").toBeLessThanOrEqual(
        LedgerObject.ROW_LIMIT,
      );

      for (const limit of [above, LedgerObject.ROW_LIMIT + 1, Number.MAX_SAFE_INTEGER]) {
        const { exit, table } = yield* built({ limits: { bytes: limit } });

        expect(answerKind(exit), `${limit}: the build dies`).toBe("defect");
        expect(defectText(exit), `${limit}: the defect names limits.bytes`).toMatch(
          /limits\.bytes/u,
        );
        expect(defectText(exit), `${limit}: the defect names the value`).toContain(String(limit));
        expect(defectText(exit), `${limit}: the defect names the row limit`).toContain("2,000,000");
        expect(table, `${limit}: no table was made`).toBe(false);
      }

      for (const limit of [within, 1, LedgerObject.ROW_LIMIT - 1, LedgerObject.ROW_LIMIT]) {
        const { exit } = yield* built({ limits: { bytes: limit } });

        expect(
          Exit.isSuccess(exit) ? exit.value : defectText(exit),
          `${limit}: builds; an entry is kept`,
        ).toBe(limit < 7 ? "TooBig" : "placed");
      }

      for (const limit of SCHEMA_BAD) {
        const { exit, table } = yield* built({ limits: { bytes: limit } });

        expect(defectText(exit), `${limit}: dies naming limits.bytes, as every provider`).toBe(
          "Error settings: limits.bytes must be a whole number of 1 or more",
        );
        expect(table, `${limit}: no table was made`).toBe(false);
      }
    }),
  draw({ fast: 3, full: 30 }, 120_000),
);

// ---- O6: the text encoding, without a pragma

// O6. Plant: check the encoding with `PRAGMA encoding` (the platform refuses it, so every build fails StorageFailed); compare the length with `>= 1`.
it.effect(
  "O6 vector: the platform refuses PRAGMA encoding, and the Ledger object still builds on a UTF-8 storage and keeps an entry, while one in UTF-16 dies with a defect that names UTF-8",
  () =>
    Effect.gen(function* () {
      // vector: the platform's answers R2 measured; the two encodings a database can have.
      const utf8 = yield* built(defaults);

      expect(
        Exit.isSuccess(utf8.exit) ? utf8.exit.value : defectText(utf8.exit),
        "UTF-8: an entry is kept",
      ).toBe("placed");

      const utf16 = yield* Effect.scoped(
        Effect.gen(function* () {
          const standIn = yield* standInScoped("UTF-16le");

          return yield* Effect.exit(
            Effect.scoped(
              Layer.build(
                LedgerObject.layer(standIn.state, defaults).pipe(
                  Layer.provide(objectServices(standIn)),
                ),
              ),
            ),
          );
        }),
      );

      expect(answerKind(utf16), "UTF-16: the build dies").toBe("defect");
      expect(defectText(utf16), "UTF-16: the defect names UTF-8").toMatch(/UTF-8/u);
    }),
);

// ---- O5: serve

/** A test admission that refuses every entry of a stream under `refused/`, with a reason. */
class Refuses extends Context.Service<Refuses, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Object.test/Refuses",
) {}

const refusesLayer = Layer.succeed(
  Refuses,
  Refuses.of({
    admit: (entry) =>
      entry.stream.startsWith("refused/") ? Result.fail("no entry here") : Result.void,
  }),
);

const STREAMS = ["a", "b"] as const;

const IDS = ["x", "y", "z"] as const;

/** What (a) draws for serve: appends over two streams and three ids, some with an expected revision, and a small limit. */
const serveTexture = Arbitrary.all({
  moves: Arbitrary.array(
    Arbitrary.all({
      stream: between(0, 1),
      id: between(0, 2),
      type: between(0, 1),
      body: between(0, 3),
      expected: between(-1, 4),
    }),
    { minLength: 1, maxLength: 12 },
  ),
  after: between(0, 3),
  limit: between(40, 120),
});

/** An answer as the laws compare it: a success's value with no clock, an error's tag and fields with no cause, or a defect's text. */
const compared = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) {
    const value = exit.value;

    return JSON.stringify(
      Array.isArray(value)
        ? value.map((each) =>
            Predicate.hasProperty(each, "arrivedAt") ? { ...each, arrivedAt: 0 } : each,
          )
        : Option.isOption(value)
          ? Option.getOrNull(value)
          : value,
    );
  }

  const error = errorOf(exit);

  if (error !== undefined && Predicate.hasProperty(error, "_tag")) {
    const fields = Object.fromEntries(Object.entries(error).filter(([key]) => key !== "cause"));

    return `${String(error._tag)} ${JSON.stringify(fields)}`;
  }

  return `defect ${defectText(exit) ?? ""}`;
};

/** A read's or a list's lines, each decoded by `decode`: the values before the end, and the end as a failure or a defect. */
const linesOf = (
  lines: ReadonlyArray<unknown>,
  decode: (line: unknown) => Effect.Effect<Exit.Exit<unknown, unknown>, unknown>,
): Effect.Effect<Exit.Exit<ReadonlyArray<unknown>, unknown>> =>
  Effect.gen(function* () {
    const values: Array<unknown> = [];

    for (const line of lines) {
      const exit = yield* decode(line).pipe(Effect.orDie);

      if (Exit.isFailure(exit)) {
        return Exit.failCause(exit.cause);
      }

      values.push(exit.value);
    }

    return Exit.succeed(values);
  });

const decodeLine = Schema.decodeUnknownEffect(Line);

const decodeName = Schema.decodeUnknownEffect(Name);

/** What one value of an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** The serve answer to every call, decoded, beside the same call on the memory ledger with the same settings and admission. */
const servedAndMemory = (texture: Drawn<typeof serveTexture>) =>
  Effect.gen(function* () {
    const settings: Settings = { limits: { bytes: texture.limit } };
    const memory = yield* Effect.provide(
      Effect.service(RemoteLedger),
      MemoryLedger.layer(settings, [Refuses]).pipe(Layer.provide(refusesLayer)),
    );
    const calls = yield* LedgerObject.serve;
    const pairs: Array<{
      readonly name: string;
      readonly served: string;
      readonly memory: string;
    }> = [];

    const append = (name: string, call: typeof AppendCall.Encoded) =>
      Effect.gen(function* () {
        const raw = yield* Effect.exit(Effect.promise(() => calls.append(call)));

        expect(
          Exit.isSuccess(raw),
          `${name}: serve answers as data, never through the error channel`,
        ).toBe(true);

        const served = Exit.isSuccess(raw)
          ? yield* Schema.decodeUnknownEffect(Appended)(raw.value).pipe(Effect.orDie)
          : raw;
        const twin = yield* Effect.exit(
          memory.append(
            call.stream,
            EntryId.make(call.id),
            { type: call.type, body: JSON.parse(call.body), metadata: JSON.parse(call.metadata) },
            call.expectedRevision === undefined
              ? undefined
              : // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a revision sent past its brand, as the wire carries it
                { expectedRevision: call.expectedRevision as Revision },
          ),
        );

        pairs.push({ name, served: compared(served), memory: compared(twin) });
      });

    const body = (n: number) => JSON.stringify({ n });

    for (const [at, move] of texture.moves.entries()) {
      yield* append(`append ${at}`, {
        stream: Arr.getUnsafe(STREAMS, move.stream),
        id: Arr.getUnsafe(IDS, move.id),
        type: move.type === 0 ? "T" : "U",
        body: body(move.body),
        metadata: "{}",
        ...(move.expected < 0 ? {} : { expectedRevision: move.expected }),
      });
    }

    // Every refusal and the too big entry, each reached once a run.
    yield* append("a bad stream", { stream: "", id: "x", type: "T", body: "{}", metadata: "{}" });
    yield* append("a bad type", { stream: "a", id: "q", type: "", body: "{}", metadata: "{}" });
    yield* append("a bad expected revision", {
      stream: "a",
      id: "q",
      type: "T",
      body: "{}",
      metadata: "{}",
      expectedRevision: -1,
    });
    yield* append("too big", {
      stream: "a",
      id: "q",
      type: "T",
      body: JSON.stringify("x".repeat(texture.limit)),
      metadata: "{}",
    });
    yield* append("an admission refuses", {
      stream: "refused/a",
      id: "q",
      type: "T",
      body: "{}",
      metadata: "{}",
    });
    yield* append("a stale head", {
      stream: "b",
      id: "stale",
      type: "T",
      body: "{}",
      metadata: '{"k":1}',
      expectedRevision: 99,
    });

    const reads: ReadonlyArray<{
      readonly stream: string;
      readonly after: number;
      readonly types?: ReadonlyArray<string>;
    }> = [
      ...STREAMS.map((stream) => ({ stream, after: texture.after })),
      { stream: "a", after: 0, types: ["U"] },
      { stream: "a", after: 0, types: [] },
      { stream: "a", after: -1 },
      { stream: "", after: 0 },
    ];

    for (const call of reads) {
      const lines = yield* bodyLines(yield* Effect.promise(() => calls.read(call)));
      const served = yield* linesOf(lines, decodeLine);
      const twin = yield* Effect.exit(
        Stream.runCollect(
          memory.read(
            call.stream,
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a revision sent past its brand, as the wire carries it
            call.after as Revision,
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: types sent as the wire carries them, empty included
            call.types === undefined
              ? undefined
              : { types: call.types as [string, ...Array<string>] },
          ),
        ),
      );

      pairs.push({
        name: `read ${JSON.stringify(call)}`,
        served: compared(served),
        memory: compared(Exit.map(twin, Arr.fromIterable)),
      });
    }

    // A wait on a stream that holds an entry answers at once on both, Ready; one that never grows is parked, P1's.
    for (const stream of STREAMS) {
      if ((yield* Stream.runCollect(memory.read(stream, Revision.make(0)))).length === 0) {
        continue;
      }

      const twin = yield* Effect.exit(Effect.asSome(memory.wait(stream, Revision.make(0))));
      const raw = yield* Effect.promise(() => calls.wait({ stream, after: 0, reader: "r" }));
      const served = yield* Schema.decodeUnknownEffect(Waited)(raw).pipe(Effect.orDie);

      pairs.push({
        name: `wait ${stream}`,
        served: compared(
          Exit.map(served, (waited) => (waited._tag === "Ready" ? waited.revision : null)),
        ),
        memory: compared(Exit.map(twin, Option.getOrNull)),
      });
    }

    for (const prefix of ["", "a", "zz"]) {
      const lines = yield* bodyLines(yield* Effect.promise(() => calls.streams({ prefix })));
      const served = yield* linesOf(lines, decodeName);
      const twin = yield* Effect.exit(Stream.runCollect(memory.streams(prefix)));

      pairs.push({
        name: `streams ${prefix}`,
        served: compared(Exit.map(served, (names) => names.map(String).toSorted())),
        memory: compared(Exit.map(twin, (names) => Arr.fromIterable(names).toSorted())),
      });
    }

    return pairs;
  });

/** Calls past the wire's shape, each by the call it is sent to. */
const BAD_CALLS = [
  { call: "append", value: { stream: 1 } },
  { call: "append", value: { stream: "a", id: "x", type: "T", body: "{", metadata: "{}" } },
  { call: "append", value: { stream: "a", id: "x", type: "T", body: "{}", metadata: "[1]" } },
  { call: "append", value: null },
  // Calls whose body and metadata parse, so only the wire's own decode tells them apart: one part each of the wrong kind.
  { call: "append", value: { stream: 1, id: "x", type: "T", body: "{}", metadata: "{}" } },
  { call: "append", value: { stream: "a", id: 7, type: "T", body: "{}", metadata: "{}" } },
  { call: "append", value: { stream: "a", id: "x", type: ["T"], body: "{}", metadata: "{}" } },
  {
    call: "append",
    value: { stream: "a", id: "x", type: "T", body: "{}", metadata: "{}", expectedRevision: "1" },
  },
  {
    call: "append",
    value: { stream: "a", id: "x", type: "T", body: "{}", metadata: "{}", expectedRevision: 1.5 },
  },
  { call: "read", value: { stream: "a", after: "0" } },
  { call: "wait", value: { stream: "a" } },
  { call: "streams", value: { prefix: 7 } },
] as const;

// O5. Plant: reject the promise for a refusal and not answer it as data, so the stub would see Unreachable; answer a call past the wire's shape with a
// line and not a rejection.
it.effect.prop(
  "O5 serve: a call it can read answers what the RemoteLedger answers, as the wire writes it (the same Placed, refusal, failure, entries and names) and always as data, and a call that is not the wire's shape dies naming the call",
  { texture: serveTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const pairs = yield* servedAndMemory(texture).pipe(
        Effect.provide(
          onStandIn({ limits: { bytes: texture.limit } }, [Refuses]).pipe(
            Layer.provide(refusesLayer),
          ),
        ),
      );

      for (const pair of pairs) {
        expect(pair.served, `${pair.name}: what serve answered, as the memory ledger answers`).toBe(
          pair.memory,
        );
      }

      const calls = yield* LedgerObject.serve.pipe(Effect.provide(onStandIn(defaults)));

      for (const bad of BAD_CALLS) {
        // A rejection is a defect here, and an answer of any kind a success: the call must reject.
        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a call sent past the wire's types, as another object can send one
        const exit = yield* Effect.exit(Effect.promise(() => calls[bad.call](bad.value as never)));

        expect(answerKind(exit), `${bad.call} ${JSON.stringify(bad.value)}: dies`).toBe("defect");
        expect(
          defectText(exit),
          `${bad.call} ${JSON.stringify(bad.value)}: the defect names the call`,
        ).toContain(bad.call);
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// O5, a failure. Plant: write the failure's cause as it came (its text crosses).
it.effect(
  "O5 scenario: a storage that throws under serve answers StorageFailed as data, with a hidden cause that writes no text of the thrown value",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: one append and one read on a storage armed to throw; the secret is fixed text no answer may carry.
        const standIn = yield* standInScoped();
        const calls = yield* LedgerObject.serve.pipe(
          Effect.provide(
            LedgerObject.layer(standIn.state, defaults).pipe(
              Layer.provide(objectServices(standIn)),
            ),
          ),
        );
        const secret = "s3cr3t-at-the-storage";

        standIn.arm({ at: "begin" }, new Error(secret));

        const appended = yield* Effect.promise(() =>
          calls.append({ stream: "a", id: "x", type: "T", body: "{}", metadata: "{}" }),
        );

        standIn.arm({ at: "exec", n: 1 }, new Error(secret));

        const lines = yield* bodyLines(
          yield* Effect.promise(() => calls.read({ stream: "a", after: 0 })),
        );

        expect(JSON.stringify([appended, lines]), "no answer holds the thrown text").not.toContain(
          secret,
        );
        expect(
          answerKind(yield* Schema.decodeUnknownEffect(Appended)(appended).pipe(Effect.orDie)),
          "the append",
        ).toBe("StorageFailed");
        expect(answerKind(yield* linesOf(lines, decodeLine)), "the read").toBe("StorageFailed");
      }),
    ),
);
