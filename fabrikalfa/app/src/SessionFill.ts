/** Fills the folder of an agent's session with the commit that session was asked for with. It knows no roles, and no step that asks. */
import { NoSession } from "@kalfa/agents";
import type { Origin } from "@kalfa/agents/program";
import * as Worktree from "@kalfa/git/Worktree";
import { Duration, Effect, Option, Stream } from "effect";

import type { Session } from "./SessionFiles.ts";

/** Where an agent's session works: its folder, a folder for scratch files, and a way to run a program there. */
export interface Home<E> {
  readonly folder: string;
  readonly scratch: string;
  readonly read: Worktree.Read<E>;
}
/** Who an agent's commits are by, the same for each. It names no person and no agent. */
const identity = new TextEncoder().encode("[user]\n\tname = kalfa\n\temail = kalfa@localhost\n");
const small = { bytes: 1000, time: Duration.seconds(10) };

/**
 * Fills a session's folder with the commit that session was asked for with, before any agent runs there, whatever its role. A session that
 * only answers mentions gets an empty one. Each step can
 * run again on what a stopped one left. A fault of our own side is a defect, so the turn waits and its asker is not told.
 */
export const filling = Effect.fnUntraced(function* <O, R>(
  /** The project's rows: in its own process from its history, and in another one over the socket. */
  files: { readonly of: (origin: Origin) => Effect.Effect<Option.Option<Session>, unknown, R> },
  /** Our repository, and a way to run a program beside it. */
  ours: { readonly store: string; readonly read: Worktree.Read<O> },
  limit: Worktree.Limit,
) {
  const context = yield* Effect.context<R>();
  return <E>(origin: Origin, { folder, read }: Pick<Home<E>, "folder" | "read">) =>
    Effect.gen(function* () {
      const session = yield* files.of(origin).pipe(Effect.orDie, Effect.provideContext(context));
      if (Option.isNone(session)) return yield* new NoSession();
      if (session.value._tag === "bare-session")
        return yield* Effect.asVoid(read(["/bin/mkdir", "-p", folder], small));
      const { commit } = session.value;
      const seed = yield* Worktree.seed(ours.read, { store: ours.store, commit, limit }).pipe(
        Effect.orDie,
      );
      // Written whole: a stopped `git config` leaves a lock that fails each later one.
      yield* read(["/bin/sh", "-c", 'cat >"$HOME/.gitconfig"'], small, Stream.make(identity));
      yield* read(["/bin/mkdir", "-p", `${folder}/.git/objects`], small);
      yield* Worktree.open(read, { folder, commit, seed, limit });
    });
});
