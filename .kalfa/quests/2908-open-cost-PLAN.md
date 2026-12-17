# 2908: `Repositories.open` runs fewer git processes

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2908, part of https://github.com/kamp-us/tea-fabrika/issues/2891.
`next/` only. Code: `next/packages/libfabrika/src/node/repositories/RepositoriesGit.ts`, `open` (lines 163-390).

**Doubt first (75% sure).** Fetching only when the clone lacks the advertised commit is how git, Go and the package
managers do it, and it never pins a wrong commit. But it changes one case nobody tests: a partial clone
(`git clone --filter=blob:none`). Today every open's fetch quietly fills such a clone with the branch's whole history.
After this change, an open of a partial clone that lacks the settings blob refuses with `ReadFailed`. My lean: ship
without special handling and ticket partial clones (see Open questions). The lead can say no and take the bigger
slice 4 instead.

## The answer in one block

`open` does less. Identity gets no read path of its own.

```ts
// Today, one open of a clone that already holds the advertised commit (L5's every open):
rev-parse --show-toplevel        rev-parse --git-common-dir    rev-parse --show-object-format
config remote.origin.url         ls-remote --get-url           ls-remote --symref   (+ sh, upload-pack)
fetch  (+ sh, upload-pack, rev-list)                            rev-parse --verify
ls-tree fabrika.toml             ls-tree .fabrika/fabrika.toml  ls-tree .fabrika/fabrika.toml  (again, in read)
cat-file blob
// 12 git commands, 17 processes. L5 fakes --get-url, so 11 commands and 16 processes reach the OS.

// After:
rev-parse --show-toplevel
rev-parse --show-object-format --path-format=absolute --git-common-dir
config remote.origin.url         ls-remote --get-url           ls-remote --symref   (+ sh, upload-pack)
rev-parse --verify <advertised>^{commit}       // present: no fetch
ls-tree -z <commit> -- fabrika.toml .fabrika.jsonc .fabrika/fabrika.toml
cat-file blob <id from that ls-tree>
// 8 git commands, 10 processes (L5: 7 and 9). A clone that lacks the commit adds fetch (+3) and a second verify.
```

`ls-remote --symref` still runs on every open, so every open still reads the remote's current default branch and
its commit. Only the object download is skipped, and only when the clone already holds that exact commit.

## Before numbers (measured on this branch, before any change)

Box: 4 cores, git 2.43.0, Node 26.13.0, at `70e9290` (main).

```sh
cd next/packages/libfabrika
time FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run \
  src/node/repositories/RepositoriesGit.identity.integration.test.ts --reporter=verbose
```

| Leg            | Runs | This box               | CI (run https://github.com/kamp-us/tea-fabrika/actions/runs/46429736307) |
| -------------- | ---- | ---------------------- | ------------------------------------------------------------------------ |
| L5, memory git | 300  | 44.5 s                 | 45 s                                                                     |
| L5, real git   | 300  | 203.4 s                | 405 s                                                                    |
| File wall time |      | 250 s (`real 4m18.8s`) |                                                                          |

Processes per open, counted with `strace` on the real leg:

```sh
cd next/packages/libfabrika
FABRIKA_TEST_DEPTH=full strace -f -qq -e trace=execve -e signal=none -s 80 -o l5.strace \
  pnpm exec vitest run src/node/repositories/RepositoriesGit.identity.integration.test.ts -t "real git"
grep 'execve(' l5.strace | grep -v ENOENT | grep -o '"protocol.ext.allow=never", "[a-z-]*"' | sort | uniq -c
grep 'execve(' l5.strace | grep -v ENOENT | grep -o 'execve("[^"]*"' | sort | uniq -c
```

Under `strace` the leg slows and hits its 585 s timeout after 1615 opens, which is enough to count. Per open:
`rev-parse` 4 (three in open, one verify), `config` 1, `ls-remote` 1 (the faked `--get-url` never starts),
`fetch` 1, `ls-tree` 3, `cat-file` 1. Children: 2 `sh` and 2 `git-upload-pack` (one each for `--symref` and
`fetch`) and 1 `rev-list` (fetch's connectivity check). Total 16 processes per open, matching the 11 the test
support comment counts plus 5 children. A 585 s timeout under `strace` also shows the leg's budget is
`300 × 195 commands × 10 ms`; CI's 405 s is 69% of it.

Estimate (not measured): 16 to 9 processes per L5 open, about 44% fewer. Opens are about 90% of the leg, so I expect
the real leg near 120 s here and near 230 s on CI. The builder measures the after numbers with the same commands and
puts both tables in the PR body.

## How others do it

- **Git itself skips the transfer when it already has the objects.** `builtin/fetch.c`, `check_exist_and_connected`:
  "We would want to bypass the object transfer altogether if everything we are going to fetch already exists and is
  connected locally." It still talks to the remote first to learn the tips. We already learn the tip with
  `ls-remote --symref`, so we can make the same check without starting fetch at all. Read at git master,
  https://github.com/git/git/blob/master/builtin/fetch.c.
- **Go's module fetcher stats locally before any network.** `src/cmd/go/internal/modfetch/codehost/git.go`:
  "Either way, try a local stat before falling back to network I/O." It runs `statLocal` on the hash and fetches
  only on a miss. Read at Go master, https://github.com/golang/go/blob/master/src/cmd/go/internal/modfetch/codehost/git.go.
- Cargo and Nix do the same for a locked revision (check the object, fetch on a miss). Named from memory, not re-read
  this session.
- **Batching reads into one process** is git's own answer too: `ls-tree` takes many paths in one run, and
  `rev-parse` prints one line per option. Both are plain CLI features of git 2.43.0, no new tool.

Effect needs no new API. Everything stays on `ChildProcessSpawner` and `FileSystem` as today (Effect from the
lockfile, already used by this file).

## Why not a separate identity read

Only `OpenRepository.prepare` calls `open` in product code (`next/packages/libfabrika/src/node/repositories/OpenRepository.ts:136`,
and `next/apps/fabrika/dev.ts` through it), and it needs the whole snapshot: key, branch, commit and settings text.
No product caller wants the key alone. A `Repositories.identify` would exist only for L5, and L5 would then test a
path product never takes: the key that `open` returns would go unchecked. That is a law checking less. So identity
stays inside `open`, and `open` gets cheaper for every caller, product included. Call: 85% sure.

The test-side option (four opens at once) stays turned down, as the lead ruled on 2891.

## The shape

### 1. Fetch only when the clone lacks the advertised commit

Sketch:

```ts
// After ls-remote --symref has given branch, ref and advertisedCommit.
const verify = isolated(["rev-parse", "--verify", `${advertisedCommit}^{commit}`]);

// A failed verify (any non-zero exit) means "not held here": fetch, then verify again.
// A verify that exits 0 with bad output still refuses at once, as today.
const first = yield * Effect.option(verify);
const fetched = Option.isNone(first);

const output = Option.isSome(first)
  ? first.value
  : yield *
    isolated([
      "fetch",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      "--",
      remote,
      ref,
    ]).pipe(
      Effect.mapError((cause) => failure("fetch", cause, true)),
      Effect.andThen(verify),
    );

const commit =
  yield *
  decode(output).pipe(
    Effect.map(Str.replace(/\n$/, "")),
    Effect.flatMap(Schema.decodeUnknownEffect(ObjectId)),
    Effect.mapError((cause) => failure("commit", cause, true)),
  );

yield * Effect.annotateCurrentSpan({ fetched });
```

- The verify, the fetch and the error tags are today's. Only the order changes: verify first, fetch on a miss.
- `fetched` goes on the `repositories.open` span. Record wide: it says why one open was slow, and it costs nothing.
- The doc comment on `layer` changes from "It fetches the origin's default branch" to "It fetches the origin's
  default branch when the clone does not hold the advertised commit". The service contract in
  `next/packages/libfabrika/src/repositories/Repositories.ts:168-175` already says only "pinned to the commit the
  origin advertises", which still holds, so it stays.

### 2. One `ls-tree` for the three settings paths, and no second lookup before `cat-file`

```ts
type Entry = { readonly mode: Mode; readonly type: "blob" | "tree" | "commit"; readonly id: ObjectId };

// One process. Refuses (ReadFailed, "tree") on: a record without its trailing NUL, a bad field,
// a path that was not asked, or the same path twice. A path not listed is absent.
const entries: (files: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, Entry>, RepositoriesError>;

// Sources keeps its single-path lookup, now a special case.
const entry = (file: string) => entries([file]).pipe(Effect.map((found) => found.get(file) ?? null));

// In open, the settings file is the last argument (the stubs in three laws read args.at(-1)).
const listed = yield* entries(["fabrika.toml", ".fabrika.jsonc", ".fabrika/fabrika.toml"]);
```

The three refusals keep today's order and messages: root `fabrika.toml` first, then `.fabrika.jsonc` with no
`.fabrika/fabrika.toml`, then a settings path that is not a regular file. Then one `cat-file blob <id>` with the
id that `ls-tree` already gave. `read` (used later by callers and by `Sources`) keeps `entry` plus `cat-file`.

Today `.fabrika.jsonc` is read only when the settings file is absent. Asking for it always costs nothing extra (one
process either way), and it changes no answer: the jsonc rule fires only when `.fabrika/fabrika.toml` is absent.

### 3. One `rev-parse` for object format and common directory

```ts
// "sha1\n/abs/path/.git\n": the first line is the format, which never holds a newline;
// the rest, minus git's one trailing newline, is the path, which may.
const located =
  yield *
  text(root, ["rev-parse", "--show-object-format", "--path-format=absolute", "--git-common-dir"]);
```

Split at the first `\n`. A missing path line refuses as `location` (`DefaultUnknown`), as a failed
`--git-common-dir` does today. `--show-toplevel` stays its own command: it runs in `selected`, not `root`, and two
paths in one output could not be told apart. Checked on git 2.43.0: the command prints `sha1` then the absolute
common directory.

### 4. Not taken

- **Share one temp bare repo across one open's isolated commands.** It saves file-system calls, not processes; a git
  start costs far more. Not worth the scope change for `read`.
- **Run independent commands at once inside one open.** More CI load, and which failure wins would depend on timing.
- **Drop `rev-parse --verify` and let `ls-tree <id>^{commit}` prove the commit.** It would remove two L2 fault classes
  (verify exit 1, verify bad output), so L2 would check less.
- **Detect a partial clone and always fetch for it** (fold `extensions.partialclone` into the `config` read, with
  `--get-regexp -z`). Keeps today's behavior for partial clones at no process cost, but reworks the origin read and
  every stub. Ticketed, not in this PR, unless the lead picks it (Open questions).

## One value traced

L5, run 1, cell 0: `key(f.repo, "https://fixture:abc0@example.invalid/repo.git")`.

1. `rev-parse --show-toplevel` in `f.repo` gives `<root>/selected`; `realPath` keeps it.
2. `rev-parse --show-object-format --path-format=absolute --git-common-dir` in root gives `sha1\n<root>/selected/.git\n`.
   Format `sha1`; common `<root>/selected/.git`.
3. `config --get remote.origin.url` gives `<root>/origin.git`; it is absolute, so `remote` is that path.
4. `ls-remote --get-url` is faked by L5: `https://fixture:abc0@example.invalid/repo.git`. The identity strips the
   credential: `https://example.invalid/repo.git`. `key = sha256(["<root>/selected/.git", "https://example.invalid/repo.git"])`,
   the same as the initial open. This is the only value L5 reads, and none of steps 5-8 can change it.
5. `ls-remote --symref` gives `ref: refs/heads/release\tHEAD` and `<C>\tHEAD`. Branch `release`, advertised `<C>`.
6. `rev-parse --verify <C>^{commit}` in a temp bare repo over `selected/.git/objects` exits 0 with `<C>`: held. No
   fetch. `fetched: false` on the span.
7. `ls-tree -z <C> -- fabrika.toml .fabrika.jsonc .fabrika/fabrika.toml` gives one record,
   `100644 blob <B>\t.fabrika/fabrika.toml\0`. No legacy file; the settings file is a regular blob.
8. `cat-file blob <B>` gives `fabrika-version = "0.0.0"\n`. Snapshot built as today.

Seven processes started by open, nine with `ls-remote`'s children, against sixteen today.

## Laws

Highest T878 law on main is L13 (`next/packages/libfabrika/src/repositories/Repositories.types.test.ts`), so the new
law is L14. Its file is new so each file stays under about 60 s on a CI leg, as the test-support comment asks.

| Law                                                                                                                                                                  | Kind                                                                                                         | Inputs                                                                                                                                                                                                                                                                                                                                                                   | Plant (turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **L5 (unchanged)**: identity separates clones and destinations, keeps aliases and credential changes                                                                 | test, `RepositoriesGit.identity.integration.test.ts`                                                         | as today: `runsFor({ fast: 30, full: 300 })`, seed 119120, both git layers                                                                                                                                                                                                                                                                                               | Today's. Its four `expect`s and run count do not change. Only the `identityGitCommands` count changes, from 11 to 7 commands per open, to stay true.                                                                                                                                                                                                                                                                                            |
| **L14 (new)**: an open pins the commit the origin advertises now; it fetches exactly when the clone lacks that commit; and it runs exactly the expected git commands | test, `RepositoriesGit.fetch.integration.test.ts`, on `GitLaws.gits` (memory at every depth, real at `full`) | generated: a tape of 1 to 4 moves from (a) to (e), `runsFor({ fast: 20, full: 200 })`, seed 119120. Each open goes through a spawner that records each command's git verb and passes it to the real one, like L5's. Before each open, the law asks the clone `cat-file -e <origin's tip>` through the fixture's `git`, not the recorder, to know whether a fetch is due. | (b) Always skip fetch: the verify fails, open refuses, red. (a), (c), (d) Always fetch: a `fetch` appears in the list, red. (b), (d) Pin the clone's own branch tip instead of the advertised one: the commit differs from `git rev-parse` of the origin's branch, red. (a) Look up the settings file twice, or one `ls-tree` per path: the list holds extra `ls-tree`s, red. (e) Run `cat-file` for an absent document: extra `cat-file`, red. |
| **L2 (changed)**: every requested git failure refuses                                                                                                                | test, `RepositoriesGit.integration.test.ts:114`                                                              | today's 17 fault classes plus (f), (g); `runs` as today                                                                                                                                                                                                                                                                                                                  | Each class still refuses with `RepositoriesError` and still needs `hits > 0`. (h) The `fetch` fault now also answers the first `rev-parse --verify` with exit 128, so the fetch runs and its fault is reached (without this, `hits` stays 0 and the law is red). (f) Accept a duplicate record: green open, red. (g) Read a lone `sha1` as format and empty path: red.                                                                          |
| **L1/L2/L10 injected (changed stub)**: injected reader prefixes pin objects, refuse failed reads and release handles                                                 | test, `RepositoriesGit.integration.test.ts:431`                                                              | as today, seed 119120, `runsFor({ fast: 20, full: 200 })`                                                                                                                                                                                                                                                                                                                | Stub only: answer the joined `rev-parse` with both lines (check `--show-object-format` before `--git-common-dir`); for the `"fetch"` fault, answer the open's first `--verify` with exit 128 (h). Every fault class and check stays.                                                                                                                                                                                                            |
| **L8 composed (changed stub)**                                                                                                                                       | test, `OpenRepository.composed.integration.test.ts:363-392`                                                  | as today, seed 119120, `runsFor({ fast: 20, full: 200 })`                                                                                                                                                                                                                                                                                                                | Stub only: same two changes. Keep `args.at(-1) === document` working by the argument order in shape 2. The `fetch` failure class (`source === 2`, `move % 3 === 0`) answers the first `--verify` with exit 128 so fetch runs.                                                                                                                                                                                                                   |
| **0535 memory contract (changed)**: memory git answers what real git answers                                                                                         | test, `Git.integration.test.ts`                                                                              | the tape gains two ops: `ls-tree -z HEAD -- <three paths from files, some absent>` and `rev-parse --show-object-format --path-format=absolute --git-common-dir`. `op` max goes from 20 to 22; the write ops move up by two so they keep their share.                                                                                                                     | Memory `ls-tree` lists paths in argument order instead of tree order: transcripts differ from real git, red. Memory drops an absent path's silence and prints an empty line: red.                                                                                                                                                                                                                                                               |
| **L10 (unchanged)**: release every child and temp dir                                                                                                                | test, `RepositoriesGit.integration.test.ts:329`                                                              | as today                                                                                                                                                                                                                                                                                                                                                                 | Today's. It still runs on the fixture, where no fetch happens; the interruption case lands on whichever command runs first, as today.                                                                                                                                                                                                                                                                                                           |

Lint, type or test: every law above is a test. Whether a fetch runs depends on what is in an object store at run
time, so no lint rule or type can see it. The command list in L14 is a behavior, not code shape.

Why L14 is an integration file: it starts real git at depth `full` through `GitLaws.gits`, as L5 does. Its memory
half runs at every depth, so the rule is proved on the stand-in on every pull request.

## Generators

- (a) The clone holds the advertised commit and the commit has `.fabrika/fabrika.toml`: the fixture as built.
- (b) The clone lacks the advertised commit: a second clone of the origin commits a new settings text and pushes.
  Then a second open of the same clone holds it, so it reaches (a) again.
- (c) The origin moved by the clone's own push: commit and push from `f.repo`. Held, no fetch, new commit pinned.
- (d) The origin forced back to an older commit the clone holds (`push --force` of `f.commit`). Held, no fetch, the
  older commit pinned even though the clone's own branch is ahead.
- (e) The advertised commit has no settings file (`git rm`, commit, push from the second clone): `text` is null,
  no `cat-file`.
- (f) L2 fault: the joined `ls-tree` answers two records for `.fabrika/fabrika.toml`. It passes the NUL and field
  checks and reaches the duplicate check.
- (g) L2 fault: the joined `rev-parse` answers `sha1\n` with no path. It passes the format decode and reaches the
  path check.
- (h) L1/L2/L8 stubs: the first verify exits 128, so the fetch runs, then the fetch fails. It reaches the fetch
  refusal, which (a)-shaped stubs would now skip.

Each guard is reached by a class that passes every earlier check: (f) for the duplicate check, (g) for the path-line
check, (h) for the fetch refusal, (b) for "verify again after fetch".

## Files

| File                                                                                          | Change                                                                    | Product lines expected |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.ts`                           | shapes 1-3, doc comment, span attribute                                   | about 45 changed       |
| `next/packages/libfabrika/src/node/repositories/internal/gitMemory.ts`                        | `ls-tree` takes several paths, lists them in tree order                   | about 15               |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.fetch.integration.test.ts`    | new, L14                                                                  | 0 (about 120 test)     |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.integration.test.ts`          | L2 faults (f), (g), (h); injected stub; command counts                    | 0 (about 30 test)      |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.identity.integration.test.ts` | `identityGitCommands`: 11 to 7 per open                                   | 0 (1 test)             |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.test-support.ts`              | comment: a complete open runs eight, L5 seven, plus two when a fetch runs | 0 (3 comment)          |
| `next/packages/libfabrika/src/node/repositories/OpenRepository.composed.integration.test.ts`  | stub: joined `rev-parse`, verify miss for the fetch class                 | 0 (about 10 test)      |
| `next/packages/libfabrika/src/node/repositories/Git.integration.test.ts`                      | two new ops in the memory contract                                        | 0 (about 15 test)      |

About 60 product lines. None of these files is in the other lanes (2927 supervisor, 2928 `Runner.ts`, 2907 tasks
ledger); no open pull request touches `node/repositories/` today (checked against every open PR's file list).

The `*GitCommands` counts set each law's timeout at 10 ms per command. They drop with the truth (L5's budget goes
from 585 s to 381 s at 300 runs). With the estimate above, CI's L5 lands near 60% of the new budget, a little under
today's 69%. If the after number on CI is above 75% of the new budget, the builder says so in the PR body rather than
padding the constant.

## Size

1. **Fetch only on a miss.** Shape 1, L14 with (a)-(e), L2 (h), both stub changes for (h), span attribute, doc
   comment. Lands whole: the stubs and L2 go red without it. About 1.5 agent hours.
2. **One `ls-tree` for the settings paths.** Shape 2, `gitMemory` multi-path `ls-tree`, 0535 `ls-tree` op, L2 (f).
   L14's command list tightens from three `ls-tree`s to one in this slice. About 1 agent hour.
3. **One `rev-parse` for format and common directory.** Shape 3, both stubs, 0535 `rev-parse` op, L2 (g), L14's
   list tightens again. About 30 agent minutes.
4. **Counts and numbers.** Command counts in the four test files, then the after measurement with the two commands
   above, both tables into the PR body.

Checks: `pnpm format`, `pnpm lint`, then the five test files by path with `FABRIKA_TEST_DEPTH=full` (memory and real
legs), then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`.

No new domain words. `fetched` is a span attribute, not a word a caller of `Repositories` sees.

## Findings

- **Today's fetch downloads the whole branch history when the clone lacks the commit.** The temp bare repo has no
  refs, so fetch has nothing to offer as "I already have this", and the server sends everything reachable. Proof,
  run in a scratch folder on git 2.43.0: in a `--filter=blob:none` clone, a blob from `HEAD~1` was missing; after
  one fetch run the way `open` runs it (temp bare repo, `GIT_OBJECT_DIRECTORY` set to the clone's objects), that old
  blob was present. Slice 1 makes this rarer (only on a miss) but does not fix it. A fix would pass the clone's tips
  as negotiation tips. Worth a ticket; not this PR.
- **L5's real leg sits at 69% of its timeout on CI.** 405 s of a 585 s budget (`300 × 195 × 10 ms`). Under
  `strace` it timed out exactly at 585 s. This PR lowers both; noted so nobody reads the budget drop as new risk.

## What this plan cannot tell us

- The after numbers are an estimate from process counts. Per-process cost is not equal (fetch is the heaviest at
  four processes), so the real saving may be larger than 44%, but I have not run it.
- I did not test a shallow clone. Reasoning only: a shallow clone holds its tip's trees and blobs, so a held commit
  reads fine; a missing one fetches as today.

## Open questions

1. Partial clones: ship fetch-on-miss now, ticket partial-clone detection? Lean yes, 75%.
2. New law number L14 under T878, new file `RepositoriesGit.fetch.integration.test.ts`: ok? Lean yes, 85%.
