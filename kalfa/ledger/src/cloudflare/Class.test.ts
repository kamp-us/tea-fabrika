// F1 to F4, the laws of the class `LedgerObject` gives (ticket 3221): the class an app extends, exports and binds as a SQLite Durable Object. Each law makes
// the class with `LedgerObject(...)`, as an app does, and constructs it over the stand-in storage, as the platform does, with the stand-in's `ctx`. Node has
// no `cloudflare:workers`, so the package's vitest.config.ts aliases it to `workers.test-support.ts`. They run in Node on every pull request; real workerd
// runs the same class in `Laws.integration.test.ts` (C10).
import { expect, it, vi } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  Effect,
  Layer,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { type Entry, Revision } from "../Entry.ts";
import type { Failure } from "../Errors.ts";
import { answered, between, NAME_CHARS, send, textBetween } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission, LedgerAdmission } from "../LedgerAdmission.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults, type Settings } from "../Settings.ts";
import { CHARGES, chargesLayer } from "../Sqlite.test-support.ts";
import { bodyText, carried, channel, readers } from "./Channel.test-support.ts";
import { type Admissions, type Calls, LedgerObject, ROW_LIMIT } from "./index.ts";
import { Appended, Line, Name, Waited } from "./internal/wire.ts";
import { type StandIn, standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
/** The name the stub is handed. */
const NAME = "app";

/** The name of the reader a stub's waits are parked for. */
const READER = "program-1";

/** An instance of a Ledger object's class, and the readers its Waker reaches. */
interface Made {
  readonly object: Calls;
  readonly world: ReturnType<typeof readers>;
}

/**
 * An instance of a Ledger object's class, made as the platform makes one: over the stand-in's state, with an empty env, its Waker reaching new readers.
 */
const constructed = <const List extends ReadonlyArray<AnyAdmission>>(
  standIn: StandIn,
  settings: Settings = defaults,
  admissions?: Admissions<List>,
): Made => {
  const world = readers();
  const Class =
    admissions === undefined
      ? LedgerObject(settings, { waker: () => world.waker })
      : LedgerObject(settings, { admissions, waker: () => world.waker });

  return { object: new Class(standIn.state, {}), world };
};

/** The RemoteLedger the stub gives over a channel to the object, parking its waits as `READER`: with a recheck of an hour, only a wake ends one. */
const remoteOf = (made: Made) =>
  Effect.flatMap(channel(made.object, made.world), (wire) =>
    Effect.provide(
      Effect.service(RemoteLedger),
      stub(wire.namespace, NAME, { recheck: "1 hour" }).pipe(
        Layer.provide(wire.readers.reader(READER)),
      ),
    ),
  );

// ---- F1: the suites through the class

// F1. Plant: forward the class's `read` to `#calls.streams` (every read law fails); build the class without the admissions' layer (an admitted object dies).
const throughClass: LedgerTest.RemoteSubject<Failure> = {
  ledger: (settings) =>
    Layer.unwrap(
      Effect.map(standInScoped(), (standIn) =>
        Layer.effect(RemoteLedger, remoteOf(constructed(standIn, settings))),
      ),
    ),
};
const suiteOptions = { runs: { fast: 5, full: 100 }, timeout: 120_000 };

LedgerTest.suite("F1 the class through the stub", throughClass, suiteOptions);
LedgerTest.waits("F1 the class through the stub", throughClass, suiteOptions);
LedgerTest.streams("F1 the class through the stub", throughClass, suiteOptions);
LedgerTest.follows("F1 the class through the stub", throughClass, {
  runs: { fast: 3, full: 50 },
  timeout: 120_000,
});

/** A test admission that refuses every entry of a stream under `refused/`, with a reason. */
class Refuses extends Context.Service<Refuses, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Class.test/Refuses",
) {}

const refusesLayer = Layer.succeed(
  Refuses,
  Refuses.of({
    admit: (entry) =>
      entry.stream.startsWith("refused/") ? Result.fail("no entry here") : Result.void,
  }),
);

/** One list of (k): the class made with it, and the memory ledger made with it, for the same settings. */
const listCase = <const List extends ReadonlyArray<AnyAdmission>>(
  id: string,
  admissions: Admissions<List>,
) => ({
  id,
  object: (standIn: StandIn, settings: Settings) => constructed(standIn, settings, admissions),
  memory: (settings: Settings) =>
    MemoryLedger.layer(settings, admissions.list).pipe(Layer.provide(admissions.layer)),
});

/** (k): the admissions a class is made with, each a list with the layer that gives it. */
const LISTS = [
  listCase("{ list: [] }", { list: [], layer: Layer.empty }),
  listCase("[A]", { list: [CHARGES[0]], layer: chargesLayer }),
  listCase("[A, B]", { list: [CHARGES[0], CHARGES[1]], layer: chargesLayer }),
  listCase("[refuses, A]", {
    list: [Refuses, CHARGES[0]],
    layer: Layer.merge(refusesLayer, chargesLayer),
  }),
];

const STREAMS = ["a", "free/b", "refused/c"] as const;

const IDS = ["x", "y", "z"] as const;

/** What the admission part of F1 draws: appends over three streams and three ids, and a limit. */
const admittedTexture = Arbitrary.all({
  moves: Arbitrary.array(
    Arbitrary.all({
      stream: between(0, 2),
      id: between(0, 2),
      body: between(0, 3),
      word: textBetween(NAME_CHARS, 1, 8),
    }),
    { minLength: 1, maxLength: 10 },
  ),
  limit: between(60, 4_000),
});

/** Every entry a ledger holds, stream by stream in name order, with no clock reading. */
const logOf = (ledger: RemoteLedger["Service"]) =>
  Effect.gen(function* () {
    const names = Arr.fromIterable(yield* Stream.runCollect(ledger.streams(""))).toSorted();
    const entries: Array<Omit<Entry, "arrivedAt">> = [];

    for (const stream of names) {
      for (const entry of yield* Stream.runCollect(ledger.read(stream, Revision.make(0)))) {
        const { arrivedAt: _, ...rest } = entry;

        entries.push(rest);
      }
    }

    return entries;
  });

// F1, admissions. The admission laws need the Ledger itself (a step), which a class never hands out (C1), so its admissions are held to the memory ledger
// with the same list: the same answer to every append, and the same log after. Plant: build the class without the admissions' layer (it refuses to start,
// so every append is Unreachable); give the class's layer no admissions (no charge is kept, and the refusal is a Placed).
it.effect.prop(
  "F1 a class made with admissions as { list, layer } answers every append through the stub as the memory ledger with the same list answers it, refusals with their key included, and keeps the same log, charges included, for each list of (k)",
  { texture: admittedTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const settings: Settings = { limits: { bytes: texture.limit } };

      for (const each of LISTS) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const standIn = yield* standInScoped();
            const remote = yield* remoteOf(each.object(standIn, settings));
            const memory = yield* Effect.provide(
              Effect.service(RemoteLedger),
              each.memory(settings),
            );

            for (const [at, move] of texture.moves.entries()) {
              const stream = Arr.getUnsafe(STREAMS, move.stream);
              const id = Arr.getUnsafe(IDS, move.id);
              const entry = { type: "T", body: { n: move.body, word: move.word } };

              expect(
                answered(yield* Effect.exit(send(remote, stream, id, entry))),
                `${each.id}, append ${at}`,
              ).toBe(answered(yield* Effect.exit(send(memory, stream, id, entry))));
            }

            expect(yield* logOf(remote), `${each.id}: the log`).toEqual(yield* logOf(memory));
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- F2: the constructor

/** The schema's own bad limits: each dies as every provider's does. */
const SCHEMA_BAD = [0, 1.5, Number.NaN, -1] as const;

// F1 (amended for 2091). Plant: add a public `gateway` field to the class (an instance key appears); drop a socket slot from the prototype.
it.effect(
  "F1 scenario: the class's public members are the four calls and the platform's four socket slots, nothing else: the prototype holds those eight methods and the constructor, and an object holds no key of its own",
  () =>
    // scenario: the members are one shape, the class's; a drawn input says nothing more.
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const made = constructed(standIn);
        const Class = LedgerObject(defaults, { waker: () => readers().waker });

        expect(
          Object.getOwnPropertyNames(Class.prototype).toSorted(),
          "the prototype's members",
        ).toEqual(
          [
            "append",
            "constructor",
            "fetch",
            "read",
            "streams",
            "wait",
            "webSocketClose",
            "webSocketError",
            "webSocketMessage",
          ].toSorted(),
        );
        expect(
          Object.keys(made.object).filter((key) => key !== "ctx" && key !== "env"),
          "an object's own keys, past the platform's ctx and env",
        ).toEqual([]);
      }),
    ),
);

/** What a constructor threw, as text: the message of an Error, or the value. */
const thrownText = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.message : String(thrown);

/** Every cause under a thrown value, the nearest first. */
const causes = (thrown: unknown): ReadonlyArray<unknown> =>
  thrown instanceof Error && thrown.cause !== undefined
    ? [thrown.cause, ...causes(thrown.cause)]
    : [];

/** Whether the stand-in holds the ledger's table. */
const hasTable = (standIn: StandIn): boolean => Result.isSuccess(Result.try(() => standIn.rows()));

// F2. Plant: build on the first call, not in the constructor (the bad object starts); drop the row-limit check from `layer`.
it.effect.prop(
  "F2 the constructor builds the object: for a limit above ROW_LIMIT, the schema's bad limits and a list holding a tag twice, it throws naming limits.bytes or the key, before any statement runs and with no table made; for good settings it makes the table at once, and a second construction over the same storage keeps every entry",
  { above: between(ROW_LIMIT + 1, Number.MAX_SAFE_INTEGER), within: between(60, ROW_LIMIT) },
  ({ above, within }) =>
    Effect.gen(function* () {
      const twice = { list: [CHARGES[0], CHARGES[0]], layer: chargesLayer };
      const bad: ReadonlyArray<{
        readonly id: string;
        readonly make: (standIn: StandIn) => unknown;
        readonly names: string;
      }> = [
        ...[above, ROW_LIMIT + 1].map((limit) => ({
          id: `limits.bytes ${limit}`,
          make: (standIn: StandIn) => constructed(standIn, { limits: { bytes: limit } }),
          names: "limits.bytes",
        })),
        ...SCHEMA_BAD.map((limit) => ({
          id: `limits.bytes ${limit}`,
          make: (standIn: StandIn) => constructed(standIn, { limits: { bytes: limit } }),
          names: "limits.bytes",
        })),
        {
          id: "a tag twice",
          make: (standIn: StandIn) => constructed(standIn, defaults, twice),
          names: CHARGES[0].key,
        },
      ];

      for (const each of bad) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const standIn = yield* standInScoped();
            const made = Result.try(() => each.make(standIn));

            expect(Result.isFailure(made), `${each.id}: the constructor throws`).toBe(true);
            expect(
              Result.isFailure(made) ? thrownText(made.failure) : "",
              `${each.id}: it names the cause`,
            ).toContain(each.names);
            expect(standIn.counted().execs, `${each.id}: no statement ran`).toBe(0);
            expect(hasTable(standIn), `${each.id}: no table was made`).toBe(false);
          }),
        );
      }

      const good: ReadonlyArray<{
        readonly id: string;
        readonly make: (standIn: StandIn) => Made;
      }> = [
        { id: "defaults", make: (standIn) => constructed(standIn) },
        {
          id: `limits.bytes ${within}`,
          make: (standIn) => constructed(standIn, { limits: { bytes: within } }),
        },
        {
          id: "ROW_LIMIT",
          make: (standIn) => constructed(standIn, { limits: { bytes: ROW_LIMIT } }),
        },
        {
          id: "[A]",
          make: (standIn) =>
            constructed(standIn, defaults, { list: [CHARGES[0]], layer: chargesLayer }),
        },
      ];

      for (const each of good) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const standIn = yield* standInScoped();
            const first = each.make(standIn);

            expect(hasTable(standIn), `${each.id}: the constructor made the table`).toBe(true);

            const writer = yield* remoteOf(first);

            yield* send(writer, "kept", "one", { type: "T", body: {} });
            yield* send(writer, "kept", "two", { type: "T", body: {} });

            const before = standIn.rows();
            const reader = yield* remoteOf(each.make(standIn));

            expect(standIn.rows(), `${each.id}: a second construction changes no row`).toEqual(
              before,
            );
            expect(
              (yield* logOf(reader))
                .filter((entry) => entry.stream === "kept")
                .map((entry) => entry.id),
              `${each.id}: a second construction keeps every entry`,
            ).toEqual(["one", "two"]);
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- F3: what the class sends

/** What F3 draws: appends over two streams, some with an expected revision, a word with text of every UTF-8 width, and where a read starts. */
const sendTexture = Arbitrary.all({
  moves: Arbitrary.array(
    Arbitrary.all({ stream: between(0, 1), id: between(0, 2), expected: between(-1, 3) }),
    {
      minLength: 1,
      maxLength: 10,
    },
  ),
  word: textBetween([...NAME_CHARS, "é", "€", "😀"], 1, 12),
  after: between(0, 3),
});

/** A value written by `schema` as it reads back: decoded and written again, so a value the wire would not write is told apart. */
const rewritten = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: unknown): unknown =>
  Schema.encodeUnknownSync(schema)(Schema.decodeUnknownSync(schema)(value));

/** The revision a read's success line holds, or nothing for its end. */
const revisionOf = (line: unknown): unknown =>
  Predicate.hasProperty(line, "value") && Predicate.hasProperty(line.value, "revision")
    ? line.value.revision
    : undefined;

/** A one-value answer as RPC carries it: what a structured clone and JSON both keep, and exactly what the wire's schema writes. */
const expectOneValue = <S extends Schema.Codec<unknown, unknown>>(
  label: string,
  schema: S,
  answer: unknown,
) => {
  expect(structuredClone(answer), `${label}: a structured clone keeps it`).toEqual(answer);
  expect(JSON.parse(JSON.stringify(answer)), `${label}: it is JSON`).toEqual(answer);
  expect(rewritten(schema, answer), `${label}: it is what the wire writes`).toEqual(answer);
};

/** A read's or a list's answer as RPC carries it: a byte stream, whose bytes are the wire's lines, each its JSON and a newline. Gives the lines. */
const expectLines = <S extends Schema.Codec<unknown, unknown>>(
  label: string,
  schema: S,
  answer: unknown,
) =>
  Effect.gen(function* () {
    expect(answer instanceof ReadableStream, `${label}: a stream`).toBe(true);
    expect(
      Result.isSuccess(Result.try(() => carried(answer))),
      `${label}: a byte stream, as RPC carries one`,
    ).toBe(true);

    const text = yield* bodyText(answer);
    const parts = text.split("\n");
    const lines = parts.slice(0, -1).map((line): unknown => JSON.parse(line));

    expect(parts.at(-1), `${label}: the body ends with a newline`).toBe("");
    expect(text, `${label}: each line is the wire's JSON of a value and a newline, in order`).toBe(
      lines.map((line) => `${JSON.stringify(rewritten(schema, line))}\n`).join(""),
    );

    return lines;
  });

// F3. Plant: make the body with `Stream.toReadableStreamWith` (a default stream: the BYOB check fails); end the lines with no newline.
it.effect.prop(
  "F3 every answer of the class is what RPC carries: an append and a wait resolve to JSON a structured clone keeps, exactly as the wire writes it; a read and a list resolve to a byte stream whose bytes are the wire's lines, each its JSON and a newline, in order; a read's entries come in revision order and its end is its last line, a storage failure included",
  { texture: sendTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { object } = constructed(standIn, { limits: { bytes: 400 } });
        const streams = ["s/a", "s/b"] as const;

        for (const [at, move] of texture.moves.entries()) {
          const answer = yield* Effect.promise(() =>
            object.append({
              stream: Arr.getUnsafe(streams, move.stream),
              id: `${Arr.getUnsafe(IDS, move.id)}-${texture.word}`,
              type: "T",
              body: JSON.stringify({ word: texture.word, pad: "x".repeat(at * 40) }),
              metadata: JSON.stringify({ word: texture.word }),
              ...(move.expected < 0 ? {} : { expectedRevision: move.expected }),
            }),
          );

          expectOneValue(`append ${at}`, Appended, answer);
        }

        for (const stream of streams) {
          const lines = yield* expectLines(
            `read ${stream}`,
            Line,
            yield* Effect.promise(() => object.read({ stream, after: texture.after })),
          );

          expect(
            lines.map(revisionOf),
            `read ${stream}: in revision order, after ${texture.after}`,
          ).toEqual(lines.map((_, index) => texture.after + index + 1));

          // A wait on a stream that holds an entry answers at once; one on an empty stream would hold its turn.
          if (
            (yield* expectLines(
              `read ${stream} from 0`,
              Line,
              yield* Effect.promise(() => object.read({ stream, after: 0 })),
            )).length > 0
          ) {
            expectOneValue(
              `wait ${stream}`,
              Waited,
              yield* Effect.promise(() => object.wait({ stream, after: 0, reader: "r" })),
            );
          }
        }

        yield* expectLines(
          "streams",
          Name,
          yield* Effect.promise(() => object.streams({ prefix: "s/" })),
        );

        // A storage failure: the append's answer and the read's last line, as the wire writes them.
        standIn.arm({ at: "begin" }, new Error("the storage broke"));
        expectOneValue(
          "an append the storage failed",
          Appended,
          yield* Effect.promise(() =>
            object.append({
              stream: "s/a",
              id: `broken-${texture.word}`,
              type: "T",
              body: "{}",
              metadata: "{}",
            }),
          ),
        );
        standIn.arm({ at: "exec", n: 1 }, new Error("the storage broke"));

        const broken = yield* expectLines(
          "a read the storage failed",
          Line,
          yield* Effect.promise(() => object.read({ stream: "s/a", after: 0 })),
        );

        expect(
          broken.map((line) => (Predicate.hasProperty(line, "_tag") ? line._tag : undefined)),
          "the read's end is its one line",
        ).toEqual(["Failure"]);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- F4: where the platform's module does not load

// F4 (ticket 4077). Alchemy loads a Worker in Node before it plans, where `cloudflare:workers` never loads. Plant: a stand-in class whose constructor does
// nothing, as Alchemy's own.
it.effect(
  "F4 scenario: where `cloudflare:workers` does not load, the entry point loads and an app's class of LedgerObject is defined, and making an object throws an error whose cause is the load's failure, before the Waker is asked for",
  () =>
    // scenario: there is one module that fails to load; a drawn input says nothing more.
    Effect.scoped(
      Effect.gen(function* () {
        const refused = new Error("no such module here");

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            vi.resetModules();
            vi.doMock("cloudflare:workers", () => {
              throw refused;
            });
          }),
          () =>
            Effect.sync(() => {
              vi.doUnmock("cloudflare:workers");
              vi.resetModules();
            }),
        );

        const entry = yield* Effect.promise(() => import("./index.ts"));
        const asked = vi.fn(() => readers().waker);
        const Class = class extends entry.LedgerObject(defaults, { waker: asked }) {};
        const standIn = yield* standInScoped();
        const made = Result.try(() => new Class(standIn.state, {}));
        const thrown = Result.isFailure(made) ? made.failure : undefined;

        expect(thrown, "making an object throws").toBeInstanceOf(Error);
        expect(causes(thrown), "the load's failure is under its cause").toContain(refused);
        expect(asked).not.toHaveBeenCalled();
      }),
    ),
);
