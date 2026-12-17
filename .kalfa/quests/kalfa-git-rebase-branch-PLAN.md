Approved by the lead agent, builds ticket 1936 slice 2, git replay behind rebase on 2.44 and newer; body 99ab600979e0
Plancheck-Version: 3

# Plan: @kalfa/git, `git replay` behind `rebase` on git 2.44 or newer (ticket 1936, slice 2)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1936, a GitHub issue. Slice 1 landed as
https://github.com/kamp-us/tea-fabrika/pull/2315 (`rebase` written once in `make`, on the per-commit tree merge). This is
the last slice, so its pull request says `Closes #1936` and carries no `fabrika close ticket` line. It builds the slice 2
part of the signed plan `.kalfa/quests/kalfa-git-rebase-PLAN.md`, with three changes that git's newer source forces (see
"What changed since the signed design"). One pull request.

```ts
// The whole idea, a sketch. The call is the same; only how /process answers it changes.
const made = yield * repo.rebase({ upstream: main, commit: branchTip, onto: main });
// /process on git 2.44 or newer: one `git replay` makes every new commit at once. Its commits are answered only when
// each one's bytes are exactly what the merge path would write. Any other outcome: the merge path runs, as today.
// Same ids on both adapters, same laws. The span gains `kalfa.git.replayed`: true when replay's commits were answered.
```

## Doubts, read first

- **`git replay` needs a ref, so `/process` makes a short-lived one, 70% (signed at slice 1's approval).**
  `--advance <ref>` needs a ref for the new base, and our call takes commit ids. So `/process` writes
  `refs/kalfa/rebase/<16 random hex digits>` at `onto`, runs replay, and deletes the ref, in a scope that deletes it on
  failure and interruption too. A process killed in between leaves that ref behind, pointing at `onto`. No sweep in this
  slice: see Findings. What would settle it: the owner's word, or the proof run's timings.
- **CI's git is 2.44 or newer, 85%, not checked.** GitHub's Ubuntu runner images install git from git's own package
  source, not Ubuntu's 2.43. Not fetched. I15 fails loudly when the git it opens is older than 2.44, so a wrong guess
  shows on the first proof run, not as a law that passes by reaching nothing.
- **A new glossary word, Scratch ref, 75%.** It names a thing a caller can see: `readRefs("refs/")` may list one while a
  rebase runs, and one may be left by a killed process. If the review reads it as adapter detail, it moves to the README.

## What changed since the signed design

The signed slice 2 design read git's `builtin/replay.c` from v2.44.0 to v2.52.0. This plan read it again at v2.53.0,
v2.54.0, v2.55.0 and v2.56.1, and git's new `replay.c` library file at v2.54.0 and v2.56.1, as plain files from the git
project. Three things changed:

1. **git 2.53 moves refs itself by default.** It added `--ref-action=(update|print)` and a config key
   `replay.refAction`, and the default is `update`: replay moves the ref in one transaction and prints nothing. The
   signed design read one `update` line from stdout, so on 2.53 and newer it would always fall back, and replay would
   move the scratch ref. Fix: the replay command carries `-c replay.refAction=print`. A `-c` beats the repository's own
   config, and git 2.44 to 2.52 ignore a key they do not know, so one command line serves every version. `--ref-action`
   is not used: 2.44 to 2.52 would refuse it.
2. **git 2.54 drops a commit that becomes empty, with no flag to keep it.** The library's `pick_regular_commit` takes
   `replay_empty_commit_action`, and the command never sets it, so it is `DROP`. 2.44 to 2.53 keep it. A commit that
   starts empty is kept by every version. The signed design's count check already turns a dropped commit into the merge
   path. This plan keeps the check, gives it its own class and plant, and fixes the README's "as `git replay` does",
   which is wrong for 2.54 and newer.
3. **The scratch ref is deleted with no expected value, 80%.** The signed design deleted it only if it still pointed at
   `onto`. The name is random and ours, so no other writer owns it. A compare would only leave the ref behind on a git
   that moved it anyway (point 1, if the pin were ever lost).

git 2.54 to 2.56 also added `--revert`, `--ref` and `--linearize`. None is used. `--ref` could replace the scratch ref,
but only on the newest git, and two ways to run replay is two sets of laws for one answer.

## How others do it

- **git replay** (2.44, experimental, "THE BEHAVIOR MAY CHANGE" in its manual at v2.56.1) picks each commit with
  merge-ort in memory, with no index and no working copy, and works in a bare repository. In `--advance` mode it prints
  one line, `update <ref> <new> <old>`, only on a clean replay, and exits 0. A conflict exits 1. A `die` exits 128. It
  stops on a merge commit and on a root. It copies extra headers but `gpgsig`, and skips a message's leading blank lines
  (`find_commit_subject`). Read in `builtin/replay.c` and `replay.c` at the tags above.
- **git rebase** in a working copy: slice 1's plan and the README hold the study. Its merge backend does the same picks.
- **libgit2 and JGit** rebase one commit at a time, as the merge path does. From memory, not fetched.
- **Effect**: `make` already lets an adapter answer one part of a call: `Raw.fetch` answers a `Fetched` that `make`
  then stows. `Raw.rebase` takes that shape: the adapter may answer, and `make` keeps the merge path and the committer
  rule.
- **Elm and Erlang/OTP** have nothing to say: no state lives between calls.

## The shape

```ts
// kalfa/git/src/Repository.ts, a sketch. Raw gains its own rebase: the new commits when the adapter can make them at
// once, exactly as the merge path would write them, or none, and make then merges commit by commit.
export type Raw = Omit<Repository["Service"], "writeCommit" | "rangePatchId" | "readText" | "rebase" | "fetch"> & {
  readonly writeCommit: /* as now */;
  readonly remoteUrl: /* as now */;
  readonly fetch: /* as now */;
  readonly rebase: (rebase: {
    readonly onto: CommitId;
    // The own commits, oldest first, each with its one parent: make has checked there is no merge commit and no root.
    readonly commits: NonEmptyReadonlyArray<{ readonly commit: Commit.Commit; readonly parent: CommitId }>;
    readonly committer: Commit.Signature; // with its time, read once by make
  }) => Effect.Effect<Option.Option<NonEmptyReadonlyArray<Commit.Commit>>, Fails>;
};
```

**In `make`'s `rebase`**, after the refusal loop and before the merges, inside the same time limit:

1. No own commits: answer `[]`, call nothing more (as now). The input type is non-empty, so `raw.rebase` cannot be
   asked with none.
2. `raw.rebase({ onto, commits: line, committer })`. Some: that is the answer, with no `mergeTrees` and no
   `writeCommit`. None: the merge path runs, as now.
3. The span gains `kalfa.git.replayed`: true when the answer came from step 2, false otherwise, and false on a
   conflict or a refusal. It is set on every call, so a reader never guesses from a missing key.

**`/memory`'s `rebase`** answers `Option.none()`, always.

**`/process`'s `rebase`**, in `calls`, after `mergeTrees`. Each step runs only when the one before it passed; "none"
means the call answers `Option.none()` and the merge path runs.

1. **The version gate.** git older than 2.44: none, with no command run.
2. **The scratch ref.** `<r>` is 16 hex digits from Effect's `Random`. In a scope:
   `update-ref --no-deref refs/kalfa/rebase/<r> <onto> <zeros>` creates it. Any code but 0 is none, and nothing was
   made, so nothing is released. Else the release is `update-ref --no-deref -d refs/kalfa/rebase/<r>`, run on success,
   failure and interruption, bounded by `limits.kill` and ignored when it fails, as the fetch folder's removal is.
3. **Replay.** `-c i18n.commitEncoding=UTF-8 -c i18n.logOutputEncoding=UTF-8 -c replay.refAction=print replay
   --advance refs/kalfa/rebase/<r> ^<oldest's parent> <commit>`, beside every landed pin, with
   `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` and `GIT_COMMITTER_DATE=@<seconds> +0000` from `committer` in that one
   command's environment. Any code but 0 is none.
4. **The line.** stdout must be exactly `update refs/kalfa/rebase/<r> <new> <onto>\n`: our ref, `onto` as the old
   value, one 40-digit id, single spaces, one line. Else none.
5. **The count.** `rev-list --reverse --topo-order --max-count=<n + 1> <new> --not <onto>`, `n` the own commits. Any
   code but 0, or not exactly `n` ids, is none. This is where git 2.54's dropped empty commit lands.
6. **The sizes.** `cat-file --batch-check` of those ids: one past `limits.bytes`, or not a commit, is none. So an
   object is never read whole past the limit.
7. **The bytes.** `cat-file --batch` of those ids, each body kept as raw bytes. Commit `i` must equal, byte for byte,
   `bytes({ tree: its own tree as read, parents: [new commit i - 1, or onto], author: own commit i's author, committer,
   message: own commit i's message })`, what `writeCommit` writes. All equal: answer the read commits. Any byte
   different: none.

A failure to start git or to read its pipes is `GitUnavailable`, as in every call; only an exit code or printed text
turns into none (80%, as the signed design: "any failed command falls back").

**Pinned on the replay command**, beside the landed pins:

| Command                              | Could change what it does                                                                                                | Pinned on the call                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `replay`                             | the merge keys (read from config by 2.44 to 2.46, ignored by 2.47 and newer)                                             | the landed `-c` pins and `GIT_ATTR_SOURCE`                                      |
| `replay`                             | `replay.refAction` (2.53 and newer), whose default moves the ref and prints nothing                                      | new: `-c replay.refAction=print`                                                |
| `replay`                             | `i18n.commitEncoding` (adds an `encoding` header), `i18n.logOutputEncoding` (re-encodes the message)                     | new: both set to UTF-8                                                          |
| `replay`                             | the committer: `user.*` config, the host name, `GIT_COMMITTER_*`                                                         | the three variables, on that command only                                       |
| `replay`                             | extra headers, leading blank lines, a committer name git's ident rewrites, a commit that becomes empty on 2.54 and newer | not pinnable: the count and the byte check see each, and the merge path answers |
| `update-ref`, `rev-list`, `cat-file` | none that changes what they print here                                                                                   | the landed pins                                                                 |

**Where the code goes in `ProcessRepository.ts`**, named by hunk for the two open pull requests:

1. Beside `MERGE_NEEDS` and `canMerge`: `REPLAY_NEEDS = "2.44"`, `canReplay`, `REPLAY_PINS` and the ref prefix
   `REBASE_REFS = "refs/kalfa/rebase/"`.
2. In `calls`: the new `rebase` after `mergeTrees`, and `calls` takes one more argument, `runWith(extra)`, a runner on
   the repository with extra variables.
3. In `layer`: the one line that builds `calls` passes `(extra) => runIn(options.path, extra)`. `runIn` itself does not
   change.
4. The module's header comment and `layer`'s doc comment name replay and its 2.44 gate.

https://github.com/kamp-us/tea-fabrika/pull/2391 changes `child`, the transfer runner, `TRANSFER_PINS`, `calls.fetch`
and the header comment: hunk 4 meets it. https://github.com/kamp-us/tea-fabrika/pull/2393 changes `folder`, adds `sweep`
above `OPEN_NEEDS`, changes `open` and `layer`'s doc comment, and the line before `runIn`: hunks 3 and 4 meet it. Each
is a small text conflict, and whichever lands second rebases. Neither changes what this plan's code does.
https://github.com/kamp-us/tea-fabrika/pull/2390 has landed.

**`internal/parse.ts`** gains two readers: `update(output, ref)`, the one replay line as `{ new, old }` or no answer,
never a throw; and `batch(output)`, which reads `cat-file --batch` as `commits` does and also keeps each object's body
bytes. `commits` becomes `batch` mapped to its commits, so one reader holds the framing.

## One value traced: Delivery lands a change request by rebase, on git 2.52

The store: `M0`, then main moved to `M1`. The branch: `B1` and `B2` on `M0`. The committer: the bot, the clock at second
1700000000.

1. `repo.rebase({ upstream: M1, commit: B2, onto: M1 })`. `make` walks as now: `cat-file --batch-check`, `rev-parse
   --is-shallow-repository`, `rev-list`, `cat-file --batch-check`, `cat-file --batch`. Own commits `[B1, B2]`, no
   merge, no root, both pass the NUL and size checks.
2. `raw.rebase({ onto: M1, commits: [{ B1, parent: M0 }, { B2, parent: B1 }], committer })`. 2.52 is past the gate.
   `update-ref --no-deref refs/kalfa/rebase/9f3c... M1 0000...` exits 0.
3. `replay --advance refs/kalfa/rebase/9f3c... ^M0 B2`, with the pins and `GIT_COMMITTER_DATE=@1700000000 +0000`,
   prints `update refs/kalfa/rebase/9f3c... N2 M1` and exits 0.
4. `rev-list --reverse --topo-order --max-count=3 N2 --not M1` prints `N1 N2`. `cat-file --batch-check` says two
   commits within the limit. `cat-file --batch` gives both bodies, and each equals what `writeCommit` writes.
5. The scope ends: `update-ref --no-deref -d refs/kalfa/rebase/9f3c...`. Answer `[N1, N2]`, `kalfa.git.replayed` =
   true. 11 commands for any number of commits; the merge path takes 5 plus 4 per commit.
6. On git 2.56, if `B2` only repeats a change `M1` holds: replay drops it and prints `update ... N1 M1`. `rev-list`
   prints one id where two were wanted: none. The ref is deleted, and the merge path writes `N1` and `N2'`, `N2'` with
   `N1`'s tree, as `/memory` does. `kalfa.git.replayed` = false.
7. With the committer name `"Bot "`: git's ident writes `Bot`, the bytes differ, none, and the merge path writes the
   commits with `"Bot "`, as `/memory` does.

## What fact is lost if not recorded now

- **Which git version does what in replay.** 2.53's ref default, 2.54's dropped empty commits, the merge keys read only
  to 2.46. Learned from git's source in this plan; the README and the pins hold it. Lost if not written: the next
  reader trusts the 2.44 manual.
- **Why replay's answer is checked byte for byte.** The README says it.
- **The difference list the ticket asks for, on the ticket.** It has no comment yet: see Validation.
- Nothing else: a rebase's commits can be made again from the store, and `kalfa.git.replayed` is a span attribute, not
  stored data.

## Generators

The stand-in laws draw a script of what each command answers, in `kalfa/git/src/ProcessRepository.test.ts`, beside
P24's. Each class passes every step before its own, so it reaches the check it is named for. In call order:

- (a) versions: 2.40 and 2.43 (merge path only, no replay command), 2.44, 2.52, 2.53 and a drawn later one (replay first).
- (b) a refused scratch ref create: exit 1 and exit 128.
- (c) replay's exit: 1 (a conflict), 128, and a drawn other code.
- (d) replay's line: none; two lines; another ref's name; an old id that is not `onto`; a short id; a tab for a space; no
  final line end; a clean line.
- (e) the count: one id fewer (git 2.54's dropped empty commit), one more, and `rev-list` exiting 128.
- (f) the sizes: a replayed commit of exactly `limits.bytes` bytes and one byte more; an id that is a tree.
- (g) the bytes: equal; a committer name trimmed; an extra header; a message missing its leading blank line; a parent
  that is not the one before; an `encoding` header.
- (h) interruption: the call's time limit ends it while replay runs, and while `cat-file --batch` runs.

On a stand-in `Raw`, for `make` alone, in `kalfa/git/src/RebaseAnswer.test.ts`:

- (i) refusals before the adapter's rebase: a merge commit, a root, a NUL in a message, a commit past `limits.bytes`,
  no own commits.
- (j) the adapter's answers: some, none, and a failure.

For the parsers, in `kalfa/git/src/internal/parse.test.ts`:

- (k) batch bodies: a body ending in a line end, one holding a blank line, one of zero message bytes, two objects back to
  back.

On real git only:

- (m) committers: a clean one; a name with a space at the start, one with a space at the end, a name ending in a dot,
  an empty name.
- (n) a repository's own inputs: `replay.refAction=update`, `i18n.commitEncoding=ISO-8859-1`, and slice 1's I13 inputs.
- (p) both paths against `git rebase`: I14's cases with git as it is and with a `git` on `PATH` that prints version
  2.40.1, which turns `/process` onto the merge path.

## Laws

Laws use `it.effect.prop` from `@effect/vitest` 4.1.3 with Effect's own `Arbitrary`, as the landed laws do. S37 to S41
already run on both adapters; on `/process` in CI they now take the replay path, with no change to them but S41's.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Kind (lint, type or test?) | Generator                                                                            | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| P25, the adapter's own rebase on the stand-in: on 2.44 and newer the commands after the walk are exactly the create, `replay` with its three variables and three new pins, `rev-list`, `cat-file --batch-check`, `cat-file --batch` and the delete, and the answer is the read commits when every byte matches; every other class answers none and the merge path's P24 commands follow; the delete runs after every outcome but a refused create, interruption included; on 2.43 no `replay` and no `update-ref` runs. 100 runs | test                       | Effect Arbitrary: replayScriptArb                                                    | gate replay at 2.43, (a) red; release the ref after a refused create, (b) red; read exit 1 as an answer, (c) red; take the first of two lines, (d) red; skip the old-id check, (d) red; accept fewer ids, (e) red; drop `--max-count`, (e) red; read a commit past the limit, (f) red; trust replay's commits with no byte check, (g) red; compare parsed commits and not bytes, so an extra header passes, (g) red; release outside the scope, so an interrupt skips it, (h) red; drop `replay.refAction=print`: red | kalfa/git/src/ProcessRepository.test.ts             |
| P24, revised: the merge path's commands, drawn on git 2.40 to 2.43, and on 2.44 and newer after a replay that answers none                                                                                                                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: rebaseScriptArb                                                    | run the merge path before replay, (a) red                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | kalfa/git/src/ProcessRepository.test.ts             |
| R1, `make` and the adapter's answer: every refusal fails before `raw.rebase` is called; no own commits answers `[]` with no call; some is the answer with no `mergeTrees` and no `writeCommit`; none runs the merge path; a failure is the call's failure; `raw.rebase` gets the committer whose time the clock gave once. 100 runs                                                                                                                                                                                              | test                       | Effect Arbitrary: textureArb                                                         | call `raw.rebase` before the NUL check, (i) red; call it before the merge check, (i) red; merge after some, (j) red; treat a failure as none, (j) red; read the clock again for the adapter, (j) red                                                                                                                                                                                                                                                                                                                  | kalfa/git/src/RebaseAnswer.test.ts                  |
| S41, extended: every `git.rebase` span carries `kalfa.git.replayed`, false on `/memory`, on a conflict and on a refusal. memory 100 runs, process 6                                                                                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: textureArb                                                         | set it only when true: red; set it true on a refusal, (i) red                                                                                                                                                                                                                                                                                                                                                                                                                                                         | kalfa/git/src/Rebase.test-support.ts                |
| P26, the replay line reader: for any drawn ref and ids, the clean line reads back; every other line of (d) reads as no answer and never throws. 300 runs                                                                                                                                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: replayLineArb                                                      | split on any whitespace, (d) red; allow a missing line end, (d) red                                                                                                                                                                                                                                                                                                                                                                                                                                                   | kalfa/git/src/internal/parse.test.ts                |
| P27, the batch reader: for drawn commit bodies, `batch` gives each body byte for byte and the same commits `commits` gives. 300 runs                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: batchArb                                                           | keep the final line end in the body, (k) red; cut at the first blank line, (k) red                                                                                                                                                                                                                                                                                                                                                                                                                                    | kalfa/git/src/internal/parse.test.ts                |
| T9, the adapter call's types: `Raw.rebase` has exactly this plan's input and answer, its errors are `Fails`, it needs nothing; an empty `commits` does not compile; T8's `@ts-expect-error` on `raw.rebase` is removed                                                                                                                                                                                                                                                                                                           | type                       | type                                                                                 | make `commits` a plain array: red; add `Conflict` to its errors: red; answer an array, not an `Option`: red                                                                                                                                                                                                                                                                                                                                                                                                           | kalfa/git/src/Repository.types.test.ts              |
| I13, extended: with every input of (n) on the repository, the two rebases answer what a plain repository answers, on the replay path                                                                                                                                                                                                                                                                                                                                                                                             | test                       | scenario: slice 1's two rebases, run on git 2.44 or newer with replay's inputs added | drop `replay.refAction=print`, (n) red on git 2.53 and newer; drop the i18n pins, (n) red                                                                                                                                                                                                                                                                                                                                                                                                                             | kalfa/git/src/ProcessRepository.integration.test.ts |
| I14, extended: the landed comparison runs twice, once as git is and once with the version stand-in, and both equal `git rebase --force-rebase --empty=keep --reapply-cherry-picks`. 3 runs                                                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: textureArb                                                         | let the version stand-in reach replay, (p) red; accept fewer ids, (p) red on git 2.54 and newer at "a commit that becomes empty"                                                                                                                                                                                                                                                                                                                                                                                      | kalfa/git/src/ProcessRepository.integration.test.ts |
| I15, both paths on real git: for each committer of (m), S37's cases on `/process` answer `/memory`'s ids; `kalfa.git.replayed` is true for the clean committer's plain case and false for every other committer; `for-each-ref refs/kalfa/rebase/` is empty after every call; the law fails, naming the version, when the git it opens is older than 2.44. 6 runs                                                                                                                                                                | test                       | Effect Arbitrary: textureArb                                                         | trust replay's commits with no byte check, (m) red; skip the delete on success: red                                                                                                                                                                                                                                                                                                                                                                                                                                   | kalfa/git/src/ProcessRepository.integration.test.ts |

**Every check that guards data has its class and its plant,** in call order: the version gate (a), the refused
create (b), replay's exit (c), the one line with our ref and `onto` (d), the count and its bound (e), the sizes (f), the
bytes (g), the release in its scope (h); in `make`, the refusals before the adapter (i) and the answer used whole (j).

**The files that hold the guarding checks,** for the mutation gate: `kalfa/git/src/ProcessRepository.ts` (the replay
path), `kalfa/git/src/internal/parse.ts` (the two readers), and `kalfa/git/src/Repository.ts` (the one `Option` branch).

**Where each law runs.**

- P24 to P27, R1, T9 and S41 on `/memory` are plain files: on every pull request their change reaches, and on the laptop
  by path. T9 runs under `pnpm typecheck`.
- I1 (S37 to S41 on `/process`), I13, I14 and I15 run the real git binary in temp folders, so they are in
  `ProcessRepository.integration.test.ts`. A stand-in cannot do their job: they prove real git replays as P25's script
  says, across git versions the stand-in only names. The laptop refuses the file by name, and its git is 2.40.1, which
  never reaches replay. Pull requests and the merge queue run no `.integration.` law, so the lead starts a proof run
  after the build and before the review.
- No law is host-only: none needs launchd, Electron, a real signal or the owner's Mac.
- No secret flows through the call. The committer's name and email reach git in one command's environment, as slice
  1's I14 gives them to `git rebase`; neither is a span attribute, and S41 checks that.

**Each acceptance criterion and its laws.** Criteria 1 to 4, 7 and 8 landed with slice 1 and keep their laws.
Criterion 5 (replay on 2.44 or newer, the merge path on older git, one call, one set of laws): P24, P25, R1, I14's two
runs, I15, and S37 to S41 on both adapters. Criterion 6 (the comparison, each difference written down): I14's two runs,
the README, and the lead's ticket comment.

## Real-git time budget

The file was about 550 s on a slow runner before slice 1, and slice 1 budgeted up to 800 s. This slice adds I14's second
run (about 75 s) and I15 (about 60 s: five committers on three small cases), and the replay path makes I1's S37 to S41
cheaper on long lines. The lead's proof run is the measure; past 850 s, the tests step cuts runs before the review.

## Files

| File                                                | Owner | Product lines expected | Change                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/git/src/ProcessRepository.ts                  | build | 110                    | hunks 1 to 4 above: the gate, the pins, the scratch ref in a scope, replay with its variables, the line, the count, the sizes, the byte check; `calls` takes `runWith`                                                                                                                     |
| kalfa/git/src/internal/parse.ts                     | build | 35                     | `update` and `batch`; `commits` reads through `batch`                                                                                                                                                                                                                                      |
| kalfa/git/src/Repository.ts                         | build | 15                     | `Raw.rebase` and its doc line; `make` asks it before the merge path; `kalfa.git.replayed`                                                                                                                                                                                                  |
| kalfa/git/src/MemoryRepository.ts                   | build | 2                      | `rebase` answers none                                                                                                                                                                                                                                                                      |
| kalfa/git/README.md                                 | build | docs                   | "Rebase": how `/process` uses replay, the version table, the scratch ref and what a killed process leaves, why the bytes are checked, the span attribute; "where it differs from `git rebase`" item 2 says replay drops a commit that becomes empty from 2.54; "Two adapters" names replay |
| kalfa/git/GLOSSARY.md                               | build | docs                   | **Scratch ref**                                                                                                                                                                                                                                                                            |
| kalfa/git/src/ProcessRepository.test.ts             | tests | tests                  | P25; P24 revised to draw 2.40 to 2.43, and on 2.44 and newer to follow a replay that answers none                                                                                                                                                                                          |
| kalfa/git/src/RebaseAnswer.test.ts                  | tests | tests                  | new: R1, on a stand-in `Raw`                                                                                                                                                                                                                                                               |
| kalfa/git/src/internal/parse.test.ts                | tests | tests                  | P26, P27                                                                                                                                                                                                                                                                                   |
| kalfa/git/src/Rebase.test-support.ts                | tests | tests                  | S41's `kalfa.git.replayed`                                                                                                                                                                                                                                                                 |
| kalfa/git/src/Repository.types.test.ts              | tests | tests                  | T9; T8's `@ts-expect-error` on `raw.rebase` removed                                                                                                                                                                                                                                        |
| kalfa/git/src/TimeLimits.test.ts                    | tests | tests                  | its stand-in `Raw` gains `rebase: () => Effect.never`                                                                                                                                                                                                                                      |
| kalfa/git/src/FetchStow.test.ts                     | tests | tests                  | its stand-in `Raw` gains a `rebase` that answers none                                                                                                                                                                                                                                      |
| kalfa/git/src/StandIn.test-support.ts               | tests | tests                  | replies for `replay`, `update-ref` and `rev-list`, only if P25's script needs them in the shared table                                                                                                                                                                                     |
| kalfa/git/src/ProcessSeed.test-support.ts           | tests | tests                  | a `PATH` whose `git` prints version 2.40.1 and runs the real git for every other command                                                                                                                                                                                                   |
| kalfa/git/src/ProcessRepository.integration.test.ts | tests | tests                  | I13 extended, I14 run on both paths, I15; added after I14, in the ticket 1936 section                                                                                                                                                                                                      |

No root file changes: no new package, no lockfile, no new export, no lint row. https://github.com/kamp-us/tea-fabrika/pull/2391
also changes `StandIn.test-support.ts` (it records descriptor 3) and the integration file (F28, in the fetch section);
neither meets this plan's hunks.

## Existing tools

- `Raw.rebase`: searched `Repository.ts`. `Raw.fetch` answering a `Fetched` is the model of an adapter answering part
  of a call that `make` finishes.
- `/process`'s `rebase`: searched `ProcessRepository.ts`. Used as they are: `held` for the sizes, `succeeded`,
  `stdoutText`, `Parse.ids`, `bytes()` from `internal/object.ts` for the expected bytes, `moveRef`'s `update-ref
  --no-deref` form, `folder`'s bounded, ignored release for the scratch ref's delete, and `runIn` for a runner with
  extra variables. `objects` is not used as it is, since it drops the bodies the byte check needs.
- `REPLAY_PINS`, `canReplay`, `REBASE_REFS`: beside `MERGE_PINS`, `canMerge` and `SCRATCH`, the same kind of constant.
- The random name: Effect 4.1.3's `Random` (a default service, so no new requirement; `Random.withSeed` pins it in a
  law). Searched the package: nothing makes a random name yet. `SecureRandom` is not needed: the name guards nothing.
- `Parse.update`: searched `internal/parse.ts`. `Parse.refIds` and `Parse.ids` read other lines; none reads replay's.
- `Parse.batch`: searched `internal/parse.ts`. `Parse.commits` frames `cat-file --batch` and keeps only parsed commits;
  `batch` keeps its framing and adds the bodies, and `commits` reads through it.
- `kalfa/git/src/RebaseAnswer.test.ts`: searched the package's test files. `FetchStow.test.ts` is the model, a stand-in
  `Raw` handed to `make`; `RepositoryTest.ts` runs on whole adapters, which cannot script `raw.rebase`.
- Test names `replayScriptArb`, `replayLineArb`, `batchArb`: searched the test files; `rebaseScriptArb` is P24's.
- npm: `isomorphic-git` and `simple-git` have no replay. None fits.

## Calls taken

- **The three doubts at the top,** at 70%, 85% and 75%.
- **`-c replay.refAction=print`, not `--ref-action=print`, 85%.** One command line for every version from 2.44; the
  flag is refused before 2.53.
- **Replay runs on every git from 2.44, 2.54 and newer included, 80%.** On 2.54 and newer only a rebase with a commit
  that becomes empty falls back; capping replay at 2.53 would lose the fast path on every other rebase. What would
  settle it: proof-run timings of a fallback.
- **The scratch ref is deleted with no expected value, 80%.** See "What changed".
- **Only exit codes and printed text turn into none; a git that will not start stays a failure, 80%.** The merge path
  would fail the same way, and hiding it would cost a second failure's time.
- **`Raw.rebase` takes each own commit with its parent, 80%.** `make` already holds the line as `{ commit, parent }`,
  and replay needs the oldest one's parent; passing it keeps `/process` from reading `parents[0]` of a type that allows
  none.
- **`kalfa.git.replayed` on every call, 80%.** Present-and-false says more than absent, and it costs one attribute.
- **No sweep of leftover scratch refs here, 80%.** It is a separate job with its own laws, as the fetch folders' sweep
  is in https://github.com/kamp-us/tea-fabrika/pull/2393. See Findings.
- **Is any of this a setting?** No. The 2.44 gate is a fact of git; the pins and the ref prefix are not settings, since
  a setting would let config steer a rebase, as the landed plans say of the other pins; the name's length is not a
  choice anyone tunes. `limits.commits`, `limits.bytes`, `limits.time` and `limits.kill` bound the replay path as they
  bound the rest.

## Validation

- tests step: no dependency changes, so no install. Each plain law file alone, `nice -n 15 pnpm exec vitest run
  kalfa/git/src/<file>.test.ts`, red on the missing call. The integration file is written and not run: the laptop
  refuses it.
- build step: each plain law file green, `pnpm format`, `pnpm lint` (its law id check too), and each plant in the laws
  table run once and undone. The integration file is not run on the laptop.
- The lead: its own typecheck, for T9; a proof run of `kalfa/git/src/ProcessRepository.integration.test.ts` before the
  review, read for the git version in I4's span, I15's `kalfa.git.replayed` values, and the file's total time.
- After merge, the lead posts one comment on https://github.com/kamp-us/tea-fabrika/issues/1936 with slice 1's study and
  each case where the call differs from `git rebase`, now with replay's version table, as the ticket's criterion 6 asks.
  The issue has no comment yet.

## Size

1. Slice 2, `git replay` on git 2.44 or newer: 162 lines (`ProcessRepository.ts` 110, `internal/parse.ts` 35,
   `Repository.ts` 15, `MemoryRepository.ts` 2). It lands whole: the same call, one replay in place of four commands
   per commit, with the same answers.

About 4 agent hours across the steps, 75% sure. The doubt: P25's script is the largest test piece, and the real-git
budget may force a cut of draws after the proof run. Priced at about $12 a step at list price for the models the lead's
model config names, not measured: tests, build, review, and one send-back.

Estimate: 4 steps, $48

## New names

- `Raw.rebase`; span attribute `kalfa.git.replayed`.
- Constants `REPLAY_NEEDS`, `REPLAY_PINS`, `REBASE_REFS`, function `canReplay`, `calls`' `runWith`.
- `Parse.update`, `Parse.batch`.
- The ref prefix `refs/kalfa/rebase/`.
- Test names: `replayScriptArb`, `replayLineArb`, `batchArb`, law ids P25, P26, P27, R1, T9, I15.

## Records

- `kalfa/git/GLOSSARY.md` gains one term in the build:

  **Scratch ref**:
  A ref the git adapter makes for one call under `refs/kalfa/`, and removes before the call answers. A process killed
  during the call can leave one behind.
  _Avoid_: temp ref, lock, work ref

- No new decision: the ticket and issue 1750's design ("`git replay` behind the same call on 2.44+") hold it. No
  pattern doc.

## What this cannot tell us

- Whether CI's git is 2.44 or newer (the doubt at the top); I15 says so loudly on the first proof run.
- How much faster replay is: no law measures time. The proof run's per-law times are the first measure.
- Whether a git newer than 2.56.1 changes replay again. The manual says it may. The count and byte checks turn any change
  into the merge path, never into a wrong answer, and I15 would show `kalfa.git.replayed` false.
- Whether git 2.44 to 2.52 behave as their source reads: CI runs one git, and the stand-in only names versions.
- Whether leftover scratch refs matter to Delivery before a sweep exists.

## Open questions

None.

The three calls under 80% or not checked are taken and listed at the top.

## Findings

- **A killed process leaves `refs/kalfa/rebase/<r>` behind, and nothing removes it.** Proof: the release runs in a scope,
  which a SIGKILL never reaches; the fetch folders have the same gap, and
  https://github.com/kamp-us/tea-fabrika/pull/2393 plans their sweep on open. A ready ticket:
  - Title: `@kalfa/git: remove leftover scratch refs when /process opens`
  - Body: `/process` makes `refs/kalfa/rebase/<random>` for each rebase on git 2.44 or newer and deletes it in a scope.
    A process killed mid-rebase leaves one, pointing at the rebase's `onto`. It keeps that commit reachable and shows in
    `readRefs` under `refs/`. When the layer opens, delete every ref under `refs/kalfa/rebase/` older than a required
    setting, as the fetch-folder sweep does for its folders. Laws on the stand-in, one real-git check.
- **The README says rebase keeps commits that become empty "as `git replay` does".** Proof: git's `replay.c` at v2.54.0
  and v2.56.1 drops them (`REPLAY_EMPTY_COMMIT_DROP`, never set otherwise by the command). This plan needs the fix, so it
  is in the files table, not a ticket.
