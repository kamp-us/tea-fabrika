import type { Errors } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type { TreeId } from "@kalfa/git/Tree";
import type { ProjectId } from "@kalfa/identity";
import type { EntryId, Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { type Array, Context, Option, type Result } from "effect";

/** One accepted edit of a job: the commits a build made, checked and kept in the project's own repository, oldest first. */
export interface AcceptedEdit {
  /** The request that made it: the way back to its ticket. */
  readonly edit: EntryId;
  /** The commit its first one was made on. */
  readonly parent: CommitId;
  readonly commits: Array.NonEmptyReadonlyArray<{
    readonly commit: CommitId;
    readonly tree: TreeId;
  }>;
}

/**
 * Says which accepted edit a sender may name. A publish needs it and this package never provides it, so an app that installs the writer
 * without one does not compile.
 */
export class AcceptedEdits extends Context.Service<
  AcceptedEdits,
  {
    /**
     * The verified edit of this job and turn that holds these commits, when `issuer` is that job or a step inside it. None in every other
     * case, whatever the reason. It reads saved rows in the caller's transaction and nothing else, so the repository is never asked about
     * a commit the sender may not name. The publish itself checks which of the edit's commits are named, and in what order.
     */
    readonly find: (
      tx: Transaction,
      asked: {
        readonly project: ProjectId;
        /** The process that sent the request, as the project saved it. `job` is only that sender's word. */
        readonly issuer: typeof Process.Id.Type;
        readonly job: string;
        readonly turn: string;
        readonly commits: Array.NonEmptyReadonlyArray<CommitId>;
      },
    ) => Result.Result<Option.Option<AcceptedEdit>, Errors.HostUnreadable>;
  }
>()("@kalfa/os/AcceptedEdits") {}

/**
 * Where the named commits start in the edit, when they are all of it or its last ones in order. After a fix an edit holds the job's whole
 * line from its first commit, so its last ones are what is new. They are also what is left of a publish that stopped halfway. A first or
 * middle part would publish tests without their change.
 */
export const startIn = (
  { commits }: AcceptedEdit,
  named: readonly CommitId[],
): Option.Option<number> => {
  const start = commits.length - named.length;
  return start >= 0 && named.every((id, at) => commits[start + at]?.commit === id)
    ? Option.some(start)
    : Option.none();
};
