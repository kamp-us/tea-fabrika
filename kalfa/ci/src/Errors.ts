/**
 * What CI answers with when it does not do what it was asked: seven errors of its own, the host's error, and the two that wrap the Ledger's.
 *
 * **Details**
 *
 * `CiRefused` says the Ledger will not keep a fact CI wrote, and `CiUnavailable` that CI could not answer now. Each holds the Ledger's or the host's error as its
 * `reason`, and that reason is its JavaScript `cause`, so a print of it names the reason. A caller that retries reads the reason first: a retry never helps
 * after `BadRow`.
 */
import { CommitId } from "@kalfa/git/CommitId";
import {
  AdmissionRefused,
  BadRow,
  IdReused,
  RevisionConflict,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import { Schema } from "effect";

import { BuildId, Canceler, JobName } from "./Build.ts";

/**
 * A build request of a class the settings do not list.
 *
 * @category errors
 */
export class UnknownClass extends Schema.TaggedError<
  UnknownClass,
  { readonly brand: unique symbol }
>()("UnknownClass", {
  class: Schema.String,
}) {}

/**
 * A build request that names a job the settings do not list.
 *
 * @category errors
 */
export class UnknownJob extends Schema.TaggedError<UnknownJob, { readonly brand: unique symbol }>()(
  "UnknownJob",
  {
    job: Schema.String,
  },
) {}

/**
 * A build request of a commit the host does not hold.
 *
 * @category errors
 */
export class NoSuchCommit extends Schema.TaggedError<
  NoSuchCommit,
  { readonly brand: unique symbol }
>()("NoSuchCommit", {
  commit: CommitId,
}) {}

/**
 * A build request of a commit the host knows and found on no branch or candidate ref of the repository. CI makes no build of it and keeps nothing.
 *
 * @category errors
 */
export class NoBranch extends Schema.TaggedError<NoBranch, { readonly brand: unique symbol }>()(
  "NoBranch",
  {
    commit: CommitId,
  },
) {}

/**
 * No build of this id is where the ask needs it: not on record, or not waiting or running.
 *
 * @category errors
 */
export class NoSuchBuild extends Schema.TaggedError<
  NoSuchBuild,
  { readonly brand: unique symbol }
>()("NoSuchBuild", {
  build: BuildId,
}) {}

/**
 * A build that was canceled, so it has no verdict: the build and what stopped it.
 *
 * @category errors
 */
export class BuildCanceled extends Schema.TaggedError<
  BuildCanceled,
  { readonly brand: unique symbol }
>()("BuildCanceled", {
  build: BuildId,
  canceler: Canceler,
}) {}

/**
 * A build request whose jobs hold none that counts, so its build could never pass or fail: the jobs it named.
 *
 * @category errors
 */
export class NothingCounts extends Schema.TaggedError<
  NothingCounts,
  { readonly brand: unique symbol }
>()("NothingCounts", {
  jobs: Schema.NonEmptyArray(JobName),
}) {}

/**
 * The build host could not do what it was asked.
 *
 * @category errors
 */
export class HostError extends Schema.TaggedError<HostError, { readonly brand: unique symbol }>()(
  "HostError",
  {
    /** Another local host has taken this one's file over. */
    taken: Schema.optionalKey(Schema.Literal(true)),
  },
) {}

/**
 * The Ledger will not keep a fact CI wrote: an admission said no, the entry is too big, or its id is on record with another body.
 *
 * @category errors
 */
export class CiRefused extends Schema.TaggedError<CiRefused, { readonly brand: unique symbol }>()(
  "CiRefused",
  {
    reason: Schema.Union([AdmissionRefused, TooBig, IdReused]),
  },
) {
  override readonly cause = this.reason;
}

/**
 * CI could not answer now: the Ledger failed, the host failed, a row on CI's stream could not be used, or the stream kept moving past `ci.conflicts` tries.
 *
 * @category errors
 */
export class CiUnavailable extends Schema.TaggedError<
  CiUnavailable,
  { readonly brand: unique symbol }
>()("CiUnavailable", {
  reason: Schema.Union([Unreachable, StorageFailed, BadRow, HostError, RevisionConflict]),
}) {
  override readonly cause = this.reason;
}
