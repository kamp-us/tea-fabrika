import { Effect } from "effect";

import { installed } from "./Installed.ts";
import { implementation } from "./InterpreterBuild.ts";

// These are the exact values supplied at the three trusted boundaries. The package
// preflight reads these bindings without opening storage or dispatching a command.
export const interpreter = Effect.map(installed, ({ interpreter: version }) => ({
  version,
  implementation,
}));
export const command = Effect.map(installed, ({ runner: version }) => ({
  registration: "/bin/runner",
  version,
}));
export const project = Effect.map(installed, ({ startup: version }) => ({
  registration: "/bin/runner",
  version,
}));
