/**
 * The memory host, the `@kalfa/codehost/memory` entry point: a code host held as a plain value, and the controls to change it.
 *
 * **Details**
 *
 * It imports this package's own files and Source control's values, errors and edit check. The host is a value (`Host`) with pure functions over it, and one service, `MemoryHost`, reads it and takes a step on it. The controls sit on `MemoryHost` and never on `CodeHost` or `Writer`, so product code cannot call them. It answers every change request exactly as held, ignores the limit (the core counts), and gives an empty list for a repository it holds nothing for. It makes a host commit by the rule `HostCommit` gives, with the edit check git uses, and posts a comment on a change request or an issue it holds as that kind, in that repository. It offers every kind of write.
 */
import * as CommitEdit from "@kalfa/git/CommitEdit";
import { CommitId } from "@kalfa/git/CommitId";
import { type BranchName, toRef } from "@kalfa/git/Ref";
import { NoSuchCommit, RefInTheWay, RefMoved } from "@kalfa/git/Repository";
import type * as Tree from "@kalfa/git/Tree";
import { Context, Data, Effect, HashMap, HashSet, Layer, Match, Option, Ref, Result, Schema } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Comment from "./Comment.ts";
import { HostRefused, type HostUnavailable, type ReadError, type WriteError, WriteMayHaveApplied } from "./Errors.ts";
import type * as HostCommit from "./HostCommit.ts";
import { Comments, Commits } from "./internal/write.ts";
import type * as Issue from "./Issue.ts";
import type * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";
import type * as Write from "./Write.ts";

/**
 * A file as the memory host holds it: its mode and its bytes.
 *
 * @category models
 */
export interface File {
  readonly mode: Tree.Mode;
  readonly bytes: Uint8Array;
}

/**
 * A commit the memory host holds: its parents, its message and its files by path. A folder is every path that starts with it.
 *
 * @category models
 */
export interface HeldCommit {
  readonly parents: ReadonlyArray<CommitId>;
  readonly message: string;
  readonly files: ReadonlyMap<Tree.Path, File>;
}

/**
 * One repository: its commits by id, and its branches.
 *
 * @category models
 */
export interface Store {
  readonly commits: HashMap.HashMap<CommitId, HeldCommit>;
  readonly branches: HashMap.HashMap<BranchName, CommitId>;
}

/**
 * A failure of a write made for a test: the host does not answer clearly, and the write applies or not. It is never on `CodeHost` or `Writer`.
 *
 * @category models
 */
export class Unclear extends Data.TaggedClass("Unclear")<{ readonly applies: boolean }> {}

/**
 * How one kind of write is made to fail: the host is down, it says no, or it does not answer clearly.
 *
 * @category models
 */
export type Trouble = HostUnavailable | HostRefused | Unclear;

/**
 * A comment the memory host holds: its id, its target and its text, byte for byte.
 *
 * @category models
 */
export interface HeldComment {
  readonly id: Comment.CommentId;
  readonly on: Comment.Target;
  readonly text: Comment.Text;
}

/**
 * A host as a plain value: change requests by id and the reads made to fail, repositories of commits and branches and the writes made to fail, how many commits it made, the issues it holds, and its comments in the order posted.
 *
 * @category models
 */
export interface Host {
  readonly changeRequests: HashMap.HashMap<ChangeRequest.ChangeRequestId, ChangeRequest.ChangeRequest>;
  readonly failing: ReadonlyMap<Read.Name, ReadError>;
  readonly repositories: HashMap.HashMap<RepositoryPath, Store>;
  readonly troubles: ReadonlyMap<Write.Name, Trouble>;
  readonly made: number;
  readonly issues: HashSet.HashSet<Issue.IssueId>;
  readonly comments: ReadonlyArray<HeldComment>;
}

/**
 * A host with nothing held and no read or write failing.
 *
 * @category constructors
 */
export const empty: Host = {
  changeRequests: HashMap.empty(),
  failing: new Map(),
  repositories: HashMap.empty(),
  troubles: new Map(),
  made: 0,
  issues: HashSet.empty(),
  comments: [],
};

/**
 * The failure of `add`, `change`, `file`, `hold` and `point`: the id is already held, or it is not.
 *
 * @category errors
 */
export class BadHost extends Schema.TaggedError<BadHost, { readonly brand: unique symbol }>()("BadHost", {
  reason: Schema.Literals(["held", "not held"]),
}) {}

/**
 * Holds a change request. It fails `BadHost` with `held` when its id is already held.
 *
 * @category constructors
 */
export const add = (host: Host, changeRequest: ChangeRequest.ChangeRequest): Result.Result<Host, BadHost> =>
  HashMap.has(host.changeRequests, changeRequest.id)
    ? Result.fail(new BadHost({ reason: "held" }))
    : Result.succeed({
        ...host,
        changeRequests: HashMap.set(host.changeRequests, changeRequest.id, changeRequest),
      });

/**
 * Changes a held change request, as a person or the host would. It fails `BadHost` with `not held` when its id is not held.
 *
 * @category constructors
 */
export const change = (host: Host, changeRequest: ChangeRequest.ChangeRequest): Result.Result<Host, BadHost> =>
  HashMap.has(host.changeRequests, changeRequest.id)
    ? Result.succeed({
        ...host,
        changeRequests: HashMap.set(host.changeRequests, changeRequest.id, changeRequest),
      })
    : Result.fail(new BadHost({ reason: "not held" }));

/**
 * Holds an issue, as a person files one. It fails `BadHost` with `held` when its id is already held. Issues and change requests are two number lists here, as on some hosts: the same number may be held as both.
 *
 * @category constructors
 */
export const file = (host: Host, id: Issue.IssueId): Result.Result<Host, BadHost> =>
  HashSet.has(host.issues, id)
    ? Result.fail(new BadHost({ reason: "held" }))
    : Result.succeed({ ...host, issues: HashSet.add(host.issues, id) });

/**
 * Makes one kind of read fail with an error from now on.
 *
 * @category constructors
 */
export const fail = (host: Host, name: Read.Name, error: ReadError): Host => ({
  ...host,
  failing: new Map(host.failing).set(name, error),
});

/**
 * Makes one kind of read answer again.
 *
 * @category constructors
 */
export const answer = (host: Host, name: Read.Name): Host => {
  const failing = new Map(host.failing);
  failing.delete(name);

  return { ...host, failing };
};

const NO_STORE: Store = { commits: HashMap.empty(), branches: HashMap.empty() };

const storeOf = (host: Host, repository: RepositoryPath): Store =>
  Option.getOrElse(HashMap.get(host.repositories, repository), () => NO_STORE);

const withStore = (host: Host, repository: RepositoryPath, store: Store): Host => ({
  ...host,
  repositories: HashMap.set(host.repositories, repository, store),
});

// A copy of each file's bytes, so no caller's array is shared with the host.
const copied = (files: ReadonlyMap<Tree.Path, File>): ReadonlyMap<Tree.Path, File> =>
  new Map([...files].map(([path, file]) => [path, { mode: file.mode, bytes: file.bytes.slice() }]));

/**
 * Holds a commit in a repository, as a seed. It fails `BadHost` with `held` when that repository holds the id, and `not held` when it does not hold a parent.
 *
 * @category constructors
 */
export const hold = (
  host: Host,
  repository: RepositoryPath,
  id: CommitId,
  commit: HeldCommit,
): Result.Result<Host, BadHost> => {
  const store = storeOf(host, repository);

  if (HashMap.has(store.commits, id)) {
    return Result.fail(new BadHost({ reason: "held" }));
  }

  if (commit.parents.some((parent) => !HashMap.has(store.commits, parent))) {
    return Result.fail(new BadHost({ reason: "not held" }));
  }

  const held: HeldCommit = { parents: [...commit.parents], message: commit.message, files: copied(commit.files) };

  return Result.succeed(withStore(host, repository, { ...store, commits: HashMap.set(store.commits, id, held) }));
};

/**
 * Moves, makes or removes a branch as a person's push would, with no lease. It fails `BadHost` with `not held` when the repository does not hold `to`.
 *
 * @category constructors
 */
export const point = (
  host: Host,
  repository: RepositoryPath,
  branch: BranchName,
  to: Option.Option<CommitId>,
): Result.Result<Host, BadHost> =>
  Option.match(to, {
    onNone: () =>
      Result.succeed(
        Option.match(HashMap.get(host.repositories, repository), {
          onNone: () => host,
          onSome: (store) =>
            withStore(host, repository, { ...store, branches: HashMap.remove(store.branches, branch) }),
        }),
      ),
    onSome: (id) => {
      const store = storeOf(host, repository);

      return HashMap.has(store.commits, id)
        ? Result.succeed(withStore(host, repository, { ...store, branches: HashMap.set(store.branches, branch, id) }))
        : Result.fail(new BadHost({ reason: "not held" }));
    },
  });

/**
 * Makes one kind of write fail with a trouble from now on.
 *
 * @category constructors
 */
export const trouble = (host: Host, name: Write.Name, each: Trouble): Host => ({
  ...host,
  troubles: new Map(host.troubles).set(name, each),
});

/**
 * Makes one kind of write answer again.
 *
 * @category constructors
 */
export const clear = (host: Host, name: Write.Name): Host => {
  const troubles = new Map(host.troubles);
  troubles.delete(name);

  return { ...host, troubles };
};

// What a commit's files hold at a path: a link or a file, and a path that is the start of another is a folder.
const kindAt =
  (files: ReadonlyMap<string, File>): CommitEdit.At =>
  (path) => {
    const file = files.get(path);

    if (file !== undefined) {
      return file.mode === "120000" ? "link" : "file";
    }

    return [...files.keys()].some((name) => name.startsWith(`${path}/`)) ? "folder" : undefined;
  };

// The files after an edit: a replaced file keeps its mode, a new file is 100644, and "absent" removes a file, or is nothing on nothing.
const applied = (files: ReadonlyMap<Tree.Path, File>, changes: HostCommit.HostCommit["changes"]) => {
  const after = new Map(files);

  for (const [path, change] of changes) {
    if (change === "absent") {
      after.delete(path);
    } else {
      after.set(path, { mode: files.get(path)?.mode ?? "100644", bytes: change.slice() });
    }
  }

  return after;
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const sameFiles = (a: ReadonlyMap<Tree.Path, File>, b: ReadonlyMap<Tree.Path, File>): boolean =>
  a.size === b.size &&
  [...a].every(([path, file]) => {
    const other = b.get(path);

    return other !== undefined && other.mode === file.mode && sameBytes(other.bytes, file.bytes);
  });

// Code point order, which is UTF-8 byte order.
const byCodePoints = (a: string, b: string): number => {
  const x = [...a].map((character) => character.codePointAt(0) ?? 0);
  const y = [...b].map((character) => character.codePointAt(0) ?? 0);

  for (const [index, value] of x.entries()) {
    const other = y[index];

    if (other === undefined || value !== other) {
      return other === undefined ? 1 : value - other;
    }
  }

  return x.length - y.length;
};

// Two branches git cannot hold at once: one is a folder of the other.
const isBeside = (a: string, b: string): boolean => a !== b && (a.startsWith(`${b}/`) || b.startsWith(`${a}/`));

// Step 4 of the rule: the branch is where the caller saw it, and a new one has no branch in its way.
const lease = (
  store: Store,
  on: HostCommit.OnBranch | HostCommit.NewBranch,
): Result.Result<void, RefMoved | RefInTheWay> => {
  const ref = toRef(on.branch);
  const at = Option.getOrUndefined(HashMap.get(store.branches, on.branch));

  return Match.valueTags(on, {
    OnBranch: ({ parent }) => (at === parent ? Result.succeed(undefined) : Result.fail(new RefMoved({ ref }))),
    NewBranch: ({ branch }) => {
      if (at !== undefined) {
        return Result.fail(new RefMoved({ ref }));
      }

      const other = [...HashMap.keys(store.branches)]
        .filter((name) => isBeside(name, branch))
        .toSorted(byCodePoints)[0];

      return other === undefined
        ? Result.succeed(undefined)
        : Result.fail(new RefInTheWay({ ref, other: toRef(other) }));
    },
  });
};

const heldAnywhere = (host: Host, id: CommitId): boolean =>
  [...HashMap.values(host.repositories)].some((store) => HashMap.has(store.commits, id));

// The id of the n-th commit this host makes: n as 40 hex digits.
const idOf = (n: number): CommitId => Schema.decodeSync(CommitId)(n.toString(16).padStart(40, "0"));

// The next id: after the last one made, skipping any id the host holds in any repository, so it is never a seeded one.
const nextId = (host: Host): CommitId => {
  let n = host.made + 1;

  while (heldAnywhere(host, idOf(n))) {
    n += 1;
  }

  return idOf(n);
};

/**
 * Makes a host commit by the rule `HostCommit` gives, and answers the host after it and the new commit's id. A failure gives no host, so nothing changes.
 *
 * @category constructors
 */
export const commit = (
  host: Host,
  ask: HostCommit.HostCommit,
): Result.Result<readonly [Host, CommitId], HostCommit.Failure> =>
  Result.gen(function* () {
    const store = storeOf(host, ask.repository);

    const parent = yield* Option.match(HashMap.get(store.commits, ask.on.parent), {
      onNone: () => Result.fail(new NoSuchCommit({ id: ask.on.parent })),
      onSome: (held) => Result.succeed(held),
    });

    yield* CommitEdit.check(ask.changes, kindAt(parent.files));
    const files = applied(parent.files, ask.changes);

    if (sameFiles(files, parent.files)) {
      return yield* Result.fail(new CommitEdit.NoChange());
    }

    yield* lease(store, ask.on);
    const id = nextId(host);
    const made: HeldCommit = { parents: [ask.on.parent], message: ask.message, files };

    const next = withStore(host, ask.repository, {
      commits: HashMap.set(store.commits, id, made),
      branches: HashMap.set(store.branches, ask.on.branch, id),
    });

    return [{ ...next, made: host.made + 1 }, id] as const;
  });

// Whether the host holds a comment's target as the kind it names, in its repository.
const holds = (host: Host, on: Comment.Target): boolean =>
  Match.valueTags(on, {
    OnChangeRequest: ({ id }) => HashMap.has(host.changeRequests, id),
    OnIssue: ({ id }) => HashSet.has(host.issues, id),
  });

// Where a person opens a memory comment. `.invalid` is a name no host on the internet has.
const linkOf = (on: Comment.Target, id: number): Comment.Link =>
  Schema.decodeSync(Comment.Link)(
    `https://memory.invalid/${on.id.repository}/${on._tag === "OnIssue" ? "issues" : "change-requests"}/${on.id.number}#comment-${id}`,
  );

/**
 * Posts a comment, and answers the host after it and the comment. The target must be held as the kind it names, in its repository, else `HostRefused`, and no host is given, so nothing changes. The comment's id is one past how many the host holds, so it is never one already held.
 *
 * @category constructors
 */
export const comment = (
  host: Host,
  on: Comment.Target,
  text: Comment.Text,
): Result.Result<readonly [Host, Comment.Comment], HostRefused> => {
  if (!holds(host, on)) {
    return Result.fail(new HostRefused({}));
  }

  const n = host.comments.length + 1;
  const id = Schema.decodeSync(Comment.CommentId)(n);

  return Result.succeed([
    { ...host, comments: [...host.comments, { id, on, text }] },
    new Comment.Comment({ id, link: linkOf(on, n) }),
  ] as const);
};

// A write as the rule makes it on the host as it is now: its answer and the host after it, or its own failure.
type Rule<A, E> = (now: Host) => Result.Result<readonly [Host, A], E>;

// One step of a write: its answer, and the host after it.
type Step<A, E> = readonly [Result.Result<A, E | WriteError>, Host];

// A write runs the rule on the host as it is now. A trouble that is down or says no fails first and changes nothing. An unclear one gives the rule's
// own failure when it has one, since the host answered that clearly, and else fails `WriteMayHaveApplied`, keeping what it made only if it applies.
const step =
  <A, E>(name: Write.Name, rule: Rule<A, E>) =>
  (now: Host): Step<A, E> => {
    const kept = (failure: E | WriteError): Step<A, E> => [Result.fail(failure), now];

    return Option.match(Option.fromNullishOr(now.troubles.get(name)), {
      onNone: () =>
        Result.match(rule(now), {
          onSuccess: ([next, answer]): Step<A, E> => [Result.succeed(answer), next],
          onFailure: kept,
        }),
      onSome: (trouble) =>
        Match.valueTags(trouble, {
          HostUnavailable: kept,
          HostRefused: kept,
          Unclear: ({ applies }) =>
            Result.match(rule(now), {
              onSuccess: ([next]): Step<A, E> => [Result.fail(new WriteMayHaveApplied({})), applies ? next : now],
              onFailure: kept,
            }),
        }),
    });
  };

/**
 * The controls: read the host, and take one step on it. A step that fails changes nothing.
 *
 * @category services
 */
export class MemoryHost extends Context.Service<
  MemoryHost,
  {
    readonly get: Effect.Effect<Host>;
    readonly update: (step: (host: Host) => Result.Result<Host, BadHost>) => Effect.Effect<void, BadHost>;
  }
>()("@kalfa/codehost/MemoryHost") {}

/**
 * A memory host that starts as `host`, with the settings the core reads: both services, the adapter service of each kind of write, and its controls. Each build starts on its own.
 *
 * @category layers
 */
export const layer = (
  host: Host,
  settings: Settings.Values,
): Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Commits | Comments | MemoryHost> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const cell = yield* Ref.make(host);

      // A read the host was made to fail fails with its error, whatever it holds.
      const answering = <A>(name: Read.Name, held: (now: Host) => A): Effect.Effect<A, ReadError> =>
        Effect.flatMap(Ref.get(cell), (now) =>
          Option.match(Option.fromNullishOr(now.failing.get(name)), {
            onNone: () => Effect.succeed(held(now)),
            onSome: Effect.fail,
          }),
        );

      const reads: Read.Reads = {
        changeRequest: (id) => answering("changeRequest", (now) => HashMap.get(now.changeRequests, id)),
        changeRequests: (repository, filter) =>
          answering("changeRequests", (now) =>
            HashMap.toValues(now.changeRequests).filter(
              (each) => each.id.repository === repository && filter.matches(each),
            ),
          ),
      };

      const commits = Commits.of({
        commit: (ask) =>
          Ref.modify(
            cell,
            step("commit", (now) => commit(now, ask)),
          ).pipe(Effect.flatMap(Effect.fromResult)),
      });

      const comments = Comments.of({
        comment: (on, text) =>
          Ref.modify(
            cell,
            step("comment", (now) => comment(now, on, text)),
          ).pipe(Effect.flatMap(Effect.fromResult)),
      });

      const controls: MemoryHost["Service"] = {
        get: Ref.get(cell),
        update: (step) =>
          Ref.modify(cell, (now): [Result.Result<void, BadHost>, Host] => {
            const next = step(now);

            return Result.isSuccess(next)
              ? [Result.succeed(undefined), next.success]
              : [Result.fail(next.failure), now];
          }).pipe(Effect.flatMap(Effect.fromResult)),
      };

      return Context.make(CodeHost.CodeHost, CodeHost.make(reads, settings)).pipe(
        Context.add(CodeHost.Writer, CodeHost.writer),
        Context.add(Commits, commits),
        Context.add(Comments, comments),
        Context.add(MemoryHost, controls),
      );
    }),
  );
