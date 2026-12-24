import type { Ledger } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Effect, Option } from "effect";

import { guard, guardApart, type Host, type Local, type Sessions } from "./mac/guard.ts";
import { joined } from "./mac/joined.ts";
import { type ProjectSide, summonsFrom } from "./mac/project.ts";
import { summonsHere } from "./program/host.ts";

export type { Host, Local, Sessions } from "./mac/guard.ts";
export type { Finished, Leftover, SessionHome } from "./mac/homes.ts";
export { Allowed, Ask, projectSide, type ProjectSide, Summoned } from "./mac/project.ts";
export { keptWords, Sentence, words } from "./mac/words.ts";
export type { Origin, Requested } from "./program/work.ts";

/** Install once for the process that starts the agents, with a private book. Each job gets a home of its own when its first
 * session starts, in a container that nobody prepares. No default harness is used. */
export const make = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  sessions: Sessions,
) {
  const summons = yield* summonsHere(book);
  return yield* joined(book, yield* guard(book, host, sessions), summons);
});

/** `make` for a process of its own, that has no row of the project. Whatever it must know of people and agents it asks `project`,
 * which `projectSide` answers where the project is. */
export const makeApart = <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  local: Local,
  project: ProjectSide,
) =>
  Effect.flatMap(guardApart(book, host, local, project), (checked) =>
    joined(book, checked, summonsFrom(project), (agent, start) =>
      Effect.map(
        project.summoned({ agent }),
        Option.exists(({ started, life }) => life === "over" && started.id === start),
      ),
    ),
  );
