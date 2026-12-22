/**
 * The root entry point of `@kalfa/codehost`: read and write through a code host, and what the host answers.
 *
 * **Details**
 *
 * `CodeHost` is the service that reads and `Read` the value that asks it; the writer tags are the services that write, one for each kind, and `Write` the value they carry out. A host held in memory is `@kalfa/codehost/memory`.
 */
/**
 * An access grant: the ask, what was given, the service that gives one, and `make`, which wraps an adapter's `give`.
 *
 * @category services
 */
export * as AccessGrant from "./AccessGrant.ts";

/**
 * Who opened a change request: a host account, or the ghost.
 *
 * @category models
 */
export * as Author from "./Author.ts";

/**
 * The change request classes, its id, source branch and filter, and the issues one closes.
 *
 * @category models
 */
export * as ChangeRequest from "./ChangeRequest.ts";

/** Opens, finds and closes change requests. */
export * as ChangeRequests from "./ChangeRequests.ts";

/** Check names, states, sets and tallies. */
export * as Check from "./Check.ts";

/**
 * The services that read from a host and write to it, and `make`, which wraps an adapter's reads.
 *
 * @category services
 */
export * as CodeHost from "./CodeHost.ts";

/**
 * A comment: its target, its text, what a write gets back (`Posted`), the whole comment a read gives, and that read's filter and page.
 *
 * @category models
 */
export * as Comment from "./Comment.ts";

/**
 * How a read or a write fails.
 *
 * @category errors
 */
export * as Errors from "./Errors.ts";

/**
 * A name the host knows, by the host's own numeric id.
 *
 * @category models
 */
export * as HostAccount from "./HostAccount.ts";

/**
 * A host commit: the ask of one commit on a branch, and every failure of its own.
 *
 * @category writes
 */
export * as HostCommit from "./HostCommit.ts";

/** The six settings a host holds for a repository, and their comparison patch. */
export * as HostSettings from "./HostSettings.ts";

/**
 * An issue: its id, its two states, and the filter, start point and page of an issue read.
 *
 * @category models
 */
export * as Issue from "./Issue.ts";

/**
 * A question to the host as a value, and the typed functions an adapter fills.
 *
 * @category reads
 */
export * as Read from "./Read.ts";

/**
 * The host's rule for one target branch, and the one judge of whether a commit may land under it.
 *
 * @category models
 */
export * as RefRule from "./RefRule.ts";
export * as RefRuleSettings from "./RefRuleSettings.ts";

/**
 * The name a host knows a repository by.
 *
 * @category models
 */
export * as RepositoryPath from "./RepositoryPath.ts";

/** Review answers and their ordered list. */
export * as Review from "./Review.ts";

/**
 * What a listener's watch reads, saved as data, and `Subject.read`, which reads it once and gives its answer as JSON.
 *
 * @category reads
 */
export * as Subject from "./Subject.ts";

/**
 * The settings of the package: the most one list read gives.
 *
 * @category settings
 */
export * as Settings from "./Settings.ts";

/**
 * A change to the host as a value, and the adapter service each kind of write needs, as types.
 *
 * @category writes
 */
export * as Write from "./Write.ts";
