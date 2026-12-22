/**
 * The root entry point of `@kalfa/ci`: CI, which builds of a repository run and which start first, over a build host and the Ledger.
 *
 * **Details**
 *
 * `CI` asks for a build and reads where it stands, watches a read, reads every ending once in order, and `CI.verdict` waits for a build's verdict. `Slots` is folded from the facts CI keeps on the Ledger, and a `Read` is answered from it. The memory
 * host is `@kalfa/ci/memory` and the laws every host passes are `@kalfa/ci/test`.
 */
/**
 * The ids of a build request and its build, a priority class, a job, the ask, the five states of a build, and an ending with its number.
 *
 * @category models
 */
export * as Build from "./Build.ts";

/**
 * The build host seam: what CI asks of the system that runs builds, and what it says about each build.
 *
 * @category services
 */
export * as BuildHost from "./BuildHost.ts";

/**
 * What a build host can prove about a build: its commit, how each job ended and why one failed.
 *
 * @category services
 */
export * as Builds from "./Builds.ts";

/**
 * The CI service: ask for a build, read where it stands, watch a read, read the endings, wait for a verdict, and its layer for one repository.
 *
 * @category services
 */
export * as CI from "./CI.ts";

/**
 * What CI answers with when it does not do what it was asked.
 *
 * @category errors
 */
export * as Errors from "./Errors.ts";

/**
 * The facts CI keeps, each one Ledger entry, and how each is kept.
 *
 * @category models
 */
export * as Fact from "./Fact.ts";

/**
 * A question about CI's builds as a value.
 *
 * @category reads
 */
export * as Read from "./Read.ts";

/**
 * The settings of the package: classes, slots, jobs and the conflict bound.
 *
 * @category settings
 */
export * as Settings from "./Settings.ts";

/**
 * The builds of one repository folded from CI's facts, and which a free slot seats next.
 *
 * @category models
 */
export * as Slots from "./Slots.ts";
