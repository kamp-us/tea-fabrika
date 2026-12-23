/** How this app opens the project's own Git repository. */
import type { Settings } from "@kalfa/git/Settings";

/**
 * One set of limits for every process of a project, so no file that the check of an edit could read is too large for its publish. An edit
 * can still be refused for something else: one with about 2 MB of commit messages is.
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
