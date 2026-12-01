// oxlint-disable-next-line no-restricted-imports -- edge: read only the bearer hashes from the Worker's env (X1)
import { WorkerVersion } from "@kalfa/secrets/cloudflare";
import { Effect, Option, Result } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";

const BEARER = /^Bearer (\S+)$/u;
const STORED = /^[0-9a-f]{64}$/u;

export const boardBinding = "BOARD_TOKEN_SHA256";

const matches = (hashed: Uint8Array, stored: unknown): boolean => {
  if (typeof stored !== "string" || !STORED.test(stored)) {
    return false;
  }

  const bytes = Hex.decode(stored);
  return Result.isSuccess(bytes) && Mac.timingSafeEqual(hashed, bytes.success);
};

/** Hash the presented bearer once. Each binding is checked in constant time after validating the stored hash. */
export const from = Effect.fnUntraced(function* (authorization: string | undefined) {
  const token = BEARER.exec(authorization ?? "")?.[1];
  if (token === undefined) {
    return Option.none();
  }

  const { env } = yield* WorkerVersion;
  const digest = yield* Digest.Digest;
  const hashed = yield* digest.digest(Digest.sha256, new TextEncoder().encode(token));
  return Option.some((binding: string) => matches(hashed, Reflect.get(env, binding)));
});
