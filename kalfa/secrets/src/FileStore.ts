/** A secret store for one local user's private files. Only this entry point loads Node. */
import { Effect, Layer, Redacted, Result } from "effect";
import { Digest } from "effect/crypto";
import { Hex } from "effect/encoding";

import { load, publish, refused } from "./internal/file/access.ts";
import { Files } from "./internal/file/disk.ts";
import * as Keys from "./internal/file/keys.ts";
import { local } from "./internal/file/node.ts";
import * as Name from "./Name.ts";
import type * as Settings from "./Settings.ts";
import * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";

export type { Files };
type Item = typeof Name.SecretName.Type;

/** The leaf a person can use to put an item in the store. Only the public name enters the digest. */
export const filename = (item: Item) =>
  Digest.Digest.use((d) => d.digest(Digest.sha256, new TextEncoder().encode(item))).pipe(
    Effect.map((bytes) => Hex.encode(bytes) + ".key"),
    Effect.provide(Digest.layerWebCrypto),
  );

/** Bind to an explicit absolute configuration home without opening any file. */
export const layer = ({
  home,
  settings,
}: {
  readonly home: string;
  readonly settings: Settings.Values;
}) => Layer.succeed(Files, local(home, settings.dir ?? "keys"));

const absent = new Store.Missing({ reason: "absent" });
const kind = new Store.Missing({ reason: "kind" });

// Only the signing port can obtain private text. A readable key of the other algorithm is still a key.
const read = (signing: boolean) =>
  Effect.fnUntraced(function* (item: Item, name: Item) {
    const snapshot = yield* load(yield* filename(item));
    if (!snapshot?.text || !Redacted.value(snapshot.text)) return absent;
    const decoded = Keys.decode(snapshot.text, name);
    if (!decoded) return kind;
    const signer = yield* Signer.Signer;
    if (decoded.mark) {
      if (!signing) return kind;
      const algorithm = Signature[decoded.mark.algorithm];
      if (Result.isFailure(yield* Effect.result(signer.read(algorithm, decoded.value))))
        return kind;
    } else if (!signing) {
      const key = yield* Effect.result(signer.read(Signature.ed25519, decoded.value));
      if (Result.isSuccess(key) || key.failure.reason === "algorithm") return kind;
    }
    return new Store.Found({ value: { value: decoded.value, version: snapshot.version } });
  });

const write = Effect.fnUntraced(function* (
  snapshot: NonNullable<Effect.Success<ReturnType<typeof load>>>,
  algorithm: Signature.Algorithm,
) {
  const signer = yield* Signer.Signer;
  const { spki, pem } = yield* (snapshot.files.make ?? Keys.generate)(algorithm);
  const version = yield* signer.fingerprint(spki);
  const record = Keys.encode({ maker: "kalfa", algorithm: algorithm.name }, pem);
  const done = yield* publish(snapshot, record);
  return done
    ? new Store.Found({ value: { version, algorithm: algorithm.name, spki } })
    : undefined;
});

const generate = Effect.fnUntraced(function* (
  item: Item,
  _name: Item,
  algorithm: Signature.Algorithm,
) {
  const snapshot = yield* load(yield* filename(item), true);
  if (!snapshot) return yield* refused((yield* Files).disk.system, "no directory");
  if (snapshot.text && Redacted.value(snapshot.text)) return new Store.Taken();
  return (yield* write(snapshot, algorithm)) ?? new Store.Taken();
});

const rotate = Effect.fnUntraced(function* (
  item: Item,
  name: Item,
  algorithm: Signature.Algorithm,
) {
  const snapshot = yield* load(yield* filename(item));
  if (!snapshot?.text || !Redacted.value(snapshot.text)) return absent;
  const decoded = Keys.decode(snapshot.text, name);
  if (!decoded?.mark) return kind;
  if (decoded.mark.algorithm !== algorithm.name) return new Store.Missing({ reason: "algorithm" });
  const signer = yield* Signer.Signer;
  if (Result.isFailure(yield* Effect.result(signer.read(algorithm, decoded.value)))) return kind;
  return (yield* write(snapshot, algorithm)) ?? kind;
});

const held = Store.signingFromHeld(
  Store.make({ id: "file", item: Name.SecretName, place: "memory", holds: { read: read(true) } }),
);

/** The file store holds values, signs from one read, and makes and rotates marked signing keys. */
export const store: Store.Store<"file", Item, Files | Signer.Signer> = {
  ...held,
  holds: { read: read(false) },
  generates: { generate, rotate },
};
