/**
 * The store the cache keeps artifacts in: the protocol every store implements, and the shapes it takes and gives.
 *
 * **Details**
 *
 * An artifact is the bytes turbo uploads for one task, kept under its team and its hash, with the four headers turbo sends beside it. A store keeps
 * what it is given as it is and checks nothing: the server checks every key and header before it asks. The memory store is
 * `@kalfa/turbo-cache/memory`, and the R2 store is `@kalfa/turbo-cache/cloudflare`.
 */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Context, Schema } from "effect";
import type { Effect, Option } from "effect";

/**
 * The team an artifact belongs to: turbo's `teamId` when it sends one, else its `slug`. Letters, digits, `_` and `-`, at most 128 characters.
 *
 * @category keys
 */
export const Team = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/u)).pipe(Schema.brand("Team"));

export type Team = typeof Team.Type;

/**
 * A task's hash as turbo names it: letters and digits, at most 128 characters.
 *
 * @category keys
 */
export const Hash = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]{1,128}$/u)).pipe(Schema.brand("Hash"));

export type Hash = typeof Hash.Type;

/**
 * Where one artifact is kept.
 *
 * @category keys
 */
export interface Key {
  readonly team: Team;
  readonly hash: Hash;
}

/**
 * A header value turbo sends beside an artifact: visible ASCII, at most 512 characters.
 *
 * @category metadata
 */
const Note = Schema.String.check(Schema.isPattern(/^[\x21-\x7e]{1,512}$/u));

/**
 * What turbo sends beside an artifact and reads back: how long the task took in milliseconds (`x-artifact-duration`), the signature tag
 * (`x-artifact-tag`), the commit (`x-artifact-sha`) and the hash of uncommitted changes (`x-artifact-dirty-hash`). Each is there only when it was
 * sent.
 *
 * @category metadata
 */
export const Meta = Schema.Struct({
  duration: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^\d{1,20}$/u))),
  tag: Schema.optionalKey(Note),
  sha: Schema.optionalKey(Note),
  dirtyHash: Schema.optionalKey(Note),
});

export type Meta = typeof Meta.Type;

/**
 * One kept artifact: its bytes and what was sent beside them.
 *
 * @category models
 */
export interface Artifact {
  readonly bytes: Uint8Array;
  readonly meta: Meta;
}

/**
 * The store could not answer. Its cause is hidden.
 *
 * @category errors
 */
export class StoreFailed extends Schema.TaggedError<StoreFailed, { readonly brand: unique symbol }>()("StoreFailed", {
  cause: Hidden.Cause,
}) {}

/**
 * The store of artifacts.
 *
 * @category services
 */
export class Artifacts extends Context.Service<
  Artifacts,
  {
    /** Keeps the artifact under the key, in place of any kept there before. */
    readonly put: (key: Key, artifact: Artifact) => Effect.Effect<void, StoreFailed>;
    /** The artifact kept under the key, if any. */
    readonly get: (key: Key) => Effect.Effect<Option.Option<Artifact>, StoreFailed>;
    /** What was sent beside the artifact kept under the key, if any, without its bytes. */
    readonly head: (key: Key) => Effect.Effect<Option.Option<Meta>, StoreFailed>;
  }
>()("@kalfa/turbo-cache/Artifacts") {}
