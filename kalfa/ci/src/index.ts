/**
 * The root entry point of `@kalfa/ci`: CI, which builds of a repository run and which start first, over a build host and the Ledger.
 *
 * **Details**
 *
 * `CI` asks for a build and reads where it stands. `Slots` is folded from the facts CI keeps on the Ledger, and a `Read` is answered from it. The memory
 * host is `@kalfa/ci/memory` and the laws every host passes are `@kalfa/ci/test`. The docs-only classifier is `@kalfa/ci/DocsOnly`, apart, since it
 * imports nothing.
 */
/**
 * The ids of a build request and its build, a priority class, a job, the ask and the four states of a build.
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
 * The CI service: ask for a build and read where it stands, and its layer for one repository.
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
 * The builds of one repository folded from CI's facts, and which a free slot admits next.
 *
 * @category models
 */
export * as Slots from "./Slots.ts";
