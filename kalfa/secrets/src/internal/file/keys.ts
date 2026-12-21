// The one exportable key pair lives only on the way to a new file. Signer.PrivateKey remains nonextractable.
import { Effect, Layer, Redacted, Result, Schema } from "effect";
import { KeyFormat, SecureRandom, Signature } from "effect/crypto";

import { StoreFailed } from "../../Errors.ts";
import * as Store from "../../Store.ts";
import type { MakeKey } from "./disk.ts";

export const generate: MakeKey = (algorithm) =>
  Signature.Signature.use((signature) =>
    Effect.gen(function* () {
      if (algorithm.name === "ed25519") {
        const { publicKey, privateKey } = yield* signature.generateKeyPair(Signature.ed25519);
        const spki = yield* KeyFormat.encode(KeyFormat.spki, publicKey);
        const pem = Redacted.make(
          yield* KeyFormat.encode(KeyFormat.pem(KeyFormat.pkcs8), privateKey),
        );
        return { spki, pem };
      }
      const { publicKey, privateKey } = yield* signature.generateKeyPair(
        Signature.rsaPkcs1v15Sha256,
      );
      const spki = yield* KeyFormat.encode(KeyFormat.spki, publicKey);
      const pem = Redacted.make(
        yield* KeyFormat.encode(KeyFormat.pem(KeyFormat.pkcs8), privateKey),
      );
      return { spki, pem };
    }),
  ).pipe(
    Effect.provide(Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
    Effect.mapError((cause) => new StoreFailed({ cause: Redacted.make(cause) })),
  );

const family = "kalfa-key-";
const header = family + "v1\n";
const Made = Schema.fromJsonString(Schema.Struct({ mark: Store.Mark, key: Schema.NonEmptyString }));

export const encode = (mark: typeof Store.Mark.Type, pem: Redacted.Redacted<string>) =>
  Redacted.make(header + Schema.encodeSync(Made)({ mark, key: Redacted.value(pem) }));

export const decode = (text: Redacted.Redacted<string>, label: string) => {
  const contents = Redacted.value(text);
  if (!contents.startsWith(family)) return { value: Redacted.make(contents, { label }) };
  if (!contents.startsWith(header)) return undefined;
  const result = Schema.decodeUnknownResult(Made)(contents.slice(header.length), {
    onExcessProperty: "error",
  });
  if (Result.isFailure(result)) return undefined;
  return { mark: result.success.mark, value: Redacted.make(result.success.key, { label }) };
};
