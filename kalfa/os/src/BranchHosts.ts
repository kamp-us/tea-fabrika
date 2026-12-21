import { ChangeRequest, type CodeHost, Errors, type RepositoryPath } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import type { ProjectId } from "@kalfa/identity";
import type { Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Context, Effect, Option, Redacted, type Result, Schema } from "effect";

type Path = RepositoryPath.RepositoryPath;
type Acquire = Effect.Effect<
  CodeHost.CommitWriter["Service"],
  Errors.HostUnavailable | Errors.HostRefused
>;
export const unreadable = (error: unknown) =>
  Effect.fail(new Errors.HostUnreadable({ cause: Redacted.make(error) }));
export const unavailable = (error: unknown) =>
  Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make(error) }));

/** Keep a read-only lookup separate from opening a writer for one commit. */
export class BranchHosts extends Context.Service<
  BranchHosts,
  {
    readonly head: (
      repository: Path,
      branch: Ref.BranchName,
    ) => Effect.Effect<
      Option.Option<CommitId>,
      Errors.HostUnavailable | Errors.HostUnreadable | Errors.HostRefused
    >;
    readonly acquire: (repository: Path) => Acquire;
  }
>()("@kalfa/os/BranchHosts") {
  static readonly local = (
    repository: Path,
    git: Pick<Repository["Service"], "readRefs">,
    acquire: Acquire,
  ) => {
    const missing = new Errors.HostRefused({ reason: "missing" });
    return BranchHosts.of({
      head: Effect.fnUntraced(function* (path, branch) {
        if (path !== repository) return yield* missing;
        const ref = Ref.toRef(branch);
        const refs = yield* git.readRefs(ref).pipe(
          Effect.catchTags({
            TooMany: unreadable,
            RefNotCommit: unreadable,
            GitUnavailable: unavailable,
            TimedOut: unavailable,
          }),
        );
        return Option.fromUndefinedOr(refs.find((r) => r.name === ref)?.commit);
      }),
      acquire: (path) => (path === repository ? acquire : Effect.fail(missing)),
    });
  };
}

export const Cleanup = Schema.Struct({
  change: ChangeRequest.ChangeRequestId,
  branch: Ref.BranchName,
  expected: CommitId,
});
const Owned = Schema.Struct({ ...Cleanup.fields, writer: Process.Id });

/** An opt-in runner service. Read the last confirmed writer commit in this transaction.
 * Withhold ownership while a write is unresolved or superseded. */
export class CleanupHosts extends Context.Service<
  CleanupHosts,
  {
    readonly owned: (
      tx: Transaction,
      project: ProjectId,
      change: ChangeRequest.ChangeRequestId,
    ) => Result.Result<Option.Option<typeof Owned.Type>, Errors.HostUnreadable>;
    readonly host: CodeHost.CodeHost["Service"];
    readonly acquire: (
      repository: Path,
    ) => Effect.Effect<
      CodeHost.DeleteBranchWriter["Service"],
      Errors.HostUnavailable | Errors.HostRefused
    >;
  }
>()("@kalfa/os/CleanupHosts") {
  static readonly Owned = Owned;
}
