/**
 * Who wrote a change. The bot makes its own commits, so a pushed commit never has the id of the one its builder left, but it has the same
 * files: a commit is joined to the accepted edits by its tree. The job and the turn that a push names are its sender's own words, and
 * nobody is found by them.
 */
import type { RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Repository } from "@kalfa/git/Repository";
import type { ProjectId } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Publications } from "@kalfa/os";
import { Effect, Result } from "effect";

import { buildersOf } from "./Edits.ts";
import { unavailable, type View } from "./TicketHistory.ts";

interface Subject {
  readonly project: ProjectId;
  readonly repository: RepositoryPath.RepositoryPath;
  /** The change's own branch. */
  readonly branch: string;
  readonly ticket: number;
  readonly commit: CommitId;
  /** Where the target branch is now. What it has already is no part of the change. */
  readonly target: CommitId;
}
/**
 * What the project's own rows say of these commits. `waiting`: a push to the branch has no answer yet. `unknown`: we pushed a commit that no
 * accepted edit holds. `outside` counts the commits that nobody here made.
 */
export const recorded = (
  view: View,
  { project, repository, branch, ticket }: Subject,
  commits: readonly { readonly id: CommitId; readonly tree: string }[],
) =>
  Result.gen(function* () {
    const pushes = yield* Result.mapError(
      Publications.commits(view, { project, repository }),
      unavailable,
    );
    if (pushes.some((push) => push.branch === branch && !push.answered))
      return { _tag: "waiting" } as const;
    const builders = yield* buildersOf(view, project);
    // A slow try can land after its push was given up, so a commit is ours by its files too.
    const ours = new Set<string>();
    for (const { tree, commit } of pushes.flatMap((push) => push.commits)) {
      ours.add(tree);
      if (commit) ours.add(commit);
    }
    // Also one whose edit was never pushed: a person can put its files in a commit of their own.
    const agents = new Set(
      builders.filter((each) => each.ticket === ticket).map(({ agent }) => agent),
    );
    let outside = 0;
    for (const { id, tree } of commits) {
      // Two agents can leave the same files, and both wrote them.
      const wrote = builders.filter(({ trees }) => trees.includes(tree));
      for (const { agent } of wrote) agents.add(agent);
      if (wrote.length) continue;
      if (ours.has(tree) || ours.has(id)) return { _tag: "unknown" } as const;
      outside++;
    }
    return { _tag: "known", agents, outside } as const;
  });

type Git = Pick<Repository["Service"], "walk">;
/** The commits of a change up to one commit. */
export const commitsOf = (git: Git, { commit, target }: Pick<Subject, "commit" | "target">) =>
  git.walk({ include: [commit], exclude: [target] });
/** Finds the authors of a change up to one commit. A read that fails is a failure, never a change without an author. */
export const authorsOf = Effect.fnUntraced(
  function* (
    { git, ledger }: { readonly git: Git; readonly ledger: Ledger["Service"] },
    subject: Subject,
  ) {
    // First, so every push that made one of these commits is on record by the time the rows are read.
    const commits = yield* commitsOf(git, subject);
    const { found } = yield* ledger.transaction((tx) => ({
      found: recorded(tx, subject, commits),
    }));
    return yield* Effect.fromResult(found);
  },
  Effect.catchTag("TooMany", () => Effect.succeed({ _tag: "large" } as const)),
);
