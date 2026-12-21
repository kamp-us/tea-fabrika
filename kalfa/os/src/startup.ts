/** Trusted project host only. No signed-in client supplies the root's authority. */
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";
// buildProgram({ entry: "kalfa/os/src/StartupBuild.ts", target: "es2022" }).
export const openStartup = implementation({
  registration: "/bin/runner",
  version: "6bb002b68eccb41e9a69052421ea709bfa1f1dbd58a654a760366e5bf10b7700",
});
