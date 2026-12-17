/**
 * The memory store, the `@kalfa/secrets/memory` entry point: a store that keeps what a person puts in it in the process, and a
 * recorder that keeps every fact.
 *
 * **Details**
 *
 * It imports no other kalfa package. It is the store `memory`, in the place `memory`, and it counts versions for each item from 1:
 * each put, of a value or of a key, makes the next one, and so does each key it makes. An item holds a value or a key, never both. The
 * empty text is nothing, so a put of it leaves the item without a value. A value is handed out as a `Redacted` labeled with the name asked
 * for, and kept behind a function, so nothing the store, its contents or its facts show holds one. A key is put already read, so the
 * store never holds a key's text. A key it makes, with the `Signer`, carries a mark, which goes with the key: a key put by hand over it has
 * none, so it is never rotated.
 */
import { Context, Data, Effect, Layer, Redacted, Schema } from "effect";

import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import type * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";

/**
 * Where a person puts a value or a read key, and takes one out, in the memory store.
 *
 * @category services
 */
export class Contents extends Context.Service<
  Contents,
  {
    readonly put: (item: string, value: string) => Effect.Effect<void>;
    /** Puts a key that was read already, so the store never holds a key's text. */
    readonly putKey: (item: string, key: Signer.PrivateKey) => Effect.Effect<void>;
    readonly remove: (item: string) => Effect.Effect<void>;
    readonly read: (item: string, name: typeof Name.SecretName.Type) => Effect.Effect<Store.Held>;
    readonly sign: (
      item: string,
      name: typeof Name.SecretName.Type,
      algorithm: Signature.Algorithm,
      bytes: Uint8Array,
    ) => Effect.Effect<Store.Found<Store.Signing> | Store.Missing>;
    readonly current: (
      item: string,
      name: typeof Name.SecretName.Type,
      algorithm: Signature.Algorithm,
    ) => Effect.Effect<Store.Found<typeof PublicKeys.PublicKey.Type> | Store.Missing>;
    /** Makes a key at an item that holds nothing, with the `Signer`, and gives its public key. */
    readonly generate: (
      item: string,
      name: typeof Name.SecretName.Type,
      algorithm: Signature.Algorithm,
    ) => Effect.Effect<
      Store.Found<typeof PublicKeys.PublicKey.Type> | Store.Taken,
      never,
      Signer.Signer
    >;
    /** Makes a new version of a key this store made with a mark of the algorithm, and gives its public key. */
    readonly rotate: (
      item: string,
      name: typeof Name.SecretName.Type,
      algorithm: Signature.Algorithm,
    ) => Effect.Effect<
      Store.Found<typeof PublicKeys.PublicKey.Type> | Store.Missing,
      never,
      Signer.Signer
    >;
  }
>()("@kalfa/secrets/memory/Contents") {}

/**
 * What an item holds: a value, how to hand it out hidden and labeled for a name, or a key, read or made, with the mark of a made one. Never
 * both.
 */
type Shelved = Data.TaggedEnum<{
  Value: { readonly reveal: (name: typeof Name.SecretName.Type) => Redacted.Redacted<string> };
  Key: { readonly key: Signer.PrivateKey; readonly mark: typeof Store.Mark.Type | undefined };
}>;

const Shelved = Data.taggedEnum<Shelved>();

/** One item: how many puts it has had, and what the last one left, if anything. */
interface Shelf {
  readonly puts: number;
  readonly held: Shelved | undefined;
}

const contents = (seed: {
  readonly values: Readonly<Record<string, string>>;
  readonly keys: Readonly<Record<string, Signer.PrivateKey>>;
}): Context.Context<Contents> => {
  const shelves = new Map<string, Shelf>();

  const shelve = (item: string, held: Shelved | undefined) => {
    shelves.set(item, { puts: (shelves.get(item)?.puts ?? 0) + 1, held });
  };

  const put = (item: string, text: string) => {
    shelve(
      item,
      text === ""
        ? undefined
        : Shelved.Value({ reveal: (label) => Redacted.make(text, { label }) }),
    );
  };

  for (const [item, text] of Object.entries(seed.values)) {
    put(item, text);
  }

  for (const [item, key] of Object.entries(seed.keys)) {
    shelve(item, Shelved.Key({ key, mark: undefined }));
  }

  /** The key at an item, or why the item has none for this algorithm. */
  const keyAt = (item: string, algorithm: Signature.Algorithm) => {
    const shelf = shelves.get(item);
    const held = shelf?.held;

    if (shelf === undefined || held === undefined) {
      return new Store.Missing({ reason: "absent" });
    }

    if (Shelved.$is("Value")(held)) {
      return new Store.Missing({ reason: "kind" });
    }

    return held.key.algorithm === algorithm
      ? new Store.Found({
          value: { key: held.key, version: Name.Version.make(String(shelf.puts)) },
        })
      : new Store.Missing({ reason: "algorithm" });
  };

  const publicKeyFor = (key: Signer.PrivateKey, version: typeof Name.Version.Type) => ({
    version,
    algorithm: key.algorithm.name,
    spki: key.spki,
  });

  /** Why an item holds no key a rotate of this algorithm may replace, or nothing when it holds one. */
  const unrotatable = (item: string, algorithm: Signature.Algorithm) => {
    const held = shelves.get(item)?.held;

    if (held === undefined) {
      return new Store.Missing({ reason: "absent" });
    }

    // A value, or a key put by hand, is the other kind: kalfa rotates only the keys it made.
    if (Shelved.$is("Value")(held) || held.mark === undefined) {
      return new Store.Missing({ reason: "kind" });
    }

    return held.mark.algorithm === algorithm.name
      ? undefined
      : new Store.Missing({ reason: "algorithm" });
  };

  /**
   * Makes a key with the `Signer`, then shelves it with its mark, unless the item changed while the key was made: `refused` is read again
   * at the shelving, so a check and its shelving never have another put between them.
   */
  const makeKey = <Refusal>(
    item: string,
    algorithm: Signature.Algorithm,
    refused: () => Refusal | undefined,
  ): Effect.Effect<Store.Found<typeof PublicKeys.PublicKey.Type> | Refusal, never, Signer.Signer> =>
    Effect.gen(function* () {
      const before = refused();

      if (before !== undefined) {
        return before;
      }

      const key = yield* Signer.Signer.use((signer) => signer.generate(algorithm));
      const after = refused();

      if (after !== undefined) {
        return after;
      }

      shelve(item, Shelved.Key({ key, mark: { maker: "kalfa", algorithm: algorithm.name } }));

      return new Store.Found({
        value: publicKeyFor(key, Name.Version.make(String(shelves.get(item)?.puts ?? 0))),
      });
    });

  return Context.make(Contents, {
    put: (item, text) => Effect.sync(() => put(item, text)),
    // A key put by hand has no mark, so it drops the mark of a made key it replaces.
    putKey: (item, key) => Effect.sync(() => shelve(item, Shelved.Key({ key, mark: undefined }))),
    remove: (item) =>
      Effect.sync(() => {
        const shelf = shelves.get(item);

        if (shelf !== undefined) {
          shelves.set(item, { puts: shelf.puts, held: undefined });
        }
      }),
    read: (item, name) =>
      Effect.sync(() => {
        const shelf = shelves.get(item);
        const held = shelf?.held;

        if (shelf === undefined || held === undefined) {
          return new Store.Missing({ reason: "absent" });
        }

        return Shelved.$is("Key")(held)
          ? new Store.Missing({ reason: "kind" })
          : new Store.Found({
              value: { value: held.reveal(name), version: Name.Version.make(String(shelf.puts)) },
            });
      }),
    sign: Effect.fnUntraced(function* (item, _name, algorithm, bytes) {
      const found = keyAt(item, algorithm);

      if (found instanceof Store.Missing) {
        return found;
      }

      const { key, version } = found.value;

      return new Store.Found({
        value: {
          signature: yield* key.sign(bytes),
          version,
          publicKey: publicKeyFor(key, version),
        },
      });
    }),
    current: (item, _name, algorithm) =>
      Effect.sync(() => {
        const found = keyAt(item, algorithm);

        return found instanceof Store.Missing
          ? found
          : new Store.Found({ value: publicKeyFor(found.value.key, found.value.version) });
      }),
    generate: (item, _name, algorithm) =>
      makeKey(item, algorithm, () =>
        shelves.get(item)?.held === undefined ? undefined : new Store.Taken(),
      ),
    rotate: (item, _name, algorithm) =>
      makeKey(item, algorithm, () => unrotatable(item, algorithm)),
  });
};

/**
 * A new, empty memory store's contents, or one seeded with what a person had already put (each as version 1): values as text, and keys that
 * were read already. Each build starts on its own.
 *
 * @category layers
 */
export const layer = (seed?: {
  readonly values?: Readonly<Record<string, string>>;
  readonly keys?: Readonly<Record<string, Signer.PrivateKey>>;
}): Layer.Layer<Contents> =>
  Layer.effectContext(
    Effect.sync(() => contents({ values: seed?.values ?? {}, keys: seed?.keys ?? {} })),
  );

/**
 * The memory store: the store `memory`, in the place `memory`, whose items are any text but the empty one. It holds values, it signs with
 * the keys that were put in it or that it made, and it makes keys with the `Signer`. It never answers `Cannot`: it has no login, and it
 * makes keys of every algorithm.
 *
 * @category stores
 */
export const store = Store.make({
  id: "memory",
  item: Schema.NonEmptyString,
  place: "memory",
  holds: { read: (item: string, name) => Contents.use((held) => held.read(item, name)) },
  signs: {
    sign: (item: string, name, algorithm, bytes) =>
      Contents.use((held) => held.sign(item, name, algorithm, bytes)),
    current: (item: string, name, algorithm) =>
      Contents.use((held) => held.current(item, name, algorithm)),
  },
  generates: {
    generate: (item: string, name, algorithm) =>
      Contents.use((held) => held.generate(item, name, algorithm)),
    rotate: (item: string, name, algorithm) =>
      Contents.use((held) => held.rotate(item, name, algorithm)),
  },
});

/**
 * A slot that keeps each version's public key in memory, for tests. Each build starts empty.
 *
 * @category layers
 */
export const publicKeys: Layer.Layer<PublicKeys.PublicKeys> = Layer.sync(
  PublicKeys.PublicKeys,
  () => {
    const kept = new Map<string, Array<typeof PublicKeys.PublicKey.Type>>();

    return {
      keep: (name, _store, key) =>
        Effect.sync(() => {
          const list = kept.get(name) ?? [];

          if (!list.some((each) => each.version === key.version)) {
            kept.set(name, [...list, key]);
          }
        }),
      read: (name) => Effect.sync(() => [...(kept.get(name) ?? [])]),
    };
  },
);

/**
 * The facts the memory recorder was given, in order.
 *
 * @category services
 */
export class Recorded extends Context.Service<
  Recorded,
  { readonly facts: Effect.Effect<ReadonlyArray<Recorder.Fact>> }
>()("@kalfa/secrets/memory/Recorded") {}

/**
 * A recorder that keeps every fact it is given, in order, a repeated one too, and `Recorded` to read them. Each build starts empty.
 *
 * @category layers
 */
export const recorder: Layer.Layer<Recorder.Recorder | Recorded> = Layer.effectContext(
  Effect.sync(() => {
    const facts: Array<Recorder.Fact> = [];

    return Context.make(Recorder.Recorder, {
      record: (fact) => Effect.sync(() => void facts.push(fact)),
    }).pipe(Context.add(Recorded, { facts: Effect.sync(() => [...facts]) }));
  }),
);
