// What the laws of a session's files share: one repository in memory with four commits, and the project's branches as the host reads them.
import { RepositoryPath } from "@kalfa/codehost";
import * as Commit from "@kalfa/git/Commit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { BranchHosts } from "@kalfa/os";
import { Context, Effect, Layer, Option } from "effect";

import { gitSettings } from "./Changes.test-support.ts";

export const target = {
  repository: RepositoryPath.RepositoryPath.make("local/try"),
  branch: Ref.BranchName.make("main"),
};
/** A well-formed id of no commit. */
export const nowhere = CommitId.make("1".repeat(40));

export const sources = Effect.gen(function* () {
  const git = Context.get(yield* Layer.build(Git.layer(Git.empty, gitSettings)), Repository);
  const [tree] = Git.empty.trees.keys();
  const write = (seconds: number) =>
    git
      .writeCommit({
        tree: tree!,
        parents: [],
        message: "commit " + seconds,
        author: new Commit.Signature({
          name: "seed",
          email: "seed@local.invalid",
          at: { seconds, offset: "+0000" },
        }),
      })
      .pipe(Effect.map(({ id }) => id));
  const commits = [yield* write(1), yield* write(2), yield* write(3), yield* write(4)] as const;
  let now = Option.none<CommitId>();
  /** What anyone else may do to the target branch at any time. */
  const move = (to: CommitId, branch = target.branch) =>
    git
      .moveRef({ ref: Ref.toRef(branch), from: branch === target.branch ? now : Option.none(), to })
      .pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (branch === target.branch) now = Option.some(to);
          }),
        ),
      );
  const branches = BranchHosts.local(target.repository, git, Effect.never);
  return { git, commits, tree: CommitId.make(tree!), move, branches };
});
