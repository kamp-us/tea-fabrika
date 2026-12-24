/** The queue process as `kalfa project serve queue` runs it. It opens nothing of the project's own, so it copies and merges while the project is down. */
import { NodeServices } from "@effect/platform-node";
import { type OpenProcess, type ProjectProcess, ProjectRefused } from "@kalfa/os/command";
import { Effect } from "effect";

import { sayingLogs } from "./BuildCommand.ts";
import { placeOf, queueProcess as openQueue } from "./LocalHosts.ts";
import { refusedHosts, type Worded } from "./RefusedHosts.ts";

const refuse = (reason: string) => Effect.fail(new ProjectRefused({ reason }));
/** Each error of the queue process has words of its own. A new one does not compile here until it has too. */
const refused: <A, R>(opens: Effect.Effect<A, Worded, R>) => Effect.Effect<A, ProjectRefused, R> =
  refusedHosts("queue process");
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
      refused,
      Effect.provide(NodeServices.layer),
    ),
};
