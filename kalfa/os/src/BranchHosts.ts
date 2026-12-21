import { type CodeHost, Errors, type RepositoryPath } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import { Context, Effect, Option, Redacted } from "effect";

type Path = RepositoryPath.RepositoryPath;
type Acquire = Effect.Effect<
  CodeHost.CommitWriter["Service"],
  Errors.HostUnavailable | Errors.HostRefused
>;
const unreadable = (error: unknown) =>
  Effect.fail(new Errors.HostUnreadable({ cause: Redacted.make(error) }));
const unavailable = (error: unknown) =>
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
