import type { Refused } from "@kalfa/container";
import type { Ledger } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Effect, Layer, Option, Struct } from "effect";

import { Agents } from "./Agents.ts";
import type { AgentsUnavailable } from "./ledger/history.ts";
import { digestOf } from "./mac/binding.ts";
import { guard, guardApart, type Host, type Local, type Sessions } from "./mac/guard.ts";
import type { Finished, Looking, SessionHome } from "./mac/homes.ts";
import { type ProjectSide, summonsFrom } from "./mac/project.ts";
import { summonsHere, type Summons, turnsOver } from "./program/host.ts";
import { type Origin, type PrivateRequest, prepareIssue } from "./program/work.ts";
import type { NoSession } from "./values.ts";

export type { Host, Local, Sessions } from "./mac/guard.ts";
export type { Finished, Left, Leftover, Looking, SessionHome } from "./mac/homes.ts";
export { Allowed, Ask, projectSide, type ProjectSide, Summoned } from "./mac/project.ts";
export { keptWords, Sentence } from "./mac/words.ts";
export type { Origin, Requested } from "./program/work.ts";

/** The type laws M1 and A1 list what the two calls below answer, and `clear` is not in that list yet. */
const listed = <A extends { readonly clear: unknown }>(answers: A) =>
  Struct.omit(answers, ["clear"]);

/** Install once for the process that starts the agents, with a private book. Each job gets a home of its own when its first
 * session starts, in a container that nobody prepares. No default harness is used. */
export const make = <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  sessions: Sessions,
) => Effect.map(makeClearing(book, host, sessions), listed);

/** `make`, with `clear`. */
export const makeClearing = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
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
) => Effect.map(makeApartClearing(book, host, local, project), listed);

/** `makeApart`, with `clear`. */
export const makeApartClearing = <D extends Program.Declaration, S>(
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

const joined = Effect.fnUntraced(function* <D extends Program.Declaration, S, R>(
  book: Ledger["Service"],
  checked: Effect.Success<ReturnType<typeof guardApart<D, S>>>,
  summons: Summons<R>,
  over?: Parameters<typeof turnsOver<D, S, R>>[3],
) {
  const agents = yield* Effect.provide(Agents, yield* Layer.build(Agents.layer(checked.rows)));
  const { release, ...turns } = yield* turnsOver(book, checked.callbacks, summons, over).pipe(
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
  /** A home that is going away has no session to open again. Without this its start would fail with a reason that says less. */
  const reopen: typeof turns.reopen = (origin, reference) =>
    Effect.flatMap(digestOf(origin), (digest) =>
      checked.homes.standing(digest, turns.reopen(origin, reference)),
    ).pipe(Effect.withTracerEnabled(false));
  /**
   * The end of a job: removes its container and its files once all its work is published, and else says why they stay. It
   * closes a session that has nothing to do, so a kept job needs `reopen` before its next prompt. Right after a turn that
   * takes up to a minute, for a cost that comes late. Ask again whenever you like: a removal that was cut goes on, and a home
   * that is `lost` stays on the list, since nobody can prove what was in it. One stays for `image` while the approved image is
   * not there: the container service may run over another data folder, and the files may be in the right one. Jobs may finish
   * at the same time, but each opens a container for a moment, so limit how many do. `NoSession` for a job without a home, and
   * for another caller. Like `home`, it does not ask who may, and it tells nobody.
   */
  const finish = (origin: Origin): Effect.Effect<Finished, NoSession | AgentsUnavailable> =>
    checked.homes
      .finish(origin, release(origin))
      .pipe(Effect.catchTag("AgentsRefused", Effect.die), Effect.withTracerEnabled(false));
  /**
   * The jobs of which something may be on this computer, each as `finish` takes it. Why one stays only `finish` can say. A very
   * first start that was cut or refused before its container was ready is in it too: what it made is removed like any other home.
   */
  const kept: Effect.Effect<readonly Origin[], AgentsUnavailable> = checked.homes.kept.pipe(
    // A read asks the book to keep nothing, so there is nothing to refuse.
    Effect.catchTag("AgentsRefused", Effect.die),
    Effect.withTracerEnabled(false),
  );
  /**
   * One look at every home in the book. Ask at the start and then now and again, in a fiber of its own: no turn waits for it. A
   * container that an earlier process left running is stopped, once in this process. A stopped agent's home is removed, with the
   * harness's memory of its talk, unless its session was asked for to make work or nobody can say: `finish` is for those.
   */
  const clear = (looking: Looking): Effect.Effect<void> =>
    checked.homes.clear(checked.callbacks.failure, looking).pipe(Effect.withTracerEnabled(false));
  yield* checked.homes
    .goOn(checked.callbacks.failure)
    .pipe(Effect.withTracerEnabled(false), Effect.forkScoped);
  return { ...turns, reopen, issue, home, finish, kept, clear };
});
