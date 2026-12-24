/** Fills the folder of an agent's session with the commit that session was asked for with, and again with a later one. It knows no roles, and no step that asks. */
import { NoSession } from "@kalfa/agents";
import type { Origin } from "@kalfa/agents/program";
import type { CommitId } from "@kalfa/git/CommitId";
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

/** Our repository, and a way to run a program beside it. */
interface Ours<O> {
  readonly store: string;
  readonly read: Worktree.Read<O>;
}

/**
 * Empties a session's folder and fills it with one commit, before any agent runs there or between two of its turns. Never while a turn may
 * run, and only where nothing the agent left is wanted: `move` of `SessionFiles.ts` holds both. A failure can leave the folder half full. What
 * the agent put elsewhere in its home stays, but our settings for Git are written again. A fault of our own side is a defect.
 */
export const refilling =
  <O>(ours: Ours<O>, limit: Worktree.Limit) =>
  <E>(commit: CommitId, { folder, read }: Pick<Home<E>, "folder" | "read">) =>
    Effect.gen(function* () {
      const seed = yield* Worktree.seed(ours.read, { store: ours.store, commit, limit }).pipe(
        Effect.orDie,
      );
      // Written whole: a stopped `git config` leaves a lock that fails each later one. A link there is not followed.
      const write = 'rm -rf -- "$HOME/.gitconfig" && cat >"$HOME/.gitconfig"';
      yield* read(["/bin/sh", "-c", write], small, Stream.make(identity));
      yield* read(["/bin/mkdir", "-p", `${folder}/.git/objects`], small);
      yield* Worktree.open(read, { folder, commit, seed, limit });
    });

/**
 * Fills a session's folder with the commit that session was asked for with, before any agent runs there, whatever its role. A session that
 * only answers mentions gets an empty one. Each step can run again on what a stopped one left. A fault of our own side is a defect, so the turn waits and its asker is not told.
 */
export const filling = Effect.fnUntraced(function* <O, R>(
  /** The project's rows: in its own process from its history, and in another one over the socket. */
  files: { readonly of: (origin: Origin) => Effect.Effect<Option.Option<Session>, unknown, R> },
  ours: Ours<O>,
  limit: Worktree.Limit,
) {
  const context = yield* Effect.context<R>();
  const fill = refilling(ours, limit);
  return <E>(origin: Origin, home: Pick<Home<E>, "folder" | "read">) =>
    Effect.gen(function* () {
      const session = yield* files.of(origin).pipe(Effect.orDie, Effect.provideContext(context));
      if (Option.isNone(session)) return yield* new NoSession();
      if (session.value._tag === "bare-session")
        return yield* Effect.asVoid(home.read(["/bin/mkdir", "-p", home.folder], small));
      yield* fill(session.value.commit, home);
    });
});
