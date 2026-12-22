/**
 * The build host seam: what CI asks of the system that runs builds, and what that system says about each build.
 *
 * **Details**
 *
 * A host holds commits and runs builds. CI asks it whether it holds a commit, starts a build (or finds one it started before under the same build id),
 * cancels one, lists what changed since a time, and reads every change as it happens. The memory host is `@kalfa/ci/memory` and the laws every host passes
 * are `@kalfa/ci/test`.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import {
  type Array as Arr,
  Context,
  type DateTime,
  type Effect,
  type Option,
  Schema,
  type Stream,
} from "effect";

import { BuildId, type JobName, Report } from "./Build.ts";
import type { HostError, NoBranch } from "./Errors.ts";
import type { Start } from "./Slots.ts";

/**
 * The host holds a build that does not run yet: at a gate, or in the host's own queue. `at` is the host's last update while waiting.
 *
 * @category models
 */
export class HostWaiting extends Schema.TaggedClass<
  HostWaiting,
  { readonly brand: unique symbol }
>()("HostWaiting", { build: BuildId, at: Schema.DateTimeUtc }) {}

/**
 * The host says a build is running, from `at`: when it started.
 *
 * **Details**
 *
 * `at` does not move while the build runs: no progress, no repeated `start` and no passing time moves it, and `list` and `changes` give the same `at`. It
 * moves only when the host learns the build started again, as on a GitHub re-run; `changes` then reports the build again at the new time.
 *
 * @category models
 */
export class HostRunning extends Schema.TaggedClass<
  HostRunning,
  { readonly brand: unique symbol }
>()("HostRunning", {
  build: BuildId,
  at: Schema.DateTimeUtc,
}) {}

/**
 * The host says a build ended at `at`, with its verdict for each job.
 *
 * @category models
 */
export class HostEnded extends Schema.TaggedClass<HostEnded, { readonly brand: unique symbol }>()(
  "HostEnded",
  {
    build: BuildId,
    at: Schema.DateTimeUtc,
    jobs: Report,
  },
) {}

/**
 * The host says a build was canceled at `at`, and by which host account when it can confirm one. A host that cannot say leaves `account` out.
 *
 * @category models
 */
export class HostCanceled extends Schema.TaggedClass<
  HostCanceled,
  { readonly brand: unique symbol }
>()("HostCanceled", {
  build: BuildId,
  at: Schema.DateTimeUtc,
  account: Schema.optionalKey(Schema.NonEmptyString),
}) {}

/**
 * Schema for what the host says about one build now: waiting at a gate or in its queue, running, ended with each job's verdict, or canceled.
 *
 * @category models
 */
export const HostBuild = Schema.Union([HostWaiting, HostRunning, HostEnded, HostCanceled]).pipe(
  Schema.toTaggedUnion("_tag"),
);

export type HostBuild = typeof HostBuild.Type;

/**
 * The build host. A host serves one repository and one CI: a build id names one build only inside that host, so two repositories never share a host.
 *
 * @category services
 */
export class BuildHost extends Context.Service<
  BuildHost,
  {
    /**
     * Whether the host holds this commit, so a build of it can run. A host that builds only what a branch or a candidate ref holds fails with `NoBranch`
     * for a commit it knows and found on none.
     */
    readonly holds: (commit: CommitId) => Effect.Effect<boolean, HostError | NoBranch>;
    /**
     * Starts a build of a commit with these jobs, or finds the one started before under this build id. A build id is started under one commit only: a
     * start of it under another commit is outside the contract, and the memory host dies on it.
     */
    readonly start: (
      build: BuildId,
      commit: CommitId,
      jobs: Arr.NonEmptyReadonlyArray<JobName>,
    ) => Effect.Effect<void, HostError>;
    /**
     * Keeps that this build was asked for, and answers its place among every build the host heard of: a later one is higher, and a repeat answers
     * the first place. It starts nothing: `lookup` and `list` do not know the build until its `start`. CI calls it before the request is on its
     * own record, so nobody who acts on the host's builds can take an older one for the newest. A host whose builds only CI reads leaves it out.
     */
    readonly ask?: (work: Start) => Effect.Effect<number, HostError>;
    /** Read this exact seat regardless of clocks. Only a proven absence gives None. */
    readonly lookup?: (work: Start) => Effect.Effect<Option.Option<HostBuild>, HostError>;
    /** Cancels a build. */
    readonly cancel: (build: HostBuild) => Effect.Effect<void, HostError>;
    /**
     * Each build whose last change is at or after `since`, once, as it is now. An ended or canceled build's `at` is its last change, so it is at or after
     * `since`. A running build's `at` is its start, and progress the host notes is a change that does not move it, so a listed running build's `at` may be
     * before `since`: the GitHub host does this, the memory host, which notes no progress, does not.
     */
    readonly list: (since: DateTime.Utc) => Effect.Effect<ReadonlyArray<HostBuild>, HostError>;
    /** Every change after the reader joined, in order. */
    readonly changes: Stream.Stream<HostBuild, HostError>;
  }
>()("@kalfa/ci/BuildHost") {}
