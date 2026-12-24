/** What an app needs to build its own command: one value with its programs and their hosts. */
export { runMini as runCommand } from "./Mini.ts";
/** Reads the rooms, people and rights of a project's approved `kalfa.toml`, as `kalfa project configure` and `serve` do. A file that is refused fails with the reason. */
export { readAccess } from "./AccessFile.ts";
export { config, packs } from "./InstalledPacks.ts";
export type { AgentDesk } from "./AgentDesk.ts";
export { ProgramVersion } from "./version.ts";
export {
  type ListedHost,
  type ProjectAgents,
  type ProjectHosts,
  type ProjectPrograms,
  ProjectRefused,
} from "./Project.ts";
export type { Line, OpenProcess, ProjectCancel, ProjectProcess } from "./ProjectProcess.ts";
export {
  type ApprovedPlace,
  fileRefused,
  type ProjectPlace,
  settingsRefused,
} from "./ProjectSetup.ts";
