import * as CommitEdit from "@kalfa/git/CommitEdit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { NoSuchCommit, RefInTheWay, RefMoved } from "@kalfa/git/Repository";
/**
 * A host commit on GitHub: the rule of `HostCommit.ts`, step by step, with GitHub's Git Data routes. Not exported by the entry point.
 *
 * **Details**
 *
 * It reads the parent and each folder along each changed path, runs git's own edit check over what those reads hold, posts each new
 * content as a blob and each changed folder whole (deepest first, never `base_tree`, never a `null` sha), and finds no change when
 * the root folder keeps the parent's tree. Then it posts the commit and moves or makes the branch. The ref step is a lease read and
 * then the write: `GET git/ref` then `PATCH git/refs` with `force: false` for a branch it is on, and `GET git/matching-refs` then
 * `POST git/refs` for a new one. GitHub's REST API has no compare-and-swap on a ref, so in the one round trip between the read and
 * the PATCH a person who moves the branch back to an ancestor of the parent loses that move; a move anywhere else is refused. That
 * stays until the ref step moves to GraphQL `updateRefs` (ticket 2824), which waits on GraphQL in `@kalfa/github` (ticket 1952).
 *
 * A failure before the ref step changes nothing anyone can reach, so it is never `WriteMayHaveApplied`: a blob, folder or commit no
 * ref points at is invisible, and a retry makes the same objects again. Only the ref step may have applied.
 */
import * as GitHub from "@kalfa/github";
import { Effect, Match, Option, Predicate, Redacted, Schema, Stream } from "effect";
import { Base64 } from "effect/encoding";
import { HostRefused, HostUnavailable, type WriteError, WriteMayHaveApplied } from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";
import { type ClientFailure, loginError, split, writeError } from "./Client.ts";
import {
  CreateRef,
  GetCommitObject,
  GetRef,
  GetTree,
  MatchingRefs,
  PostBlob,
  PostCommit,
  PostTree,
  type TreeEntry,
  UpdateRef,
} from "./Routes.ts";

type Where = ReturnType<typeof split>;

/** A folder as read: its id and its whole entry list. */
interface Folder {
  readonly sha: string;
  readonly entries: ReadonlyArray<TreeEntry>;
}

/** Every folder read along the changed paths, by its path: `""` is the root. */
type Read = ReadonlyMap<string, Folder>;

/** What git's edit check calls each mode. */
const KIND: Readonly<Record<TreeEntry["mode"], CommitEdit.Kind>> = {
  "100644": "file",
  "100755": "file",
  "120000": "link",
  "040000": "folder",
  "160000": "submodule",
};

/**
 * Every failure of the client before the ref step, a read or an object post: nothing anyone can reach changed. A rate limit, a 5xx,
 * no answer and an answer it cannot read are `HostUnavailable`; a 4xx and an input the client refuses are `HostRefused`.
 */
const beforeRef = (error: ClientFailure): HostUnavailable | HostRefused => {
  const cause = { cause: Redacted.make(error) };

  return Match.valueTags(error, {
    RateLimited: () => new HostUnavailable(cause),
    GitHubError: ({ reason }) =>
      Match.valueTags(reason, {
        ClientError: () => new HostRefused(cause),
        ServerError: () => new HostUnavailable(cause),
        Unavailable: () => new HostUnavailable(cause),
        // A commit's failures hold no `HostUnreadable`, and nothing changed: the host could not answer now.
        Undecodable: ({ side }) => (side === "answer" ? new HostUnavailable(cause) : new HostRefused(cause)),
        LoginFailed: (failed) => loginError(failed, cause),
      }),
  });
};

/** A call that answers 404 as none, and fails every other failure as it is. */
const orNone = <A, R>(call: Effect.Effect<A, ClientFailure, R>): Effect.Effect<Option.Option<A>, ClientFailure, R> =>
  call.pipe(
    Effect.asSome,
    Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
      reason.status === 404 ? Effect.succeedNone : Effect.fail(error),
    ),
  );

/** Step 1: the parent is a commit of this repository, and its tree. An answer for another commit is not about what was asked. */
const parentTree = (where: Where, parent: CommitId) =>
  Effect.gen(function* () {
    const found = yield* orNone(GitHub.call(GetCommitObject, { params: { ...where, commit_sha: parent } })).pipe(
      Effect.mapError(beforeRef),
    );

    if (Option.isNone(found)) {
      return yield* new NoSuchCommit({ id: parent });
    }

    return found.value.sha === parent ? found.value.tree.sha : yield* new HostUnavailable({});
  });

/** One folder by its id, whole: a folder GitHub cut, or an answer of another id, is not about what was asked. */
const folder = (where: Where, sha: string) =>
  GitHub.call(GetTree, { params: { ...where, tree_sha: sha } }).pipe(
    Effect.mapError(beforeRef),
    Effect.flatMap((found) =>
      found.sha === sha && !found.truncated
        ? Effect.succeed<Folder>({ sha, entries: found.tree })
        : Effect.fail(new HostUnavailable({})),
    ),
  );

/** The folder that holds a path, and the path's own name. */
const parts = (path: string): { readonly above: string; readonly name: string } => {
  const slash = path.lastIndexOf("/");

  return slash === -1 ? { above: "", name: path } : { above: path.slice(0, slash), name: path.slice(slash + 1) };
};

/** Every folder above a path, the root first: `a/b/c` gives `""`, `a`, `a/b`. */
const foldersAbove = (path: string): ReadonlyArray<string> => {
  const names = path.split("/").slice(0, -1);

  return ["", ...names.map((_, index) => names.slice(0, index + 1).join("/"))];
};

/**
 * Step 2's reads: the root, and for each changed path each folder the one above it lists as a folder, down to the first part that
 * is not one. Each folder is read once.
 */
const readAlong = (where: Where, root: string, paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const read = new Map<string, Folder>([["", yield* folder(where, root)]]);

    for (const path of paths) {
      for (const at of foldersAbove(path).slice(1)) {
        const { above, name } = parts(at);
        const entry = read.get(above)?.entries.find((each) => each.path === name);

        if (entry?.mode !== "040000") {
          break;
        }

        if (!read.has(at)) {
          read.set(at, yield* folder(where, entry.sha));
        }
      }
    }

    return read;
  });

/** What the parent holds at a path, from the folders read: a path in no folder read holds nothing. */
const kindAt =
  (read: Read): CommitEdit.At =>
  (path) => {
    const { above, name } = parts(path);
    const entry = read.get(above)?.entries.find((each) => each.path === name);

    return entry === undefined ? undefined : KIND[entry.mode];
  };

const sameEntries = (a: ReadonlyArray<TreeEntry>, b: ReadonlyArray<TreeEntry>): boolean => {
  const key = (each: TreeEntry) => `${each.path}\0${each.mode}\0${each.sha}`;
  const left = a.map(key).toSorted();
  const right = b.map(key).toSorted();

  return left.length === right.length && left.every((each, index) => each === right[index]);
};

/** One new content, posted as base64 so any bytes survive. */
const blob = (where: Where, bytes: Uint8Array) =>
  GitHub.call(PostBlob, { params: where, payload: { content: Base64.encode(bytes), encoding: "base64" } }).pipe(
    Effect.mapError(beforeRef),
    Effect.map((posted) => posted.sha),
  );

/**
 * Step 3: posts each new content, then each changed folder whole, deepest first, and answers the root folder's id. A replaced file
 * keeps its mode, a new file is `100644`, a removed file is left out, and a folder left with no entry is left out of the one above
 * it. A folder whose entries are the ones read keeps its id and is not posted, so an edit that changes no file gives the parent's
 * root back.
 */
const writeFolders = (where: Where, read: Read, changes: HostCommit.HostCommit["changes"]) =>
  Effect.gen(function* () {
    // The files each folder gets, by folder and name: a blob id, or none for a removal.
    const direct = new Map<string, Map<string, Option.Option<string>>>();
    const touched = new Set<string>();

    for (const [path, change] of changes) {
      const { above, name } = parts(path);

      // A removal where no folder was read removes nothing, and touches no folder.
      if (change === "absent" && !read.has(above)) {
        continue;
      }

      const content = change === "absent" ? Option.none<string>() : Option.some(yield* blob(where, change));

      direct.set(above, (direct.get(above) ?? new Map<string, Option.Option<string>>()).set(name, content));

      for (const each of foldersAbove(path)) {
        touched.add(each);
      }
    }

    // Each touched folder's new id, or none when it is left with no entry. Deepest first, so a folder's children come before it.
    const made = new Map<string, Option.Option<string>>();
    const deepestFirst = [...touched].toSorted((a, b) => depth(b) - depth(a));

    for (const at of deepestFirst) {
      const held = read.get(at);
      const entries = new Map((held?.entries ?? []).map((each) => [each.path, each] as const));

      for (const [name, content] of direct.get(at) ?? []) {
        const was = entries.get(name);

        Option.match(content, {
          onNone: () => entries.delete(name),
          onSome: (sha) =>
            entries.set(name, {
              path: name,
              mode: was?.mode === "100755" ? "100755" : "100644",
              type: "blob",
              sha,
            }),
        });
      }

      for (const [child, sha] of made) {
        const { above, name } = parts(child);

        if (child !== "" && above === at) {
          Option.match(sha, {
            onNone: () => entries.delete(name),
            onSome: (id) => entries.set(name, { path: name, mode: "040000", type: "tree", sha: id }),
          });
        }
      }

      const list = [...entries.values()];

      if (held !== undefined && sameEntries(list, held.entries)) {
        made.set(at, Option.some(held.sha));
      } else if (list.length === 0 && at !== "") {
        made.set(at, Option.none());
      } else {
        const posted = yield* GitHub.call(PostTree, { params: where, payload: { tree: list } }).pipe(
          Effect.mapError(beforeRef),
        );

        made.set(at, Option.some(posted.sha));
      }
    }

    return Option.getOrElse(made.get("") ?? Option.none(), () => read.get("")?.sha ?? "");
  });

const depth = (path: string): number => (path === "" ? 0 : path.split("/").length);

/** Step 5's object: the commit, with the message byte for byte and the one parent. */
const postCommit = (where: Where, message: string, tree: string, parent: CommitId) =>
  GitHub.call(PostCommit, { params: where, payload: { message, tree, parents: [parent] } }).pipe(
    Effect.mapError(beforeRef),
    Effect.map((posted) => posted.sha),
  );

/** Where a branch is now, or none: the lease read. An answer about another ref is not about what was asked. */
const branchAt = (where: Where, branch: Ref.BranchName) =>
  orNone(GitHub.call(GetRef, { params: { ...where, ref: `heads/${branch}` } })).pipe(
    Effect.mapError(beforeRef),
    Effect.flatMap((found) =>
      Option.isSome(found) && found.value.ref !== Ref.toRef(branch)
        ? Effect.fail(new HostUnavailable({}))
        : Effect.succeed(Option.map(found, (each) => each.object.sha)),
    ),
  );

/** A ref write's answer: it must point at the new commit, else the write may have done something else. */
const pointsAt = (made: CommitId) => (answer: { readonly object: { readonly sha: string } }) =>
  answer.object.sha === made ? Effect.void : Effect.fail(new WriteMayHaveApplied({}));

/** A 422 of GitHub's: it understood the request and would not do it. */
const isUnprocessable = (error: ClientFailure): boolean =>
  Predicate.isTagged(error, "GitHubError") &&
  Predicate.isTagged(error.reason, "ClientError") &&
  error.reason.status === 422;

/**
 * A ref write's failures. A 422 is read again: a branch elsewhere or a ref in the way says why, and else GitHub refused it for a
 * reason of its own (a rule, a protection), `HostRefused`. Any other failure may have applied, as `writeError` says.
 */
const refWrite = <A, E>(
  write: Effect.Effect<A, ClientFailure, GitHub.GitHub>,
  again: Effect.Effect<Option.Option<E>, HostUnavailable | HostRefused, GitHub.GitHub>,
): Effect.Effect<A, E | WriteError, GitHub.GitHub> =>
  write.pipe(
    Effect.catch((error): Effect.Effect<never, E | WriteError, GitHub.GitHub> =>
      isUnprocessable(error)
        ? Effect.flatMap(again, (why) =>
            Effect.fail(Option.getOrElse(why, () => new HostRefused({ cause: Redacted.make(error) }))),
          )
        : Effect.fail(writeError(error)),
    ),
  );

/** Step 4 and 5 for a branch it is on: the branch is at the parent, then it moves to the new commit by a fast-forward only. */
const moveBranch = (where: Where, branch: Ref.BranchName, parent: CommitId, made: CommitId) =>
  Effect.gen(function* () {
    const moved = new RefMoved({ ref: Ref.toRef(branch) });
    const elsewhere = Effect.map(branchAt(where, branch), (at) =>
      Option.getOrUndefined(at) === parent ? Option.none<RefMoved>() : Option.some(moved),
    );

    if (Option.isSome(yield* elsewhere)) {
      return yield* moved;
    }

    const answer = GitHub.call(UpdateRef, {
      params: { ...where, ref: `heads/${branch}` },
      payload: { sha: made, force: false },
    });

    return yield* refWrite(answer, elsewhere).pipe(Effect.flatMap(pointsAt(made)));
  });

/** Code point order, which is UTF-8 byte order. */
const byCodePoints = (a: string, b: string): number => {
  const x = Array.from(a, (each) => each.codePointAt(0) ?? 0);
  const y = Array.from(b, (each) => each.codePointAt(0) ?? 0);
  const first = x.findIndex((value, index) => value !== y[index]);

  return first === -1 ? x.length - y.length : first >= y.length ? 1 : (x[first] ?? 0) - (y[first] ?? 0);
};

/** Two branches git cannot hold at once: one is a folder of the other. */
const isBeside = (a: string, b: string): boolean => a !== b && (a.startsWith(`${b}/`) || b.startsWith(`${a}/`));

const HEADS = "refs/heads/";

/**
 * Why a new branch cannot be made, read off every ref that starts with its first part, over every page: it exists (`RefMoved`), or
 * the first branch in its way by code points (`RefInTheWay`). A name that only starts with the same text, `bx` beside `b`, is no
 * folder of it. A ref GitHub answers that is no branch of that first part is not about what was asked.
 */
const inTheWay = (where: Where, branch: Ref.BranchName) => {
  const top = branch.split("/")[0] ?? branch;
  const ref = Ref.toRef(branch);

  return GitHub.pages(MatchingRefs, { params: { ...where, ref: `heads/${top}` } }).pipe(
    Stream.mapError(beforeRef),
    Stream.flatMap(Stream.fromIterable),
    Stream.runCollect,
    Effect.flatMap((found) => {
      const names = found.map((each) => each.ref);

      if (!names.every((name) => name.startsWith(`${HEADS}${top}`))) {
        return Effect.fail(new HostUnavailable({}));
      }

      const branches = names.map((name) => name.slice(HEADS.length));
      const other = branches.filter((name) => isBeside(name, branch)).toSorted(byCodePoints)[0];

      if (branches.includes(branch)) {
        return Effect.succeed(Option.some<RefMoved | RefInTheWay>(new RefMoved({ ref })));
      }

      return other === undefined
        ? Effect.succeed(Option.none<RefMoved | RefInTheWay>())
        : Schema.decodeUnknownEffect(Ref.BranchName)(other).pipe(
            Effect.mapError(() => new HostUnavailable({})),
            Effect.map((name) => Option.some<RefMoved | RefInTheWay>(new RefInTheWay({ ref, other: Ref.toRef(name) }))),
          );
    }),
  );
};

/** Step 4 and 5 for a new branch: nothing is there or in its way, then it is made at the new commit. */
const makeBranch = (where: Where, branch: Ref.BranchName, made: CommitId) =>
  Effect.gen(function* () {
    const why = yield* inTheWay(where, branch);

    if (Option.isSome(why)) {
      return yield* Effect.fail(why.value);
    }

    const answer = GitHub.call(CreateRef, { params: where, payload: { ref: Ref.toRef(branch), sha: made } });

    return yield* refWrite(answer, inTheWay(where, branch)).pipe(Effect.flatMap(pointsAt(made)));
  });

/**
 * A host commit on GitHub, by the rule of `HostCommit.ts`, sent with the service's own login.
 *
 * @category constructors
 */
export const commit = (
  ask: HostCommit.HostCommit,
): Effect.Effect<CommitId, HostCommit.Failure | WriteError, GitHub.GitHub> =>
  Effect.gen(function* () {
    const where = split(ask.repository);
    const root = yield* parentTree(where, ask.on.parent);
    const read = yield* readAlong(where, root, [...ask.changes.keys()]);

    yield* Effect.fromResult(CommitEdit.check(ask.changes, kindAt(read)));

    const tree = yield* writeFolders(where, read, ask.changes);

    if (tree === root) {
      return yield* new CommitEdit.NoChange();
    }

    const made = yield* postCommit(where, ask.message, tree, ask.on.parent);

    yield* Match.valueTags(ask.on, {
      OnBranch: ({ branch, parent }) => moveBranch(where, branch, parent, made),
      NewBranch: ({ branch }) => makeBranch(where, branch, made),
    });

    return made;
  });
