/** Trusted project host only. No signed-in client supplies the root's authority. */
import { Effect } from "effect";

import { installed } from "./Installed.ts";
import { fail } from "./Start.ts";
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";

export const openStartup = installed.pipe(
  Effect.mapError(fail("unavailable")),
  Effect.flatMap(({ startup }) =>
    implementation({ registration: "/bin/runner", version: startup }),
  ),
);
