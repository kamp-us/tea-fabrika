import type { RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import type { ProjectId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Effect, Equal, Option, Result } from "effect";

import { BranchRefused } from "./BranchWrites.ts";
import { ChangeHosts, type PatchSet } from "./ChangeHosts.ts";
import { Answer, nextCommit, ownerOfRequest, requestsOn } from "./PublicationLedger.ts";

interface Place {
  readonly project: ProjectId;
  readonly repository: RepositoryPath.RepositoryPath;
  readonly branch: Ref.BranchName;
  /** The process that is the branch's one writer. */
  readonly writer: typeof Process.Id.Type;
}

/**
 * Says of each patch set whether a request of the branch's writer made it. One that none made is an outside patch set. None means nothing can
 * be judged yet: a request has no answer, so a commit of ours may have no row. It saves nothing.
 *
 * Give it every set the host has of the writer's change, read just before the call: each commit of ours has a row before it is made, so rows
 * read after the sets know of it. A commit alone does not say whose a set is, since a person can push the branch back to one of ours.
 *
 * Give it the writer that pushed to this branch. One that has no saved request there is a wrong call and fails with `invalid`, or else every set
 * would be outside.
 *
 * What `isOurs` does not prove:
 * - which job made the set, only that some request of this writer did.
 * - that we pushed it. A change can open on a commit that was there before, and when the reply to a try was lost, a person's commit with the
 *   same parent, files and message cannot be told from the one that try may have made.
 */
export const judgeSets = Effect.fnUntraced(function* <
  S extends Pick<PatchSet, "patchSet" | "commit">,
>({ project, repository, branch, writer }: Place, sets: readonly S[]) {
  const log = yield* Ledger;
  const requests = yield* log
    .transaction((tx) => requestsOn(tx, { project, repository, branch, id: writer }))
    .pipe(Effect.flatMap(Effect.fromResult));
  if (!requests.length) return yield* new BranchRefused({ reason: "invalid" });
  if (requests.some(({ answer }) => answer === undefined)) return Option.none();
  const ordered = sets.toSorted((a, b) => a.patchSet - b.patchSet);
  /** Each request with how many commits of each step may have been made while the reply was lost. An answered request makes no more tries. */
  const all = yield* Effect.forEach(requests, (one) =>
    Effect.flatMap(ownerOfRequest(one.asked), (owner) =>
      log
        .transaction((tx) =>
          Result.succeed(
            one.asked.commits.map(
              (_, step) => nextCommit(tx, owner, step + 1) - 1 - (one.landed[step] ? 1 : 0),
            ),
          ),
        )
        .pipe(
          Effect.flatMap(Effect.fromResult),
          Effect.map((lost) => ({ ...one, lost })),
        ),
    ),
  );
  const { commit: read } = yield* ChangeHosts;
  /** What each commit with no row holds, read only when one of ours can be among them. None: nobody can read it, so it is not ours. */
  const unsaved = new Map<CommitId, Option.Option<Effect.Success<ReturnType<typeof read>>>>();
  if (all.some(({ lost }) => lost.some((count) => count > 0))) {
    const saved = new Set(requests.flatMap(({ landed }) => landed));
    for (const { commit } of ordered)
      if (!saved.has(commit) && !unsaved.has(commit))
        unsaved.set(
          commit,
          yield* read(repository, commit).pipe(
            Effect.asSome,
            Effect.catchTag("NoText", () => Effect.succeedNone),
          ),
        );
  }
  const ours = new Set<number>();
  // From the newest commit of ours to the oldest. A set of an older one that comes after a set of a newer one is a push back.
  let until = Infinity;
  /** Takes the first set of each commit that is this one of ours. */
  const take = (is: (commit: CommitId) => boolean) => {
    const seen = new Set<CommitId>();
    for (const { patchSet, commit } of ordered.filter((set) => set.patchSet <= until)) {
      if (seen.has(commit) || !is(commit)) continue;
      seen.add(commit);
      ours.add(patchSet);
      until = Math.min(until, patchSet);
    }
  };
  for (const { asked, landed, lost, answer } of all.toReversed()) {
    if (answer && Answer.guards.pushed(answer)) {
      ours.add(answer.patchSet);
      until = Math.min(until, answer.patchSet);
    }
    // A request with no commits opens the change on the commit it names.
    if (!asked.commits.length) take((commit) => commit === asked.parent);
    for (const [step, want] of [...asked.commits.entries()].toReversed()) {
      const parents = [landed[step - 1] ?? asked.parent];
      let left = lost[step] ?? 0;
      take((commit) => {
        if (commit === landed[step]) {
          // Its saved commit ended the step, so no try came after it.
          left = 0;
          return true;
        }
        if (left <= 0) return false;
        const isSame = Option.exists(unsaved.get(commit) ?? Option.none(), (made) =>
          Equal.equals([made.parents, made.tree, made.message], [parents, want.tree, want.message]),
        );
        if (isSame) left--;
        return isSame;
      });
    }
  }
  return Option.some(ordered.map((set) => ({ ...set, isOurs: ours.has(set.patchSet) })));
});
