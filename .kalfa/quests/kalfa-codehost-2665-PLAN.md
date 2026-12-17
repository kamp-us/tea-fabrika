Plancheck-Version: 3

# Plan: @kalfa/codehost/github, make a host commit through GitHub's Git Data API (ticket 2665)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2665, part of the map https://github.com/kamp-us/tea-fabrika/issues/2659,
so the pull request says `Closes #2665`. Its blockers have landed: the core write
(https://github.com/kamp-us/tea-fabrika/pull/2680), one writer per kind
(https://github.com/kamp-us/tea-fabrika/pull/2714) and grants on GitHub
(https://github.com/kamp-us/tea-fabrika/pull/2725). It changes only `kalfa/codehost/src/github/`, plus one line of
`layer-rules.json` (see Doubts). It never changes `kalfa/codehost/src/*.ts` outside `github/`, `MemoryHost.ts` or the
shared law suites, where another lane works now.

```ts
// The whole idea, a sketch. The GitHub layer now gives a CommitWriter too. Over it, the shared commit works as on /memory.
const program = Effect.gen(function* () {
  const writer = yield* CodeHost.CommitWriter;
  return yield* writer.write(
    Write.Write.commit(
      new HostCommit.HostCommit({
        repository,
        on: new HostCommit.OnBranch({ branch, parent: seen }),
        changes,
        message,
      }),
    ),
  );
}).pipe(Effect.provide(CodeHostGitHub.granted(grant, values))); // grant must open "push"

// What it sends, in order, for an OnBranch ask (one call each unless said):
//   GET   /repos/{o}/{r}/git/commits/{parent}          the parent is a commit here, and its tree
//   GET   /repos/{o}/{r}/git/trees/{sha}               each folder along each changed path, once
//   ...   CommitEdit.check over what those reads hold  NotAFile, PathInTheWay: nothing written yet
//   POST  /repos/{o}/{r}/git/blobs                     each new content, base64
//   POST  /repos/{o}/{r}/git/trees                     each changed folder, deepest first, its whole entry list
//   ...   root tree unchanged                          NoChange: no commit, no ref write
//   POST  /repos/{o}/{r}/git/commits                   message, tree, parents [parent]
//   GET   /repos/{o}/{r}/git/ref/heads/{branch}        the lease read, the last request before the move
//   PATCH /repos/{o}/{r}/git/refs/heads/{branch}       { sha, force: false }
// NewBranch: the lease read is GET .../git/matching-refs/heads/{top part} (paged), then POST .../git/refs.
```

## Doubts, read first

- **The ref step reads the branch right before the PATCH, so a small race stays, 80%.** GitHub's REST API has no
  compare-and-swap on a ref. GitHub's GraphQL `updateRefs` has one (cited under "How others do it"), but
  `@kalfa/github` speaks only REST, and teaching it GraphQL is a new protocol in that package, not a route
  declaration. So this pull request reads the ref, refuses `RefMoved` unless it is at `parent`, then PATCHes with
  `force: false`. What stays: in the one round trip between that read and the PATCH, a person who moves the branch
  _back_ to an ancestor of `parent` loses their move, since the PATCH is then a fast-forward. A move forward in that
  window is still refused (GitHub's 422). Law H2's class (j) is green, since the read sees every move made before
  the write starts. The elegant fix is its own ticket (Findings: move the ref step to `updateRefs`).
- **A changed folder's tree is sent whole, and no entry is ever `sha: null`, 80%.** The ticket's box says "a removed
  file is a tree entry with no blob". This plan instead builds each changed folder's new tree from the folder's full
  listing, which it read anyway, and leaves a removed file out. Why: with `base_tree` and `sha: null`, three GitHub
  behaviors would be guesses (an empty folder pruned, a file made a folder in one request, `null` on a folder deleting
  it all), and the fake could only copy those guesses. A full entry list is create-tree's plainest form, which is
  how git's own `write-tree` works. The cost is one tree request per changed folder, not one in all. The what of the
  box holds (a removed file is gone from the commit), and a law pins that no tree request carries `base_tree` or a
  `null`. The lead may reword the box.
- **One line outside the lane: `layer-rules.json`, 90%.** The `kalfa-codehost-github` layer may import only
  `kalfa-codehost` and `kalfa-github` (`layer-rules.json:417-420`). The GitHub commit must build git's own errors
  (`NoSuchCommit`, `RefMoved`, `RefInTheWay` from `@kalfa/git/Repository`) and run git's edit rule
  (`CommitEdit.check`, exported for exactly this by 2664's plan: "so `/memory` here and `/github` in 2665 refuse the
  same paths git does"). The core does not re-export them, and the core is another lane's now. So `"kalfa-git"`
  joins that layer's `imports`. No core file changes.

## What changes, in one paragraph

`/github`'s `layer` and `granted` give a `CodeHost.CommitWriter`, made by `writerOf("commit", …)` over a new
not-exported module, `github/Commit.ts`. It follows the host commit rule of `HostCommit.ts` in order with GitHub's
Git Data routes, declared in `Routes.ts` with only the fields read. Failures map by step: a read or an object write
(blob, tree, commit) changes nothing anyone can reach, so it never gives `WriteMayHaveApplied`; only the ref step can.
`granted` guards a commit with `push` (GitHub's `contents: write`, which `Permissions.ts` already gives). A fake Git
Data API in a new `github/GitData.test-support.ts` holds blobs, trees, commits and refs per repository, so the shared
H1 to H10 laws run on GitHub with no network, and GitHub-only laws pin what is sent and how each step fails. The forge
laws F2, F6 and F7 now find and probe the GitHub commit writer. A try file the owner runs once with the App's key makes
commits on a throwaway branch of this repository, prints only non-secret results and deletes the branch.

## Searched first

- The ticket and its one comment (the two findings of 2664's plan), the map 2659, tickets 2664, 2662 and 1954 (closed;
  its "narrowed token comes back as asked" try is carried here by the brief and by t2662's plan, "What this plan
  cannot tell").
- Plans: `.kalfa/quests/kalfa-codehost-2664-PLAN.md` (the rule, the H laws, both findings), `.kalfa/quests/t2662-PLAN.md`
  (grants, `granted`, the asks the real try should make: `["read", "comment"]` and `["read", "push"]`).
- Decisions: 0104 (a grant records what the host really opens), 0092 (routes are checked against
  `@octokit/openapi-types` 29.0.1 and sent with `2022-11-28`), 0071 (delivery pushes with a lease), 0098, 0100.
- `rg -il "lease|compare.and.swap|force-with-lease"`, `rg -il "codehost|host commit"`, `rg -il "private key|app key"`
  over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/glossary`. Patterns read:
  `effect-crypto-through-services.md` (product hashing goes through Effect's services: this plan hashes nothing in
  product code). No runbook covers the App key; `kalfa/github/README.md` says the key must be PKCS#8 and how to
  convert it.
- Code on main at 0b1d5b5: all of `kalfa/codehost/src/github/`, `kalfa/codehost/src/{Write,HostCommit,Errors,CodeHost,
  AccessGrant}.ts`, `internal/write.ts`, `Write.test-support.ts`, `HostCommit.test-support.ts`, the `hostCommits` suite
  in `CodeHostTest.ts`, `MemoryHost.ts`'s lease, `kalfa/git/src/CommitEdit.ts` and `internal/lookup.ts`,
  `kalfa/github/src/{GitHub,GitHubLive,Login,TestGitHub}.ts`, `internal/{wire,limit}.ts`, `layer-rules.json`,
  `.github/workflows/*.yaml` (no workflow runs on a push to a branch other than main).
- Installed versions: `effect` 4.1.3, `vitest` 5.1.2 (its `annotate` prints a note into the report),
  `@octokit/openapi-types` 29.0.1, `@octokit/endpoint` 11.0.6.

## How others do it

- **git.** `git push --force-with-lease=<ref>:<expect>` is the lease: the server moves the ref only if it is at
  `<expect>`, atomically (git-push(1)). `git write-tree` builds each folder's tree whole from its entries, deepest
  first; git has no "delete this path" in a tree object.
- **GitHub REST, Git Data** (`@octokit/openapi-types` 29.0.1):
  - `git/create-tree`: "If the value is `null` then the file will be deleted", and "Returns an error if you try to
    delete a file that does not exist". Without `base_tree`, "GitHub will create a new Git tree object from only the
    entries defined in the `tree` parameter".
  - `git/update-ref`: `force` "Indicates whether to force the update or to make sure the update is a fast-forward
    update". No field names the commit the ref must be at.
  - `git/create-ref`: a ref that exists is a 422.
  - `git/get-ref`: one ref by exact name, 404 when none. `git/list-matching-refs`: "If the `:ref` doesn't exist in the
    repository, but existing refs start with `:ref`, they will be returned as an array", with a `Link` header, so it
    pages. "The response can still include other matching head refs that start with the word `feature`, such as
    `featureA`", so the answer is filtered on this side.
  - `git/get-tree`: `truncated` is true only past GitHub's limit, and the advice is to read one folder at a time,
    which this plan does. `repos/get-hash-algorithm` says a repository may be `sha256`: its ids are not a `CommitId`.
  - `git/create-blob`: `encoding` `"utf-8"` or `"base64"`. Only base64 carries bytes that are not UTF-8.
- **GitHub GraphQL**, from GitHub's public schema as published in `octokit/graphql-schema`, `schema.graphql`, commit
  35101cb of 2026-11-29 (docs.github.com is not reachable from this session):
  - `updateRefs`: "All updates are performed atomically, meaning that if one of them is rejected, no other ref will
    be modified. `RefUpdate.beforeOid` specifies that the given reference needs to point to the given value before
    performing any updates. A value of `0000000000000000000000000000000000000000` can be used to verify that the
    references should not exist." No preview marker in that schema. This is a true lease for both tags, and the
    follow-up's route.
  - `updateRef` takes `oid` and `force` only: no lease. `createCommitOnBranch` takes `expectedHeadOid` (a lease), but
    makes no branch and takes only additions and deletions, so it cannot keep a mode or refuse a folder by itself.
- **Octokit** encodes `{ref}` with `encodeURIComponent`, slashes included (`@octokit/endpoint` 11.0.6,
  `dist-src/util/url-template.js:10-15`), and `git.getRef({ ref: "heads/main" })` is its everyday call, so GitHub
  takes `heads%2Fmain`. `@kalfa/github` fills paths the same way (`kalfa/github/src/internal/wire.ts:58`). The live try
  proves it on a branch with a slash.
- **Elm and Erlang/OTP** have no say: no process, no update loop. Effect: an adapter is a record of Effects, as now.

## The shape

### Routes.ts (adds; GitHub's words, only the fields read, not exported by the entry point)

```ts
// A git object id as GitHub writes it for a sha1 repository: 40 lowercase hex. A sha256 id fails the decode.
const ObjectId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));

/** The parent: its tree. GitHub answers 404 for an id it has no commit of. */
export const GetCommitObject = GitHub.route("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
  success: Schema.Struct({ sha: Schema.String, tree: Schema.Struct({ sha: ObjectId }) }),
});

/** One folder, not recursive. */
export const GetTree = GitHub.route("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
  success: Schema.Struct({
    sha: ObjectId,
    truncated: Schema.Boolean,
    tree: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        mode: Schema.String,
        type: Schema.String,
        sha: ObjectId,
      }),
    ),
  }),
});

export const PostBlob = GitHub.route("POST /repos/{owner}/{repo}/git/blobs", {
  payload: Schema.Struct({ content: Schema.String, encoding: Schema.Literal("base64") }),
  success: Schema.Struct({ sha: ObjectId }),
});

/** A whole folder: never `base_tree`, never a `null` sha. */
export const PostTree = GitHub.route("POST /repos/{owner}/{repo}/git/trees", {
  payload: Schema.Struct({
    tree: Schema.Array(
      Schema.Struct({
        path: Schema.String, // one name, no slash
        mode: Schema.Literals(["100644", "100755", "040000", "160000", "120000"]),
        type: Schema.Literals(["blob", "tree", "commit"]),
        sha: ObjectId,
      }),
    ),
  }),
  success: Schema.Struct({ sha: ObjectId }),
});

/** No author or committer: GitHub makes the commit as the token's account, at its own clock. */
export const PostCommit = GitHub.route("POST /repos/{owner}/{repo}/git/commits", {
  payload: Schema.Struct({
    message: Schema.String,
    tree: ObjectId,
    parents: Schema.Tuple([CommitId]),
  }),
  success: Schema.Struct({ sha: CommitId }),
});

export const GetRef = GitHub.route("GET /repos/{owner}/{repo}/git/ref/{ref}", {
  success: Schema.Struct({ ref: Schema.String, object: Schema.Struct({ sha: Schema.String }) }),
});

export const MatchingRefs = GitHub.route("GET /repos/{owner}/{repo}/git/matching-refs/{ref}", {
  success: Schema.Array(Schema.Struct({ ref: Schema.String })),
});

/** `force` can only be false: a forced move does not compile. */
export const UpdateRef = GitHub.route("PATCH /repos/{owner}/{repo}/git/refs/{ref}", {
  payload: Schema.Struct({ sha: CommitId, force: Schema.Literal(false) }),
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

export const CreateRef = GitHub.route("POST /repos/{owner}/{repo}/git/refs", {
  payload: Schema.Struct({ ref: Schema.String, sha: CommitId }),
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});
```

If `route`'s check refuses `Schema.Literal(false)` for `force` or `Schema.Tuple` for `parents`, the build uses
`Schema.Boolean` and `Schema.Array` and the commit module always sends `false` and one parent; GC1 still pins both.

### Commit.ts (new, not exported): the rule with GitHub's routes

```ts
// Sketch. `Ask` runs a call of the client with the layer's service, as in CodeHostGitHub.ts.
type Kind = CommitEdit.Kind; // "file" | "folder" | "link" | "submodule"
interface Entry {
  readonly name: string;
  readonly mode: Mode;
  readonly type: "blob" | "tree" | "commit";
  readonly sha: ObjectId;
}
// Every folder read along the changed paths, by its path ("" is the root): its full entry list as GitHub gave it.
type Read = ReadonlyMap<string, ReadonlyArray<Entry>>;

const KIND: Record<Mode, Kind> = {
  "100644": "file",
  "100755": "file",
  "040000": "folder",
  "120000": "link",
  "160000": "submodule",
};

export const commit = (
  ask: HostCommit.HostCommit,
): Effect.Effect<CommitId, HostCommit.Failure | WriteError, GitHub.GitHub> =>
  Effect.gen(function* () {
    const { owner, repo } = split(ask.repository);
    const base = yield* parentTree(owner, repo, ask.on.parent); // 404: NoSuchCommit { id }
    const read = yield* readAlong(owner, repo, base, ask.changes); // one GET per folder the paths pass through
    yield* CommitEdit.check(ask.changes, atOf(read)); // NotAFile, then PathInTheWay; nothing written
    const tree = yield* writeFolders(owner, repo, read, ask.changes); // blobs, then changed folders deepest first
    if (tree === base) return yield* new NoChange(); // an empty edit sends no write at all
    const made = yield* postCommit(owner, repo, ask.message, tree, ask.on.parent);
    yield* Match.valueTags(ask.on, {
      OnBranch: ({ branch, parent }) => moveBranch(owner, repo, branch, parent, made), // GET ref, then PATCH
      NewBranch: ({ branch }) => makeBranch(owner, repo, branch, made), // matching-refs, then POST
    });
    return made;
  });
```

`readAlong` reads the root, then for each changed path each part that the folder above lists as a `040000` tree,
down to the first part that is not a folder; each folder is read once. `atOf(read)` answers `CommitEdit.check`'s
`At` from those listings (a path no read folder lists is nothing), which covers every path `check` asks: each changed
path and every folder above it. `writeFolders` posts one blob for each new content (base64), then builds each changed
folder's new entry list: a replaced file keeps its mode and takes the new blob, a new file is `100644`, a removed file
is left out, a folder left with no entry is left out of its own parent, and a new folder below a removed file (a file
made a folder) is a new `040000` entry. A folder whose list equals the one read keeps its sha and is not posted, so a
file replaced with its own bytes, or `"absent"` on nothing, changes no folder, and the root's sha equals the parent's:
`NoChange`, with no tree, commit or ref request.

`moveBranch` sends `GET git/ref/heads/{branch}` as the last request before the PATCH. A 404, or an answer at any other
commit, is `RefMoved { ref: refs/heads/<branch> }`, and nothing is moved. Then `PATCH git/refs/heads/{branch}
{ sha: made, force: false }`. A 422 there is read again: the branch elsewhere is `RefMoved`, the branch still at
`parent` is `HostRefused` (a rule or protection said no), and a failed re-read gives that read's own error.

`makeBranch` pages `GET git/matching-refs/heads/{top}`, where `top` is the branch's first part, as the last read before
the POST. Of the answer, only names that are the branch itself, a folder above it (`b` for `b/c`) or below it
(`b/c/…`) count: `featureA` beside `feature` does not. The branch itself is `RefMoved`; else the first other by code
points (UTF-8 byte order, as `/memory`) is `RefInTheWay { ref, other }`. Then `POST git/refs { ref: refs/heads/<branch>,
sha: made }`. A 422 there is read again the same way: exists is `RefMoved`, in the way is `RefInTheWay`, neither is
`HostRefused`.

Each answer is checked against the ask: a parent answer of another `sha`, a tree entry with a mode not in `KIND`, a
`truncated` folder, a name with a `/`, a PATCH or POST answer at another commit. Each is in the table below.

### Errors, by step

| Client failure                                                                                 | read step (commit, tree, ref, matching-refs) | object step (blob, tree, commit post)       | ref step (PATCH, POST refs)                                         |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| `RateLimited`, 429, rate-limit 403                                                             | `HostUnavailable`                            | `HostUnavailable`                           | `HostUnavailable`                                                   |
| `ClientError` 404 on the parent                                                                | `NoSuchCommit`                               |                                             |                                                                     |
| `ClientError` 404 on the ref (OnBranch)                                                        | `RefMoved`                                   |                                             |                                                                     |
| other `ClientError` (401, 403, 404, 409 empty repository, 410)                                 | `HostRefused`                                | `HostRefused`                               | `HostRefused`                                                       |
| `ClientError` 422                                                                              | `HostRefused`                                | `HostRefused` (a ruleset, a blob too large) | read again: `RefMoved`, `RefInTheWay` or `HostRefused`              |
| `ServerError` 5xx                                                                              | `HostUnavailable`                            | `HostUnavailable`                           | `WriteMayHaveApplied`                                               |
| `Unavailable`                                                                                  | `HostUnavailable`                            | `HostUnavailable`                           | `WriteMayHaveApplied` when `mayHaveApplied`, else `HostUnavailable` |
| `Undecodable` input                                                                            | `HostRefused`                                | `HostRefused`                               | `HostRefused`                                                       |
| `Undecodable` answer, or an answer this side refuses (mode, `truncated`, other sha, sha256 id) | `HostUnavailable`                            | `HostUnavailable`                           | `WriteMayHaveApplied`                                               |
| `LoginFailed`                                                                                  | `loginError`, as reads                       | `loginError`                                | `loginError`                                                        |

Every error made from a client failure holds it as `Hidden.Cause`, as `readError` and `writeError` do now. The object
step's 5xx is `HostUnavailable`, not `WriteMayHaveApplied`: a blob, tree or commit nobody points at changes nothing a
caller can see, and a retry makes the same objects again. "Unreadable" maps to `HostUnavailable` because a commit's
failure type holds no `HostUnreadable` (`internal/write.ts`, `Kinds.commit.failure`); see Findings.

### CodeHostGitHub.ts (changes)

```ts
export const layer = (settings: Settings.Values)
  : Layer.Layer<CodeHost.CodeHost | CodeHost.CommentWriter | CodeHost.CommitWriter, never, GitHub.GitHub>;
//   … Context.add(CodeHost.CommitWriter, writerOf("commit", (ask) => ask(Commit.commit(ask))))

export const granted = (grant: AccessGrant.AccessGrant, settings: Settings.Values)
  : Layer.Layer<CodeHost.CodeHost | CodeHost.CommentWriter | CodeHost.CommitWriter, never, GitHub.GitHub>;
//   … writerOf("commit", (ask) => Effect.andThen(guard(ask.repository, ["push"]), ask(Commit.commit(ask))))
```

`push` alone: on GitHub it is `contents: write`, which also reads the git data the commit reads, so decision 0104's
`gives` for `["push"]` is `["push"]`, as `Permissions.ts` already says. `split`, `readError`, `loginError` and the
`Ask` type move to a small `github/Client.ts` that both modules import, or `Commit.ts` imports them from
`CodeHostGitHub.ts`; the build picks whichever keeps `CodeHostGitHub.ts`'s export list at `layer`, `grants`,
`granted` (K4). The file doc drops "and no host commit yet".

## One value traced: world (a), then the same ask again

1. Seed: `Ab<r>/<r>` holds `c0` and `c1` (files of `HostCommit.test-support.ts`: `«w»doc.md` 100644, `run «w».sh`
   100755, `link«w»` 120000, `dir«w»/…`, `solo«w»/only.txt`, `old«w».txt`), branch `try/<p>` at `c1`. The fake gives
   `c1` the tree `T1`.
2. `Write.Write.commit(ask)` with `OnBranch { try/<p>, parent: c1 }`, changes `{ «w»doc.md → main bytes }`.
   `writerOf` opens span `codehost.commit` and calls `Commit.commit(ask)` once.
3. `GET git/commits/c1` → `{ sha: c1, tree: { sha: T1 } }`.
4. `«w»doc.md` has no folder above it: `GET git/trees/T1` → six entries. `atOf` says `«w»doc.md` is a file;
   `check` passes.
5. `POST git/blobs { content: base64(main), encoding: "base64" }` → `B1`, not the old `B0`.
6. The root's new list is the six entries with `«w»doc.md` at `100644, blob, B1`: `POST git/trees` → `T2`, not `T1`.
7. `POST git/commits { message, tree: T2, parents: [c1] }` → `N`.
8. `GET git/ref/heads%2Ftry%2F<p>` → `object.sha: c1`, the parent.
9. `PATCH git/refs/heads%2Ftry%2F<p> { sha: N, force: false }` → `object.sha: N`. The write answers `N`; the span gets
   `vcs.ref.head.revision: N`.
10. The same ask again: steps 3 to 6 give `T2` again (the fake, like GitHub, gives the same id for the same content),
    step 7 makes `N2`, step 8 reads `N`, not `c1`: `RefMoved { ref: refs/heads/try/<p> }`, and no PATCH is sent. `N2`
    is left unreachable, as git leaves objects after a refused push.

### The race that stays

Between steps 8 and 9 a person moves `try/<p>`. To `X`, a child of `c1`: the PATCH is not a fast-forward, GitHub
answers 422, the re-read finds `X`, and the write fails `RefMoved` (law GC4). Back to `c0`, an ancestor: `N` is a
fast-forward of `c0`, GitHub takes the PATCH, and the person's move is lost. The window is one round trip. Moving the
ref step to `updateRefs` closes it (Findings).

## The fake Git Data API (GitData.test-support.ts)

```ts
interface FakeRepo {
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly trees: ReadonlyMap<string, ReadonlyArray<Entry>>;
  readonly commits: ReadonlyMap<
    string,
    { readonly tree: string; readonly parents: ReadonlyArray<string>; readonly message: string }
  >;
  readonly refs: ReadonlyMap<string, string>; // "refs/heads/<name>" to a commit id
}
interface GitData {
  readonly repos: ReadonlyMap<RepositoryPath, FakeRepo>; // each repository its own objects, so (n) holds
  readonly ids: ReadonlyMap<string, string>; // canonical text of a blob or tree to its id
  readonly made: number; // how many ids the fake minted
  readonly trouble: Option.Option<CodeHostTest.Trouble>; // on the two ref writes only
  readonly before: Option.Option<(repo: FakeRepo) => FakeRepo>; // a person's move, run once right before the next ref write
  readonly refusals: ReadonlyMap<GitHub.RouteName, GitHubTest.Answer>; // a client failure at one step (c2)(c4)
}
```

- Ids: a blob or tree gets one id per content (its canonical text), so the same bytes or the same entry list give the
  same id, as on GitHub. A minted id is `d…`, `e…` or `c…` plus the count in hex, so it is never a seeded `CommitId`
  (`a…`, `b…`, `000…01`). No hashing, so no crypto service is needed.
- Seeding: each seed commit's files become blobs and folder trees; the commit is held by its seeded id; branches are
  refs. `subject.commit` walks a commit's tree back to `Held` files with modes; `subject.branch` and `subject.point`
  read and set refs.
- Routes, answered by route text, each written here and not imported from `Routes.ts`: the nine of the shape. A tree
  post with `base_tree`, a `null` sha, a name with `/`, an unknown sha or a duplicate name answers 422. A blob post
  decodes `content` by its `encoding`, so a `utf-8` post of bytes that are not UTF-8 stores other bytes, as GitHub
  would. `PATCH` with `force: false` answers 422 "Update is not a fast forward" unless the new commit has the ref's
  commit among its ancestors, and 422 for a missing ref. `POST git/refs` answers 422 when the ref exists or a ref is a
  folder of it. `matching-refs` answers every ref whose name after `refs/` starts with the asked text, in pages of 2,
  so paging is exercised.
- Trouble, on `PATCH` and `POST git/refs` only: `HostUnavailable` is a 429, `HostRefused` a 403, `Unclear { applies }`
  a 502 after which the ref moved exactly when `applies`. The reads and object posts never see it, so an ask that
  fails its own rule fails with its own failure (H9).
- The commit subject: `commitSubject: CodeHostTest.CommitSubject<GitDataCell>`, its `host` is
  `CodeHostGitHub.layer(withMost(1000))` over the cell, and a recorder (`recorded`) lets GitHub-only laws read what
  was sent.

## Generators

The shared laws use the core's `commitScene` and `commitWorld` with their classes (a) to (w), read off the drawn world
by `reachedCommits`. The GitHub-only laws draw the same scene and add these classes, each read off the drawn value by
a `reachedGitData` that must give `c1c2c3c4c5c6c7c8`. Letters are new in this package's `/github` tests.

- (c1) every ask of the shared world, made and refused, for what is sent: each class (a) to (s) of the core.
- (c2) one client failure at each step of a commit: every class of `stepFailures` (24) at each of the read steps
  (parent, tree, ref, matching-refs), object steps (blob, tree, commit) and ref steps (PATCH, POST refs).
- (c3) a race: before the ref write a person moves the branch to a child of `parent`; makes the asked new branch;
  makes a branch in its way; or nothing moves and the PATCH answers 422 (a ruleset), so the re-read finds `parent`.
- (c4) answers this side refuses, each passing the client's decode and every earlier check: a tree entry of mode
  `100664`; `truncated: true`; a sha256 id (64 hex) for the parent's tree; a parent answer whose `sha` is another
  commit; a tree entry name with a `/`; a PATCH answer and a POST refs answer at another commit.
- (c5) nested folders left empty: removing both files of `dir«w»` (`a.txt` and `sub/b <wide>.txt`), so `dir«w»/sub`
  and `dir«w»` both go, while the root's other entries keep their sha and mode.
- (c6) branch names that need encoding: the scene's names with `/`, `!`, `+` and wide characters, sent in
  `{ref}` as `encodeURIComponent` writes them.
- (c7) a submodule on a path: a seed tree with a `160000` entry, changed, removed and passed through. `/memory` cannot
  hold one, so only this suite reaches it.
- (c8) matching refs over pages: names that share the top part but are no folder of the branch (`try` beside `tryx`),
  and the first in the way by code points on the second page.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Kind      | Generator                                                    | Plant                                                                                                                                                                                            | Where                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| GC0, the shared commit laws run on GitHub: `hostCommits("github commits", commitSubject, …)`, and `lawsRun("github commits")` is `COMMIT_LAWS`                                                                                                                                                                                                                                                                                                                                                     | test      | scenario: the suite's own tally                              | leave out the `hostCommits` call: red; give a replaced file `100644` (H1 (b) red); PATCH with no lease read (H2 (j) red); send `utf-8` blobs (H1 (f) red); keep a folder left empty (H1 (d) red) | src/github/CodeHostGitHub.test.ts                 |
| GC1, what a commit sends: for each made ask of (c1)(c6), exactly the requests of the shape in order; each folder read once; blobs base64 of the exact bytes; tree posts deepest first, whole lists, never `base_tree`, never `null`; the commit post has the message byte for byte, `parents: [parent]` and no author or committer; the lease read is the last request before the ref write; the PATCH has `force: false`; `{ref}` is `heads/<branch>` as `encodeURIComponent` writes it. 100 runs | test      | Effect Arbitrary: commitScene (c1)(c6)                       | read the ref first, before the blobs: red; send `base_tree` with a `null` sha for removed files: red; send `author`: red; encode the ref with `/` kept: red                                      | src/github/CodeHostGitHub.test.ts                 |
| GC2, no change writes nothing: each ask of H4's (i) and (e) alone sends no blob, tree, commit or ref write but the blobs it needs to compare; the empty edit sends only the parent and tree reads                                                                                                                                                                                                                                                                                                  | test      | Effect Arbitrary: commitScene (c1)                           | post the commit, then compare trees: red; post a tree for an unchanged folder: red                                                                                                               | src/github/CodeHostGitHub.test.ts                 |
| GC3, refused before any write: NoSuchCommit, each NotAFile and PathInTheWay of the world sends no POST or PATCH at all                                                                                                                                                                                                                                                                                                                                                                             | test      | Effect Arbitrary: commitScene (c1)                           | post the blobs before `check`: red                                                                                                                                                               | src/github/CodeHostGitHub.test.ts                 |
| GC4, the race: each move of (c3) gives its error (a child of `parent`: `RefMoved`, the person's commit kept; the branch made: `RefMoved`; a branch in the way made: `RefInTheWay`; a 422 with the branch at `parent`: `HostRefused`), and nothing else moved                                                                                                                                                                                                                                       | test      | Effect Arbitrary: commitScene (c3)                           | send `force: true` (a forced move goes through): red; map every 422 at the ref step to `RefMoved`: red                                                                                           | src/github/CodeHostGitHub.test.ts                 |
| GC5, each failure at each step: every class of (c2) gives the error of the table, a read or object step never gives `WriteMayHaveApplied`, no later step is sent after a failure, and each error holds that very client failure as its hidden cause                                                                                                                                                                                                                                                | test      | Effect Arbitrary: commitScene (c2)                           | use `writeError` for the blob post (5xx red); use `readError` at the PATCH (5xx red); drop the cause: red                                                                                        | src/github/CodeHostGitHub.test.ts                 |
| GC6, answers refused on this side: each of (c4) gives `HostUnavailable` before the ref step and `WriteMayHaveApplied` at it, never a defect, never a commit                                                                                                                                                                                                                                                                                                                                        | test      | Effect Arbitrary: commitScene (c4)                           | read an unknown mode as a file: red; trust the PATCH's 200 without its sha: red                                                                                                                  | src/github/CodeHostGitHub.test.ts                 |
| GC7, a submodule: each change of (c7) fails `NotAFile { holds: "submodule" }` and sends no write                                                                                                                                                                                                                                                                                                                                                                                                   | test      | Effect Arbitrary: commitScene (c7)                           | map `160000` to `file`: red                                                                                                                                                                      | src/github/CodeHostGitHub.test.ts                 |
| GC8, in the way over pages: (c8) names the first branch in the way by code points across pages, and never one that only shares the text                                                                                                                                                                                                                                                                                                                                                            | test      | Effect Arbitrary: commitScene (c8)                           | count `tryx` for `try` (no `/` in the test): red; read only page one: red                                                                                                                        | src/github/CodeHostGitHub.test.ts                 |
| GC9, folders left empty: (c5) makes a commit with neither folder, and the root's other entries have the very sha and mode they had                                                                                                                                                                                                                                                                                                                                                                 | test      | Effect Arbitrary: commitScene (c5)                           | prune only the deepest folder: red                                                                                                                                                               | src/github/CodeHostGitHub.test.ts                 |
| H9 (changed), the types: `layer` and `granted` are `Layer<CodeHost \| CommentWriter \| CommitWriter, never, GitHub>`; a commit over `layer` is `Effect<CommitId, HostCommit.Failure \| WriteError, GitHub>`; `UpdateRef`'s payload with `force: true` does not compile                                                                                                                                                                                                                             | type      | type                                                         | leave the commit writer out of `granted`: red; type `force` as `Boolean`: the `@ts-expect-error` is unused                                                                                       | src/github/CodeHostGitHub.types.test.ts           |
| Q3, a commit through `granted`: without `push` it fails `HostRefused` and sends nothing; on another repository or the asked path in another case, the same; at and after `expires`, the same; with `push` every request goes with the grant's secret and the commit is made                                                                                                                                                                                                                        | test      | Effect Arbitrary: commitScene and the grant generators of Q2 | guard the commit with `["read"]`: red; guard it after the parent read: red                                                                                                                       | src/github/Grants.test.ts                         |
| F2 (changed), a forger over GitHub: under the commit writer's key it finds the very value the package's key finds; the forge with no key finds `CodeHost`, `CommentWriter` and `CommitWriter`; probing every value with a drawn ask and its parts sends no POST or PATCH to a git route; the commit writer holds only `write`                                                                                                                                                                      | test      | Effect Arbitrary: commentScene, commitScene                  | give the commit writer a public field holding `Commit.commit`: red                                                                                                                               | src/github/CodeHostGitHub.test.ts                 |
| F6 (changed), a fresh GitHub layer's commit writer, used inside an app over GitHub, sends nothing to the app's GitHub, and the app's recorder sees nothing; the app's own commit writer makes the commit there, once                                                                                                                                                                                                                                                                               | test      | Effect Arbitrary: commitScene                                | let a writer take its `GitHub` from the caller's context: red                                                                                                                                    | src/github/CodeHostGitHub.test.ts                 |
| F7 (changed), over GitHub by its commit writer too: a write built by hand is refused with nothing sent, or recorded and traced as exactly the ask GitHub was sent (repository from the path, branch from `{ref}`, parent from `parents`)                                                                                                                                                                                                                                                           | test      | Effect Arbitrary: commitScene, commentScene                  | keep the caller's ask and not the write's own copy: red                                                                                                                                          | src/github/CodeHostGitHub.test.ts                 |
| T1, the try: on the real GitHub, the owner's one run                                                                                                                                                                                                                                                                                                                                                                                                                                               | owner run | scenario: one real repository                                | see "The live try"                                                                                                                                                                               | src/github/CodeHostGitHub.try.integration.test.ts |

K4 (the entry point gives `layer`, `grants`, `granted`, and nothing else) is unchanged and must stay green. The F6
and F7 GitHub cases need a recorder over GitHub's commit writer: `recordingCommits` in `Write.test-support.ts` is not
exported, so `GitData.test-support.ts` writes its own (about 20 lines, the README's shape) and the core file is not
touched.

No GitHub-only law is host-only: every one runs in memory on `@kalfa/github/test`'s fake on every pull request. What
only GitHub can tell is the try's job.

## The live try (the owner's one run)

The last "Done when" box, and 1954's carried box ("the permissions that come back are the ones asked for"), need the
GitHub App's private key. No agent holds it. The owner runs one Vitest file on their machine.

### Where it lives and why it never runs in CI

`kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts`. The package's `test` script excludes
`*.integration.test.*` (`kalfa/codehost/package.json`, `scripts.test`), and the package has no `test:integration`
script, which is the only way the scheduled run (`.github/workflows/scheduled.yaml`, "every package's
`test:integration`") reaches one. The whole file is `describe.skipIf` the two key variables are missing, so a run by
path on any box without them skips with "set KALFA_TRY_APP_ID and KALFA_TRY_APP_KEY to run the try". Same shape as
`next/apps/fabrika/src/port-home.laws.integration.test.ts`, which a person runs by path with a variable set.

### The command

```sh
# From the repo root, once. The key is the App's private key as PKCS#8 text (kalfa/github/README.md says how to convert it).
KALFA_TRY_APP_ID=<the App's id> \
KALFA_TRY_APP_KEY="$(cat <path to the App's PKCS#8 key file>)" \
KALFA_TRY_REPOSITORY=kamp-us/tea-fabrika \
  pnpm exec vitest run kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts
```

`KALFA_TRY_REPOSITORY` defaults to `kamp-us/tea-fabrika`. If that repository's rules refuse a `try/` branch from the
App, the try records it and the owner runs it again on a throwaway repository where the App is installed.

### What it does, in order

It builds `GitHubLive.layer({ login: new GitHub.Login.App({ appId, key }), settings })` over `FetchHttpClient.layer`,
then `CodeHostGitHub.grants(values)`, with a proof key made in the file that allows every action asked.

1. Three grants: `["read", "comment"]`, `["read", "push"]` and `["push"]`. For each it keeps the actions asked, the
   actions GitHub's answer opened, the repositories, the account's name and whether `expires` is within the hour.
   Nothing is posted with the comment grant.
2. With the `["push"]` grant, `granted(grant, values)` is the host. The try reads `main`'s head with its own route
   (`GET git/ref/heads/main`, declared in the try file, sent with the grant's secret) and names the branch
   `try/codehost-2665-<8 random hex>`. Deleting it (`DELETE git/refs/heads/<branch>`, the try file's own route) is an
   `Effect.acquireRelease` release, so it runs whether the steps pass, fail or are cut short; then a `GET` must
   answer 404.
3. Commit 1, `NewBranch` at `main`: adds `try-2665/a/b/only.txt` (a new folder two deep), `try-2665/f.txt`, and
   `try-2665/bytes.bin` (the bytes `«2665» \0 \xff \xfe`), and replaces `bin/tsh` (100755) with new text.
4. Commit 2, `OnBranch` at commit 1: removes `try-2665/a/b/only.txt` (both folders go), removes `try-2665/f.txt` and
   adds `try-2665/f.txt/inner` (a file made a folder), and removes `try-2665/none.txt` (nothing there).
5. The ask of step 4 again: expects `RefMoved`.
6. `try-2665/bytes.bin` replaced with its own bytes: expects `NoChange`.
7. `.claude/skills/adr` (a link) replaced: expects `NotAFile` link. `kalfa` (a folder) removed: expects `NotAFile`
   folder. Neither sends a write.
8. `.github/workflows/text-rules.yaml` replaced with its own text and one comment line: records what comes back. The
   lean is `HostRefused` (Findings: `contents: write` does not open workflow files). No workflow runs on a push to a
   branch that is not `main` (`.github/workflows/*.yaml`, every `push:` names `main` only).
9. A person's move back: the try's own route (`PATCH git/refs/heads/<branch>` with `force: true`, declared in the try
   file only) moves the branch back to `main`'s head. Then `OnBranch` at commit 2: expects `RefMoved`.
10. `NewBranch` of the try branch again: expects `RefMoved`. `NewBranch` of `<branch>/below`: expects `RefInTheWay`
    naming the try branch.
11. Read-back, with the try's own routes: commit 1 and 2 each have one parent, the message byte for byte, the account
    as author and committer (its name, expected `<app_slug>[bot]`); `bin/tsh` is still 100755, new files 100644;
    `try-2665/a` is gone in commit 2; `try-2665/f.txt/inner` is there; `bytes.bin`'s blob is the exact bytes.

Each step uses `expect.soft`, so one failure does not hide the rest. At the end, Vitest's `annotate` puts one JSON
summary in the report: the grants of step 1, each step's label with its outcome (`"a commit"` with its id, or the
error's `_tag` and plain fields), the read-back checks as true or false, and `branchDeleted`. Before it is written,
an `expect` holds that the summary's text holds no grant secret and no line of the key.

### What the pull request quotes

The owner pastes the `annotate` JSON block into the pull request under "Tried on GitHub", with the date. It holds
commit ids, branch and file names, actions, the account name and true or false. No token, no key, no expiry
timestamp. If any step's outcome differs from what the step expects, that difference is the finding, told whole.

### Why it is safe to commit to a public repo

It holds no secret: it reads the key and id from the environment and passes the key only to `Login.App`, as
`Schema.Redacted`. Every token is `Redacted` and never printed. It writes only harmless fixed text and bytes, only on a
`try/codehost-2665-…` branch, which it deletes. One thing stays after: GitHub keeps the try's commits and blobs
readable by id until its own cleanup, so the content is fixed text with nothing private.

## Files

| File                                                                                                       | Owner | Product lines expected | Change                                                                                                           |
| ---------------------------------------------------------------------------------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| kalfa/codehost/src/github/Routes.ts                                                                        | build | 70                     | the nine Git Data routes, with only the fields read                                                              |
| kalfa/codehost/src/github/Commit.ts                                                                        | build | 230                    | new: the rule with GitHub's routes, the step errors, the answer checks                                           |
| kalfa/codehost/src/github/CodeHostGitHub.ts                                                                | build | 25                     | the commit writer in `layer` and `granted` (guarded by `push`), the file and layer docs                          |
| layer-rules.json                                                                                           | build | 1                      | `kalfa-git` in `kalfa-codehost-github`'s imports                                                                 |
| kalfa/codehost/README.md                                                                                   | build | docs                   | "A host over GitHub": the commit, its routes, the race that stays, `push`; the try command                       |
| kalfa/codehost/src/github/GitData.test-support.ts                                                          | tests | tests                  | new: the fake Git Data API, `commitSubject`, the recorder over the commit writer, (c1) to (c8), `reachedGitData` |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts                                                           | tests | tests                  | GC0 to GC9; F2, F6, F7 changed                                                                                   |
| kalfa/codehost/src/github/CodeHostGitHub.types.test.ts                                                     | tests | tests                  | H9 changed                                                                                                       |
| kalfa/codehost/src/github/Grants.test.ts                                                                   | tests | tests                  | Q3                                                                                                               |
| kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts                                           | tests | tests                  | new: T1, the owner's try                                                                                         |
| kalfa/codehost/src/github/Permissions.ts                                                                   | none  | 0                      | no change: `push` is already `contents: write`                                                                   |
| kalfa/codehost/src/*.ts, MemoryHost.ts, CodeHostTest.ts, Write.test-support.ts, HostCommit.test-support.ts | none  | 0                      | no change: the other lane's                                                                                      |
| kalfa/github/src/*                                                                                         | none  | 0                      | no change: every route is declared on Code hosting's side                                                        |

## Size

About 330 product lines and 1,300 test lines, in 10 files. About 6 agent hours: 2.5 for the fake and its generators,
2 for `Commit.ts` and its laws, 1 for the forge and grant laws, 0.5 for the try file and the README.

1. **The commit over `layer`.** Routes, `Commit.ts`, the fake, GC0 to GC9, H9's `layer` line. Lands whole: the
   shared suite is green on GitHub.
2. **`granted` and the forges.** The guard, Q3, F2, F6, F7, H9's `granted` line, the README.
3. **The try file.** Skips with no key; the owner's run comes after the pull request is approved and before it lands,
   and its JSON goes in the pull request.

One pull request; the three are its commits in order.

## New names

None for Code hosting's glossary. Every new word is GitHub's (blob, tree, ref, fast-forward) and stays inside
`/github`. "Lease" is not a glossary word: `RefMoved` says it, as 2664's plan left it.

## Calls taken

- **Read the ref right before the PATCH, not GraphQL now, 80%.** The known way to a true lease on GitHub is
  `updateRefs`'s `beforeOid`, but `@kalfa/github` is a REST client whose routes are checked against
  `@octokit/openapi-types` (decision 0092), so GraphQL is a design change of that package. Small working fix now, the
  elegant one ticketed (Findings).
- **Whole folder trees, no `base_tree`, no `null`, 80%.** In Doubts.
- **Only the ref step can be "may have applied", 90%.** Objects no ref points at change nothing a caller can see, and
  GitHub's create routes are content-addressed (blob, tree) or harmless to repeat (commit). So a 5xx before the ref
  step is `HostUnavailable`, and a caller retries freely.
- **An unreadable answer is `HostUnavailable`, 70%.** A commit's failures hold no `HostUnreadable`, and the core is not
  this lane's. `HostUnavailable` says "nothing changed, try later", which is true; `HostRefused` would say GitHub said
  no, which it did not.
- **The commit needs `push` only, 85%.** `contents: write` reads git data too; the try's step 1 and 2 prove it.
- **No-change is found without a commit, 90%.** An unchanged folder keeps its read sha, so the root compares equal
  with no tree post. Only the blobs needed to compare are posted (a file replaced with its own bytes).
- **The try is a skipped Vitest file, not a script, 85%.** Vitest is the standard tool here, `annotate` prints the
  result, and a `*.integration.test.ts` in a package with no `test:integration` script never runs in CI.

## Validation

`pnpm format`, `pnpm lint` (the layer rule included), the four test files by path with
`nice -n 15 pnpm exec vitest run …`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, then
`--affected` and `pnpm check`, as `AGENTS.md` says. The try file by path without the variables: it must skip.

## What this cannot tell us

- Whether GitHub does what the fake does: fast-forward refusal as a 422, `%2F` in `{ref}`, base64 blobs of any bytes,
  a full-list tree with a new `040000` entry, `matching-refs` paging. The try checks each once.
- Whether a fork's commit can be a parent here: GitHub shares objects in a fork network, so `GET git/commits/<sha>` on
  this repository may answer a commit held only in a fork. H6 is green on the fake, which keeps repositories apart. On
  GitHub, `OnBranch` with such a parent still fails `RefMoved` (the branch cannot be at it), but `NewBranch` would
  make a branch at a commit whose parent lives in the fork. Findings.
- How often the race bites: it needs a person to move the branch back within one round trip.
- Whether this repository's rules let the App make a `try/` branch: the try records it.
- Nothing here was run: the plan step writes no code.

## Open questions

None for the owner. The owner runs the try (held-back access: the App's key), after the pull request is approved.

## Findings

- **GitHub's commit lease has a gap until the ref step uses GraphQL `updateRefs`.** Proof above: REST `update-ref`'s
  `force` only checks fast-forward; `updateRefs`'s `beforeOid` is a compare-and-swap, atomic, and also says "must not
  exist" for a new branch (GitHub's public schema, `octokit/graphql-schema` 35101cb). A ticket for `@kalfa/github`
  to send one GraphQL operation (POST `/graphql`, which `@octokit/openapi-types` does not describe, so `route`'s check
  cannot hold it), then for `/github` to move the ref step onto it. Not fixed here.
- **A commit's failure type has no `HostUnreadable`.** `kalfa/codehost/src/internal/write.ts`, `Kinds.commit.failure`
  is `HostCommit.Failure`, while `Kinds.comment.failure` is `HostUnreadable`. So `/github` says `HostUnavailable` for
  an answer it cannot read before the ref step. A core ticket could add `HostUnreadable` to the commit's failures. Not
  fixed here.
- **`contents: write` likely does not open workflow files.** GitHub refuses an App's change to `.github/workflows/`
  without the `workflows` permission (recalled, not read this session; the try's step 8 records it). Then `push` on
  GitHub does not open every path, and decision 0104 says a grant records what the host really opens. A ticket could
  add `workflows: write` to `push`'s needs in `Permissions.ts`, or say in `gives` that it is narrower. Not fixed here.
- **A fork's commit may pass as a parent on GitHub.** See "What this cannot tell us". A ticket could check that a
  `NewBranch` parent is reachable from one of this repository's refs (for example with `compare`), if a caller ever
  names a parent it did not read from this repository.
- **The brief's lane and the edit rule.** `/github` cannot run `CommitEdit.check` or build git's errors without
  importing `@kalfa/git`, which `layer-rules.json:417-420` does not allow it. Planned as one config line; if the lead
  says no, the only other way is a core re-export, which is the other lane's.
