/**
 * The root entry point of `@kalfa/codehost`: read a change request from a code host, and what a host answers.
 *
 * **Details**
 *
 * `CodeHost` is the service and `Read` the value that asks it. A host held in memory is `@kalfa/codehost/memory`, and the laws every host adapter passes are `@kalfa/codehost/test`.
 */
/**
 * The change request classes, its id, source branch and filter.
 *
 * @category models
 */
export * as ChangeRequest from "./ChangeRequest.ts";

/**
 * The service that reads from a host, and `make`, which wraps an adapter's reads.
 *
 * @category services
 */
export * as CodeHost from "./CodeHost.ts";

/**
 * The four ways a read fails.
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
 * A question to the host as a value, and the typed functions an adapter fills.
 *
 * @category reads
 */
export * as Read from "./Read.ts";

/**
 * The name a host knows a repository by.
 *
 * @category models
 */
export * as RepositoryPath from "./RepositoryPath.ts";

/**
 * The settings of the package: the most one list read gives.
 *
 * @category settings
 */
export * as Settings from "./Settings.ts";
