/**
 * The ids of a project, a human and a key.
 *
 * **Details**
 *
 * A project and a human are named by their caller, 1 to 64 characters, so an id fits a Ledger stream name and entry id later. A key is known by its public
 * key, so an id and a key can never disagree: `ed25519:` and the 32 bytes in base64url, 43 characters, no padding. The check decodes the 43 characters and
 * writes them back, so only the one text a key has passes.
 */
import { Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";

const NAME = /^[A-Za-z0-9_-]{1,64}$/u;

const PREFIX = "ed25519:";

const KEY = /^ed25519:[A-Za-z0-9_-]{43}$/u;

/**
 * A project's id: 1 to 64 letters, digits, `-` and `_`.
 *
 * @category models
 */
export const ProjectId = Schema.String.check(Schema.isPattern(NAME)).pipe(Schema.brand("@kalfa/identity/ProjectId"));

export type ProjectId = typeof ProjectId.Type;

/**
 * A human's id: 1 to 64 letters, digits, `-` and `_`.
 *
 * @category models
 */
export const HumanId = Schema.String.check(Schema.isPattern(NAME)).pipe(Schema.brand("@kalfa/identity/HumanId"));

export type HumanId = typeof HumanId.Type;

// The write-back compare makes the id one text per key: the last of 43 characters carries bits a 32-byte key never sets, and decoding alone would let them go.
const writesBack = Schema.makeFilter<string>((text) => {
  const bytes = Base64Url.decode(text.slice(PREFIX.length));

  return Result.isSuccess(bytes) && Base64Url.encode(bytes.success) === text.slice(PREFIX.length);
});

/**
 * A key's id: `ed25519:` and its public key in base64url, 43 characters, no padding.
 *
 * @category models
 */
export const KeyId = Schema.String.check(Schema.isPattern(KEY), writesBack).pipe(Schema.brand("@kalfa/identity/KeyId"));

export type KeyId = typeof KeyId.Type;

const decodeKeyId = Schema.decodeUnknownSync(KeyId);

/**
 * The id of a public key. A key of another length is a defect.
 *
 * @category constructors
 */
export const fromPublicKey = (bytes: Uint8Array): KeyId => decodeKeyId(`${PREFIX}${Base64Url.encode(bytes)}`);

/**
 * The 32 bytes of a key's public key.
 *
 * @category destructors
 */
export const publicKey = (id: KeyId): Uint8Array => {
  const bytes = Base64Url.decode(id.slice(PREFIX.length));

  return Result.getOrThrow(bytes);
};
