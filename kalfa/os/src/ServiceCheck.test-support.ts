import { EntryId, type Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Effect, Result } from "effect";

import { version } from "./Pack.test-support.ts";
import type { lab } from "./PromptBinding.test-support.ts";
import { projectWriter, startup } from "./Writers.ts";

/** What a person reads when a script needs a project process the start file does not name, and when another process has it. */
export const words = {
  missing: (name: string) =>
    `Add a summon line for @${name} in /etc/start.fab or supply it with a binding.`,
  taken: (name: string) => `A different process holds @${name}.`,
};
interface Project {
  readonly project: Effect.Success<ReturnType<typeof lab>>["project"];
  readonly root: typeof Process.Id.Type;
  readonly place: typeof Process.Place.Type;
}
/** Save that the project read this start file. It starts nothing, so a named process counts as one that is down. */
export const activate = (
  ledger: Ledger["Service"],
  { project, root, place }: Project,
  request: string,
  source: string,
) =>
  Effect.gen(function* () {
    const build = { registration: "/bin/runner", version: version(1) };
    const writer = yield* projectWriter(ledger, project, build);
    yield* writer.transaction((tx) =>
      Result.getOrThrow(
        tx.append(startup, EntryId.make("activated:" + request), {
          type: "activated",
          body: {
            project,
            root,
            place,
            record: {
              _tag: "activated",
              file: { request: EntryId.make(request), deploy: request, source },
            },
          },
        }),
      ),
    );
  });
