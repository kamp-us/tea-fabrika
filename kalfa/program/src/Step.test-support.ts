// What the delivery laws share: a program whose step records the `Program.Step` it reads, a reporter that records the `Program.Step` in the context of
// each report, the generators the plan names ((a) to (g)), and the runs that feed a program plain values and deliveries. The program's laws may not
// import the Ledger (law P1), so the id alphabet is drawn here, the way the Ledger's own test support draws it.
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  ErrorReporter,
  Exit,
  Layer,
  Option,
  Schema,
  Stream,
} from "effect";
import { WebCrypto } from "effect/crypto";

import { Journal, Program, State } from "./index.ts";
import { labelled } from "./internal/Labelled.test-support.ts";
import type { Labelled } from "./internal/process.ts";
import { SEED, word } from "./Program.test-support.ts";

export { SEED };

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(
    Arbitrary.map((index) => {
      const found = choices[index];

      if (found === undefined) {
        throw new Error("pick drew an index outside its choices");
      }

      return found;
    }),
  );

/** A delivery id's alphabet: letters, digits, `_`, `.`, `:` and `-`. */
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-"];

const deliveryId = Schema.decodeUnknownSync(Program.DeliveryId);

/** A text of the alphabet, `minimum` to `maximum` characters long. */
const idOf = (minimum: number, maximum: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(ALPHABET), { minLength: minimum, maxLength: maximum }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

/** A UUID, as a new id looks. */
const UUID = "3b241101-e2bb-4255-8caf-4136c566a962";

// ---- (c) the ids the code that reads an inbox hands in, the edges always among them

/** Good ids: drawn ones, and the edges: one character, 255 characters, a child id holding `.` and `:`, and a UUID. */
export const goodIds: Arbitrary.Arbitrary<ReadonlyArray<string>> = Arbitrary.all({
  drawn: Arbitrary.array(idOf(1, 40), { maxLength: 6 }),
  one: idOf(1, 1),
  long: idOf(255, 255),
  name: word,
  parent: word,
}).pipe(
  Arbitrary.map(({ drawn, one, long, name, parent }) => [
    ...drawn,
    one,
    long,
    `${name}.h:${parent}`,
    UUID,
  ]),
);

// ---- (g) ids that are no delivery id, sent past the types

/** Bad ids: the empty text, 256 characters, a process name's `/`, a space, an `é`, and a number, each with drawn neighbors. */
export const badIds: Arbitrary.Arbitrary<ReadonlyArray<unknown>> = Arbitrary.all({
  long: idOf(256, 256),
  left: idOf(1, 8),
  right: idOf(1, 8),
}).pipe(
  Arbitrary.map(({ long, left, right }) => [
    "",
    long,
    `${left}/${right}`,
    `${left} ${right}`,
    `${left}é${right}`,
    7,
  ]),
);

// ---- (h) known random bytes, so a law knows each new id before it is made

/** The random bytes of each new id, 16 a piece, for 1 to 20 messages. */
export const byteDraws: Arbitrary.Arbitrary<ReadonlyArray<ReadonlyArray<number>>> = Arbitrary.array(
  Arbitrary.array(between(0, 255), { minLength: 16, maxLength: 16 }),
  { minLength: 1, maxLength: 20 },
);

/**
 * The UUID version 4 made from 16 bytes, as RFC 9562 writes it: the version nibble set to 4, the variant bits to `10`, lowercase hex in groups of
 * 8, 4, 4, 4 and 12.
 */
export const uuidFrom = (bytes: ReadonlyArray<number>): string => {
  const hex = bytes
    .map((byte, index) =>
      index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte,
    )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
};

/** A WebCrypto whose random bytes are the given chunks, one per call, in order: a law swaps it in with `WebCrypto.layer`. */
export const knownCrypto = (
  chunks: ReadonlyArray<ReadonlyArray<number>>,
): typeof globalThis.crypto => {
  let next = 0;

  return Object.assign(Object.create(globalThis.crypto), {
    getRandomValues: (array: Uint8Array): Uint8Array => {
      array.set((chunks[next] ?? []).slice(0, array.length));
      next += 1;

      return array;
    },
  });
};

// ---- (d) metadata: drawn JSON records whose slots always include the named ones, `__proto__` as an own key

const json = Arbitrary.schema(Schema.Json);

/** A metadata record, made by `JSON.parse` as the code that reads an inbox makes it, so `__proto__` is an own key. */
const metadata: Arbitrary.Arbitrary<Program.Metadata> = Arbitrary.all({
  drawn: Arbitrary.schema(Schema.Record(Schema.String, Schema.Json)),
  identity: json,
  program: json,
  telemetry: json,
  proto: json,
  ctor: json,
}).pipe(
  Arbitrary.map(({ drawn, identity, program, telemetry, proto, ctor }) => {
    const slots: ReadonlyArray<readonly [string, Schema.Json]> = [
      ...Object.entries(drawn),
      ["identity", identity],
      ["program", program],
      ["telemetry", telemetry],
      ["__proto__", proto],
      ["constructor", ctor],
    ];

    return Schema.decodeUnknownSync(Program.Metadata)(
      JSON.parse(
        `{${slots.map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(",")}}`,
      ),
    );
  }),
);

// ---- the program

/** One message: its number in the run, and how its step ends. */
export const Tap = Schema.TaggedStruct("tap", {
  n: Schema.Int,
  ending: Schema.Literals(["ok", "fail", "same", "die"]),
});

export type Tap = typeof Tap.Type;

type Ending = Tap["ending"];

/** The typed error a `fail` step ends with. */
export class Torn extends Schema.TaggedError<Torn, { readonly brand: unique symbol }>()("Torn", {
  n: Schema.Int,
}) {}

/** The one error object every `same` step fails with, as a module-level error is in an app. */
export const shared = new Torn({ n: -1 });

/** How many steps ended well. */
const Count = State.make("count", { schema: Schema.Finite, defaultValue: () => 0 });

/** The number of the last step that ended well. */
const Last = State.make("last", { schema: Schema.Finite, defaultValue: () => -1 });

/** What a step read from `Program.Step`, with the number of its message. */
export interface Read {
  readonly n: number;
  readonly id: Program.DeliveryId;
  readonly metadata: Program.Metadata;
}

/** What the outputs show. */
interface Shows {
  readonly count: number;
  readonly last: number;
}

/** The step every program here takes: it records the `Program.Step` it reads, counts, and ends as its message says. */
const tapping = (reads: Array<Read>) =>
  function* (tap: Tap) {
    const step = yield* Program.Step;

    reads.push({ n: tap.n, id: step.id, metadata: step.metadata });
    yield* Count.update((count) => count + 1);
    yield* Last.set(tap.n);

    if (tap.ending === "fail") {
      return yield* new Torn({ n: tap.n });
    }

    if (tap.ending === "same") {
      return yield* shared;
    }

    if (tap.ending === "die") {
      return yield* Effect.die(`defect ${tap.n}`);
    }
  };

const totals = function* () {
  return { count: yield* Count, last: yield* Last };
};

const Totals = Schema.Struct({ count: Schema.Finite, last: Schema.Finite });

/** The program the delivery laws run. */
const taps = (reads: Array<Read>) =>
  Program.make("taps").pipe(Program.inputs(Tap, tapping(reads)), Program.outputs(Totals, totals));

/** The same program with an init, which runs in no step. */
const tapsWithInit = (reads: Array<Read>) =>
  Program.make("taps").pipe(
    Program.init(function* () {
      yield* Count.update((count) => count);
    }),
    Program.inputs(Tap, tapping(reads)),
    Program.outputs(Totals, totals),
  );

// ---- what is fed

/** One value of the input stream, as a law draws it: a plain message, a delivery with an id, or a delivery with metadata only. */
export type Feed =
  | { readonly kind: "plain"; readonly tap: Tap }
  | {
      readonly kind: "delivered";
      readonly tap: Tap;
      readonly id: Program.DeliveryId;
      readonly metadata: Program.Metadata;
    }
  | { readonly kind: "unnamed"; readonly tap: Tap; readonly metadata: Program.Metadata };

const tapAt = (n: number, ending: Ending = "ok"): Tap => Tap.make({ n, ending });

/** The value the input stream carries for a fed item. */
export const valueOf = (feed: Feed): Tap | Program.Delivery<Tap> => {
  switch (feed.kind) {
    case "plain":
      return feed.tap;
    case "delivered":
      return Program.deliver(feed.tap, { id: feed.id, metadata: feed.metadata });
    default:
      return Program.deliver(feed.tap, { metadata: feed.metadata });
  }
};

/** (a) 1 to 20 plain messages. */
export const plainDraws: Arbitrary.Arbitrary<number> = between(1, 20);

/** The plain messages of a draw. */
export const plainFeeds = (size: number, from = 0): ReadonlyArray<Feed> =>
  Array.from({ length: size }, (_, index) => ({ kind: "plain", tap: tapAt(from + index) }));

/** (c) and (d): every good id handed in, each with a drawn metadata record or the empty one, in turn. */
export const deliveredDraws = Arbitrary.all({
  ids: goodIds,
  metadatas: Arbitrary.array(metadata, { minLength: 1, maxLength: 4 }),
});

export const deliveredFeeds = (
  draw: typeof deliveredDraws extends Arbitrary.Arbitrary<infer A> ? A : never,
): ReadonlyArray<Feed> => {
  const metadatas = [{}, ...draw.metadatas];

  return draw.ids.map((id, n) => ({
    kind: "delivered",
    tap: tapAt(n),
    id: deliveryId(id),
    metadata: metadatas[n % metadatas.length] ?? {},
  }));
};

/** One drawn value of a mixed stream, before it is numbered. */
const mixedOne = Arbitrary.all({
  kind: pick(["plain", "delivered", "unnamed"] as const),
  id: idOf(1, 40),
  metadata,
  ok: pick([true, false]),
});

/**
 * (e) and (f): a mixed stream, with a fixed run of the classes no draw may miss put at a drawn place: a delivery, then a plain value after it, then a
 * delivery with no id, then one id handed twice in a row, the second time with the first one's metadata object. With `failing`, steps also fail typed
 * at drawn places, and one step dies at a drawn place, or none does.
 */
export const mixedDraws = Arbitrary.all({
  drawn: Arbitrary.array(mixedOne, { maxLength: 12 }),
  at: between(0, 12),
  id: idOf(1, 40),
  twice: idOf(1, 40),
  first: metadata,
  second: metadata,
  dies: between(-1, 16),
});

type MixedDraw = typeof mixedDraws extends Arbitrary.Arbitrary<infer A> ? A : never;

export const mixedFeeds = (draw: MixedDraw, failing: boolean): ReadonlyArray<Feed> => {
  const fixed = [
    { kind: "delivered", id: draw.id, metadata: draw.first, ok: true },
    { kind: "plain", id: "", metadata: {}, ok: true },
    { kind: "unnamed", id: "", metadata: draw.second, ok: true },
    { kind: "delivered", id: draw.twice, metadata: draw.second, ok: true },
    { kind: "delivered", id: draw.twice, metadata: draw.second, ok: !failing },
  ] as const;
  const at = Math.min(draw.at, draw.drawn.length);
  const all = [...draw.drawn.slice(0, at), ...fixed, ...draw.drawn.slice(at)];

  return all.map((one, n): Feed => {
    const ending: Ending = !failing ? "ok" : n === draw.dies ? "die" : one.ok ? "ok" : "fail";
    const tap = tapAt(n, ending);

    switch (one.kind) {
      case "plain":
        return { kind: "plain", tap };
      case "delivered":
        return { kind: "delivered", tap, id: deliveryId(one.id), metadata: one.metadata };
      default:
        return { kind: "unnamed", tap, metadata: one.metadata };
    }
  });
};

/** The fed items whose steps run: all of them, up to and including the one that dies. */
export const ran = (feeds: ReadonlyArray<Feed>): ReadonlyArray<Feed> => {
  const dies = feeds.findIndex((feed) => feed.tap.ending === "die");

  return dies === -1 ? feeds : feeds.slice(0, dies + 1);
};

/** What the plain fold of the same messages shows: one output after each step that ended well, up to the one that dies. */
export const folded = (feeds: ReadonlyArray<Feed>): ReadonlyArray<Shows> => {
  const shown: Array<Shows> = [];
  let count = 0;

  for (const feed of ran(feeds)) {
    if (feed.tap.ending === "ok") {
      count += 1;
      shown.push({ count, last: feed.tap.n });
    }
  }

  return shown;
};

// ---- the recording reporter: what `Program.Step` holds in the context of each report

/** One report: the typed errors' numbers, and the `Program.Step` the reporting fiber's context held. */
interface Heard {
  readonly torn: ReadonlyArray<number>;
  readonly step: Option.Option<Program.Step["Service"]>;
}

const hearing = () => {
  const heard: Array<Heard> = [];

  const layer = ErrorReporter.layer([
    ErrorReporter.make(({ cause, fiber }) => {
      heard.push({
        torn: cause.reasons.flatMap((reason) =>
          Cause.isFailReason(reason) && Schema.is(Torn)(reason.error) ? [reason.error.n] : [],
        ),
        step: Context.getOption(fiber.context, Program.Step),
      });
    }),
  ]);

  return { layer, heard };
};

// ---- the runs

/** What one process did: what each step read, what it showed, what the reporter heard, and how it ended. */
export interface Fed {
  readonly reads: ReadonlyArray<Read>;
  readonly outputs: ReadonlyArray<Shows>;
  readonly heard: ReadonlyArray<Heard>;
  readonly exit: Exit.Exit<void, unknown>;
}

/** The input stream of fed values, a turn given to the other processes after each one. */
const streamOf = (values: ReadonlyArray<Tap | Program.Delivery<Tap>>) =>
  Stream.fromIterable(values).pipe(Stream.tap(() => Effect.yieldNow));

/** Runs one process of `taps` on the values, under the memory journal it is given and the recording reporter. */
const oneProcess = (values: ReadonlyArray<Tap | Program.Delivery<Tap>>, options: Options) =>
  Effect.gen(function* () {
    const reads: Array<Read> = [];
    const outputs: Array<Shows> = [];
    const ear = hearing();

    const exit = yield* streamOf(values).pipe(
      options.init ? tapsWithInit(reads)() : taps(reads)(),
      Stream.runForEach((shown) => Effect.sync(() => outputs.push(shown))),
      Effect.provide(ear.layer),
      Effect.exit,
    );

    return { reads, outputs, heard: ear.heard, exit } satisfies Fed;
  });

/** Whether the program has an init, and the WebCrypto it mints ids from, when not the global one. */
interface Options {
  readonly init: boolean;
  readonly crypto?: typeof globalThis.crypto;
}

/** Runs one process on the values, on its own memory journal, with the WebCrypto it is given. */
export const feed = (
  values: ReadonlyArray<Tap | Program.Delivery<Tap>>,
  options: Options = { init: false },
) =>
  oneProcess(values, options).pipe(
    Effect.provide(
      Journal.layerMemory.pipe(
        Layer.provideMerge(
          options.crypto === undefined
            ? WebCrypto.layer(globalThis.crypto)
            : WebCrypto.layer(options.crypto),
        ),
      ),
    ),
  );

/** Runs two processes of one program side by side, under one memory journal. */
export const feedTwo = (first: ReadonlyArray<Tap>, second: ReadonlyArray<Tap>) =>
  // Two raw runs of one program under one memory journal are one process (2142), so each gets its own journal, as two process names do.
  Effect.all(
    [
      oneProcess(first, { init: false }).pipe(Effect.provide(Layer.fresh(Journal.layerMemory))),
      oneProcess(second, { init: false }).pipe(Effect.provide(Layer.fresh(Journal.layerMemory))),
    ],
    { concurrency: 2 },
  );

/** Runs one process on the values through the package's own labelled stream, and collects each output and each refusal with the id it answers. */
export const feedLabelled = (values: ReadonlyArray<Tap | Program.Delivery<Tap>>) =>
  Effect.gen(function* () {
    const reads: Array<Read> = [];
    const shown: Array<Labelled> = [];

    const exit = yield* streamOf(values).pipe(
      labelled(taps(reads)),
      Stream.runForEach((one) => Effect.sync(() => shown.push(one))),
      Effect.provide(Journal.layerMemory.pipe(Layer.provideMerge(hearing().layer))),
      Effect.exit,
    );

    return { reads, shown, exit };
  });

/** Metadata that is no JSON record, each with a drawn slot name, sent past the types: a Date, a function, undefined, a bigint and a Map. */
export const badMetadatas: Arbitrary.Arbitrary<ReadonlyArray<unknown>> = word.pipe(
  Arbitrary.map((slot) => [
    { [slot]: new Date(0) },
    { [slot]: () => 1 },
    { [slot]: undefined },
    { [slot]: 1n },
    { [slot]: { inner: new Map() } },
  ]),
);

/** A delivery whose metadata is no JSON record, sent past the types: it is still a delivery. */
export const badMetadataDelivery = (tap: Tap, metadata: unknown): Program.Delivery<Tap> =>
  Object.assign(Program.deliver(tap, {}), { metadata });

/** A delivery whose id is no delivery id, sent past the types: it is still a delivery. */
export const badDelivery = (tap: Tap, id: unknown): Program.Delivery<Tap> =>
  Object.assign(Program.deliver(tap, { metadata: {} }), { id });

/** The message of the defect a run ended with, when it ended with one that has a message. */
export const defectMessage = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }

  const found = exit.cause.reasons.find(Cause.isDieReason);

  return found !== undefined && found.defect instanceof Error ? found.defect.message : undefined;
};

/** Whether a run ended with a defect. */
export const died = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Exit.isFailure(exit) && exit.cause.reasons.some(Cause.isDieReason);
