/**
 * The ids of a project, a human, a key, an agent, and an account on another site.
 *
 * **Details**
 *
 * A project and a human are named by their caller, 1 to 64 characters, so an id fits a Ledger stream name and entry id later. A key is known by its public
 * key, so an id and a key can never disagree: `ed25519:` and the 32 bytes in base64url, 43 characters, no padding. The check decodes the 43 characters and
 * writes them back, so only the one text a key has passes, and then checks that the 32 bytes are a strict Ed25519 point that is not of small order, so an id
 * always names a key that can sign.
 */
import { Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";

import { isKnownKey } from "./internal/proven.ts";
import { validPoint } from "./internal/webauthn.ts";

/** The canonical uncompressed P-256 public point of a registered ES256 passkey. */
export const PasskeyId = Schema.String.check(validPoint).pipe(
  Schema.brand("@kalfa/identity/PasskeyId"),
);
export type PasskeyId = typeof PasskeyId.Type;

const NAME = /^[A-Za-z0-9_-]{1,64}$/u;

const PREFIX = "ed25519:";

const AGENT_ID = /^[A-Za-z0-9_.:-]{1,255}$/u;

const KEY = /^ed25519:[A-Za-z0-9_-]{43}$/u;

const SITE = /^[a-z][a-z0-9-]{0,31}$/u;

/**
 * A project's id: 1 to 64 letters, digits, `-` and `_`.
 *
 * @category models
 */
export const ProjectId = Schema.String.check(Schema.isPattern(NAME)).pipe(
  Schema.brand("@kalfa/identity/ProjectId"),
);

export type ProjectId = typeof ProjectId.Type;

/**
 * A human's id: 1 to 64 letters, digits, `-` and `_`.
 *
 * @category models
 */
export const HumanId = Schema.String.check(Schema.isPattern(NAME)).pipe(
  Schema.brand("@kalfa/identity/HumanId"),
);

export type HumanId = typeof HumanId.Type;

// The write-back compare makes the id one text per key: the last of 43 characters carries bits a 32-byte key never sets, and decoding alone would let them go.
const writesBack = Schema.makeFilter<string>((text) => {
  const bytes = Base64Url.decode(text.slice(PREFIX.length));

  return Result.isSuccess(bytes) && Base64Url.encode(bytes.success) === text.slice(PREFIX.length);
});

// The point check: a sheet or a granted key that is no point could never sign, and a small-order key could make two messages check under one signature.
const isAKey = Schema.makeFilter<string>((text) => {
  const bytes = Base64Url.decode(text.slice(PREFIX.length));

  return Result.isSuccess(bytes) && isKnownKey(bytes.success);
});

/**
 * A key's id: `ed25519:` and its public key in base64url, 43 characters, no padding. The 32 bytes are a strict Ed25519 point, not of small order.
 *
 * @category models
 */
export const KeyId = Schema.String.check(Schema.isPattern(KEY), writesBack, isAKey).pipe(
  Schema.brand("@kalfa/identity/KeyId"),
);

export type KeyId = typeof KeyId.Type;

const decodeKeyId = Schema.decodeUnknownSync(KeyId);

/**
 * The id of a public key. Bytes that are no key, of another length, no point or of small order, are a defect.
 *
 * @category constructors
 */
export const fromPublicKey = (bytes: Uint8Array): KeyId =>
  decodeKeyId(`${PREFIX}${Base64Url.encode(bytes)}`);

/**
 * The 32 bytes of a key's public key.
 *
 * @category destructors
 */
export const publicKey = (id: KeyId): Uint8Array => {
  const bytes = Base64Url.decode(id.slice(PREFIX.length));

  return Result.getOrThrow(bytes);
};

/**
 * A change's place in the membership log, counting up from 1 with no gaps. 0 is the head of an empty log, and a project's revision is its newest change's.
 *
 * @category models
 */
export const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("@kalfa/identity/Revision"),
);

export type Revision = typeof Revision.Type;

/**
 * An agent's id: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the shape of a Ledger entry's id, with no format of its own. The entry that joined an
 * agent is named from it, `joined:<id>`.
 *
 * @category models
 */
export const AgentId = Schema.String.check(Schema.isPattern(AGENT_ID)).pipe(
  Schema.brand("@kalfa/identity/AgentId"),
);

export type AgentId = typeof AgentId.Type;

/**
 * An agent's name: 1 to 64 letters, digits, `-` and `_`, unique among its human's agents while it is in.
 *
 * @category models
 */
export const AgentName = Schema.String.check(Schema.isPattern(NAME)).pipe(
  Schema.brand("@kalfa/identity/AgentName"),
);

export type AgentName = typeof AgentName.Type;

/**
 * A site's short name, as its adapter names it and as Conversation's room text names its provider (decision 1883): `github`. A lowercase letter, then up to 31
 * lowercase letters, digits and `-`. Identity knows no list of sites: each adapter names its own.
 *
 * @category models
 */
export const Site = Schema.String.check(Schema.isPattern(SITE)).pipe(
  Schema.brand("@kalfa/identity/Site"),
);

export type Site = typeof Site.Type;

/**
 * A site's own number for an account: a whole number from 1 to 2^53 - 1, the largest a JSON reader keeps exactly. Never a login name, which can change and be
 * reused.
 *
 * @category models
 */
export const AccountId = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
).pipe(Schema.brand("@kalfa/identity/AccountId"));

export type AccountId = typeof AccountId.Type;
