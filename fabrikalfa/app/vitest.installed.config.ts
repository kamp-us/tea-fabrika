// The check of an installed project on two real computers, which only a person starts (ticket 4739). No test script and no turbo task reads this
// config, and its files are no `*.test.ts`. How to run it: .kalfa/runbooks/check-an-installed-project.md.
import { defineConfig } from "vitest/config";

import { Steps } from "./src/TwoComputers.results.test-support.ts";

export default defineConfig({
  test: {
    include: ["src/*.installed.ts"],
    fileParallelism: false,
    // Vitest's default pool ends its workers with a signal.
    pool: "threads",
    reporters: [new Steps()],
    disableConsoleIntercept: true,
    // A step waits by its own limits, which say what never came. This one is for a command that hangs.
    testTimeout: 1_800_000,
    hookTimeout: 1_800_000,
  },
});
