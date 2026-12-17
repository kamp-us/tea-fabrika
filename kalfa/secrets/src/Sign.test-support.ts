// What the laws of signing share (the last slice of ticket 2053): a proof key and a declared signing key a test app owns, the stores that sign, hold,
// fail or write down what they were asked, the slots that fail or keep a log, the classes of the plan's generators, and the flows the leak law
// watches. They live apart from `Secrets.test-support.ts`, which the laws of the store side import: a law there must not wait for signing.
import { Arbitrary, Context, Effect, Layer, Predicate, Redacted, Schema, type Scope } from "effect";

import * as Errors from "./Errors.ts";
import { declare, ITEM, memoryRoute, type Route, settings } from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import { between, marker, nameTexture, pick, quoting } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import {
  armor,
  bytesTexture,
  type Form,
  realKey,
  standIn,
  type SignedBytes,
} from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";
import * as Store from "./Store.ts";

// ---- the app's side: a proof key and a declared signing key

/** The proof key of a test app, as `MaySignWith` is the real app's: a Context key whose value says which object its check was for. */
export class MaySign extends Context.Service<MaySign, { readonly object: string }>()(
  "@kalfa/secrets/test/MaySign",
) {}

/** A given RSA signing key accepting the place `memory`, declared from a drawn name. `given` takes a name written in code, so a drawn one is the one place the check is stepped over. */
export const declareKey = (name: string) =>
  // @ts-expect-error a drawn name is plain text, and `SigningKey.given` takes a name written in code
  SigningKey.given(name, {
    algorithm: Signature.rsaPkcs1v15Sha256,
    sign: MaySign,
    place: "memory",
  });

type Key = ReturnType<typeof declareKey>;

/** What an app declares in these laws: a signing key, or a secret to fetch. */
type Declaration = Key | ReturnType<typeof declare>;

/** A signing key accepting `place`, declared from a drawn name. */
export const declareKeyIn = (name: string, place: Store.Place) =>
  // @ts-expect-error a drawn name is plain text, and `SigningKey.given` takes a name written in code
  SigningKey.given(name, { algorithm: Signature.rsaPkcs1v15Sha256, sign: MaySign, place });

/** The object a permission check names for the signing key `name`. */
export const objectFor = (name: string): string => Name.object(name);

/** A sign of `key` over `bytes` with a proof for `object`: what the app's guard does, with the object it is given. */
export const signAs = (key: Key, object: string, bytes: Uint8Array) =>
  key.sign(bytes).pipe(Effect.provideService(MaySign, { object }));

// ---- starting

/** Everything a start reads and a use writes, in memory: the contents (with the keys and values already put), the recorder and the kept public keys. */
export const signDeps = (
  put: {
    readonly values?: Readonly<Record<string, string>>;
    readonly keys?: Readonly<Record<string, Signer.PrivateKey>>;
  } = {},
) => Layer.mergeAll(MemoryStore.layer(put), MemoryStore.recorder, MemoryStore.publicKeys);

/** `Secrets.layer` over the given stores, declarations and routes, with its needs given by `deps`. */
export const signEnvironment = <
  ROut extends Recorder.Recorder | PublicKeys.PublicKeys | MemoryStore.Contents,
>(
  stores: ReadonlyArray<Store.Any>,
  declared: ReadonlyArray<Declaration>,
  routes: ReadonlyArray<Route>,
  deps: Layer.Layer<ROut>,
) => Secrets.layer({ stores, declared, settings: settings(routes) }).pipe(Layer.provideMerge(deps));

/** `Secrets.layer` over the memory store alone, signing keys in it. */
export const memorySigning = (
  declared: ReadonlyArray<Declaration>,
  routes: ReadonlyArray<Route>,
  put: Parameters<typeof signDeps>[0] = {},
) => signEnvironment([MemoryStore.store], declared, routes, signDeps(put));

// ---- the classes of the plan's generators: what the routed item holds at a sign

/** What every sign law draws once: the names, the markers of the values, the bytes, and one seed for each key a law makes. */
export const signTexture = Arbitrary.all({
  names: nameTexture,
  value: marker,
  bytes: bytesTexture,
  seeds: Arbitrary.array(marker, { minLength: 4, maxLength: 4 }),
  kind: pick(["rsa", "ed"] as const),
});

export type SignTexture = typeof signTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The seed of a drawn texture's key `index`. */
export const seedAt = (texture: SignTexture, index: number): string =>
  `${texture.seeds[index] ?? "seed"}-${index}`;

/** A value as text, for the class (m): the other kind of thing an item can hold. */
export const heldValue = (texture: SignTexture): string => `${texture.value}-a-value`;

// ---- stores that sign, and write down what they were asked

/** The `signs` port of a store, or a plain failure: the laws that ask for it are for a store that signs. */
const signer = <Item, R>(store: Store.Store<string, Item, R>): Store.Signs<Item, R> => {
  if (store.signs === undefined) {
    throw new Error(`the ${store.id} store has no signs port`);
  }

  return store.signs;
};

/** A fixed answer a spy gives: a signature of one byte, version 1, and a public key of one byte. */
const SPY_KEY = {
  version: Name.Version.make("1"),
  algorithm: "rsaPkcs1v15Sha256",
  spki: new Uint8Array([7]),
} as const;

/** A store that signs and says what it was asked, in order, and what each ask was for. */
interface Spy {
  readonly store: Store.Store<string, string, never>;
  readonly asked: Array<string>;
}

/** A signing store whose items are any text but the empty one, in the place given: it answers a fixed signature and writes down each item it was asked for. */
export const spySigning = (id: string, place: Store.Place = "memory"): Spy => {
  const asked: Array<string> = [];

  return {
    asked,
    store: Store.make({
      id,
      item: Schema.NonEmptyString,
      place,
      signs: {
        sign: (item: string) =>
          Effect.sync(() => {
            asked.push(item);

            return new Store.Found({
              value: {
                signature: new Uint8Array([1]),
                version: SPY_KEY.version,
                publicKey: SPY_KEY,
              },
            });
          }),
        current: (item: string) =>
          Effect.sync(() => {
            asked.push(item);

            return new Store.Found({ value: SPY_KEY });
          }),
      },
    }),
  };
};

/** A store that only holds, in the place given: its `holds` port answers a fixed value, and it has no `signs`. */
const holdsOnly = (id: string, place: Store.Place = "store") =>
  Store.make({
    id,
    item: Schema.NonEmptyString,
    place,
    holds: {
      read: (_item: string, name) =>
        Effect.succeed(
          new Store.Found({
            value: {
              value: Redacted.make("held", { label: name }),
              version: Name.Version.make("1"),
            },
          }),
        ),
    },
  });

/** A signing store whose every sign and every current-key read fails as `StoreFailed`, with an error that quotes `text`: the class (r). */
export const failingSigning = (text: string) =>
  Store.make({
    id: "failing",
    item: Schema.NonEmptyString,
    place: "memory",
    signs: {
      sign: (_item: string) =>
        Effect.fail(new Errors.StoreFailed({ cause: Redacted.make(quoting(text)) })),
      current: (_item: string) =>
        Effect.fail(new Errors.StoreFailed({ cause: Redacted.make(quoting(text)) })),
    },
  });

/** The ways a store's sign can throw: while it runs, as a defect it makes, and before it returns an Effect at all. */
type ThrowWay = "inside the Effect" | "as a defect" | "when called";

/** A signing store whose every sign throws `thrown`, in the way given: the class (y), a fault no `StoreFailed` carries. */
export const throwingSigning = (thrown: Error, way: ThrowWay) => {
  const fail = (): Effect.Effect<never, Errors.StoreFailed> => {
    switch (way) {
      case "inside the Effect":
        return Effect.sync(() => {
          throw thrown;
        });
      case "as a defect":
        return Effect.die(thrown);
      case "when called":
        throw thrown;
    }
  };

  return Store.make({
    id: "throwing",
    item: Schema.NonEmptyString,
    place: "memory",
    signs: { sign: (_item: string) => fail(), current: (_item: string) => fail() },
  });
};

/** The memory store with each ask written to `log`, and a hook that runs after each sign answers: a person who replaces the key right after the store signed. */
export const tracedMemory = (
  log: Array<string>,
  afterSign: (item: string) => Effect.Effect<void, never, MemoryStore.Contents> = () => Effect.void,
) =>
  Store.make<
    "memory",
    string,
    MemoryStore.Contents | Signer.Signer,
    MemoryStore.Contents | Signer.Signer
  >({
    id: "memory",
    item: Schema.NonEmptyString,
    place: "memory",
    signs: {
      sign: (item: string, name, algorithm, bytes) =>
        Effect.gen(function* () {
          log.push("sign");

          const answer = yield* signer(MemoryStore.store).sign(item, name, algorithm, bytes);

          yield* afterSign(item);

          return answer;
        }),
      current: (item: string, name, algorithm) =>
        Effect.suspend(() => {
          log.push("current");

          return signer(MemoryStore.store).current(item, name, algorithm);
        }),
    },
  });

// ---- the slots a sign writes to: the recorder and the kept public keys, with a log, and each able to fail

/** Which slot fails, and the text its error quotes: (s) the recorder, (t) a keep, (u) a read of the kept keys. */
export interface Fault {
  readonly record?: string;
  readonly keep?: string;
  readonly read?: string;
}

const recordFailed = (text: string) =>
  new Errors.RecordFailed({ cause: Redacted.make(quoting(text)) });

/**
 * The recorder and the kept public keys, each writing its calls to `log` (`record:<tag>`, `keep`, `read`) and each failing when `fault` says so.
 * The recorder keeps the facts it took, and `Recorded` reads them; the keys live in a map of their own.
 */
export const slots = (
  log: Array<string>,
  fault: Fault = {},
): Layer.Layer<Recorder.Recorder | MemoryStore.Recorded | PublicKeys.PublicKeys> =>
  Layer.effectContext(
    Effect.sync(() => {
      const facts: Array<Recorder.Fact> = [];
      const kept = new Map<string, Array<typeof PublicKeys.PublicKey.Type>>();

      return Context.make(Recorder.Recorder, {
        record: (fact) =>
          Effect.suspend(() => {
            log.push(`record:${fact._tag}`);

            return fault.record === undefined
              ? Effect.sync(() => void facts.push(fact))
              : Effect.fail(recordFailed(fault.record));
          }),
      }).pipe(
        Context.add(MemoryStore.Recorded, { facts: Effect.sync(() => [...facts]) }),
        Context.add(PublicKeys.PublicKeys, {
          keep: (name, _store, key) =>
            Effect.suspend(() => {
              log.push("keep");

              if (fault.keep !== undefined) {
                return Effect.fail(recordFailed(fault.keep));
              }

              const list = kept.get(name) ?? [];

              if (!list.some((each) => each.version === key.version)) {
                kept.set(name, [...list, key]);
              }

              return Effect.void;
            }),
          read: (name) =>
            Effect.suspend(() => {
              log.push("read");

              return fault.read === undefined
                ? Effect.succeed([...(kept.get(name) ?? [])])
                : Effect.fail(recordFailed(fault.read));
            }),
        }),
      );
    }),
  );

// ---- keys put in the memory store

/** A held store: items hold the text a person put, and each put is the next version of its own, which is the store's label and no one else's. */
interface Held {
  readonly store: Store.Store<string, string, never> & {
    readonly holds: Store.Holds<string, never>;
  };
  readonly put: (item: string, text: string) => void;
  readonly remove: (item: string) => void;
}

/** A store that only holds: the items hold texts of a person's, which the laws of `signingFromHeld` ask it to sign with. */
export const heldBox = (id: string): Held => {
  const shelves = new Map<string, { readonly text: string; readonly puts: number }>();
  const puts = new Map<string, number>();

  const holds: Store.Holds<string, never> = {
    read: (item, name) =>
      Effect.sync(() => {
        const shelf = shelves.get(item);

        return shelf === undefined || shelf.text === ""
          ? new Store.Missing({ reason: "absent" })
          : new Store.Found({
              value: {
                value: Redacted.make(shelf.text, { label: name }),
                version: Name.Version.make(`held-${shelf.puts}`),
              },
            });
      }),
  };

  return {
    put: (item, text) => {
      const next = (puts.get(item) ?? 0) + 1;

      puts.set(item, next);
      shelves.set(item, { text, puts: next });
    },
    remove: (item) => void shelves.delete(item),
    store: { ...Store.make({ id, item: Schema.NonEmptyString, place: "store", holds }), holds },
  };
};

// ---- starts: the plan's classes (k) and (z), and a secret routed to a store that only signs

/** The places in the order a store sits: tight to loose. */
const PLACES: ReadonlyArray<Store.Place> = ["store", "runtime", "memory"];

/** What the start check says: no error, or the error's tag, the name it is about and what else it says. */
interface Expected {
  readonly tag: "RouteMissing" | "RouteRefused";
  readonly secret: string;
  readonly store?: string;
  readonly reason?: string;
  readonly port?: string;
  readonly place?: string;
}

/** The part of a start's error the laws compare. */
export const keySummary = (error: Errors.RouteMissing | Errors.RouteRefused): Expected =>
  Predicate.isTagged(error, "RouteMissing")
    ? { tag: error._tag, secret: error.secret }
    : {
        tag: error._tag,
        secret: error.secret,
        store: error.store,
        reason: error.reason,
        ...(Predicate.isString(error.port) ? { port: error.port } : {}),
        ...(Predicate.isString(error.place) ? { place: error.place } : {}),
      };

/** One start of an app that signs: what it lists, what its routes say, and what the start check must answer. */
interface KeyStart {
  readonly id: string;
  readonly stores: ReadonlyArray<Store.Any>;
  readonly declared: ReadonlyArray<Declaration>;
  readonly routes: ReadonlyArray<Route>;
  readonly expected: Expected | undefined;
}

export const keyStartDrawn = Arbitrary.all({
  texture: nameTexture,
  pair: pick([
    ["store", "runtime"],
    ["store", "memory"],
    ["runtime", "memory"],
  ] as const),
  weights: Arbitrary.array(between(0, 1000), { minLength: 3, maxLength: 3 }),
});

type KeyStartDrawn = typeof keyStartDrawn extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The classes of a start that goes wrong with a signing key: (k) a place looser than the key accepts, (z) a store that only holds, and a secret routed to a store that only signs. */
const BAD = ["k", "z", "holds"] as const;

/**
 * The starts one drawn texture makes: one for each class, with good declarations around the bad one, one that is right (keys accepting each place, routed to
 * stores no looser than they accept), and one that lists the three bad classes in a drawn order, whose first problem the check must give.
 */
export const keyStarts = (drawn: KeyStartDrawn): ReadonlyArray<KeyStart> => {
  const { texture, pair } = drawn;
  const [tight, loose] = pair;
  const word = texture.word;
  const name = (index: number) => `${texture.segments.join("/")}/k${index}`;

  const looser = spySigning(`${word}-loose`, loose).store;
  const onlyHolds = holdsOnly(`${word}-holds`, "store");
  const signsOnly = spySigning(`${word}-signs`, "store").store;
  const exact = spySigning(`${word}-exact`, tight).store;
  const stores: ReadonlyArray<Store.Any> = [looser, onlyHolds, signsOnly, exact, MemoryStore.store];

  const route = (index: number, store: string, item: string): Route => ({
    name: name(index),
    store,
    item,
  });

  const good = (index: number) => ({
    key: declareKeyIn(name(index), "memory"),
    route: route(index, signsOnly.id, `${word}-${index}`),
  });

  const bad = {
    k: {
      key: declareKeyIn(name(2), tight),
      routes: [route(2, looser.id, "x")],
      expected: {
        tag: "RouteRefused",
        secret: name(2),
        store: looser.id,
        reason: "place",
        place: loose,
      },
    },
    z: {
      key: declareKeyIn(name(3), "memory"),
      routes: [route(3, onlyHolds.id, "x")],
      expected: {
        tag: "RouteRefused",
        secret: name(3),
        store: onlyHolds.id,
        reason: "port",
        port: "signs",
      },
    },
    holds: {
      key: declare(name(4)),
      routes: [route(4, signsOnly.id, "x")],
      expected: {
        tag: "RouteRefused",
        secret: name(4),
        store: signsOnly.id,
        reason: "port",
        port: "holds",
      },
    },
  } as const;

  const first = good(0);
  const last = good(1);

  /** A start that lists the bad classes chosen, a good key on each side, and the secret of the class `holds` as a secret (it is declared by `secretFor`). */
  const make = (id: string, chosen: ReadonlyArray<(typeof BAD)[number]>): KeyStart => {
    const picked = chosen.map((each) => bad[each]);

    return {
      id,
      stores,
      declared: [first.key, ...picked.map((each) => each.key), last.key],
      routes: [first.route, ...picked.flatMap((each) => each.routes), last.route],
      expected: picked[0]?.expected,
    };
  };

  const order = BAD.map((each, index) => ({ each, weight: drawn.weights[index] ?? 0, index })).sort(
    (left, right) =>
      left.weight === right.weight ? left.index - right.index : left.weight - right.weight,
  );

  const fine = PLACES.map((place, index) => ({
    key: declareKeyIn(name(10 + index), place),
    route: route(10 + index, place === tight ? exact.id : signsOnly.id, `${word}-fine-${index}`),
  }));

  return [
    make("k", ["k"]),
    make("z", ["z"]),
    make("holds", ["holds"]),
    {
      id: "right",
      stores,
      declared: [...fine.map((each) => each.key), declareKeyIn(name(20), "memory")],
      routes: [...fine.map((each) => each.route), { name: name(20), store: "memory", item: ITEM }],
      expected: undefined,
    },
    make(
      "first",
      order.map((each) => each.each),
    ),
  ];
};

// ---- the flows: what the leak law watches

/**
 * The flows of a sign: it works, and each class of the plan's generators that fails, and the held flows: a sign over a key held as PKCS#8 text (`held`)
 * and as PKCS#1 text (`heldPkcs1`), and the reads of the public keys of a key held as each (`reads`, `readsPkcs1`).
 */
export const SIGN_FLOW_IDS = [
  "success",
  "e",
  "l",
  "m",
  "n",
  "r",
  "s",
  "t",
  "u",
  "w",
  "y",
  "proof",
  "held",
  "heldPkcs1",
  "reads",
  "readsPkcs1",
] as const;

export type SignFlowId = (typeof SIGN_FLOW_IDS)[number];

/** What a source of keys gives a flow: the `Signer` its keys are read with, and the texts a person puts in a store for them. */
export interface KeySource {
  readonly layer: Layer.Layer<Signer.Signer>;
  /** The text of key `index` of the algorithm, in the form given; the same text for the same arguments. */
  readonly text: (algorithm: Signature.Algorithm, index: 0 | 1, form: Form) => string;
}

/** A source of keys that is a stand-in `Signer` with a table of its own, and the texts it wrote for seeds made from `seed`. */
export const standInSource = (seed: string): KeySource => {
  const stand = standIn();

  return {
    layer: stand.layer,
    text: (algorithm, index, form) => stand.text(algorithm, `${seed}-${index}`, form),
  };
};

/** A source of keys that is the real `Signer`, with throwaway keys: the vector's first among the RSA ones. */
export const realSource: KeySource = {
  layer: Signer.layer,
  text: (algorithm, index, form) => {
    const key = realKey(algorithm, index);

    return form === "pkcs1" && key.pkcs1 !== undefined ? key.pkcs1 : key.pkcs8;
  },
};

/** One flow, built and ready to run: the signs, and what to read after them. */
export interface SignFlow {
  readonly id: SignFlowId;
  readonly name: string;
  readonly key: Key;
  readonly store: string;
  /** The program: the sign or signs the flow is about, with the proof given. Provided with everything it needs but the scope. */
  readonly run: Effect.Effect<unknown, unknown>;
  readonly context: Context.Context<Secrets.Secrets | Signer.Signer>;
  readonly carriers: ReadonlyArray<{ readonly name: string; readonly thing: object }>;
  readonly facts: Effect.Effect<ReadonlyArray<Recorder.Fact>>;
  readonly kept: Effect.Effect<ReadonlyArray<typeof PublicKeys.PublicKey.Type>>;
}

/** The id of the store each flow routes the key to: the failing store, the throwing store, the held one, or the memory store. */
const STORE_OF_FLOW: Readonly<Record<SignFlowId, string>> = {
  success: "memory",
  e: "held",
  l: "memory",
  m: "memory",
  n: "memory",
  r: "failing",
  s: "memory",
  t: "memory",
  u: "memory",
  w: "memory",
  y: "throwing",
  proof: "memory",
  held: "held",
  heldPkcs1: "held",
  reads: "held",
  readsPkcs1: "held",
};

/** The flow's declared name. */
const SIGN_NAME = "github/app-key";

/** What a flow is built from: a source of keys, the text of the other kind of thing (m), the text (e) and the bytes the flow signs. */
interface SignFlowInput {
  readonly source: KeySource;
  readonly value: string;
  readonly armored: string;
  readonly bytes: Uint8Array;
}

/** The (e) text of a drawn marker: PEM armor around base64 that is no key. */
export const armoredText = (core: string): string =>
  armor("pkcs8", [`${core}${"A".repeat(40)}`.slice(0, 64), "BBBB"]);

/**
 * Builds one flow for the key the person put: a value in the item where a key signs (m), nothing there (l), a key of the other algorithm (n), a store that
 * fails (r) or throws (y) quoting the key's text, a recorder (s), a keep (t) or a read (u) that fails quoting it, a replaced key (w), a proof for another
 * key, and a key held as text (held). A key is in the store in every flow that can sign, so a leak has one to show.
 */
export const signFlow = (
  id: SignFlowId,
  input: SignFlowInput,
): Effect.Effect<SignFlow, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { source } = input;
    const key = declareKey(SIGN_NAME);
    const object = id === "proof" ? objectFor("transport/other-key") : objectFor(SIGN_NAME);
    const rsaText = source.text(Signature.rsaPkcs1v15Sha256, 0, "pkcs8");
    const rsaPkcs1Text = source.text(Signature.rsaPkcs1v15Sha256, 0, "pkcs1");
    const edText = source.text(Signature.ed25519, 0, "pkcs8");

    const read = (algorithm: Signature.Algorithm, text: string) =>
      Effect.flatMap(Signer.Signer, (signer) => signer.read(algorithm, Redacted.make(text))).pipe(
        Effect.provide(source.layer),
        Effect.orDie,
      );

    const first = yield* read(Signature.rsaPkcs1v15Sha256, rsaText);
    const second = yield* read(
      Signature.rsaPkcs1v15Sha256,
      source.text(Signature.rsaPkcs1v15Sha256, 1, "pkcs8"),
    );
    const other = yield* read(Signature.ed25519, edText);
    const log: Array<string> = [];
    const route = [memoryRoute(SIGN_NAME)];
    const held = heldBox("held");

    const keys = {
      success: { [ITEM]: first },
      s: { [ITEM]: first },
      t: { [ITEM]: first },
      u: { [ITEM]: first },
      w: { [ITEM]: first },
      proof: { [ITEM]: first },
      n: { [ITEM]: other },
    } as const;

    const world = (() => {
      switch (id) {
        case "r": {
          const store = failingSigning(rsaText);

          return signEnvironment(
            [store],
            [key],
            [{ name: SIGN_NAME, store: store.id, item: ITEM }],
            Layer.mergeAll(MemoryStore.layer(), slots(log)),
          );
        }

        case "y": {
          const store = throwingSigning(quoting(rsaText), "inside the Effect");

          return signEnvironment(
            [store],
            [key],
            [{ name: SIGN_NAME, store: store.id, item: ITEM }],
            Layer.mergeAll(MemoryStore.layer(), slots(log)),
          );
        }

        case "held":
        case "heldPkcs1":
        case "reads":
        case "readsPkcs1": {
          held.put(ITEM, id === "heldPkcs1" || id === "readsPkcs1" ? rsaPkcs1Text : rsaText);

          const store = Store.signingFromHeld(held.store);

          return signEnvironment(
            [store],
            [key],
            [{ name: SIGN_NAME, store: store.id, item: ITEM }],
            Layer.mergeAll(MemoryStore.layer(), slots(log)),
          ).pipe(Layer.provideMerge(source.layer));
        }

        case "e": {
          held.put(ITEM, input.armored);

          const store = Store.signingFromHeld(held.store);

          return signEnvironment(
            [store],
            [key],
            [{ name: SIGN_NAME, store: store.id, item: ITEM }],
            Layer.mergeAll(MemoryStore.layer(), slots(log)),
          ).pipe(Layer.provideMerge(source.layer));
        }

        case "s":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: keys.s }), slots(log, { record: rsaText })),
          );
        case "t":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: keys.t }), slots(log, { keep: rsaText })),
          );
        case "u":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: keys.u }), slots(log, { read: rsaText })),
          );
        case "l":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer(), slots(log)),
          );
        case "m":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ values: { [ITEM]: input.value } }), slots(log)),
          );
        case "n":
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: keys.n }), slots(log)),
          );
        default:
          return signEnvironment(
            [MemoryStore.store],
            [key],
            route,
            Layer.mergeAll(MemoryStore.layer({ keys: { [ITEM]: first } }), slots(log)),
          );
      }
    })();

    const context = yield* Layer.build(world.pipe(Layer.provideMerge(source.layer))).pipe(
      Effect.orDie,
    );

    const sign = signAs(key, object, input.bytes).pipe(Effect.provide(context));

    // The reads of the public keys take no proof: they need `Secrets` and, over a held key, the `Signer`.
    const reads = Effect.gen(function* () {
      yield* key.publicKey;

      return yield* key.publicKeys;
    }).pipe(Effect.provide(context));

    const run =
      id === "w"
        ? Effect.gen(function* () {
            yield* sign;
            yield* MemoryStore.Contents.use((contents) => contents.putKey(ITEM, second));

            return yield* sign;
          }).pipe(Effect.provide(context))
        : id === "reads" || id === "readsPkcs1"
          ? reads
          : sign;

    const facts = Context.getOrUndefined(context, MemoryStore.Recorded);
    const slot = Context.getOrUndefined(context, PublicKeys.PublicKeys);

    return {
      id,
      name: SIGN_NAME,
      key,
      store: STORE_OF_FLOW[id],
      run,
      context,
      carriers: [
        { name: "the declaration", thing: key },
        { name: "the Secrets service", thing: Context.get(context, Secrets.Secrets) },
        { name: "the contents", thing: Context.get(context, MemoryStore.Contents) },
        { name: "the first key", thing: first },
        { name: "the kept keys' slot", thing: slot ?? {} },
      ],
      facts: facts === undefined ? Effect.succeed([]) : facts.facts,
      // A slot whose read fails (the class (u)) has nothing the law can read of it.
      kept:
        slot === undefined
          ? Effect.succeed([])
          : slot.read(Name.SecretName.make(SIGN_NAME)).pipe(Effect.orElseSucceed(() => [])),
    };
  });

/** The classes of signed bytes that carry a marker a search can find. */
export const carrying = (classes: ReadonlyArray<SignedBytes>): ReadonlyArray<SignedBytes> =>
  classes.filter((each) => each.core !== "");
