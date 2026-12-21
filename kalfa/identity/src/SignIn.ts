/**
 * Sign-in: a client proves it holds its key's private key for one challenge, and the gateway learns which sender it is.
 *
 * **Details**
 *
 * The gateway makes a challenge for each connection and spends it once; that is the app's, not Identity's. A client signs the sign-in text, a fixed first line,
 * the project and the challenge, each ending in a line feed. Its first character is `k` and every change text's is `{`, so a sign-in text is never a change and
 * a change text is never a sign-in text. `check` is pure: it checks the signature first, so a key named by anyone who does not hold it is refused, then looks
 * the key up. A key the project never had is `UnknownKey`; every other reason not to admit is the one `SignInRefused`.
 */
import { Effect, Option, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";

import { SignInRefused, UnknownKey } from "./Errors.ts";
import { KeyId, type ProjectId, publicKey } from "./Ids.ts";
import { verifies } from "./internal/ed25519.ts";
import type { Project } from "./Project.ts";
import type { Sender } from "./Sender.ts";
import type { Signer } from "./Signed.ts";

const PREFIX = "kalfa-identity-sign-in\n";

const encoder = new TextEncoder();

// The write-back compare makes a challenge one text per value: the last of 43 characters carries 2 bits 32 bytes never set, and decoding alone would let them go.
const writesBack = Schema.makeFilter<string>((text) => {
  const bytes = Base64Url.decode(text);

  return Result.isSuccess(bytes) && Base64Url.encode(bytes.success) === text;
});

/**
 * The gateway's one-time value for a connection: 32 bytes in base64url, 43 characters, no padding, one text per value.
 *
 * @category models
 */
export const Challenge = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{43}$/u),
  writesBack,
).pipe(Schema.brand("@kalfa/identity/Challenge"));

export type Challenge = typeof Challenge.Type;

const decodeChallenge = Schema.decodeUnknownSync(Challenge);

/**
 * The challenge of 32 bytes the app drew. Bytes of another length are a defect.
 *
 * @category constructors
 */
export const fromBytes = (bytes: Uint8Array): Challenge => decodeChallenge(Base64Url.encode(bytes));

/**
 * What a client sends at sign-in: its key, and its signature over the sign-in text. It claims no sender: `check` finds it.
 *
 * @category models
 */
export const Proof = Schema.Struct({
  key: KeyId,
  signature: Schema.Uint8ArrayFromBase64Url.check(
    Schema.makeFilter<Uint8Array>(
      (bytes) => bytes.length === 64 || "a signature is exactly 64 bytes",
    ),
  ),
});

export type Proof = typeof Proof.Type;

/** The exact text a sign-in signs. The project and the challenge hold no line feed, so it splits back one way only. */
const text = (project: ProjectId, challenge: Challenge): string =>
  `${PREFIX}${project}\n${challenge}\n`;

/**
 * The client's half: signs the sign-in text of this project and challenge once with the signer, and answers the proof.
 *
 * @category constructors
 */
export const prove = Effect.fn("identity.prove")(function* <E, R>(
  project: ProjectId,
  challenge: Challenge,
  signer: Signer<E, R>,
) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.project": project,
    "kalfa.identity.key": signer.key,
  });

  const signature = yield* signer.sign(encoder.encode(text(project, challenge)));

  return Proof.make({ key: signer.key, signature });
});

/**
 * The gateway's half, pure: the sender of a proof made for this project and challenge, `UnknownKey` for a key that proved itself and the project never had,
 * and `SignInRefused` for every other reason.
 *
 * @category destructors
 */
export const check = (
  project: Project,
  proof: Proof,
  challenge: Challenge,
): Result.Result<Sender, UnknownKey | SignInRefused> => {
  if (
    !Schema.is(KeyId)(proof.key) ||
    !verifies(proof.signature, encoder.encode(text(project.id, challenge)), publicKey(proof.key))
  ) {
    return Result.fail(new SignInRefused({}));
  }

  if (Option.isNone(project.key(proof.key))) {
    return Result.fail(new UnknownKey({ key: proof.key }));
  }

  return Option.match(project.sender(proof.key), {
    onNone: () => Result.fail(new SignInRefused({})),
    onSome: Result.succeed,
  });
};
