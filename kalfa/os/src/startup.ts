/** Trusted project host only. No signed-in client supplies the root's authority. */
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed, Change, ChangeResult } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";
// buildProgram({ entry: "kalfa/os/src/StartupBuild.ts", target: "es2022" }).
export const openStartup = implementation({
  registration: "/bin/runner",
  version: "f1c29b7e7d1bbabc2635dad22d9eb53e69b1ad359cc9b4271a0060a12ba3b718",
});
