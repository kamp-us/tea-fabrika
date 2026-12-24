/**
 * What of an agent session's work is not published, asked of real Git: the judge that lets a finished job's home go. It believes
 * nothing the agent wrote, and what it cannot read it calls `unread`.
 */
import type { Leftover, Origin, Sessions } from "@kalfa/agents/mac";
import { Refused } from "@kalfa/container";
import type { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import type { TreeId } from "@kalfa/git/Tree";
import * as Worktree from "@kalfa/git/Worktree";
import { Effect, FileSystem, Schema } from "effect";

/** What the project knows of a job's work. */
export type Published =
  /** The job makes no work to publish, so nothing in its home is looked at. */
  | { readonly _tag: "nothing" }
  /**
   * The commit its files started from, and the tree of everything the project published for this job, whichever of its sessions
   * made it. Trees, since the project makes commits of its own from them.
   */
  | { readonly _tag: "files"; readonly parent: CommitId; readonly trees: readonly TreeId[] };

/**
 * It looks at the project's folder and the Git repository in it. A file beside that folder, elsewhere in the session's volume,
 * goes with the home, and nobody looks at it. So do the files that Git ignores.
 */
export const judging = Effect.fnUntraced(function* <E>({
  published,
  limit,
}: {
  readonly published: (origin: Origin) => Effect.Effect<Published, E>;
  readonly limit: Worktree.Limit & { readonly commits: number };
}): Effect.fn.Return<Sessions["unpublished"], never, Repository | FileSystem.FileSystem> {
  const services = yield* Effect.context<Repository | FileSystem.FileSystem>();
  const git = yield* Repository;
  return (origin, { folder, scratch, read }) =>
    Effect.gen(function* (): Effect.fn.Return<
      Leftover | undefined,
      unknown,
      Repository | FileSystem.FileSystem
    > {
      const known = yield* published(origin);
      if (known._tag === "nothing") return undefined;
      const { parent, trees } = known;
      const bundle = yield* Worktree.take(read, { folder, scratch, parent, limit });
      const { commits, index, files } = yield* Worktree.check({ bundle, parent, limit });
      const base = (yield* git.readCommit(parent)).tree;
      const last = commits.at(-1)?.tree ?? base;
      // Back at the start counts for a session without commits of its own now, whether it made none or a `git reset` took them
      // away, and where there is no publish to undo.
      const start = last === base && (commits.length === 0 || trees.length === 0);
      if (!start && !trees.includes(last)) return "commits";
      if (index !== last || files !== last) return "changes";
      return (yield* Worktree.strays(read, { folder, limit })) ? "branches" : undefined;
    }).pipe(
      Effect.catch((error) =>
        Schema.is(Refused)(error) ? Effect.fail(error) : Effect.succeed("unread" as const),
      ),
      Effect.provide(services),
      Effect.withTracerEnabled(false),
    );
});
