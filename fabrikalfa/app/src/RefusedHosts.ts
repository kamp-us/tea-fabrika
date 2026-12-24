/** What a person reads when the local hosts do not open for a process of the project. The queue process and the project say it the same way. */
import { SettingGroup } from "@kalfa/config";
import * as Git from "@kalfa/git/Repository";
import { fileRefused, ProjectRefused, settingsRefused } from "@kalfa/os/command";
import { Effect, Schema } from "effect";

import { HostsRefused } from "./LocalSettings.ts";

const is = {
  refused: Schema.is(ProjectRefused),
  hosts: Schema.is(HostsRefused),
  settings: Schema.is(SettingGroup.SettingsError),
  old: Schema.is(Git.GitTooOld),
  git: Schema.is(Schema.Union([Git.GitUnavailable, Git.NoRepository, Git.TimedOut])),
};
/** The errors that `refusedHosts` has a sentence for. Any other one gets its last, general sentence. */
export type Worded = {
  [Name in keyof typeof is]: (typeof is)[Name] extends ((input: any) => input is infer E)
    ? E
    : never;
}[keyof typeof is];
/** Turns each error of the hosts into the one line that this process ends with. What is wrong in the project's file is said with how to approve a new one. */
export const refusedHosts = (role: string) => {
  const reasonOf = (error: unknown) => {
    if (is.refused(error)) return error;
    if (is.settings(error)) return settingsRefused(error);
    if (is.hosts(error) && error.inFile) return fileRefused(error.message);
    return new ProjectRefused({
      reason: is.hosts(error)
        ? error.message
        : is.old(error)
          ? `The ${role} needs Git ${error.needs} or newer, and found Git ${error.found}. Install a newer Git and run this again.`
          : is.git(error)
            ? "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and that this account may read the folder. Then run this again."
            : "The project's builds, changes or history could not be opened. Stop any other kalfa and run this again.",
    });
  };
  return <A, E, R>(opens: Effect.Effect<A, E, R>) => Effect.mapError(opens, reasonOf);
};
