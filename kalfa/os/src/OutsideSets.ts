import type { RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import type { ProjectId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Effect, Equal, Option, Result } from "effect";

import { ChangeHosts, type PatchSet } from "./ChangeHosts.ts";
import { Answer, requestsOn } from "./PublicationLedger.ts";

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
 */
export const judgeSets = Effect.fnUntraced(function* <
  S extends Pick<PatchSet, "patchSet" | "commit">,
>({ project, repository, branch, writer }: Place, sets: readonly S[]) {
  const requests = yield* Ledger.use((log) =>
    log.transaction((tx) => requestsOn(tx, { project, repository, branch, id: writer })),
  ).pipe(Effect.flatMap(Effect.fromResult));
  if (requests.some(({ answer }) => answer === undefined)) return Option.none();
  const { commit: read } = yield* ChangeHosts;
  const ordered = sets.toSorted((a, b) => a.patchSet - b.patchSet);
  /** What each commit with no row holds. One of ours can be among them: it was made, and the reply was lost. */
  const unsaved = new Map<CommitId, Effect.Success<ReturnType<typeof read>>>();
  const saved = new Set(requests.flatMap(({ landed }) => landed));
  for (const { commit } of ordered)
    if (!saved.has(commit) && !unsaved.has(commit))
      unsaved.set(commit, yield* read(repository, commit));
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
  for (const { asked, landed, answer } of requests.toReversed()) {
    if (answer && Answer.guards.pushed(answer)) {
      ours.add(answer.patchSet);
      until = Math.min(until, answer.patchSet);
    }
    // A request with no commits opens the change on the commit it names.
    if (!asked.commits.length) take((commit) => commit === asked.parent);
    // The one after the last that landed may have been sent too.
    for (const [step, want] of [...asked.commits.entries()]
      .slice(0, landed.length + 1)
      .toReversed())
      take((commit) => {
        const made = unsaved.get(commit);
        if (!made) return commit === landed[step];
        const parents = [landed[step - 1] ?? asked.parent];
        return Equal.equals(
          [made.parents, made.tree, made.message],
          [parents, want.tree, want.message],
        );
      });
  }
  return Option.some(ordered.map((set) => ({ ...set, isOurs: ours.has(set.patchSet) })));
});
