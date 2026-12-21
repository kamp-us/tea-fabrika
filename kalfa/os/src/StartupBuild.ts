import "#source-snapshot";

/** Trusted entry for the project startup runner. */
export { StartupHost as declaration } from "./Start.ts";
export { openStartup as implementation } from "./ProjectStart.ts";
