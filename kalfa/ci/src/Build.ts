/**
 * What a build is: the ids of a build request and of its build, a priority class, a job's name and verdict, a repository, the ask itself and the four states a
 * build is in.
 *
 * **Details**
 *
 * A request id is the caller's own Ledger entry id, with no format of its own. A build id is made from it by `buildFor` alone, so each request has one build
 * and a plain entry id is never a build id.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Schema } from "effect";

/**
 * Schema for a request id: the asker's own name for one build request, an entry id with no mapping.
 *
 * @category models
 */
export const RequestId = EntryId;

export type RequestId = EntryId;

/**
 * Schema for a build id: CI's own name for one build. Only `buildFor` makes one.
 *
 * @category models
 */
export const BuildId = EntryId.pipe(Schema.brand("@kalfa/ci/BuildId"));

export type BuildId = typeof BuildId.Type;

const BUILD = EntryName.make("build");

/**
 * The build of a request id: `child("build", request)`, plain while it fits in an entry id and hashed after.
 *
 * @category constructors
 */
export const buildFor = (request: RequestId): BuildId => BuildId.make(child(BUILD, request));

/**
 * Schema for a priority class: a lowercase letter, then up to 62 lowercase letters, digits or `-`.
 *
 * @category models
 */
export const PriorityClass = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,62}$/u)).pipe(
  Schema.brand("@kalfa/ci/PriorityClass"),
);

export type PriorityClass = typeof PriorityClass.Type;

/**
 * Schema for a job's name: a letter or digit, then up to 99 letters, digits, `_`, `.` or `-`.
 *
 * @category models
 */
export const JobName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u)).pipe(
  Schema.brand("@kalfa/ci/JobName"),
);

export type JobName = typeof JobName.Type;

/**
 * Schema for a job verdict: whether one job passed or failed.
 *
 * @category models
 */
export const JobVerdict = Schema.Literals(["passed", "failed"]);

export type JobVerdict = typeof JobVerdict.Type;

/**
 * Schema for what the host said of each job of a build, by the job's name.
 *
 * @category models
 */
export const Report = Schema.Record(JobName, JobVerdict);

export type Report = typeof Report.Type;

/**
 * Schema for the repository a CI is made for: text with no space.
 *
 * @category models
 */
export const Repository = Schema.NonEmptyString.check(Schema.isPattern(/^\S+$/u)).pipe(
  Schema.brand("@kalfa/ci/Repository"),
);

export type Repository = typeof Repository.Type;

/**
 * An ask for one build: a commit, a priority class, and the jobs to run when the asker picks them. Left out, the jobs are the setting's.
 *
 * @category models
 */
export class BuildRequest extends Schema.Class<BuildRequest, { readonly brand: unique symbol }>(
  "@kalfa/ci/BuildRequest",
)({
  commit: CommitId,
  class: PriorityClass,
  jobs: Schema.optionalKey(Schema.NonEmptyArray(JobName)),
}) {}

const fields = { build: BuildId, commit: CommitId, class: PriorityClass };

/**
 * A build asked for and waiting for a slot.
 *
 * @category models
 */
export class Waiting extends Schema.TaggedClass<Waiting, { readonly brand: unique symbol }>()("Waiting", fields) {}

/**
 * A build admitted into a slot, running on the host.
 *
 * @category models
 */
export class Running extends Schema.TaggedClass<Running, { readonly brand: unique symbol }>()("Running", fields) {}

/**
 * A build that ended with every job that counts passed. `jobs` is the host's whole report.
 *
 * @category models
 */
export class Passed extends Schema.TaggedClass<Passed, { readonly brand: unique symbol }>()("Passed", {
  ...fields,
  jobs: Report,
}) {}

/**
 * A build that ended with a job that counts failed or missing from the report. `jobs` is the host's whole report.
 *
 * @category models
 */
export class Failed extends Schema.TaggedClass<Failed, { readonly brand: unique symbol }>()("Failed", {
  ...fields,
  jobs: Report,
}) {}

/**
 * Where a build stands: waiting, running, or ended with its verdict.
 *
 * @category models
 */
export type Build = Waiting | Running | Passed | Failed;
