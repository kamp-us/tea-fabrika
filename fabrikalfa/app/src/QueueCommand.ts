/** The queue process as `kalfa project serve queue` runs it. It opens nothing of the project's own, so it copies and merges while the project is down. */
import { NodeServices } from "@effect/platform-node";
import {
  fileRefused,
  type OpenProcess,
  type ProjectProcess,
  ProjectRefused,
  settingsRefused,
} from "@kalfa/os/command";
import { Effect } from "effect";

import { sayingLogs } from "./BuildCommand.ts";
import { placeOf, queueProcess as openQueue } from "./LocalHosts.ts";

const refuse = (reason: string) => Effect.fail(new ProjectRefused({ reason }));
const noGit = () =>
  refuse(
    "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and that this account may read the folder. Then run this again.",
  );

/** The queue process of the project. It is ready once the build host has run and the file's merge rules are in place. */
export const queueProcess: ProjectProcess = {
  role: "queue process",
  open: (approved) =>
    openQueue(placeOf(approved)).pipe(
      Effect.map((serve) => ({
        run: ({ ready, line }: Parameters<OpenProcess["run"]>[0]) =>
          serve(ready).pipe(
            Effect.provide(sayingLogs(line)),
            // The build host works by another file. That is mended by a restart, not in the file.
            Effect.catchTag("HostsRefused", ({ message }) => refuse(message)),
          ),
        stopped: Effect.undefined,
      })),
      Effect.catchTags({
        HostsRefused: ({ message, inFile }) =>
          inFile ? Effect.fail(fileRefused(message)) : refuse(message),
        SettingsError: (error) => Effect.fail(settingsRefused(error)),
        GitTooOld: ({ found, needs }) =>
          refuse(
            `The queue process needs Git ${needs} or newer, and found Git ${found}. Install a newer Git and run this again.`,
          ),
        GitUnavailable: noGit,
        NoRepository: noGit,
        TimedOut: noGit,
      }),
      Effect.provide(NodeServices.layer),
    ),
};
