/** What an app needs to build its own command: one value with its programs and their hosts. */
export { runMini as runCommand } from "./Mini.ts";
export { config, packs } from "./InstalledPacks.ts";
export {
  type ListedHost,
  type ProjectHosts,
  type ProjectPrograms,
  ProjectRefused,
} from "./Project.ts";
export { type ProjectPlace, settingsRefused } from "./ProjectSetup.ts";
