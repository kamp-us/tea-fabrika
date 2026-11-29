/**
 * What the live Layer logs in as: a plain token someone handed in, or the GitHub App itself.
 *
 * **Details**
 *
 * A token is held, never checked: the live Layer reads it when a call is sent. An App login holds the App's id and its given signing
 * key, which signs without leaving its store: the client writes the JWT itself and asks the key's own `sign` for the signature, so it
 * names no store and no permission.
 */
import type { SecretMissing, Secrets, SecretsUnavailable, Signature, SigningKey } from "@kalfa/secrets";
import { Clock, Data, Effect, Redacted } from "effect";
import { Base64Url } from "effect/encoding";
import type { GitHubError } from "./GitHub.ts";

/**
 * A plain token someone handed in, such as a person's own login. Nothing checks it when the Layer is built.
 *
 * @category models
 */
export class Token extends Data.TaggedClass("Token")<{ readonly token: Redacted.Redacted<string> }> {}

/**
 * The GitHub App itself: its id (or its client id) and its given RSA signing key. The key's own needs `R` are the live Layer's needs,
 * and its own errors `E` are the cause of the Layer's `LoginFailed`.
 *
 * @category models
 */
export class App<R, E> extends Data.TaggedClass("App")<{
  readonly appId: string;
  readonly key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>;
}> {}

/**
 * What the live Layer logs in as: a plain token, or the App. An installation and a user join it later.
 *
 * @category models
 */
export type Login = Token | App<any, any>;

/**
 * What the live Layer needs for a login beside the HTTP client: nothing for a token, `Secrets` and the key's own needs for the App.
 *
 * @category models
 */
export type Needs<L extends Login> = L extends App<infer R, infer _E> ? R | Secrets.Secrets : never;

/**
 * What building the live Layer fails with for a login: nothing for a token, which is not checked, and `GitHubError` for the App,
 * whose start check can fail.
 *
 * @category models
 */
export type Failure<L extends Login> = L extends App<any, any> ? GitHubError : never;

/** Unpadded base64url of a text's UTF-8, as a JWT writes each part. */
const part = (text: string): string => Base64Url.encode(text);

const HEADER = part(JSON.stringify({ alg: "RS256", typ: "JWT" }));

/**
 * An App token: a JWT the client writes and the App's key signs.
 *
 * **When to use**
 *
 * Use when a caller needs the App's JWT itself. The live Layer over a `Login.App` makes and reuses its own.
 *
 * **Details**
 *
 * The header is `{"alg":"RS256","typ":"JWT"}` and the claims are `{ iat, exp, iss }`: `iat` is the clock's whole seconds less 60, for a
 * clock a little ahead of GitHub's, `exp` those seconds plus 540, inside GitHub's ten minutes, and `iss` the App id as given, as text.
 * Each part is unpadded base64url JSON, and the key's `sign` signs the first two and the dot. A sign that fails fails with its own
 * error. It runs in the span `github.app-login`, which holds no attribute: no claim, no byte and no part of the token.
 *
 * **Gotchas**
 *
 * Dies, naming the key, when the key is not RSA: the types refuse one, so only a cast gets it here, and its signature under RS256 would
 * be a 401 that hides why.
 *
 * @category logins
 */
export const appLogin = Effect.fn("github.app-login")(function* <R, E>(
  key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>,
  appId: string,
): Effect.fn.Return<Redacted.Redacted<string>, SecretMissing | SecretsUnavailable | E, R | Secrets.Secrets> {
  // The loud guard where the types have a hole (a cast, `any`): an RS256 JWT signed by another algorithm is never sent.
  if (key.algorithm.name !== "rsaPkcs1v15Sha256") {
    return yield* Effect.die(`${key.name} is not an RSA key, and a GitHub App signs its JWT with RS256`);
  }

  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  const body = `${HEADER}.${part(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }))}`;
  const signed = yield* key.sign(new TextEncoder().encode(body));

  return Redacted.make(`${body}.${Base64Url.encode(signed.signature)}`);
});
