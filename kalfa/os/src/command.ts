/** What an app needs to build its own command: one value with its programs and their hosts. */
export { runMini as runCommand } from "./Mini.ts";
export { packs } from "./InstalledPacks.ts";
export { type ProjectHosts, type ProjectPrograms, ProjectRefused } from "./Project.ts";
export type { Line, OpenProcess, ProjectCancel, ProjectProcess } from "./ProjectProcess.ts";
export {
  type ApprovedPlace,
  fileRefused,
  type ProjectPlace,
  settingsRefused,
} from "./ProjectSetup.ts";
