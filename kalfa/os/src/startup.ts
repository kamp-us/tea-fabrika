/** Trusted project host only. No signed-in client supplies the root's authority. */
import { implementation } from "./StartupBuild.ts";
export { declaration as StartupHost } from "./StartupBuild.ts";
export { StartupFailed } from "./Start.ts";
export { prepareStartup } from "./StartFile.ts";
// buildProgram({ entry: "kalfa/os/src/StartupBuild.ts", target: "es2022" }).
export const openStartup = implementation({
  registration: "/bin/runner",
  version: "f773de3461d8ce823f4530e1df56baecf0f72adc4de64fac67e49a98f5841aa2",
});
