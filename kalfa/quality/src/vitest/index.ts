/**
 * Test primitives for any repo, as Effect keeps its own in `@effect/vitest`. A test reads them by the
 * package's name, as `import { runsFor, Recorder } from "@kalfa/quality/vitest"`. The folder imports
 * no other kalfa package, and each module here keeps its own doc blocks. The root holds only what
 * runs anywhere. `TestDatabase` opens a real SQLite file, so it is read through its own subpath,
 * `@kalfa/quality/vitest/TestDatabase`, and never from here: that keeps Node's native module out of
 * every law that imports `runsFor`, and lets lint tell a law over real input and output from one in
 * memory.
 */
/**
 * How deep a test run goes, `runsFor({ fast, full })`, the only reader of `KALFA_QUALITY_VITEST_DEPTH`.
 */
export * from "./Depth.ts";

/**
 * The one typed way a law watches a service's calls: `Recorder.layer` provides a
 * service and records each run of its methods, and `Recorder.calls` reads them back.
 *
 * @category testing
 */
export * as Recorder from "./Recorder.ts";

/**
 * The one stand-in for a platform object: `Stub.make(rest, own)` answers `own`'s
 * members as given and every other method with `rest(name)`.
 *
 * @category testing
 */
export * as Stub from "./Stub.ts";

/**
 * The test settings a package's vitest.config.ts merges: `base` names the setup file (a fresh home, one seed for both
 * property engines, and a law's first failure on stderr before the search for a smaller case), one time limit
 * for every test and hook, and leaves integration laws out; `integration` makes the config that runs only them;
 * `mutation` makes the config a mutation run uses, and `packageConfig` reads a package's own config for it.
 *
 * @category config
 */
export * from "./Base.ts";

/**
 * The run folder main Vitest makes for a project and removes when it ends: `RunFolder`, its path, and `provided`, which
 * a config's own setup file calls as `provided(inject("runFolder"))` to make a home inside it. It throws
 * `RunFolderMissing` when the config lost the base's `globalSetup`.
 *
 * @category config
 */
export * from "./RunFolder.ts";
