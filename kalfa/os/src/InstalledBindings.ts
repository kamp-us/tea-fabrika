import { Effect } from "effect";

import { installed } from "./Installed.ts";
import { implementation } from "./InterpreterBuild.ts";
import { declaration as roomHost, implementation as commands } from "./RunnerBuild.ts";
import { implementation as startProject } from "./StartupBuild.ts";

// Node caches imports by URL. Capture each implementation and its own binding at
// the first import, even when the caller opens the project much later.
//
// Keep package roots, their parent directories, installation links and the shared
// pnpm store stable for the life of the process. Replacing a whole checkout or
// installation can preserve every checked source file while Node keeps old code.
// Start a fresh process after installing or editing code. A host that observes
// a source change before its first use may refuse the binding.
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
