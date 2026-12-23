// T2 and T3: the calls' types and the layers' types. T7: the types of the read calls. T5 and T6: the types of the write and merge calls and the layer that
// needs a `Digest`. Compile the exact expressions, never execute them.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Option, Result, Schema, type Context, type Effect, type Layer } from "effect";
import type { NonEmptyReadonlyArray } from "effect/Array";
import type * as Digest from "effect/crypto/Digest";
import type * as FileSystem from "effect/FileSystem";
import type { ChildProcessSpawner } from "effect/process";

import type { Commit, Signature } from "./Commit.ts";
import * as CommitEdit from "./CommitEdit.ts";
import type { CommitId } from "./CommitId.ts";
import type { Diff, PatchId } from "./Diff.ts";
import * as Lookup from "./internal/lookup.ts";
import type * as MemoryRepository from "./MemoryRepository.ts";
import type * as MergeCommit from "./MergeCommit.ts";
import type * as ProcessRepository from "./ProcessRepository.ts";
import type { Ref, RefName } from "./Ref.ts";
import * as Repository from "./Repository.ts";
import type { Path, TreeId } from "./Tree.ts";

type Fails = Repository.GitUnavailable | Repository.TimedOut;

// Plant (T2): add `R = Scope` to `walk`; type `include` as `ReadonlyArray`, so the empty-include line compiles. Plant (T5, ticket
// 1933): add `HistoryTooShort` to `patchId`'s errors; make `patchId` answer a `PatchId` and not an `Option` of one; give it a
// requirement `Scope`.
const calls = (repo: Repository.Repository["Service"]) => {
  expectTypeOf<
    Pick<
      Context.Service.Shape<typeof Repository.Repository>,
      "readCommit" | "readRefs" | "walk" | "mergeBases" | "isAncestor" | "patchId"
    >
  >().toEqualTypeOf<{
    readonly readCommit: (
      id: CommitId,
    ) => Effect.Effect<
      Commit,
      Repository.NoSuchCommit | Repository.TooLarge | Repository.UnreadableCommit | Fails
    >;
    readonly readRefs: (
      under: RefName,
    ) => Effect.Effect<ReadonlyArray<Ref>, Repository.TooMany | Repository.RefNotCommit | Fails>;
    readonly walk: (range: {
      readonly include: NonEmptyReadonlyArray<CommitId>;
      readonly exclude: ReadonlyArray<CommitId>;
    }) => Effect.Effect<
      ReadonlyArray<Commit>,
      | Repository.NoSuchCommit
      | Repository.TooMany
      | Repository.TooLarge
      | Repository.UnreadableCommit
      | Repository.HistoryTooShort
      | Fails
    >;
    readonly mergeBases: (
      a: CommitId,
      b: CommitId,
    ) => Effect.Effect<
      ReadonlyArray<CommitId>,
      Repository.NoSuchCommit | Repository.TooMany | Repository.HistoryTooShort | Fails
    >;
    readonly isAncestor: (
      ancestor: CommitId,
      of: CommitId,
    ) => Effect.Effect<boolean, Repository.NoSuchCommit | Repository.HistoryTooShort | Fails>;
    readonly patchId: (
      from: CommitId,
      to: CommitId,
    ) => Effect.Effect<
      Option.Option<PatchId>,
      Repository.NoSuchCommit | Repository.TooMany | Repository.DiffTooLarge | Fails
    >;
  }>();

  // @ts-expect-error A walk names at least one commit to include.
  return repo.walk({ include: [], exclude: [] });
};

// Plant (T5, ticket 1933 slice 2): add `NotUtf8` to `rangePatchId`'s errors; leave `NotAFile` out of `diff`'s; add `UnclearBase` to
// `diff`; make `rangePatchId` need `Scope`; make `diff` answer a mutable array; give `Raw` a `rangePatchId`, so its helper is a
// call an adapter writes and the `@ts-expect-error` below is unused; type the `bases` of `UnclearBase` as plain text.
const rangesAndDiffs = (
  repo: Repository.Repository["Service"],
  raw: Repository.Raw,
  commit: CommitId,
  text: string,
) => {
  expectTypeOf<Repository.Repository["Service"]["rangePatchId"]>().toEqualTypeOf<
    (range: {
      readonly upstream: CommitId;
      readonly commit: CommitId;
    }) => Effect.Effect<
      Option.Option<PatchId>,
      | Repository.UnclearBase
      | Repository.HistoryTooShort
      | Repository.NoSuchCommit
      | Repository.TooMany
      | Repository.DiffTooLarge
      | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Repository["Service"]["diff"]>().toEqualTypeOf<
    (
      from: CommitId,
      to: CommitId,
    ) => Effect.Effect<
      Diff,
      | Repository.NotUtf8
      | Repository.NotAFile
      | Repository.NoSuchCommit
      | Repository.TooMany
      | Repository.DiffTooLarge
      | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Raw["diff"]>().toEqualTypeOf<Repository.Repository["Service"]["diff"]>();
  expectTypeOf<ConstructorParameters<typeof Repository.UnclearBase>[0]["bases"]>().toEqualTypeOf<
    ReadonlyArray<CommitId>
  >();
  expectTypeOf<ConstructorParameters<typeof Repository.NotUtf8>[0]["path"]>().toEqualTypeOf<Path>();
  expectTypeOf<
    ConstructorParameters<typeof Repository.NotAFile>[0]["path"]
  >().toEqualTypeOf<string>();
  // @ts-expect-error The range is a helper `make` writes once for every adapter: an adapter's calls have none.
  const written = raw.rangePatchId;
  // @ts-expect-error The bases of an unclear base are commit ids, not plain text.
  const named = new Repository.UnclearBase({ bases: [text] });
  // @ts-expect-error A range names its upstream and its tip, as two ids in an object, never as two arguments.
  const spread = repo.rangePatchId(commit, commit);

  return [written, named, spread];
};

// Plant (T3): drop `FileSystem` from what `/process` requires, so its fetch has nowhere to make its folder and the equality fails.
const layers = () => {
  expectTypeOf<ReturnType<typeof ProcessRepository.layer>>().toEqualTypeOf<
    Layer.Layer<
      Repository.Repository,
      | Repository.GitTooOld
      | Repository.NoRepository
      | Repository.GitUnavailable
      | Repository.TimedOut,
      ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
    >
  >();
};

// Plant (T6): give `MemoryRepository.layer` no requirement, so its `Digest` need is gone and the equality fails; or
// drop `FileSystem` from what `/process` requires.
const layersWithDigest = () => {
  expectTypeOf<ReturnType<typeof MemoryRepository.layer>>().toEqualTypeOf<
    Layer.Layer<Repository.Repository | MemoryRepository.MemoryStore, never, Digest.Digest>
  >();
  expectTypeOf<ReturnType<typeof ProcessRepository.layer>>().toEqualTypeOf<
    Layer.Layer<
      Repository.Repository,
      | Repository.GitTooOld
      | Repository.NoRepository
      | Repository.GitUnavailable
      | Repository.TimedOut,
      ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
    >
  >();
};

// Plant (T5): add `committer` to the public `writeCommit`, so the `@ts-expect-error` is unused and the keys differ.
const writes = (
  repo: Repository.Repository["Service"],
  tree: TreeId,
  parent: CommitId,
  author: Signature,
  person: Signature,
  text: string,
  ref: RefName,
) => {
  expectTypeOf<Repository.Repository["Service"]["writeCommit"]>().toEqualTypeOf<
    (commit: {
      readonly tree: TreeId;
      readonly parents: ReadonlyArray<CommitId>;
      readonly author: Signature;
      readonly message: string;
    }) => Effect.Effect<
      Commit,
      | Repository.NoSuchTree
      | Repository.NoSuchCommit
      | Repository.NulInMessage
      | Repository.TooLargeToWrite
      | Fails
    >
  >();
  expectTypeOf<Repository.Repository["Service"]["moveRef"]>().toEqualTypeOf<
    (move: {
      readonly ref: RefName;
      readonly from: Option.Option<CommitId>;
      readonly to: CommitId;
    }) => Effect.Effect<
      void,
      Repository.NoSuchCommit | Repository.RefMoved | Repository.RefInTheWay | Fails
    >
  >();
  expectTypeOf<
    keyof Parameters<Repository.Repository["Service"]["writeCommit"]>[0]
  >().toEqualTypeOf<"tree" | "parents" | "author" | "message">();
  expectTypeOf<
    Parameters<Repository.Raw["writeCommit"]>[0]["committer"]
  >().toEqualTypeOf<Signature>();
  const withCommitter = repo.writeCommit({
    tree,
    parents: [parent],
    author,
    message: text,
    // @ts-expect-error The committer comes from the settings and the clock, never from the caller.
    committer: person,
  });
  // @ts-expect-error A move names where the ref was read, as an Option: a bare id is no answer.
  const bareFrom = repo.moveRef({ ref, from: parent, to: parent });

  return [withCommitter, bareFrom];
};

// Plant (T5): type `ref` of `RefMoved` as `Schema.String`, so the `@ts-expect-error` is unused and the equality fails; type
// `at` as a bare `CommitId`, or make it optional, so a move refused with no word on where the ref was compiles.
const writeErrors = (text: string, ref: RefName, tree: TreeId, commit: CommitId) => {
  expectTypeOf<
    ConstructorParameters<typeof Repository.RefMoved>[0]["ref"]
  >().toEqualTypeOf<RefName>();
  expectTypeOf<Repository.RefMoved["at"]>().toEqualTypeOf<Option.Option<CommitId>>();
  // @ts-expect-error A refused move says where the ref was: `at` is required.
  const movedNowhere = new Repository.RefMoved({ ref });
  expectTypeOf<
    ConstructorParameters<typeof Repository.RefInTheWay>[0]["other"]
  >().toEqualTypeOf<RefName>();
  expectTypeOf<
    ConstructorParameters<typeof Repository.NoSuchTree>[0]["id"]
  >().toEqualTypeOf<TreeId>();
  // @ts-expect-error A plain string is not a ref name.
  const movedText = new Repository.RefMoved({ ref: text });
  // @ts-expect-error A plain string is not a tree id.
  const treeText = new Repository.NoSuchTree({ id: text });

  return [
    movedText,
    movedNowhere,
    treeText,
    new Repository.RefMoved({ ref, at: Option.some(commit) }),
    new Repository.NoSuchTree({ id: tree }),
  ];
};

// Plant (T5): add `Conflict` to nothing, so the answer's errors differ; make `paths` of `Conflict` a plain array, so the
// empty list compiles and its `@ts-expect-error` is unused; leave `needs` out of `GitTooOld`; drop `GitTooOld` from the
// reasons of `GitUnavailable`.
const merges = (repo: Repository.Repository["Service"], commit: CommitId, text: string) => {
  expectTypeOf<Repository.Repository["Service"]["mergeTrees"]>().toEqualTypeOf<
    (merge: {
      readonly mergeBase: CommitId;
      readonly ours: CommitId;
      readonly theirs: CommitId;
    }) => Effect.Effect<TreeId, Repository.NoSuchCommit | Repository.Conflict | Fails>
  >();
  expectTypeOf<Parameters<Repository.Raw["mergeTrees"]>[0]>().toEqualTypeOf<
    Parameters<Repository.Repository["Service"]["mergeTrees"]>[0]
  >();
  expectTypeOf<ConstructorParameters<typeof Repository.Conflict>[0]["paths"]>().toEqualTypeOf<
    readonly [Path, ...Array<Path>]
  >();
  expectTypeOf<
    ConstructorParameters<typeof Repository.GitTooOld>[0]["found"]
  >().toEqualTypeOf<string>();
  expectTypeOf<
    ConstructorParameters<typeof Repository.GitTooOld>[0]["needs"]
  >().toEqualTypeOf<string>();
  expectTypeOf<Repository.GitUnavailable["reason"]>().toEqualTypeOf<
    Repository.NotStarted | Repository.Exited | Repository.Unreadable | Repository.GitTooOld
  >();
  // @ts-expect-error A conflict names at least one path.
  const nobody = new Repository.Conflict({ paths: [] });
  // @ts-expect-error A plain string is no path of a tree.
  const named = new Repository.Conflict({ paths: [text] });
  // @ts-expect-error A merge names its merge base: the call reads no history to find it.
  const noBase = repo.mergeTrees({ ours: commit, theirs: commit });

  return [nobody, named, noBase];
};

// Plant (T5): make the helper need `FileSystem`, so its requirement differs; leave `UnrelatedHistories` out of its errors.
const mergeCommits = () => {
  expectTypeOf<Parameters<typeof MergeCommit.mergeCommit>[0]>().toEqualTypeOf<{
    readonly ours: CommitId;
    readonly theirs: CommitId;
    readonly author: Signature;
    readonly message: string;
  }>();
  expectTypeOf<ReturnType<typeof MergeCommit.mergeCommit>>().toEqualTypeOf<
    Effect.Effect<
      Commit,
      | MergeCommit.UnrelatedHistories
      | MergeCommit.SeveralMergeBases
      | Repository.Conflict
      | Repository.NoSuchCommit
      | Repository.NoSuchTree
      | Repository.TooMany
      | Repository.HistoryTooShort
      | Repository.NulInMessage
      | Repository.TooLargeToWrite
      | Fails,
      Repository.Repository
    >
  >();
  expectTypeOf<
    ConstructorParameters<typeof MergeCommit.SeveralMergeBases>[0]["bases"]
  >().toEqualTypeOf<ReadonlyArray<CommitId>>();
};

// Plant (T4): type `ref` of `RefNotCommit` as `Schema.String`: the `@ts-expect-error` is unused and the equality fails.
const refNotCommit = (text: string, ref: RefName) => {
  expectTypeOf<
    ConstructorParameters<typeof Repository.RefNotCommit>[0]["ref"]
  >().toEqualTypeOf<RefName>();
  // @ts-expect-error A plain string is not a ref name.
  const fromText = new Repository.RefNotCommit({ ref: text, points: "tag" });

  return [fromText, new Repository.RefNotCommit({ ref, points: "tag" })];
};

// Plant (T7, ticket 1935 slice 1): add `NotUtf8` to `readFile`'s errors; require `readText` of an adapter, so `Raw` has it and the
// `@ts-expect-error` is unused; type `holds` as a string; leave `FileTooLarge` out of `readText`; give `readFile` a requirement.
const reads = (raw: Repository.Raw, commit: CommitId, path: Path, text: string) => {
  expectTypeOf<Repository.Repository["Service"]["readFile"]>().toEqualTypeOf<
    (
      commit: CommitId,
      path: Path,
    ) => Effect.Effect<
      Option.Option<Uint8Array>,
      Repository.NoSuchCommit | Repository.NotAFile | Repository.FileTooLarge | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Repository["Service"]["readText"]>().toEqualTypeOf<
    (
      commit: CommitId,
      path: Path,
    ) => Effect.Effect<
      Option.Option<string>,
      | Repository.NotUtf8
      | Repository.NoSuchCommit
      | Repository.NotAFile
      | Repository.FileTooLarge
      | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Repository["Service"]["readFiles"]>().toEqualTypeOf<
    (
      commit: CommitId,
      paths: ReadonlyArray<Path>,
    ) => Effect.Effect<
      ReadonlyMap<Path, Uint8Array>,
      Repository.NoSuchCommit | Repository.NotAFile | Repository.FileTooLarge | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Raw["readFiles"]>().toEqualTypeOf<
    Repository.Repository["Service"]["readFiles"]
  >();
  expectTypeOf<Repository.Raw["readFile"]>().toEqualTypeOf<
    Repository.Repository["Service"]["readFile"]
  >();
  expectTypeOf<ConstructorParameters<typeof Repository.NotAFile>[0]["holds"]>().toEqualTypeOf<
    "folder" | "link" | "submodule"
  >();
  expectTypeOf<
    ConstructorParameters<typeof Repository.FileTooLarge>[0]["path"]
  >().toEqualTypeOf<Path>();
  expectTypeOf<
    ConstructorParameters<typeof Repository.FileTooLarge>[0]["most"]
  >().toEqualTypeOf<number>();
  // @ts-expect-error `readText` is written once in `make`: an adapter has none.
  const written = raw.readText;
  // @ts-expect-error The path is a `Path`, never plain text.
  const loose = (repo: Repository.Repository["Service"]) => repo.readFile(commit, text);

  return [written, loose, path];
};

// Plant (T7, ticket 1935 slice 2): add `NotUtf8` to `editTree`'s errors; leave `PathInTheWay` out of them; give `editTree` a requirement;
// type `other` of `PathInTheWay` as a string; make `Edit` hold `Uint8Array` only, so no path is removed; let `commitEdit` not need `Repository`.
const edits = (raw: Repository.Raw, commit: CommitId, path: Path, text: string) => {
  expectTypeOf<Repository.Edit>().toEqualTypeOf<ReadonlyMap<Path, Uint8Array | "absent">>();
  expectTypeOf<Repository.Repository["Service"]["editTree"]>().toEqualTypeOf<
    (
      base: CommitId,
      changes: Repository.Edit,
    ) => Effect.Effect<
      TreeId,
      | Repository.FileTooLarge
      | Repository.NoSuchCommit
      | Repository.NotAFile
      | Repository.PathInTheWay
      | Fails,
      never
    >
  >();
  expectTypeOf<Repository.Raw["editTree"]>().toEqualTypeOf<
    Repository.Repository["Service"]["editTree"]
  >();
  expectTypeOf<
    ConstructorParameters<typeof Repository.PathInTheWay>[0]["path"]
  >().toEqualTypeOf<Path>();
  expectTypeOf<
    ConstructorParameters<typeof Repository.PathInTheWay>[0]["other"]
  >().toEqualTypeOf<Path>();
  const loose = (repo: Repository.Repository["Service"]) =>
    // @ts-expect-error The paths of an edit are `Path`s, never plain text.
    repo.editTree(commit, new Map([[text, "absent" as const]]));
  const wrong = (repo: Repository.Repository["Service"]) =>
    // @ts-expect-error A change is new bytes or "absent", never plain text.
    repo.editTree(commit, new Map([[path, text]]));

  return [loose, wrong, raw];
};

const commitEdits = () => {
  expectTypeOf<Parameters<typeof CommitEdit.commitEdit>[0]>().toEqualTypeOf<{
    readonly parent: CommitId;
    readonly changes: Repository.Edit;
    readonly message: string;
    readonly author: Signature;
  }>();
  expectTypeOf<ReturnType<typeof CommitEdit.commitEdit>>().toEqualTypeOf<
    Effect.Effect<
      Commit,
      | CommitEdit.NoChange
      | Repository.NoSuchCommit
      | Repository.TooLarge
      | Repository.UnreadableCommit
      | Repository.FileTooLarge
      | Repository.NotAFile
      | Repository.PathInTheWay
      | Repository.NulInMessage
      | Repository.TooLargeToWrite
      | Repository.NoSuchTree
      | Fails,
      Repository.Repository
    >
  >();
};

// Plant (T10, ticket 4446): leave `NeedsMode` out of `readEdit`'s errors; let `readEdit` not need `Repository`; swap the two commits for a pair.
const commitReads = () => {
  expectTypeOf<Parameters<typeof CommitEdit.readEdit>[0]>().toEqualTypeOf<{
    readonly before: CommitId;
    readonly commit: CommitId;
  }>();
  // Plant (T11, ticket 4446): let `readChanges` fail as `readFiles` does.
  expectTypeOf<ReturnType<typeof CommitEdit.readChanges>>().toEqualTypeOf<
    Effect.Effect<
      Diff,
      | CommitEdit.NeedsMode
      | Repository.NoSuchCommit
      | Repository.NotUtf8
      | Repository.NotAFile
      | Repository.TooMany
      | Repository.DiffTooLarge
      | Fails,
      Repository.Repository
    >
  >();
  expectTypeOf<ReturnType<typeof CommitEdit.readEdit>>().toEqualTypeOf<
    Effect.Effect<
      Repository.Edit,
      | CommitEdit.NeedsMode
      | Repository.NoSuchCommit
      | Repository.NotUtf8
      | Repository.NotAFile
      | Repository.TooMany
      | Repository.DiffTooLarge
      | Repository.FileTooLarge
      | Fails,
      Repository.Repository
    >
  >();
};

// Plant (T8, ticket 1936 slice 1): add `NoSuchTree` to `rebase`'s errors; type `reason` of `CannotRebase` as a string; leave `onto` out of the input; give `rebase` a requirement;
// leave `Conflict` or `CannotRebase` out of its errors; make its answer a mutable array.
const rebases = (raw: Repository.Raw, commit: CommitId, text: string) => {
  expectTypeOf<Repository.Repository["Service"]["rebase"]>().toEqualTypeOf<
    (rebase: {
      readonly upstream: CommitId;
      readonly commit: CommitId;
      readonly onto: CommitId;
    }) => Effect.Effect<
      ReadonlyArray<Commit>,
      | Repository.CannotRebase
      | Repository.Conflict
      | Repository.NulInMessage
      | Repository.TooLargeToWrite
      | Repository.NoSuchCommit
      | Repository.TooMany
      | Repository.TooLarge
      | Repository.UnreadableCommit
      | Repository.HistoryTooShort
      | Fails,
      never
    >
  >();
  expectTypeOf<ConstructorParameters<typeof Repository.CannotRebase>[0]["reason"]>().toEqualTypeOf<
    "merge" | "root"
  >();
  expectTypeOf<ConstructorParameters<typeof Repository.CannotRebase>[0]["commits"]>().toEqualTypeOf<
    readonly [CommitId, ...Array<CommitId>]
  >();
  // The service's `rebase` is written once in `make`. An adapter has its own, ticket 1936 slice 2's `Raw.rebase`, and T9 holds its types.
  const written = raw.rebase;
  // @ts-expect-error A refusal names at least one commit.
  const nobody = new Repository.CannotRebase({ reason: "merge", commits: [] });
  // @ts-expect-error A reason is one of the two words.
  const other = new Repository.CannotRebase({ reason: text, commits: [commit] });
  const noOnto = (repo: Repository.Repository["Service"]) =>
    // @ts-expect-error The call names the commit the branch is moved onto.
    repo.rebase({ upstream: commit, commit });

  return [written, nobody, other, noOnto];
};

// Plant (T9, ticket 1936 slice 2): make `commits` a plain array, so the empty-list line compiles; add `Conflict` to its errors; answer an array and not an `Option`;
// answer commits with no `NonEmptyReadonlyArray`; leave `parent` out of an entry; give it a requirement `Scope`; leave `committer` out of the input; make
// `onto` a string.
const adapterRebase = (
  raw: Repository.Raw,
  onto: CommitId,
  commit: Commit,
  parent: CommitId,
  signature: Signature,
) => {
  expectTypeOf<Repository.Raw["rebase"]>().toEqualTypeOf<
    (rebase: {
      readonly onto: CommitId;
      readonly commits: NonEmptyReadonlyArray<{
        readonly commit: Commit;
        readonly parent: CommitId;
      }>;
      readonly committer: Signature;
    }) => Effect.Effect<Option.Option<NonEmptyReadonlyArray<Commit>>, Fails, never>
  >();

  const asked = raw.rebase({ onto, commits: [{ commit, parent }], committer: signature });
  // @ts-expect-error The adapter's `rebase` is never asked with no own commits.
  const nothing = raw.rebase({ onto, commits: [], committer: signature });
  // @ts-expect-error An own commit comes with its one parent.
  const noParent = raw.rebase({ onto, commits: [{ commit }], committer: signature });
  // @ts-expect-error The committer comes from `make`, with its time.
  const noCommitter = raw.rebase({ onto, commits: [{ commit, parent }] });

  return [asked, nothing, noParent, noCommitter];
};

it("T9 type: the adapter's rebase takes the new base, each own commit with its parent and the committer, and answers some commits or none; an empty list does not compile", () => {
  // This compile-time law needs tsc, which the lead runs after build.
  expectTypeOf(adapterRebase).toBeFunction();
});

// Plant (T9, ticket 1937): add `NoSuchTree` to `squash`'s errors; answer a `Commit` and not an `Option` of one; make `author` optional; require
// `squash` of an adapter, so `Raw` has it and the `@ts-expect-error` is unused; give `squash` a requirement; leave `Conflict` or
// `CannotRebase` out of its errors.
const squashes = (raw: Repository.Raw, commit: CommitId, author: Signature) => {
  expectTypeOf<Repository.Repository["Service"]["squash"]>().toEqualTypeOf<
    (squash: {
      readonly upstream: CommitId;
      readonly commit: CommitId;
      readonly onto: CommitId;
      readonly author: Signature;
      readonly message: string;
    }) => Effect.Effect<
      Option.Option<Commit>,
      | Repository.CannotRebase
      | Repository.Conflict
      | Repository.NulInMessage
      | Repository.TooLargeToWrite
      | Repository.NoSuchCommit
      | Repository.TooMany
      | Repository.TooLarge
      | Repository.UnreadableCommit
      | Repository.HistoryTooShort
      | Fails,
      never
    >
  >();
  // @ts-expect-error `squash` is written once in `make`: an adapter has none.
  const written = raw.squash;

  const noAuthor = (repo: Repository.Repository["Service"]) =>
    // @ts-expect-error The call takes the author the caller gives.
    repo.squash({ upstream: commit, commit, onto: commit, message: "a message" });

  const noMessage = (repo: Repository.Repository["Service"]) =>
    // @ts-expect-error The call takes the whole message the caller gives.
    repo.squash({ upstream: commit, commit, onto: commit, author });

  return [written, noAuthor, noMessage];
};

it("type: each call has the answer and errors the plan gives, and each layer the plan's types", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(calls).toBeFunction();
  expectTypeOf(rangesAndDiffs).toBeFunction();
  expectTypeOf(reads).toBeFunction();
  expectTypeOf(edits).toBeFunction();
  expectTypeOf(commitEdits).toBeFunction();
  expectTypeOf(commitReads).toBeFunction();
  expectTypeOf(layers).toBeFunction();
  expectTypeOf(layersWithDigest).toBeFunction();
  expectTypeOf(writes).toBeFunction();
  expectTypeOf(writeErrors).toBeFunction();
  expectTypeOf(merges).toBeFunction();
  expectTypeOf(mergeCommits).toBeFunction();
  expectTypeOf(refNotCommit).toBeFunction();
  expectTypeOf(rebases).toBeFunction();
  expectTypeOf(squashes).toBeFunction();
});

// Plant (U2, ticket 2018): type the line `override readonly cause: unknown = this.reason`; leave `GitTooOld` out of the reason's union; give `cause` another type
// than the reason's, such as `Error`.
const unavailableCause = (error: Repository.GitUnavailable) => {
  expectTypeOf<Repository.GitUnavailable["cause"]>().toEqualTypeOf<
    Repository.NotStarted | Repository.Exited | Repository.Unreadable | Repository.GitTooOld
  >();

  // The cause is read by its tag with no cast.
  return error.cause._tag;
};

it("U2 type: the cause of GitUnavailable is exactly the union of its reasons, so its tag is read with no cast", () => {
  // This compile-time law needs tsc, which the lead runs after build.
  expectTypeOf(unavailableCause).toBeFunction();
});

it("T4 scenario: RefNotCommit names the ref as a RefName, so text that is no ref name does not decode", () => {
  const decode = Schema.decodeUnknownResult(Repository.RefNotCommit.fields.ref);

  expect(Result.isSuccess(decode("refs/heads/main")), "a ref name decodes").toBe(true);
  expect(Result.isFailure(decode("refs/heads/a b")), "a space is no ref name").toBe(true);
  expect(Result.isFailure(decode("main")), "a branch name is no ref name").toBe(true);
});

// T6. Plant: export a copy of the check that skips links, and the identity line fails; type `at` as plain text to a boolean, and the type line fails.
const editCheck = () => {
  expectTypeOf(CommitEdit.check).toEqualTypeOf<
    (
      changes: Repository.Edit,
      at: CommitEdit.At,
    ) => Result.Result<void, Repository.NotAFile | Repository.PathInTheWay>
  >();
  expectTypeOf<CommitEdit.At>().toEqualTypeOf<(path: string) => CommitEdit.Kind | undefined>();
  expectTypeOf<CommitEdit.Kind>().toEqualTypeOf<"file" | "folder" | "link" | "submodule">();
};

it("T6 scenario: CommitEdit.check is the very check both git adapters use, with the edit, the lookup and the two failures as its types", () => {
  // scenario: the identity of an export at head; no generated input says which function a module gives.
  expectTypeOf(editCheck).toBeFunction();
  expect(CommitEdit.check, "the same function, not a copy").toBe(Lookup.check);
});
