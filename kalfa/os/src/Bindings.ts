import { Effect } from "effect";

import { installed } from "./Installed.ts";
import { implementation } from "./InterpreterBuild.ts";
import { declaration as roomHost, implementation as commands } from "./RunnerBuild.ts";
import { implementation as startProject } from "./StartupBuild.ts";

// Node caches imports by URL. Capture each implementation and its own binding at
// the first import, even when the caller opens the project much later.
export const interpreter = Effect.map(installed, ({ interpreter: version }) => ({
  version,
  implementation,
}));
export const command = {
  roomHost,
  commands,
  install: Effect.map(installed, ({ runner: version }) => ({
    registration: "/bin/runner",
    version,
  })),
};
export const project = {
  startProject,
  open: Effect.map(installed, ({ startup: version }) => ({
    registration: "/bin/runner",
    version,
  })),
};
