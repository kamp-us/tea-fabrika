/** Trusted project host only. No signed-in client supplies the root's authority. */
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";
// buildProgram({ entry: "kalfa/os/src/StartupBuild.ts", target: "es2022" }).
export const openStartup = implementation({
  registration: "/bin/runner",
  version: "9379c6d9388c78b781c68143a3f5e445d5f25f1e33e597593d40b1d916a0ba49",
});
