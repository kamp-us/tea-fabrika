/** How this app opens the project's own Git repository. */
import type { Settings } from "@kalfa/git/Settings";

/**
 * One set of limits for every process of a project. What the check of an edit can read, its publish can read too, so an accepted edit is
 * never too large to publish.
 */
export const gitSettings: Settings = {
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 100_000_000,
    blob: 10_000_000,
    time: "1 minute",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "kalfa", email: "kalfa@localhost" },
};
