/**
 * The memory host, the `@kalfa/codehost/memory` entry point: a code host held as a plain value, and the controls to change it. A test tool:
 * oxlint refuses an import of this entry point, or of this file, outside test, test support, `*Test.ts` and fixture files (the root
 * `.oxlintrc.json`).
 *
 * **Details**
 *
 * It imports this package's own files and Source control's values, errors and edit check. The host is a value (`Host`) with pure functions over it, and one service, `MemoryHost`, through which `get` reads it and `update` takes a step on it. The controls are `get` and `update` of this file, over `MemoryHost`, and never on `CodeHost` or a writer. The service's value holds nothing a program can call, so a forged key or a walk of the context reaches no control; they reach only this memory host. A write to the context's map changes what the lookups after it give, not the host: the reads, writers and grants hold the host's cell from the layer's build. It answers every change request exactly as held, ignores the limit (the core counts), and gives an empty list for a repository it holds nothing for. It makes a host commit by the rule `HostCommit` gives, with the edit check git uses, and posts a comment on a change request or an issue it holds as that kind, in that repository. It offers every kind of write.
 */
import * as CommitEdit from "@kalfa/git/CommitEdit";
import { CommitId } from "@kalfa/git/CommitId";
import { type BranchName, inTheWay, toRef } from "@kalfa/git/Ref";
import { NoSuchCommit, RefInTheWay, RefMoved } from "@kalfa/git/Repository";
import type * as Tree from "@kalfa/git/Tree";
import {
  Cause,
  Channel,
  Context,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  HashMap,
  HashSet,
  Layer,
  Match,
  Option,
  Random,
  Redacted,
  Result,
  Schema,
  Scope,
  Stream,
  Tracer,
} from "effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AccessGrant from "./AccessGrant.ts";
import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Check from "./Check.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Comment from "./Comment.ts";
import {
  AlreadyOpen,
  ChangeRequestEnded,
  HostRefused,
  type HostUnavailable,
  type HostUnreadable,
  NoSuchBranch,
  NoSuchChangeRequest,
  type ReadError,
  type WriteError,
  WriteMayHaveApplied,
} from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import type * as HostCommit from "./HostCommit.ts";
import { HostSettings } from "./HostSettings.ts";
import { type Ask as WriteAsk, writerOf } from "./internal/write.ts";
import type * as Issue from "./Issue.ts";
import type * as Read from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Review from "./Review.ts";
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
 * One repository: its commits by id, branches, and current checks by commit and exact name.
 *
 * @category models
 */
export interface Store {
  readonly commits: HashMap.HashMap<CommitId, HeldCommit>;
  readonly branches: HashMap.HashMap<BranchName, CommitId>;
  readonly checks: HashMap.HashMap<CommitId, ReadonlyMap<Check.CheckName, Check.Check>>;
}

/**
 * A failure of a write made for a test: the host does not answer clearly, and the write applies or not. It is never on `CodeHost` or a writer.
 *
 * @category models
 */
export class Unclear extends Data.TaggedClass("Unclear")<{ readonly applies: boolean }> {}

/**
 * How one kind of write is made to fail: the host is down, it says no, it answers what cannot be read, or it does not answer clearly.
 *
 * @category models
 */
export type Trouble = HostUnavailable | HostRefused | HostUnreadable | Unclear;

/**
 * How a grant is made to fail: the host is down, it says no, or it answers what cannot be read.
 *
 * @category models
 */
export type GrantTrouble = HostUnavailable | HostRefused | HostUnreadable;

/**
 * How the memory host gives access grants, as plain data.
 *
 * **Details**
 *
 * `installed` holds the repositories it gives grants for, as exact text. `account` is the account every grant acts as. `opens` is the actions every
 * grant opens, or none for exactly the asked ones. `lasts` is the host's own time for a grant. `failing` is the failure every grant gives now, or none.
 * `handed` is every secret it has handed out, in order, a grant the core refused included, so a test can look for each one. `revoked` is every
 * secret it was asked to revoke, in order, a second revoke of one secret kept twice.
 *
 * @category models
 */
export interface Access {
  readonly installed: HashSet.HashSet<RepositoryPath>;
  readonly account: HostAccount.HostAccount;
  readonly opens: Option.Option<ReadonlyArray<AccessGrant.Action>>;
  readonly lasts: Duration.Duration;
  readonly failing: Option.Option<GrantTrouble>;
  readonly handed: ReadonlyArray<Redacted.Redacted<string>>;
  readonly revoked: ReadonlyArray<Redacted.Redacted<string>>;
}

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
 * A host as a plain value: change requests and their reviews by id, the reads made to fail, repositories and the writes made to fail, how many commits it made, the issues it holds, its comments in the order posted, and how it gives access grants.
 *
 * @category models
 */
export interface Host {
  /** How the host gives access grants: the repositories it gives them for, as whom, what it opens, for how long, and the failure it gives now. */
  readonly access: Access;
  readonly changeRequests: HashMap.HashMap<ChangeRequest.ChangeRequestId, ChangeRequest.ChangeRequest>;
  readonly reviews: HashMap.HashMap<ChangeRequest.ChangeRequestId, ReadonlyArray<Review.Review>>;
  readonly hostSettings: HashMap.HashMap<RepositoryPath, HostSettings>;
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
  access: {
    installed: HashSet.empty(),
    account: new HostAccount.HostAccount({ id: HostAccount.AccountId.make(1), name: "memory" }),
    opens: Option.none(),
    lasts: Duration.hours(1),
    failing: Option.none(),
    handed: [],
    revoked: [],
  },
  changeRequests: HashMap.empty(),
  reviews: HashMap.empty(),
  hostSettings: HashMap.empty(),
  failing: new Map(),
  repositories: HashMap.empty(),
  troubles: new Map(),
  made: 0,
  issues: HashSet.empty(),
  comments: [],
};

/**
 * The memory host cannot take a test step because the id is held, missing, or ended.
 *
 * @category errors
 */
export class BadHost extends Schema.TaggedError<BadHost, { readonly brand: unique symbol }>()("BadHost", {
  reason: Schema.Literals(["held", "not held", "ended"]),
}) {}

/** Holds a complete copy of one repository's settings for tests. */
export const setHostSettings = (host: Host, repository: RepositoryPath, value: HostSettings): Host => ({
  ...host,
  hostSettings: HashMap.set(host.hostSettings, repository, Object.freeze(new HostSettings(value))),
});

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

const reviewsAt = (host: Host, id: ChangeRequest.ChangeRequestId): ReadonlyArray<Review.Review> =>
  Option.getOrElse(HashMap.get(host.reviews, id), () => []);

/** Appends a review to a held change request. Its reviewed commit need not be held here. */
export const addReview = (
  host: Host,
  id: ChangeRequest.ChangeRequestId,
  review: Review.Review,
): Result.Result<Host, BadHost> =>
  HashMap.has(host.changeRequests, id)
    ? Result.succeed({ ...host, reviews: HashMap.set(host.reviews, id, [...reviewsAt(host, id), review]) })
    : Result.fail(new BadHost({ reason: "not held" }));

/** Dismisses one review by its zero-based position in the current list. */
export const dismissReview = (
  host: Host,
  id: ChangeRequest.ChangeRequestId,
  index: number,
): Result.Result<Host, BadHost> => {
  const reviews = reviewsAt(host, id);
  if (!HashMap.has(host.changeRequests, id) || !Number.isInteger(index) || index < 0 || index >= reviews.length) {
    return Result.fail(new BadHost({ reason: "not held" }));
  }

  return Result.succeed({ ...host, reviews: HashMap.set(host.reviews, id, reviews.toSpliced(index, 1)) });
};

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

const NO_STORE: Store = { commits: HashMap.empty(), branches: HashMap.empty(), checks: HashMap.empty() };

const storeOf = (host: Host, repository: RepositoryPath): Store =>
  Option.getOrElse(HashMap.get(host.repositories, repository), () => NO_STORE);

const withStore = (host: Host, repository: RepositoryPath, store: Store): Host => ({
  ...host,
  repositories: HashMap.set(host.repositories, repository, store),
});

/** Sets the check of one exact name on a commit held in this repository. */
export const setCheck = (
  host: Host,
  repository: RepositoryPath,
  commit: CommitId,
  check: Check.Check,
): Result.Result<Host, BadHost> => {
  const store = storeOf(host, repository);
  if (!HashMap.has(store.commits, commit)) return Result.fail(new BadHost({ reason: "not held" }));

  const checks = new Map(Option.getOrUndefined(HashMap.get(store.checks, commit)));
  checks.delete(check.name);
  checks.set(check.name, check);
  return Result.succeed(withStore(host, repository, { ...store, checks: HashMap.set(store.checks, commit, checks) }));
};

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

// Step 4 of the rule: the branch is where the caller saw it, and a new one has no branch in its way.
const lease = (
  store: Store,
  on: HostCommit.OnBranch | HostCommit.NewBranch,
): Result.Result<void, RefMoved | RefInTheWay> => {
  const ref = toRef(on.branch);
  const at = Option.getOrUndefined(HashMap.get(store.branches, on.branch));

  return Match.valueTags(on, {
    OnBranch: ({ parent }) => (at === parent ? Result.succeed(undefined) : Result.fail(new RefMoved({ ref }))),
    NewBranch: () => {
      if (at !== undefined) {
        return Result.fail(new RefMoved({ ref }));
      }

      return Option.match(inTheWay(ref, [...HashMap.keys(store.branches)].map(toRef)), {
        onNone: () => Result.succeed(undefined),
        onSome: (other) => Result.fail(new RefInTheWay({ ref, other })),
      });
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
      ...store,
      commits: HashMap.set(store.commits, id, made),
      branches: HashMap.set(store.branches, ask.on.branch, id),
    });

    return [{ ...next, made: host.made + 1 }, id] as const;
  });

// Why the host refuses a comment's target, or none when it holds it as the kind it names, in its repository: held as the other kind is
// `kind`, held as neither is `missing`.
const refusal = (host: Host, on: Comment.Target): Option.Option<"kind" | "missing"> => {
  const same = (each: { readonly repository: string; readonly number: number }) =>
    each.repository === on.id.repository && each.number === on.id.number;
  const [held, other] = Match.valueTags(on, {
    OnChangeRequest: ({ id }) => [HashMap.has(host.changeRequests, id), [...host.issues].some(same)] as const,
    OnIssue: ({ id }) => [HashSet.has(host.issues, id), [...HashMap.keys(host.changeRequests)].some(same)] as const,
  });

  return held ? Option.none() : Option.some(other ? "kind" : "missing");
};

// Where a person opens a memory comment. `.invalid` is a name no host on the internet has.
const linkOf = (on: Comment.Target, id: number): Comment.Link =>
  Schema.decodeSync(Comment.Link)(
    `https://memory.invalid/${on.id.repository}/${on._tag === "OnIssue" ? "issues" : "change-requests"}/${on.id.number}#comment-${id}`,
  );

/**
 * Posts a comment, and answers the host after it and the comment. The target must be held as the kind it names, in its repository, else `HostRefused`: `kind` when it is held as the other kind, `missing` when it is not held. No host is given then, so nothing changes. The comment's id is one past how many the host holds, so it is never one already held.
 *
 * @category constructors
 */
export const comment = (
  host: Host,
  on: Comment.Target,
  text: Comment.Text,
): Result.Result<readonly [Host, Comment.Comment], HostRefused> => {
  const refused = refusal(host, on);

  if (Option.isSome(refused)) {
    return Result.fail(new HostRefused({ reason: refused.value }));
  }

  const n = host.comments.length + 1;
  const id = Schema.decodeSync(Comment.CommentId)(n);

  return Result.succeed([
    { ...host, comments: [...host.comments, { id, on, text }] },
    new Comment.Comment({ id, link: linkOf(on, n) }),
  ] as const);
};

const openRequest = (
  host: Host,
  repository: RepositoryPath,
  ask: ChangeRequest.OpenAsk,
): Result.Result<
  readonly [Host, ChangeRequest.Draft | ChangeRequest.Open],
  AlreadyOpen | NoSuchBranch | HostRefused
> => {
  const { source, target, title, description, draft } = ask;
  const newest = HashMap.get(storeOf(host, source.repository).branches, source.name);

  if (Option.isNone(newest) || !HashMap.has(storeOf(host, repository).branches, target)) {
    return Result.fail(new NoSuchBranch({}));
  }

  let largest = 0;
  for (const each of HashMap.values(host.changeRequests)) {
    if (each.id.repository !== repository) {
      continue;
    }

    if (
      (each._tag === "Draft" || each._tag === "Open") &&
      each.target === target &&
      each.source.name === source.name &&
      Option.contains(each.source.repository, source.repository)
    ) {
      return Result.fail(new AlreadyOpen({}));
    }

    largest = Math.max(largest, each.id.number);
  }

  if (largest === Number.MAX_SAFE_INTEGER) {
    return Result.fail(new HostRefused({ reason: "denied" }));
  }

  const id = new ChangeRequest.ChangeRequestId({ repository, number: ChangeRequest.ChangeNumber.make(largest + 1) });
  const fields = {
    id,
    source: new ChangeRequest.SourceBranch({ repository: Option.some(source.repository), name: source.name }),
    target,
    newest: newest.value,
    title,
    description,
    author: new Author.Account({ account: host.access.account }),
  };
  const opened = draft ? new ChangeRequest.Draft(fields) : new ChangeRequest.Open(fields);

  return Result.succeed([{ ...host, changeRequests: HashMap.set(host.changeRequests, id, opened) }, opened]);
};

const closeRequest = (
  host: Host,
  { id, note }: WriteAsk<"close">,
): Result.Result<readonly [Host, ChangeRequest.Closed], NoSuchChangeRequest | ChangeRequestEnded | HostRefused> => {
  const held = HashMap.get(host.changeRequests, id);

  if (Option.isNone(held)) {
    return Result.fail(new NoSuchChangeRequest({ id }));
  }

  const each = held.value;
  if (each._tag === "Merged") {
    return Result.fail(new ChangeRequestEnded({ id }));
  }

  const closed = each._tag === "Closed" ? each : new ChangeRequest.Closed({ ...each, _tag: "Closed" });
  const next = each === closed ? host : { ...host, changeRequests: HashMap.set(host.changeRequests, id, closed) };

  return note === undefined
    ? Result.succeed([next, closed])
    : Result.map(comment(next, new Comment.OnChangeRequest({ id }), note), ([posted]) => [posted, closed]);
};

// A write as the rule makes it on the host as it is now: its answer and the host after it, or its own failure.
type Rule<A, E> = (now: Host) => Result.Result<readonly [Host, A], E>;

// One step of a write: its answer, and the host after it.
type Step<A, E> = readonly [Result.Result<A, E | WriteError>, Host];

// A write runs the rule on the host as it is now. A trouble that is down, says no, or answers what cannot be read fails first and changes
// nothing. An unclear one gives the rule's own failure when it has one, since the host answered that clearly, and else fails
// `WriteMayHaveApplied`, keeping what it made only if it applies.
const step =
  <A, E, U>(name: Write.Name, rule: Rule<A, E>, unreadable: (error: HostUnreadable) => U) =>
  (now: Host): Step<A, E | U> => {
    const kept = (failure: E | U | WriteError): Step<A, E | U> => [Result.fail(failure), now];

    return Option.match(Option.fromNullishOr(now.troubles.get(name)), {
      onNone: () =>
        Result.match(rule(now), {
          onSuccess: ([next, answer]): Step<A, E | U> => [Result.succeed(answer), next],
          onFailure: kept,
        }),
      onSome: (trouble) =>
        Match.valueTags(trouble, {
          HostUnavailable: kept,
          HostRefused: kept,
          HostUnreadable: (error) => kept(unreadable(error)),
          Unclear: ({ applies }) =>
            Result.match(rule(now), {
              onSuccess: ([next]): Step<A, E | U> => [Result.fail(new WriteMayHaveApplied({})), applies ? next : now],
              onFailure: kept,
            }),
        }),
    });
  };

interface HeldHost {
  readonly cell: SubscriptionRef.SubscriptionRef<Host>;
  readonly most: Settings.Most;
}

// Only this file can recover the cell and the read limit from the controls.
let open: (controls: Controls) => HeldHost;

/** The memory host's state, in a `#` field: no reflection reaches it, and no object made by hand is one. */
class Controls {
  readonly #held: HeldHost;

  constructor(held: HeldHost) {
    this.#held = held;
  }

  static {
    open = (controls) => controls.#held;
  }
}

/**
 * The memory host's controls, as a service. Its value holds nothing a program can call.
 *
 * @category services
 */
export class MemoryHost extends Context.Service<MemoryHost, Controls>()("@kalfa/codehost/MemoryHost") {}

/**
 * Reads the host.
 *
 * @category controls
 */
export const get: Effect.Effect<Host, never, MemoryHost> = MemoryHost.use((controls) =>
  SubscriptionRef.get(open(controls).cell),
);

const requireHeld = Effect.fromOption(() => new HostRefused({ reason: "missing" }));
const readSettings = (repository: RepositoryPath) => (host: Host) => {
  const failure = host.failing.get("hostSettings");
  if (failure !== undefined) return Effect.fail(failure);
  return requireHeld(HashMap.get(host.hostSettings, repository));
};

/** Reads the exact repository's synthetic settings. The span ends without the read's payload. */
export const hostSettings = Effect.fnUntraced(function* (repo: RepositoryPath) {
  const answer = yield* Deferred.make<HostSettings, ReadError>();
  const read = Effect.flatMap(get, readSettings(repo));
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.withSpan(Effect.asVoid(Deferred.into(restore(read), answer)), "codehost.hostSettings", {
      attributes: { "kalfa.codehost.repository": repo },
    }),
  );
  return yield* Deferred.await(answer);
});

/**
 * Takes one step on the host. A step that fails changes nothing.
 *
 * @category controls
 */
export const update = (step: (host: Host) => Result.Result<Host, BadHost>): Effect.Effect<void, BadHost, MemoryHost> =>
  MemoryHost.use((controls) =>
    SubscriptionRef.modify(open(controls).cell, (now): [Result.Result<void, BadHost>, Host] => {
      const next = step(now);

      return Result.isSuccess(next) ? [Result.succeed(undefined), next.success] : [Result.fail(next.failure), now];
    }).pipe(Effect.flatMap(Effect.fromResult)),
  );

/** Simulates the host marking a held live request as merged. */
export const markMerged = (
  id: ChangeRequest.ChangeRequestId,
  mergedAs: CommitId,
): Effect.Effect<void, BadHost, MemoryHost> =>
  update((host) => {
    const held = HashMap.get(host.changeRequests, id);
    if (Option.isNone(held)) {
      return Result.fail(new BadHost({ reason: "not held" }));
    }

    const each = held.value;
    return each._tag === "Draft" || each._tag === "Open"
      ? change(host, new ChangeRequest.Merged({ ...each, _tag: "Merged", mergedAs }))
      : Result.fail(new BadHost({ reason: "ended" }));
  });

const readsFrom = (host: Effect.Effect<Host>): Read.Reads => {
  // A read the host was made to fail fails with its error, whatever it holds.
  const answering = <A>(name: Read.Name, held: (now: Host) => A): Effect.Effect<A, ReadError> =>
    Effect.flatMap(host, (now) =>
      Option.match(Option.fromNullishOr(now.failing.get(name)), {
        onNone: () => Effect.succeed(held(now)),
        onSome: Effect.fail,
      }),
    );

  return {
    hostSettings: (repository) => Effect.flatMap(host, readSettings(repository)),
    changeRequest: (id) => answering("changeRequest", (now) => HashMap.get(now.changeRequests, id)),
    changeRequests: (repository, filter) =>
      answering("changeRequests", (now) =>
        HashMap.toValues(now.changeRequests).filter(
          (each) => each.id.repository === repository && filter.matches(each),
        ),
      ),
    reviews: (id) =>
      answering("reviews", (now) =>
        HashMap.has(now.changeRequests, id) ? Option.some(reviewsAt(now, id)) : Option.none(),
      ).pipe(Effect.flatMap(requireHeld)),
    checks: (repository, commit) =>
      answering("checks", (now) => {
        const store = storeOf(now, repository);
        if (!HashMap.has(store.commits, commit)) return Option.none();

        const checks = Option.getOrUndefined(HashMap.get(store.checks, commit));
        return Option.some([...(checks?.values() ?? [])]);
      }).pipe(Effect.flatMap(requireHeld)),
  };
};

/** Watches a read on the test host. Each consumption starts with the current answer, then gives distinct changes until it closes or the read fails. */
export const watch = <A>(read: Read.Read<A>): Stream.Stream<A, ReadError, MemoryHost> => {
  const source = Stream.unwrap(
    Effect.map(MemoryHost, (controls) => {
      const { cell, most } = open(controls);
      return SubscriptionRef.changes(cell).pipe(
        Stream.mapEffect((observed) => read.from(readsFrom(Effect.succeed(observed)), most)),
        Stream.changes,
      );
    }),
  ).pipe(
    // Close the failed source and make subsequent pulls return the same failure.
    Stream.catchCause(Stream.failCause),
  );
  const attributes = { ...read.attributes, "kalfa.codehost.read": read.name };
  if (read.name !== "hostSettings") return Stream.withSpan(source, "codehost.watch", { attributes });

  // Close the span in its own scope so it never retains the consumer's result or the settings error.
  return Stream.fromChannel(
    Channel.acquireUseRelease(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const span = yield* Scope.provide(Effect.makeSpanScoped("codehost.watch", { attributes }), scope);
        return { scope, span };
      }),
      ({ span }) => Channel.provideService(source.channel, Tracer.ParentSpan, span),
      ({ scope }, exit) => Scope.close(scope, Exit.isSuccess(exit) ? Exit.void : Exit.failCause(Cause.empty)),
    ),
  );
};

const denied = ({ cause }: HostUnreadable): HostRefused => new HostRefused({ reason: "denied", cause });

/**
 * A memory host that starts as `host`, with the settings the core reads: the reads, a writer for each kind of write, and its controls. Each build starts on its own.
 *
 * @category layers
 */
export const layer = (
  host: Host,
  settings: Settings.Values,
): Layer.Layer<
  | CodeHost.CodeHost
  | CodeHost.CommitWriter
  | CodeHost.CommentWriter
  | CodeHost.OpenWriter
  | CodeHost.CloseWriter
  | CodeHost.PostCheckWriter
  | MemoryHost
> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const cell = yield* SubscriptionRef.make(host);

      const commits = writerOf("commit", (ask) =>
        SubscriptionRef.modify(
          cell,
          step(
            "commit",
            (now) => commit(now, ask),
            (error) => error,
          ),
        ).pipe(Effect.flatMap(Effect.fromResult)),
      );

      const comments = writerOf("comment", ({ on, text }) =>
        SubscriptionRef.modify(
          cell,
          step(
            "comment",
            (now) => comment(now, on, text),
            (error) => error,
          ),
        ).pipe(Effect.flatMap(Effect.fromResult)),
      );

      const opens = writerOf("open", ({ repository, ask }) =>
        SubscriptionRef.modify(
          cell,
          step("open", (now) => openRequest(now, repository, ask), denied),
        ).pipe(Effect.flatMap(Effect.fromResult)),
      );

      const closes = writerOf("close", (ask) =>
        SubscriptionRef.modify(
          cell,
          step("close", (now) => closeRequest(now, ask), denied),
        ).pipe(Effect.flatMap(Effect.fromResult)),
      );

      const postChecks = writerOf("postCheck", ({ repository, commit, post }) =>
        SubscriptionRef.modify(
          cell,
          step(
            "postCheck",
            (now) => {
              // Both the write answer and readback can reach this same stored row.
              const check = Object.freeze(new Check.Check(post));
              return setCheck(now, repository, commit, check).pipe(
                Result.map((next) => [next, check] as const),
                Result.mapError(() => new NoSuchCommit({ id: commit })),
              );
            },
            denied,
          ),
        ).pipe(Effect.flatMap(Effect.fromResult)),
      );

      return Context.make(CodeHost.CodeHost, CodeHost.make(readsFrom(SubscriptionRef.get(cell)), settings)).pipe(
        Context.add(CodeHost.CommitWriter, commits),
        Context.add(CodeHost.CommentWriter, comments),
        Context.add(CodeHost.OpenWriter, opens),
        Context.add(CodeHost.CloseWriter, closes),
        Context.add(CodeHost.PostCheckWriter, postChecks),
        Context.add(MemoryHost, new Controls({ cell, most: settings.most })),
      );
    }),
  );

// ---------------------------------------------------------------------------------------------------------
// Access grants
// ---------------------------------------------------------------------------------------------------------

const withAccess = (host: Host, access: Partial<Access>): Host => ({ ...host, access: { ...host.access, ...access } });

/**
 * Installs the host on a repository, so it gives access grants for it. The path is kept as exact text.
 *
 * @category constructors
 */
export const install = (host: Host, repository: RepositoryPath): Host =>
  withAccess(host, { installed: HashSet.add(host.access.installed, repository) });

/**
 * Sets how the host gives access grants from now on: as which account, what each one opens (none for exactly what was asked), and for how long.
 *
 * @category constructors
 */
export const grantAs = (host: Host, how: Partial<Pick<Access, "account" | "opens" | "lasts">>): Host =>
  withAccess(host, how);

/**
 * Makes every access grant fail with this trouble from now on.
 *
 * @category constructors
 */
export const failGrants = (host: Host, trouble: GrantTrouble): Host =>
  withAccess(host, { failing: Option.some(trouble) });

/**
 * Makes access grants answer again.
 *
 * @category constructors
 */
export const answerGrants = (host: Host): Host => withAccess(host, { failing: Option.none() });

/**
 * The memory host's rule for an access grant, pure. A trouble set fails first. A repository it is not installed on, by exact text, is `HostRefused`:
 * `letter_case` when it is installed in another letter case, as GitHub answers, and `missing` when it is not installed at all.
 * Else it opens the asked repository and `opens`, or the asked actions when `opens` is none, until `at` plus its own time, with the secret and the
 * revoke it is handed. No key signs anything.
 *
 * @category constructors
 */
export const give = (
  host: Host,
  asked: AccessGrant.Asked,
  at: DateTime.Utc,
  secret: Redacted.Redacted<string>,
  revoke: AccessGrant.Answer["revoke"],
): Result.Result<AccessGrant.Answer, GrantTrouble> => {
  const { access } = host;

  if (Option.isSome(access.failing)) {
    return Result.fail(access.failing.value);
  }

  if (!HashSet.has(access.installed, asked.repository)) {
    const folded = asked.repository.toLowerCase();
    const another = [...access.installed].some((each) => each.toLowerCase() === folded);

    return Result.fail(new HostRefused({ reason: another ? "letter_case" : "missing" }));
  }

  return Result.succeed({
    account: access.account,
    repositories: [asked.repository],
    actions: Option.getOrElse(access.opens, () => asked.actions),
    expires: DateTime.addDuration(at, access.lasts),
    secret,
    revoke,
  });
};

/**
 * Keeps a secret the host handed out, after the ones before it.
 *
 * @category constructors
 */
export const handOut = (host: Host, secret: Redacted.Redacted<string>): Host =>
  withAccess(host, { handed: [...host.access.handed, secret] });

/**
 * Keeps a secret the host was asked to revoke, after the ones before it. A second revoke of one secret is kept twice, so a test sees it.
 *
 * @category constructors
 */
export const revoke = (host: Host, secret: Redacted.Redacted<string>): Host =>
  withAccess(host, { revoked: [...host.access.revoked, secret] });

// A secret no other grant has: `memory-access-grant-` and 64 random bits as hex, drawn from Effect's `Random`.
const newSecret = Effect.map(
  Effect.all([Random.nextIntBetween(0, 0xffffffff), Random.nextIntBetween(0, 0xffffffff)]),
  (words) => Redacted.make(`memory-access-grant-${words.map((word) => word.toString(16).padStart(8, "0")).join("")}`),
);

/**
 * The memory host's access grants, over the host its controls hold, with the settings the core reads. Each grant has a random secret of its own, and
 * the host keeps every one it hands out in `access.handed` and every one it revokes in `access.revoked`. Its revoke never fails. It needs no key
 * and no Secrets.
 *
 * @category layers
 */
export const grants = (settings: Settings.GrantValues): Layer.Layer<AccessGrant.AccessGrants, never, MemoryHost> =>
  Layer.effect(
    AccessGrant.AccessGrants,
    Effect.gen(function* () {
      // Captured at build, since `give` runs in the caller's context, which may not hold `MemoryHost`.
      const here = Effect.provideService(MemoryHost, yield* MemoryHost);

      return AccessGrant.make(
        {
          give: (asked) =>
            Effect.gen(function* () {
              const host = yield* here(get);
              const at = yield* DateTime.now;
              const secret = yield* newSecret;
              // Appending never fails, so the revoke never does.
              const ending = Effect.orDie(here(update((now) => Result.succeed(revoke(now, secret)))));
              const answer = yield* Effect.fromResult(give(host, asked, at, secret, ending));

              // Only an answered grant hands out a secret. A step that only appends never fails and loses no other step's secret.
              yield* Effect.orDie(here(update((now) => Result.succeed(handOut(now, secret)))));

              return answer;
            }),
          // A memory host can give any set of actions exactly.
          gives: AccessGrant.exactly,
        },
        settings,
      );
    }),
  );
