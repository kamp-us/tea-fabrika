/** Trusted project host only. No signed-in client supplies the root's authority. */
import { Effect } from "effect";

import { project } from "./InstalledBindings.ts";
import { fail } from "./Start.ts";
export { Answers } from "./Defaults.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";

export const openStartup = project.open.pipe(
  Effect.mapError(fail("unavailable")),
  Effect.flatMap(project.startProject),
);
