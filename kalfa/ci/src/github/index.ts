/**
 * The `@kalfa/ci/github` entry point: a build host over GitHub's REST API, which starts a build by pushing CI's branch and reads how it ended from the
 * workflow run.
 *
 * **Details**
 *
 * `layer` is the host over any `GitHub` service, for a repository and the `ci.github` settings. It imports CI's core, `@kalfa/github`, and two of the
 * core's own dependencies (`@kalfa/config` for its settings, `@kalfa/git` for the commit type); the core imports nothing of it.
 */

/**
 * The name of CI's branch for a build, and the build a branch name reads back as.
 *
 * @category models
 */
export * as Branch from "./Branch.ts";

/**
 * The GitHub operations the host calls.
 *
 * @category operations
 */
export * as Routes from "./Routes.ts";

/**
 * The settings of the host: the workflow, the branch prefix, the page size and the look-back.
 *
 * @category settings
 */
export * as Settings from "./Settings.ts";

/**
 * What GitHub says of a run, read as what the host says of a build.
 *
 * @category models
 */
export * as Translate from "./Translate.ts";

/** The repository listener calls this service to verify deliveries and wake CI readers. */
export { Deliveries } from "./Deliveries.ts";

export {
  /**
   * The GitHub host for a repository, under checked settings, over any `GitHub` service.
   *
   * @category layers
   */
  layer,
  /**
   * The GitHub host, its delivery service and its proof of builds, for the same repository.
   *
   * @category layers
   */
  layerWithBuilds,
  /**
   * The GitHub host and its delivery service for the same repository.
   *
   * @category layers
   */
  layerWithDeliveries,
  /**
   * The repository the host runs builds in: its owner and its name.
   *
   * @category models
   */
  Repository,
} from "./GitHubBuildHost.ts";
