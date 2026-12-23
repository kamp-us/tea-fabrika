import type { Refused } from "@kalfa/container";
import type { Ledger } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Effect, Layer } from "effect";

import { Agents } from "./Agents.ts";
import { guard, guardApart, type Host, type Local, type Sessions } from "./mac/guard.ts";
import type { SessionHome } from "./mac/homes.ts";
import { type ProjectSide, summonsFrom } from "./mac/project.ts";
import { summonsHere, type Summons, turnsOver } from "./program/host.ts";
import { type Origin, type PrivateRequest, prepareIssue } from "./program/work.ts";
import type { NoSession } from "./values.ts";

export type { Host, Local, Sessions } from "./mac/guard.ts";
export type { SessionHome } from "./mac/homes.ts";
export { Allowed, Ask, projectSide, type ProjectSide, Summoned } from "./mac/project.ts";
export { Sentence } from "./mac/words.ts";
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
) => joined(book, guardApart(book, host, local, project), summonsFrom(project));

const joined = Effect.fnUntraced(function* <D extends Program.Declaration, S, R>(
  book: Ledger["Service"],
  checked: ReturnType<typeof guardApart<D, S>>,
  summons: Summons<R>,
) {
  const agents = yield* Effect.provide(Agents, yield* Layer.build(Agents.layer(checked.rows)));
  const turns = yield* turnsOver(book, checked.callbacks, summons).pipe(
    Effect.provideService(Agents, checked.protect(agents)),
  );
  const issue = Effect.fnUntraced(function* (origin: Origin, request: PrivateRequest) {
    const prepared = yield* prepareIssue(origin, request);
    yield* checked.verify({ ...origin, reference: null }, "accept", prepared);
    return { reference: prepared.reference };
  }, Effect.withTracerEnabled(false));
  /**
   * This job's home, with its session open or closed. With it closed, each `read` starts the container, tests it, reads and
   * stops it: a few seconds each. A session that closes during a `read` fails it with `Refused`: read again. `NoSession` until
   * `fill` answered, and for another caller. It does not ask who may: that is the calling program's to know.
   */
  const home = (origin: Origin): Effect.Effect<SessionHome<Refused | NoSession>, NoSession> =>
    checked
      .home(origin)
      .pipe(
        Effect.catchTag(["AgentsUnavailable", "AgentsRefused"], Effect.die),
        Effect.withTracerEnabled(false),
      );
  return { ...turns, issue, home };
});
