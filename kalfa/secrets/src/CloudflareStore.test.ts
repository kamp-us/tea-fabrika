// The laws of the Cloudflare store, the `/cloudflare` entry point (C1 to C8): it passes every shared law of a secret store, its item is a Worker
// binding's name, a read gives a non-empty text at that binding hidden and labeled with the name asked for and anything else as `Missing absent`,
// the version of every value is the running Worker version's id, a throwing env dies as the core's `StoreFailed` and shows nothing, the TURN key
// and the App key fetch through `Secrets` with one fact and one span, and no signing key may be routed here. The stand-in for a Worker is a plain
// object and a version id: Cloudflare gives a secret as a text property of the env, and the store reads nothing else. Everything runs in memory,
// so it runs on every pull request.
import { inspect } from "node:util";

import { describe, expect, it } from "@effect/vitest";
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

import * as CloudflareStore from "./CloudflareStore.ts";
import * as Errors from "./Errors.ts";
import {
  declare,
  fetchAs,
  nameAt,
  proofFor,
  type Route,
  settings,
  summary,
} from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import {
  acceptedNames,
  between,
  findable,
  found,
  holder,
  marker,
  nameTexture,
  needles,
  outcome,
  parsing,
  pick,
  quoting,
  reachable,
  reading,
  SEED,
  showsAny,
  shown,
  spanText,
  valueClasses,
  valueTexture,
  watched,
  wordValue,
} from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { MaySign } from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import * as SigningKey from "./SigningKey.ts";
import * as Store from "./Store.ts";
import * as StoreTest from "./StoreTest.ts";

/** An item as the Cloudflare store reads it. */
type Item = typeof CloudflareStore.BindingName.Type;

/** What the runtime's `version_metadata` binding holds: the running version's id, its tag and when it was made. */
interface Metadata {
  readonly id: string;
  readonly tag: string;
  readonly timestamp: string;
}

/** A Worker version's id made from a count, in the shape Cloudflare gives one: a UUID. */
const versionId = (count: number): string =>
  `0b1e0000-0000-4000-8000-${count.toString(16).padStart(12, "0")}`;

/** The metadata of the version with id `id`: a tag and a time that are never the id, so a store that reads them in place of it is caught. */
const metadataFor = (id: string): Metadata => ({
  id,
  tag: `tag-of-${id}`,
  timestamp: "2026-11-30T00:00:00.000Z",
});

/** The store's `holds` port: the laws below ask it, and the store must have one. */
const holds = holder(CloudflareStore.store);

/** An item a law reads, decoded with the store's own Schema. */
const itemOf = (text: string): Item => Schema.decodeUnknownSync(CloudflareStore.store.item)(text);

// ---- C1: the stand-in Worker, whose every put or take-out makes a new version

/** A Worker as Cloudflare runs it: each `wrangler secret put` or `delete` makes a new version, with a new env and a new id, and serves it. */
class Worker extends Context.Service<
  Worker,
  {
    readonly serving: () => { readonly env: object; readonly version: Metadata };
    readonly put: (item: string, value: string) => void;
    readonly remove: (item: string) => void;
  }
>()("@kalfa/secrets/test/Worker") {}

/** A Worker with an empty env, as the first upload of one with no secrets yet. Each build starts on its own. */
const emptyWorker: Layer.Layer<Worker> = Layer.sync(Worker, () => {
  let uploads = 1;
  let env: Readonly<Record<string, unknown>> = {};
  let version = metadataFor(versionId(uploads));

  const upload = (next: Readonly<Record<string, unknown>>) => {
    uploads += 1;
    env = next;
    version = metadataFor(versionId(uploads));
  };

  return {
    serving: () => ({ env, version }),
    put: (item, value) => upload({ ...env, [item]: value }),
    remove: (item) =>
      upload(Object.fromEntries(Object.entries(env).filter(([key]) => key !== item))),
  };
});

/** The Cloudflare store as a new isolate of the version that serves now reads it: the real store, over the real layer, built from that version. */
const onServing = Store.make({
  id: CloudflareStore.store.id,
  item: CloudflareStore.store.item,
  place: CloudflareStore.store.place,
  holds: {
    read: (item: Item, name) =>
      Worker.use((worker) =>
        holds.read(item, name).pipe(Effect.provide(CloudflareStore.layer(worker.serving()))),
      ),
  },
});

// C1. Plant: give every read one fixed version (M1b, M1g); trim the value (M1a); hand the value out as plain text (M1a); label it with the item (M1h);
// tack the item onto the version (M1e, whole store).
StoreTest.suite(
  "cloudflare",
  {
    store: onServing,
    empty: emptyWorker,
    put: (item, value) => Worker.use((worker) => Effect.sync(() => worker.put(item, value))),
    remove: (item) => Worker.use((worker) => Effect.sync(() => worker.remove(item))),
    items: ["GITHUB_APP_KEY", "TURN_KEY", "client_7f3a"],
    versions: "whole store",
  },
  { runs: 200, timeout: 60_000 },
);

// ---- C2: the binding names an item takes, and the ones it refuses

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];
const DIGITS = [..."0123456789"];
const HEAD = [...UPPER, ...LOWER, "_", "$"];
const TAIL = [...HEAD, ...DIGITS];

/** A lowercase word: a letter, then letters and digits. */
const word = Arbitrary.all({
  head: pick(LOWER),
  rest: Arbitrary.array(pick([...LOWER, ...DIGITS]), { maxLength: 6 }),
}).pipe(Arbitrary.map(({ head, rest }) => `${head}${rest.join("")}`));

/** What every binding law draws once: an identifier, the words a snake-case one is made of, where a bad character goes, and a digit. */
const bindingTexture = Arbitrary.all({
  head: pick(HEAD),
  tail: Arbitrary.array(pick(TAIL), { maxLength: 63 }),
  words: Arbitrary.array(word, { minLength: 1, maxLength: 3 }),
  at: between(0, 64),
  digit: pick(DIGITS),
});

type BindingTexture = typeof bindingTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A drawn text and its class. */
interface Case {
  readonly id: string;
  readonly text: string;
}

/** The drawn identifier: 1 to 64 characters, the first of `[A-Za-z_$]`, the rest of `[A-Za-z0-9_$]`. */
const identifier = (texture: BindingTexture): string => `${texture.head}${texture.tail.join("")}`;

/** The plan's (p): binding names the item takes, always reaching an upper-snake one, a lower one and ones that start with `$` and `_`. */
const acceptedBindings = (texture: BindingTexture): ReadonlyArray<Case> => {
  const drawn = identifier(texture);
  const lower = texture.words.join("_");

  return [
    { id: "drawn", text: drawn },
    { id: "upper snake", text: lower.toUpperCase() },
    { id: "lower", text: lower },
    { id: "a leading $", text: `$${drawn.slice(0, 63)}` },
    { id: "a leading _", text: `_${lower}`.slice(0, 64) },
  ];
};

/** A text with `inner` put inside it at the drawn place. */
const within = (text: string, inner: string, at: number): string => {
  const cut = Math.min(Math.max(at, 1), text.length);

  return `${text.slice(0, cut)}${inner}${text.slice(cut)}`;
};

/** The plan's (q): items the check refuses. Every one but the empty text is a route's item, since a route's own check refuses the empty text first. */
const refusedBindings = (texture: BindingTexture): ReadonlyArray<Case> => {
  const drawn = identifier(texture);

  return [
    ...["-", "/", ".", ":", " "].map((inner) => ({
      id: `a ${inner} inside`,
      text: within(drawn, inner, texture.at),
    })),
    { id: "a leading digit", text: `${texture.digit}${drawn}` },
    { id: "é, a letter past ASCII", text: within(drawn, "é", texture.at) },
    { id: "ı, a letter past ASCII", text: within(drawn, "ı", texture.at) },
    { id: "a secret's name", text: "github/app-key" },
  ];
};

/** What a start of `Secrets` reads besides its stores: the recorder, the kept public keys, and the Worker version that runs. */
const cloudflareDeps = (env: object, version: Metadata) =>
  Layer.mergeAll(
    MemoryStore.recorder,
    MemoryStore.publicKeys,
    CloudflareStore.layer({ env, version }),
  );

/** `Secrets.layer` over the Cloudflare store alone, its needs given. */
const cloudflareEnvironment = (
  declared: ReadonlyArray<Parameters<typeof Secrets.layer>[0]["declared"][number]>,
  routes: ReadonlyArray<Route>,
  env: object,
  version: Metadata,
) =>
  Secrets.layer({ stores: [CloudflareStore.store], declared, settings: settings(routes) }).pipe(
    Layer.provideMerge(cloudflareDeps(env, version)),
  );

/** The first typed failure of an exit, or nothing. */
const failure = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

describe("the Cloudflare store", () => {
  // C2. Plant: allow `-` in the pattern; allow a leading digit; drop the ASCII limit; use `Schema.NonEmptyString`.
  it.effect.prop(
    "C2 item: BindingName takes every ASCII JavaScript identifier and refuses a text with - / . : or a space, a leading digit, the empty text, a letter past ASCII and a secret's name, and through Secrets.layer such an item stops the start RouteRefused item, store cloudflare, naming the secret",
    { texture: bindingTexture, names: nameTexture },
    ({ texture, names }) =>
      Effect.gen(function* () {
        const accepted = acceptedBindings(texture);
        const refused = refusedBindings(texture);
        const is = Schema.is(CloudflareStore.BindingName);

        expect(
          accepted.map((each) => each.text.length <= 64 && each.text.length >= 1),
          "every accepted name is 1 to 64 characters",
        ).toEqual(accepted.map(() => true));

        for (const each of accepted) {
          expect(is(each.text), `${each.id}: ${each.text} is a binding name`).toBe(true);
          expect(
            Schema.decodeUnknownSync(CloudflareStore.store.item)(each.text),
            `${each.id}: the item is its text`,
          ).toBe(each.text);
        }

        expect(is(""), "the empty text is no binding name").toBe(false);

        const name = nameAt(names, 0);
        const secret = declare(name);
        const version = metadataFor(versionId(1));

        for (const each of refused) {
          expect(is(each.text), `${each.id}: ${each.text} is no binding name`).toBe(false);

          const exit = yield* Effect.scoped(
            Layer.build(
              cloudflareEnvironment(
                [secret],
                [{ name, store: "cloudflare", item: each.text }],
                {},
                version,
              ),
            ),
          ).pipe(Effect.exit);

          expect(
            Option.map(failure(exit), summary),
            `${each.id}: the start stops on the item`,
          ).toEqual(
            Option.some({ tag: "RouteRefused", secret: name, store: "cloudflare", reason: "item" }),
          );
        }

        for (const each of accepted) {
          const exit = yield* Effect.scoped(
            Layer.build(
              cloudflareEnvironment(
                [secret],
                [{ name, store: "cloudflare", item: each.text }],
                {},
                version,
              ),
            ),
          ).pipe(Effect.exit);

          expect(Exit.isSuccess(exit), `${each.id}: a route to a binding name starts`).toBe(true);
        }
      }),
    { arbitrary: { runs: 200, seed: SEED } },
  );

  // ---- C3: what a read gives for what the env holds at a binding

  /** What the env can hold at a binding that is no Worker secret: the plan's non-text classes of (r), each holding a marker where it can. */
  const notText = (
    core: string,
    count: number,
  ): ReadonlyArray<{ readonly id: string; readonly value: unknown }> => [
    { id: "a number", value: count },
    { id: "true", value: true },
    { id: "null", value: null },
    { id: "a JSON variable", value: { value: core, nested: { value: core } } },
    { id: "an array", value: [core, core] },
    { id: "a function", value: () => core },
    { id: "a KV binding", value: { get: () => Promise.resolve(core), toString: () => core } },
    { id: "the version binding", value: metadataFor(core) },
  ];

  /** The plan's (s): names on `Object.prototype` that the env does not hold itself. */
  const PROTOTYPE_NAMES = [
    "toString",
    "constructor",
    "__proto__",
    "hasOwnProperty",
    "valueOf",
    "isPrototypeOf",
  ] as const;

  /** A read of `item` for `name` from a Worker whose env is `env`. */
  const readFrom = (env: object, item: Item, name: typeof Name.SecretName.Type) =>
    holds
      .read(item, name)
      .pipe(Effect.provide(CloudflareStore.layer({ env, version: metadataFor(versionId(7)) })));

  // C3. Plant: answer `String(value)` for a non-text; check `item in env` and answer what is there; label with the item; treat `""` as found.
  it.effect.prop(
    "C3 read: a non-empty text at the binding is Found, exactly that text, hidden and labeled with the asked name and never the item, while the empty text, nothing, any binding that is not text and every name only Object.prototype has are Missing absent, and no answer shows a non-text value",
    {
      texture: valueTexture,
      bindings: bindingTexture,
      names: nameTexture,
      core: marker,
      count: between(-1000, 1000),
    },
    ({ texture, bindings, names, core, count }) =>
      Effect.gen(function* () {
        const values = findable(valueClasses(texture));
        expect(
          values.map((each) => each.id).join(""),
          "the generator reaches every text class",
        ).toBe("cde");

        const asked = Schema.decodeUnknownSync(Name.SecretName)(
          Arr.getUnsafe(acceptedNames(names), 1).text,
        );

        for (const binding of acceptedBindings(bindings)) {
          const item = itemOf(binding.text);

          for (const value of values) {
            // A decoy at another binding: a read must give only its own.
            const held = yield* readFrom(
              { [item]: value.text, [`${item}_OTHER`]: core },
              item,
              asked,
            );
            const hidden = Option.getOrUndefined(Option.map(found(held), (each) => each.value));

            expect(
              reading(held, value.text),
              `${binding.id}: ${value.id}: found, hidden, exactly the text`,
            ).toEqual({
              hidden: true,
              exact: true,
              version: versionId(7),
            });
            expect(hidden?.label, `${binding.id}: ${value.id}: labeled with the asked name`).toBe(
              asked,
            );
            expect(String(hidden), `${binding.id}: ${value.id}: shows only that label`).toBe(
              `<redacted:${asked}>`,
            );
          }

          const nothing = [
            { id: "the empty text", env: { [item]: "" } },
            { id: "no key", env: { [`${item}_OTHER`]: core } },
            ...notText(core, count).map((each) => ({ id: each.id, env: { [item]: each.value } })),
          ];

          for (const each of nothing) {
            const held = yield* readFrom(each.env, item, asked);

            expect(outcome(held), `${binding.id}: ${each.id}: nothing to give`).toBe(
              "missing absent",
            );
            expect(
              showsAny(
                [String(held), JSON.stringify(held), ...reachable(held)],
                needles(wordValue(core)),
              ),
              `${binding.id}: ${each.id}: and no part of what is there`,
            ).toEqual([]);
          }
        }

        for (const each of PROTOTYPE_NAMES) {
          const item = itemOf(each);
          const held = yield* readFrom({ [`${each}_OTHER`]: core }, item, asked);

          expect(outcome(held), `${each}: only Object.prototype has it`).toBe("missing absent");
        }
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  // ---- C4: the version

  /** The plan's (t): Worker version ids, drawn as Cloudflare gives them. */
  const uuids = Arbitrary.array(Arbitrary.schema(Schema.String.check(Schema.isUUID())), {
    minLength: 2,
    maxLength: 4,
  });

  // C4. Plant: count reads for the version; use the `tag` for the version; skip the decode in `layer`.
  it.effect.prop(
    "C4 version: a Found's version is the running Worker version's id, the same on every read of one version and another for another version, and layer builds for every UUID and dies for the empty id and a 129-character one",
    { ids: uuids, texture: valueTexture },
    ({ ids, texture }) =>
      Effect.gen(function* () {
        const value = Arr.getUnsafe(findable(valueClasses(texture)), 0);
        const item = itemOf("TURN_KEY");
        const name = Name.SecretName.make("transport/turn-key");

        for (const id of ids) {
          const versions = yield* Effect.gen(function* () {
            const reads = yield* Effect.forEach([1, 2, 3], () => holds.read(item, name), {
              concurrency: 1,
            });

            return reads.map((held) =>
              Option.getOrElse(
                Option.map(found(held), (each) => each.version),
                () => "absent",
              ),
            );
          }).pipe(
            Effect.provide(
              CloudflareStore.layer({ env: { [item]: value.text }, version: metadataFor(id) }),
            ),
          );

          expect(versions, `${id}: every read of one version gives its id`).toEqual([id, id, id]);
        }

        for (const refused of ["", "a".repeat(129)]) {
          const exit = yield* Effect.scoped(
            Layer.build(CloudflareStore.layer({ env: {}, version: metadataFor(refused) })),
          ).pipe(Effect.exit);

          expect(
            Exit.isFailure(exit) && Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause),
            `an id of ${refused.length} characters is a broken runtime, so the build dies`,
          ).toBe(true);
        }
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  // ---- C5: an env that throws

  /** An env whose getter for `item` throws `thrown`, as a broken binding might. */
  const throwingEnv = (item: string, thrown: Error): object =>
    Object.defineProperty({}, item, {
      enumerable: true,
      get: () => {
        throw thrown;
      },
    });

  /** Every way a program shows a thing as text, hidden properties included. */
  const displays = (thing: unknown): ReadonlyArray<string> => [
    shown(() => String(thing)),
    shown(() => JSON.stringify(thing)),
    shown(() => inspect(thing, { depth: null, showHidden: true })),
  ];

  // C5. Plant: catch the throw in `read` and answer `Found` with the error's message; catch it and answer `Missing` (hides a broken env).
  it.effect.prop(
    "C5 a throwing env: a fetch from an env whose binding throws an error that quotes a value dies with the core's StoreFailed, which keeps that error hidden, and no rendering of the exit, its cause or its spans shows the value",
    { texture: valueTexture, way: pick(["quoting", "parsing"] as const) },
    ({ texture, way }) =>
      Effect.gen(function* () {
        const values = findable(valueClasses(texture));
        expect(
          values.map((each) => each.id).join(""),
          "the generator reaches every text class",
        ).toBe("cde");

        for (const value of values) {
          const thrown = way === "quoting" ? quoting(value.text) : parsing(value.text);
          const name = "transport/turn-key";
          const secret = declare(name);

          const { exit, spans, logs } = yield* watched(
            Effect.scoped(
              Effect.gen(function* () {
                const context = yield* Layer.build(
                  cloudflareEnvironment(
                    [secret],
                    [{ name, store: "cloudflare", item: "TURN_KEY" }],
                    throwingEnv("TURN_KEY", thrown),
                    metadataFor(versionId(3)),
                  ),
                ).pipe(Effect.orDie);

                return yield* fetchAs(secret, proofFor(name)).pipe(
                  Effect.provide(context),
                  Effect.exit,
                );
              }),
            ),
          );

          if (Exit.isFailure(exit)) {
            return yield* Effect.die(`${value.id}: the program itself failed`);
          }

          const result = exit.value;

          expect(
            Exit.isFailure(result) && Cause.hasDies(result.cause) && !Cause.hasFails(result.cause),
            `${value.id}: the fetch dies`,
          ).toBe(true);

          const defects = Exit.isFailure(result)
            ? Option.toArray(Result.getSuccess(Cause.findDefect(result.cause)))
            : [];

          expect(
            defects.map((defect) =>
              Schema.is(Errors.StoreFailed)(defect)
                ? Redacted.value(defect.cause) === thrown
                : defect,
            ),
            `${value.id}: of a StoreFailed that keeps the thrown error, hidden`,
          ).toEqual([true]);

          const texts = [
            ...(Exit.isFailure(result)
              ? [Cause.pretty(result.cause), ...reachable(result.cause)]
              : []),
            ...defects.flatMap((defect) => [
              ...displays(defect),
              ...(Predicate.isObject(defect) ? reachable(defect) : []),
            ]),
            ...spans.map(spanText),
            ...logs,
          ];

          expect(showsAny(texts, needles(value)), `${value.id}: no value shown`).toEqual([]);
        }
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  // ---- C6 and C7: the two reads job 1 needs, through Secrets

  /**
   * One start and one fetch of `name` from the binding `item` holding `text`, on the Worker version `id`: what the fetch gave, the facts, and every
   * span the start and the fetch made. A store's port runs in the caller's context over the one the start took, so a span it made would land
   * under `secrets.fetch` and the list would show it. The watch also covers the start, to see `secrets.layer`.
   */
  const fetchThrough = (name: string, item: string, text: string, id: string) =>
    Effect.gen(function* () {
      const secret = declare(name);

      const { exit, spans } = yield* watched(
        Effect.scoped(
          Effect.gen(function* () {
            const context = yield* Layer.build(
              cloudflareEnvironment(
                [secret],
                [{ name, store: "cloudflare", item }],
                { [item]: text },
                metadataFor(id),
              ),
            );
            const fetched = yield* fetchAs(secret, proofFor(name)).pipe(
              Effect.provide(context),
              Effect.exit,
            );
            const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts).pipe(
              Effect.provide(context),
            );

            return { fetched, facts };
          }),
        ),
      );

      if (Exit.isFailure(exit)) {
        return yield* Effect.die(`the start failed: ${Cause.pretty(exit.cause).slice(0, 200)}`);
      }

      return { exit: exit.value.fetched, facts: exit.value.facts, spans };
    });

  /** The kalfa attributes of a span, sorted by key. */
  const kalfaOf = (span: { readonly attributes: ReadonlyMap<string, unknown> } | undefined) =>
    Object.fromEntries(
      [...(span?.attributes ?? [])]
        .filter(([key]) => key.startsWith("kalfa."))
        .toSorted(([a], [b]) => (a < b ? -1 : 1)),
    );

  /** What C6 and C7 both hold for a fetch: the value whole and hidden, one fact with the Worker version's id, and one span with the three attributes. */
  const fetchedWell = (
    seen: Effect.Success<ReturnType<typeof fetchThrough>>,
    expected: {
      readonly name: string;
      readonly text: string;
      readonly core: string;
      readonly id: string;
    },
  ) => {
    const { exit, spans, facts } = seen;

    if (!Exit.isSuccess(exit)) {
      return expect.unreachable(`the fetch failed: ${Cause.pretty(exit.cause).slice(0, 200)}`);
    }

    expect(Redacted.isRedacted(exit.value), "hidden").toBe(true);
    expect(Redacted.value(exit.value), "byte for byte").toBe(expected.text);
    expect(exit.value.label, "labeled with the name").toBe(expected.name);
    expect(
      facts.map((fact) => ({
        tag: fact._tag,
        name: fact.name,
        store: fact.store,
        version: fact.version,
      })),
      "one Fetched with the name, the store and the Worker version's id",
    ).toEqual([{ tag: "Fetched", name: expected.name, store: "cloudflare", version: expected.id }]);
    expect(
      spans.map((span) => span.name),
      "the start's span and one span secrets.fetch, and no span of the store's own",
    ).toEqual(["secrets.layer", "secrets.fetch"]);
    expect(
      kalfaOf(spans.find((span) => span.name === "secrets.fetch")),
      "the fetch's span has the name, the store and the version, and no other kalfa attribute",
    ).toEqual({
      "kalfa.secrets.name": expected.name,
      "kalfa.secrets.store": "cloudflare",
      "kalfa.secrets.version": expected.id,
    });
    expect(
      kalfaOf(spans.find((span) => span.name === "secrets.layer")),
      "and the start's span has none",
    ).toEqual({});
    expect(
      showsAny(
        [
          ...spans.map(spanText),
          ...facts.flatMap((fact) => [JSON.stringify(fact), String(fact), ...reachable(fact)]),
        ],
        needles({ id: "c", text: expected.text, core: expected.core }),
      ),
      "and neither the fact nor the span holds the value",
    ).toEqual([]);
  };

  const ids = Arbitrary.schema(Schema.String.check(Schema.isUUID()));

  // C6. Plant: add a span `secrets.cloudflare.read` in the store; annotate the current span with `kalfa.secrets.item` in the store's `read`; record
  // version `1`.
  it.effect.prop(
    "C6 the TURN key: transport/turn-key, declared with Secret.make and routed to cloudflare item TURN_KEY, fetches the text there whole, records one Fetched with the Worker version's id and ends one span secrets.fetch with the name, the store and the version, neither holding the value",
    { texture: valueTexture, id: ids },
    ({ texture, id }) =>
      Effect.gen(function* () {
        const values = findable(valueClasses(texture)).filter(
          (each) => each.id === "c" || each.id === "e",
        );
        expect(
          values.map((each) => each.id).join(""),
          "the generator reaches the classes c and e",
        ).toBe("ce");

        for (const value of values) {
          const seen = yield* fetchThrough("transport/turn-key", "TURN_KEY", value.text, id);

          fetchedWell(seen, { name: "transport/turn-key", text: value.text, core: value.core, id });
        }
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  // C7. Plant: trim the value; read `GITHUB_APP_KEY` from `globalThis` in place of the env.
  it.effect.prop(
    "C7 the App key: github/app-key, declared with Secret.make and routed to item GITHUB_APP_KEY holding a PEM, fetches it byte for byte, the trailing newline too, with the same fact and span as the TURN key",
    { texture: valueTexture, id: ids },
    ({ texture, id }) =>
      Effect.gen(function* () {
        const pem = Arr.getUnsafe(
          findable(valueClasses(texture)).filter((each) => each.id === "e"),
          0,
        );

        expect(pem.text.endsWith("KEY-----\n"), "the PEM ends with its armor and a newline").toBe(
          true,
        );

        const seen = yield* fetchThrough("github/app-key", "GITHUB_APP_KEY", pem.text, id);

        fetchedWell(seen, { name: "github/app-key", text: pem.text, core: pem.core, id });
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );

  // ---- C8: no signing here

  /** A rotation's proof key, for a generated signing key. */
  class MayRotate extends Context.Service<MayRotate, { readonly object: string }>()(
    "@kalfa/secrets/test/MayRotate",
  ) {}

  /** The plan's (v): a given key of each algorithm, and a generated one, each under a drawn name and in the place `memory`. */
  const signingKeys = (
    texture: typeof nameTexture extends Arbitrary.Arbitrary<infer A> ? A : never,
  ) => [
    ...Signature.all.map((algorithm, index) => ({
      id: `given ${algorithm.name}`,
      // @ts-expect-error a drawn name is plain text, and `SigningKey.given` takes a name written in code
      key: SigningKey.given(nameAt(texture, index), { algorithm, sign: MaySign, place: "memory" }),
    })),
    {
      id: "generated",
      // @ts-expect-error a drawn name is plain text, and `SigningKey.make` takes a name written in code
      key: SigningKey.make(nameAt(texture, 5), {
        algorithm: Signature.ed25519,
        sign: MaySign,
        rotate: MayRotate,
        place: "memory",
      }),
    },
  ];

  // C8. Plant: export `Store.signingFromHeld(store)` as `store`; give the store a `signs` port that answers `Missing`.
  it.effect.prop(
    "C8 no signing: a given signing key of each algorithm and a generated one, routed to cloudflare, stop the start RouteRefused port signs, store cloudflare, and the env is never read",
    { texture: nameTexture, bindings: bindingTexture },
    ({ texture, bindings }) =>
      Effect.gen(function* () {
        const keys = signingKeys(texture);

        expect(
          keys.map((each) => each.id),
          "the generator reaches both algorithms and a generated key",
        ).toEqual(["given rsaPkcs1v15Sha256", "given ed25519", "generated"]);

        for (const { id, key } of keys) {
          const read: Array<PropertyKey> = [];
          const env = new Proxy(
            {},
            {
              get: (_target, property) => {
                read.push(property);

                return "a value";
              },
              has: (_target, property) => {
                read.push(property);

                return true;
              },
            },
          );
          const item = Arr.getUnsafe(acceptedBindings(bindings), 0).text;

          const exit = yield* Effect.scoped(
            Layer.build(
              Secrets.layer({
                stores: [CloudflareStore.store],
                declared: [key],
                settings: settings([{ name: key.name, store: "cloudflare", item }]),
              }).pipe(Layer.provideMerge(cloudflareDeps(env, metadataFor(versionId(9))))),
            ),
          ).pipe(Effect.exit);

          expect(
            Option.map(failure(exit), summary),
            `${id}: the start stops on the signs port`,
          ).toEqual(
            Option.some({
              tag: "RouteRefused",
              secret: key.name,
              store: "cloudflare",
              reason: "port",
              port: "signs",
            }),
          );
          expect(read, `${id}: and the env is never read`).toEqual([]);
        }
      }),
    { arbitrary: { runs: 100, seed: SEED } },
  );
});
