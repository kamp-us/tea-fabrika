import { type ChangeRequest, type CodeHost, Errors, type RepositoryPath } from "@kalfa/codehost";
import type { PatchSets } from "@kalfa/codehost/local";
import * as Commit from "@kalfa/git/Commit";
import * as CommitEdit from "@kalfa/git/CommitEdit";
import { CommitId } from "@kalfa/git/CommitId";
import type * as Diff from "@kalfa/git/Diff";
import * as Ref from "@kalfa/git/Ref";
import { type Edit, type GitUnavailable, NotAFile, Repository } from "@kalfa/git/Repository";
import type { TreeId } from "@kalfa/git/Tree";
import { Context, Effect, Option, Redacted, Schema } from "effect";

import { unavailable, unreadable } from "./BranchHosts.ts";

type Path = RepositoryPath.RepositoryPath;
type AcquireError = Errors.HostUnavailable | Errors.HostRefused;
type Opener = Effect.Effect<CodeHost.OpenWriter["Service"], AcquireError>;

/** The repository can no longer read a commit, or a file or folder in it. Asking again does not bring it back. */
export class Gone extends Schema.TaggedError<Gone>()("Gone", {
  /** The commit that is not there, when it is a whole commit that is missing. */
  commit: Schema.NullOr(CommitId),
}) {}

/** The host has the commit, and its text can never be read: it is too long, or it is not text as we write it. So no request made it here. */
export class NoText extends Schema.TaggedError<NoText>()("NoText", {
  commit: CommitId,
}) {}

/** Why a commit of an accepted edit cannot be taken. `NeedsMode` comes from `check` and `files` alone, and `NotAFile` from `check`. */
export type TakeError =
  | Gone
  | CommitEdit.NeedsMode
  | NotAFile
  | Errors.HostUnavailable
  | Errors.HostUnreadable
  | Errors.HostRefused;

/** What one commit makes of the one before it. */
export interface CommitView {
  readonly message: string;
  readonly tree: TreeId;
  /** The tree of the commit before it. */
  readonly from: TreeId;
  /** Fails when the host could not make this commit from its files, so nothing before it is written either. It hands over no file. */
  readonly check: Effect.Effect<void, TakeError>;
  /** The files it changes, with their bytes. */
  readonly files: Effect.Effect<Edit, TakeError>;
}

const denied = (error: unknown) =>
  Effect.fail(new Errors.HostRefused({ reason: "denied", cause: Redacted.make(error) }));

// No branch ever points at a trial commit, so its author is never the host's account.
export const trial = new Commit.Signature({
  name: "trial",
  email: "trial@local.invalid",
  at: { seconds: 0, offset: "+0000" },
});

/** Nothing is ever kept under this name, so Git answers with no refs whenever it can open the repository. */
const nothing = Ref.RefName.make("refs/kalfa/nothing");
/** Every way that reading a commit or its edit can fail. */
type GitError =
  | Effect.Error<ReturnType<Repository["Service"]["readCommit"]>>
  | Effect.Error<ReturnType<typeof CommitEdit.readEdit>>;
/** Git ran and could not read what it was asked for. One that did not start, or ran out of time, says nothing of that. */
const couldNotRead = (error: GitError): error is GitUnavailable =>
  error._tag === "GitUnavailable" &&
  (error.reason._tag === "Exited" || error.reason._tag === "Unreadable");

/**
 * Reads something of an accepted commit, and tells what is lost from a Git that is down. A failed read is tried twice more. When it still
 * fails, and Git can open the repository, what it was asked for is gone.
 */
const reading = <A>(git: Repository["Service"], read: Effect.Effect<A, GitError, Repository>) =>
  read.pipe(
    Effect.provideService(Repository, git),
    Effect.retry({ times: 2, while: couldNotRead }),
    Effect.catchIf(couldNotRead, () =>
      git.readRefs(nothing).pipe(
        // Either one is an answer.
        Effect.catchTag(["TooMany", "RefNotCommit"], () => Effect.void),
        Effect.andThen(Effect.fail(new Gone({ commit: null }))),
      ),
    ),
    Effect.catchTags({
      NoSuchCommit: ({ id }) => Effect.fail(new Gone({ commit: id })),
      GitUnavailable: unavailable,
      TimedOut: unavailable,
      // The commit stays as it is, so a later try would end the same way.
      TooLarge: denied,
      UnreadableCommit: denied,
      NotUtf8: denied,
      // A submodule is no file, and no edit of ours can make one.
      NotAFile: (error) =>
        error.holds === "submodule" ? Effect.fail(new CommitEdit.NeedsMode()) : denied(error),
      TooMany: denied,
      DiffTooLarge: denied,
      FileTooLarge: denied,
    }),
  );

/** A code host refuses a file where the commit before has a folder, even when the same commit empties that folder. */
const fits = (changed: Diff.Diff) => {
  const gone = changed.filter(({ _tag }) => _tag === "Deleted").map(({ path }) => path);
  const folder = changed.find(
    ({ _tag, path }) => _tag === "New" && gone.some((was) => was.startsWith(path + "/")),
  );
  return folder ? Effect.fail(new NotAFile({ path: folder.path, holds: "folder" })) : Effect.void;
};

/** One newest commit that the host recorded of a change, numbered in the order it recorded them. */
export interface PatchSet {
  readonly patchSet: number;
  readonly commit: CommitId;
  /** The account the host says pushed it, or null when it does not say. Never the commit's author, whose name anybody can write. */
  readonly account: string | null;
}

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
      NoText | Errors.HostUnavailable | Errors.HostUnreadable | Errors.HostRefused
    >;
    /** One commit of an accepted edit, seen from the commit `before` it. */
    readonly edit: (
      repository: Path,
      before: CommitId,
      commit: CommitId,
    ) => Effect.Effect<CommitView, TakeError>;
    readonly host: CodeHost.CodeHost["Service"];
    /** The number the host gave the patch set that holds this commit, or none. */
    readonly patchSet: (
      change: ChangeRequest.ChangeRequestId,
      commit: CommitId,
    ) => Effect.Effect<Option.Option<number>, Errors.ReadError>;
    /** Every patch set of a change, oldest first. None means the host has no such change, and never a change without patch sets. */
    readonly patchSets: (
      change: ChangeRequest.ChangeRequestId,
    ) => Effect.Effect<Option.Option<readonly PatchSet[]>, Errors.ReadError>;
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
                TooLarge: () => Effect.fail(new NoText({ commit: id })),
                UnreadableCommit: () => Effect.fail(new NoText({ commit: id })),
                GitUnavailable: unavailable,
                TimedOut: unavailable,
              }),
            )
          : missing,
      edit: Effect.fnUntraced(function* (path, before, commit) {
        if (path !== repository) return yield* missing;
        const parent = yield* reading(git, git.readCommit(before));
        const { message, tree } = yield* reading(git, git.readCommit(commit));
        return {
          message,
          tree,
          from: parent.tree,
          check: reading(git, CommitEdit.readChanges({ before, commit })).pipe(
            Effect.flatMap(fits),
          ),
          files: reading(git, CommitEdit.readEdit({ before, commit })),
        };
      }),
      host: given.host,
      patchSet: (change, commit) =>
        Effect.map(given.patchSets.read(change), (sets) =>
          Option.flatMap(sets, (all) =>
            Option.fromUndefinedOr(all.findLast((set) => set.commit === commit)?.number),
          ),
        ),
      // This host keeps no record of who pushed.
      patchSets: (change) =>
        Effect.map(
          given.patchSets.read(change),
          Option.map((sets) =>
            sets.map(({ number, commit }) => ({ patchSet: number, commit, account: null })),
          ),
        ),
      opener: (path) => (path === repository ? given.opener : missing),
    });
  };
}
