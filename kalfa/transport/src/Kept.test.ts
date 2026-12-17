// K1 to K3: the hello's own schemas, built around the app's schema, and the gateway's held attachment, built around the app's note
// schema. Each is built once for each app schema, never shared by two app schemas, and not kept once the app drops its schema
// (2754). The laws see the built schemas through a format that records every schema `codecFor` is asked for, and an attachment
// in memory that records every schema it is handed: a built hello schema is a struct whose `proof` is the app's schema, and a
// built answer schema is a union whose first member's `answer` is the app's.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
} from "effect";

import type { Attached } from "./cloudflare/internal/attachment.ts";
import * as Held from "./cloudflare/internal/held.ts";
import { Format, Transport } from "./index.ts";
import {
  dialing,
  helloCases,
  helloDraw,
  notification,
  parsed,
  Proof,
  recordFrom,
  runHello,
  SEED,
  seed,
  signed,
  SignInAnswer,
  valueClasses,
  VALUE_CLASSES,
} from "./Transport.test-support.ts";
import type { Plain } from "./Transport.test-support.ts";

/** JSON-RPC, with every schema `codecFor` is asked for handed to `seen` first. */
const recordingFormat = (seen: (schema: unknown) => void): Layer.Layer<Format> =>
  Layer.effect(
    Format,
    Effect.map(Format, (real) =>
      Format.of({
        ...real,
        codecFor: (schema) => {
          seen(schema);

          return real.codecFor(schema);
        },
      }),
    ),
  ).pipe(Layer.provide(Format.layerJsonRpc));

/** The app's schema inside a built hello schema: a struct of versions, features and the proof. */
const proofIn = (schema: unknown): Option.Option<unknown> =>
  Predicate.hasProperty(schema, "fields") &&
  Predicate.hasProperty(schema.fields, "versions") &&
  Predicate.hasProperty(schema.fields, "proof")
    ? Option.some(schema.fields.proof)
    : Option.none();

/** The app's schema inside a built answer schema: a union whose first member is the answer's struct. */
const answerIn = (schema: unknown): Option.Option<unknown> => {
  const first: unknown =
    Predicate.hasProperty(schema, "members") && Array.isArray(schema.members)
      ? schema.members[0]
      : undefined;

  return Predicate.hasProperty(first, "fields") && Predicate.hasProperty(first.fields, "answer")
    ? Option.some(first.fields.answer)
    : Option.none();
};

/** A socket's attachment in memory, kept as the platform keeps it: encoded, and cloned. Every schema it is handed goes to `seen`. */
const attachment = (
  seen: (schema: unknown) => void,
): Pick<Attached, "getAttachment" | "setAttachment"> => {
  let kept: unknown = undefined;

  return {
    setAttachment: (schema, value) =>
      Effect.suspend(() => {
        seen(schema);

        return Schema.encodeEffect(schema)(value).pipe(
          Effect.orDie,
          Effect.map((encoded) => {
            kept = structuredClone(encoded);
          }),
        );
      }),
    getAttachment: (schema) =>
      Effect.suspend(() => {
        seen(schema);

        return Effect.orDie(Schema.decodeUnknownEffect(schema)(kept));
      }),
  };
};

/** The rest of the state a note is held with. */
const STATE = { id: "c1", traceFrames: false, closing: false, frames: 0 };

/** One app schema and one value of it. */
interface AppSchema {
  readonly name: string;
  readonly schema: Plain;
  readonly value: unknown;
}

/**
 * (s) The app schemas of a run: the test app's proof, a module constant, and one struct for each class of value (a) to (d), made
 * new in every run, so both a schema used before and one never seen are reached. All are structs: a key every struct shares would
 * mix them up (u).
 */
const appSchemas = (draw: Parameters<typeof helloCases>[0]): ReadonlyArray<AppSchema> => [
  { name: "the test app's proof", schema: Proof, value: signed(draw.nonce) },
  ...valueClasses(draw.seeds).map((klass) => ({
    name: klass.name,
    schema: Schema.Struct({ key: Schema.String, signature: klass.schema }),
    value: { key: "ed25519:AAAA", signature: Arr.getUnsafe(klass.values, 0) },
  })),
];

/** A value in its JSON form under its schema, as a frame holds it. */
const jsonOf = (each: AppSchema) =>
  Schema.encodeUnknownSync(Schema.toCodecJson(each.schema))(each.value);

/** The value of a frame's `params`. */
const frameValue = (frame: string) => recordFrom(parsed(frame).params).value;

/** Built schemas, grouped by the app schema inside them. */
const grouped = () => {
  const built = new Map<unknown, Set<unknown>>();

  return {
    built,
    add: (app: unknown, schema: unknown) =>
      built.set(app, (built.get(app) ?? new Set()).add(schema)),
  };
};

// K1. Plant: build the hello schema per call at connect's own call only (r); drop the cache of the answer schema (s); drop the
// cache of the held schema (s).
it.effect.prop(
  "K1 one app schema, one built schema: over two hellos of every app (client and gateway) and two reads and writes of every note, each app schema has one built hello schema, one built answer schema and one held schema, the same object every time",
  { draw: helloDraw },
  ({ draw }) => {
    const hellos = grouped();
    const answers = grouped();

    const seen = (schema: unknown) => {
      Option.map(proofIn(schema), (app) => hellos.add(app, schema));
      Option.map(answerIn(schema), (app) => answers.add(app, schema));
    };

    return Effect.gen(function* () {
      const cases = helloCases(draw);
      const harness = yield* dialing;

      for (const each of [...cases, ...cases]) {
        yield* runHello(harness, each);
      }

      expect([...hellos.built.keys()], "every app's proof had a hello schema built").toEqual(
        expect.arrayContaining(cases.map(({ app }) => app.proof)),
      );
      expect(
        [...hellos.built].filter(([, built]) => built.size !== 1).map(([, built]) => built.size),
        "one hello schema for each app",
      ).toEqual([]);
      expect([...answers.built.keys()], "the answer schema is the app's").toEqual([SignInAnswer]);
      expect(
        [...answers.built.values()].map((built) => built.size),
        "one answer schema for the app",
      ).toEqual([1]);

      for (const each of appSchemas(draw)) {
        const held = new Set<unknown>();
        const socket = attachment((schema) => held.add(schema));

        for (const _ of [1, 2]) {
          yield* Held.writeNote(socket, each.schema, STATE, each.value);
          const read = yield* Held.readNote(socket, each.schema);
          expect(
            Schema.encodeUnknownSync(Schema.toCodecJson(each.schema))(read.note),
            `${each.name}: the note`,
          ).toEqual(jsonOf(each));
        }

        expect(held.size, `${each.name}: one held schema`).toBe(1);
      }
    }).pipe(Effect.provide(recordingFormat(seen)));
  },
  { arbitrary: { seed: SEED, runs: 100 } },
);

// K2. Plant: one slot for every app schema (`let last`); a key every struct shares (`schema.ast._tag`).
it.effect.prop(
  "K2 two app schemas never share a built schema: used in turn (hello under A, then B, answer under A, then B, and the same for notes), each built schema holds its own app's schema, and each value read back under its own schema is the value written",
  { draw: helloDraw },
  ({ draw }) => {
    let using: unknown = undefined;
    const wrong: Array<string> = [];

    const seen = (schema: unknown) => {
      for (const inside of [proofIn(schema), answerIn(schema)]) {
        if (Option.isSome(inside) && inside.value !== using) {
          wrong.push("a built schema holds another app's schema");
        }
      }
    };

    return Effect.gen(function* () {
      const apps = appSchemas(draw);
      // (u) Each app beside the next, both ways round: two structs, and a value of the first the second refuses.
      const pairs = apps
        .flatMap((first, index) => {
          const second = Arr.getUnsafe(apps, (index + 1) % apps.length);

          return [
            [first, second],
            [second, first],
          ] as const;
        })
        .filter(([first, second]) => !Schema.is(second.schema)(first.value));

      expect(pairs.length, "pairs whose values do not cross are reached").toBeGreaterThanOrEqual(
        VALUE_CLASSES.length,
      );

      for (const pair of pairs) {
        for (const each of pair) {
          using = each.schema;
          const hello = yield* Transport.accept({ versions: [1], hello: each.schema })(
            notification("hello", {
              versions: [1],
              features: [],
              proof: Schema.decodeUnknownSync(Schema.Json)(jsonOf(each)),
            }),
          );
          expect(
            Schema.encodeUnknownSync(Schema.toCodecJson(each.schema))(hello.proof),
            `${each.name}: the proof`,
          ).toEqual(jsonOf(each));
        }

        for (const each of pair) {
          using = each.schema;
          const frame = yield* Transport.answer(each.schema)({
            version: 1,
            ping: Duration.millis(1),
            answer: each.value,
          });
          expect(recordFrom(frameValue(frame)).answer, `${each.name}: the answer`).toEqual(
            jsonOf(each),
          );
        }

        const sockets = pair.map(() => attachment(() => undefined));

        for (const [index, each] of pair.entries()) {
          yield* Held.writeNote(Arr.getUnsafe(sockets, index), each.schema, STATE, each.value);
        }

        for (const [index, each] of pair.entries()) {
          const read = yield* Held.readNote(Arr.getUnsafe(sockets, index), each.schema);
          expect(
            Schema.encodeUnknownSync(Schema.toCodecJson(each.schema))(read.note),
            `${each.name}: the note`,
          ).toEqual(jsonOf(each));
        }
      }

      expect(wrong, "each built schema holds its own app's schema").toEqual([]);
    }).pipe(Effect.provide(recordingFormat(seen)));
  },
  { arbitrary: { seed: SEED, runs: 100 } },
);

/** How many app schemas K3 makes and drops. */
const DROPPED = 200;

/** (g) Makes app schemas, uses each through the gateway's three steps and a held note, and keeps only weak references. */
const useAndDrop = (seeds: Parameters<typeof valueClasses>[0], refs: Array<WeakRef<object>>) => {
  const keep = (schema: unknown) => {
    if (Predicate.isObjectKeyword(schema)) {
      refs.push(new WeakRef(schema));
    }
  };

  // The format keeps no schema: it holds a weak reference to each built one and hands it on.
  const seen = (schema: unknown) => {
    if (Option.isSome(proofIn(schema)) || Option.isSome(answerIn(schema))) {
      keep(schema);
    }
  };

  return Effect.gen(function* () {
    const made = valueClasses(seeds)
      .flatMap((klass) => klass.values.map((signature) => ({ klass, signature })))
      .slice(0, DROPPED);

    for (const { klass, signature } of made) {
      const schema: Plain = Schema.Struct({ key: Schema.String, signature: klass.schema });
      const value = { key: "ed25519:AAAA", signature };
      keep(schema);

      yield* Transport.challenge(schema)(value);
      const proof = Schema.decodeUnknownSync(Schema.Json)(
        Schema.encodeUnknownSync(Schema.toCodecJson(schema))(value),
      );
      yield* Transport.accept({ versions: [1], hello: schema })(
        notification("hello", { versions: [1], features: [], proof }),
      );
      yield* Transport.answer(schema)({ version: 1, ping: Duration.millis(1), answer: value });

      const socket = attachment(keep);
      yield* Held.writeNote(socket, schema, STATE, value);
      yield* Held.readNote(socket, schema);
    }

    return made.length;
  }).pipe(Effect.provide(recordingFormat(seen)));
};

// K3. Plant: a Map in place of the WeakMap in any one builder (hello, answer case, answer, held); a module array of built schemas.
it("K3 nothing is kept for an app schema the app dropped: 200 app schemas made, used through challenge, accept, answer and a held note, then dropped, are all collected, with every schema built from them", async () => {
  setFlagsFromString("--expose-gc");
  const gc: () => void = runInNewContext("gc");
  const seeds = await Effect.runPromise(
    Arbitrary.sampleEffect(seed, { count: Math.ceil(DROPPED / VALUE_CLASSES.length), seed: SEED }),
  );
  const refs: Array<WeakRef<object>> = [];
  const made = await Effect.runPromise(useAndDrop(seeds, refs));

  // A WeakRef keeps its value alive until the task that made it ends: let it end, then collect.
  await new Promise((done) => setTimeout(done, 10));
  gc();

  expect(made, "every app schema is made").toBe(DROPPED);
  expect(
    refs.length,
    "the app schema, its hello, answer and held schemas are each seen",
  ).toBeGreaterThanOrEqual(4 * DROPPED);
  expect(refs.filter((ref) => ref.deref() !== undefined).length, "none is kept").toBe(0);
});

// K4. Plant: `codecFor` builds a new codec per call (`Schema.toCodecJson(schema)` with no cache); one slot for every schema.
it.effect.prop(
  "K4 the JSON-RPC format's codec is built once per schema: codecFor gives the same codec every time it is asked for one schema, a different codec for each of two schemas, and each codec writes and reads its own schema's value",
  { draw: helloDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const format = yield* Format;
      const apps = appSchemas(draw);
      const codecs = apps.map((each) => format.codecFor(each.schema));

      for (const [index, each] of apps.entries()) {
        const codec = Arr.getUnsafe(codecs, index);
        expect(format.codecFor(each.schema), `${each.name}: the same codec`).toBe(codec);

        const written = Schema.encodeUnknownSync(codec)(each.value);
        expect(written, `${each.name}: written as JSON`).toEqual(jsonOf(each));
        expect(
          Schema.encodeUnknownSync(codec)(Schema.decodeUnknownSync(codec)(written)),
          `${each.name}: read back`,
        ).toEqual(written);
      }

      expect(new Set(codecs).size, "a different codec for each schema").toBe(apps.length);
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

/** (g) Makes app schemas, asks one live format for each one's codec and writes a value with it, and keeps only weak references. */
const codecsDropped = (
  format: Format["Service"],
  seeds: Parameters<typeof valueClasses>[0],
  refs: Array<WeakRef<object>>,
) => {
  const made = valueClasses(seeds)
    .flatMap((klass) => klass.values.map((signature) => ({ klass, signature })))
    .slice(0, DROPPED);

  for (const { klass, signature } of made) {
    const schema: Plain = Schema.Struct({ key: Schema.String, signature: klass.schema });
    const codec = format.codecFor(schema);
    Schema.encodeUnknownSync(codec)({ key: "ed25519:AAAA", signature });
    refs.push(new WeakRef(schema), new WeakRef(codec));
  }

  return made.length;
};

// K5. Plant: a Map in place of the WeakMap of `Format.layerJsonRpc`'s codecs.
it("K5 a format that lives on keeps nothing for an app schema the app dropped: 200 app schemas whose codecs one JSON-RPC format built, then dropped while the format is still held, are all collected, with their codecs", async () => {
  setFlagsFromString("--expose-gc");
  const gc: () => void = runInNewContext("gc");
  const seeds = await Effect.runPromise(
    Arbitrary.sampleEffect(seed, { count: Math.ceil(DROPPED / VALUE_CLASSES.length), seed: SEED }),
  );
  // One format, built once and held to the end of the law, as an app holds its layer for its whole life.
  const format = await Effect.runPromise(
    Effect.scoped(Effect.map(Layer.build(Format.layerJsonRpc), Context.get(Format))),
  );
  const refs: Array<WeakRef<object>> = [];
  const made = codecsDropped(format, seeds, refs);

  // A WeakRef keeps its value alive until the task that made it ends: let it end, then collect.
  await new Promise((done) => setTimeout(done, 10));
  gc();

  expect(made, "every app schema is made").toBe(DROPPED);
  expect(refs.length, "each app schema and its codec are seen").toBe(2 * DROPPED);
  expect(refs.filter((ref) => ref.deref() !== undefined).length, "none is kept").toBe(0);
  expect(format.codecFor(Proof), "the format is still held and still caches").toBe(
    format.codecFor(Proof),
  );
});
