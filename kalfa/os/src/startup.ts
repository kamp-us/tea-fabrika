/** Trusted project host only. No signed-in client supplies the root's authority. */
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";
// buildProgram({ entry: "kalfa/os/src/StartupBuild.ts", target: "es2022" }).
export const openStartup = implementation({
  registration: "/bin/runner",
  version: "0730afb655fc8460b6b1a3ba4703ecc27a8fc348d473e4e9e452459dbaa4bec5",
});
