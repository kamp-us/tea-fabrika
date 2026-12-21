import {
  type ChangeRequest,
  type CodeHost,
  Errors,
  type HostCommit,
  type RepositoryPath,
} from "@kalfa/codehost";
import type { PatchSets } from "@kalfa/codehost/local";
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import type { CommitId } from "@kalfa/git/CommitId";
import {
  type Edit,
  type NoSuchCommit,
  type NotAFile,
  type PathInTheWay,
  Repository,
} from "@kalfa/git/Repository";
import type { TreeId } from "@kalfa/git/Tree";
import { Context, Effect, Option, Redacted } from "effect";

type Path = RepositoryPath.RepositoryPath;
type AcquireError = Errors.HostUnavailable | Errors.HostRefused;
type Opener = Effect.Effect<CodeHost.OpenWriter["Service"], AcquireError>;
/** Every way an edit of the chain can be one Git refuses. */
type EditError = NoSuchCommit | NotAFile | PathInTheWay | CommitEdit.NoChange;
interface Step {
  readonly changes: Edit;
  readonly message: typeof HostCommit.Message.Type;
}

const unreadable = (error: unknown) =>
  Effect.fail(new Errors.HostUnreadable({ cause: Redacted.make(error) }));
const unavailable = (error: unknown) =>
  Effect.fail(new Errors.HostUnavailable({ cause: Redacted.make(error) }));
const denied = (error: unknown) =>
  Effect.fail(new Errors.HostRefused({ reason: "denied", cause: Redacted.make(error) }));

// No branch ever points at a trial commit, so its author is never the host's account.
const trial = new Commit.Signature({
  name: "trial",
  email: "trial@local.invalid",
  at: { seconds: 0, offset: "+0000" },
});

/** What publishing a change needs from its host beside the branch writes in `BranchHosts`. */
export class ChangeHosts extends Context.Service<
  ChangeHosts,
  {
    /** exact: a branch moves only from the commit we name. loose: the host cannot promise that. */
    readonly lease: "exact" | "loose";
    readonly commit: (
      repository: Path,
      id: CommitId,
    ) => Effect.Effect<
      Pick<Commit.Commit, "parents" | "tree" | "message">,
      Errors.HostUnavailable | Errors.HostUnreadable | Errors.HostRefused
    >;
    /** The tree of each commit of the chain, the first one made on `base`. It moves no branch. */
    readonly trees: (
      repository: Path,
      base: CommitId,
      chain: readonly Step[],
    ) => Effect.Effect<readonly TreeId[], Errors.ReadError | EditError>;
    readonly host: CodeHost.CodeHost["Service"];
    /** The number the host gave the patch set that holds this commit, or none. */
    readonly patchSet: (
      change: ChangeRequest.ChangeRequestId,
      commit: CommitId,
    ) => Effect.Effect<Option.Option<number>, Errors.ReadError>;
    readonly opener: (repository: Path) => Opener;
  }
>()("@kalfa/os/ChangeHosts") {
  static readonly local = (
    repository: Path,
    git: Repository["Service"],
    given: {
      readonly host: CodeHost.CodeHost["Service"];
      readonly patchSets: PatchSets["Service"];
      readonly opener: Opener;
    },
  ) => {
    const missing = Effect.fail(new Errors.HostRefused({ reason: "missing" }));
    return ChangeHosts.of({
      lease: "exact",
      commit: (path, id) =>
        path === repository
          ? git.readCommit(id).pipe(
              Effect.catchTags({
                NoSuchCommit: unreadable,
                TooLarge: unreadable,
                UnreadableCommit: unreadable,
                GitUnavailable: unavailable,
                TimedOut: unavailable,
              }),
            )
          : missing,
      // Each trial commit is made on the one before, as the host will make the real ones. Edits merged
      // onto the base would miss a file that one commit removes and a later one adds: it loses its mode.
      trees: Effect.fnUntraced(function* (path, base, chain) {
        if (path !== repository) return yield* missing;
        const trees: TreeId[] = [];
        let parent = base;
        for (const { changes, message } of chain) {
          const made = yield* CommitEdit.commitEdit({
            parent,
            changes,
            message,
            author: trial,
          }).pipe(
            Effect.provideService(Repository, git),
            Effect.catchTags({
              TooLarge: unreadable,
              UnreadableCommit: unreadable,
              FileTooLarge: denied,
              NulInMessage: denied,
              TooLargeToWrite: denied,
              // The tree was just made from a commit the repository holds.
              NoSuchTree: (error) => Effect.die(error),
              GitUnavailable: unavailable,
              TimedOut: unavailable,
            }),
          );
          trees.push(made.tree);
          parent = made.id;
        }
        return trees;
      }),
      host: given.host,
      patchSet: (change, commit) =>
        Effect.map(given.patchSets.read(change), (sets) =>
          Option.flatMap(sets, (all) =>
            Option.fromUndefinedOr(all.findLast((set) => set.commit === commit)?.number),
          ),
        ),
      opener: (path) => (path === repository ? given.opener : missing),
    });
  };
}
