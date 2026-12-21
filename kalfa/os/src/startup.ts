/** Trusted project host only. No signed-in client supplies the root's authority. */
import { Effect } from "effect";

import { project } from "./Bindings.ts";
import { fail } from "./Start.ts";
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";

export const openStartup = project.pipe(
  Effect.mapError(fail("unavailable")),
  Effect.flatMap(implementation),
);
