Approved by the lead agent, builds ticket 1937, squash as one call make builds; body 78edbed9924f
Plancheck-Version: 3

# Plan: @kalfa/git, squash a branch's own commits into one commit on a base (ticket 1937)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version, and it is not `next/`, so the
libfabrika test does not apply: every file stays in `kalfa/git`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1937, a GitHub issue, so the pull request says `Closes #1937` and carries
no `fabrika close ticket` line. Its blocker, ticket 1934 (write a commit, merge trees, move a ref), is closed. It
blocks ticket 2258 (Delivery lands by rebase or squash). One slice, one pull request, from main as it is now.

```ts
// The whole idea, a sketch. Delivery lands a change request by squash: its own commits go onto main as one new commit.
const repo = yield * Repository.Repository;
// Delivery reads the own commits first, oldest first, for the authors (decision 1833: the first one's author is the
// squash commit's author, the others are Co-authored-by lines that Delivery writes into the message).
const own = yield * repo.walk({ include: [branchTip], exclude: [main, main] });
const squashed =
  yield *
  repo.squash({
    upstream: main,
    commit: branchTip,
    onto: main,
    author: own[0].author, // the caller's, as given
    message: "Add the parser (#12)\n\nIt reads one line.\n\nCo-authored-by: Bo <bo@example.test>\n", // whole, as given
  });
// Option<Commit>: none when the branch has no own commits. Some: one commit, parents [main], the files a rebase of the
// own commits onto main gives, the caller's author and message byte for byte, the settings' committer.
// Fails Conflict { paths } where that rebase would, CannotRebase { reason, commits } where that rebase would.
// The old commits stay as they were, and no ref moves.
```

## Doubts, read first

Two calls are under 80%. Each lean is taken, and each stays here so a reader sees the doubt.

- **A branch that holds a merge commit cannot be squashed, 70%.** The ticket says the squash commit's files are what
  rebasing the branch onto the base gives, so squash runs the rebase's merges, and the rebase refuses a merge commit
  among the own commits (`CannotRebase`, `reason: "merge"`). A branch that merged main into itself is common on
  GitHub, and GitHub's squash and `git merge --squash` both take it, since they do one three-way merge of the tip into
  the base. So with Delivery's squash style such a change request cannot land by squash. Ticket 2258 gives the rebase
  style a fallback for this (`delivery.rebase.merge-commit = "merge"`) and says nothing for squash. The other choice
  is one three-way merge, which breaks the ticket's first criterion: its files can differ from the rebase's, and it
  conflicts in other places. What would settle it: the owner's word, or ticket 2258's plan saying the fallback covers
  squash too. Changing it later is cheap: one call, nothing stored.
- **A squash whose files end up the same as the base's still makes a commit, 75%.** For example, the second own
  commit undoes the first. The rebase never drops a commit, and Delivery can see it: the answer's tree is the base's
  tree. `git merge --squash` would stage nothing there, and `git commit` would refuse. What would settle it: Delivery's
  plan for ticket 2258 saying what a change request with no net change should do.

## What changes, in one paragraph

`Repository` gains one call, `squash({ upstream, commit, onto, author, message })`. `Repository.make` writes it once
over the raw calls, beside `rebase`, so `/memory` and `/process` both have it with no adapter code. It runs the rebase's
own steps: `walk` finds the own commits, the rebase's checks run (`CannotRebase`, and the NUL and size checks for each
commit the rebase will write), then the squash commit's own NUL and size checks, all before anything is written. Then
it runs the rebase's merges, one per own commit, and writes one more commit: the last merge's tree, `onto` as its only
parent, the caller's author and message as given, and the settings' committer. It answers that commit, or none when
there are no own commits. The rebase's commits it wrote on the way stay in the repository with no ref on them, as a
conflict's do today. To share the steps, `make`'s `rebase` body is split into two private pieces, with no change to
what `rebase` does.

## Searched first

- The ticket, its blocker 1934 (closed), and the ticket it blocks, 2258.
- Decision 1833 (`.kalfa/decisions/1833-delivery-moves-a-change-requests-branch-so-the-host-shows-it-merged.md`):
  squash is the third landing style; its author is the first commit's author, the others are co-authors. Decision
  1888 (the wait): no bearing on git.
- The owner's answers on Delivery's gaps, the last comment of https://github.com/kamp-us/tea-fabrika/issues/1760:
  Delivery builds the whole message and adds the co-author lines itself, and git's squash adds no line.
- `kalfa/git/GLOSSARY.md`: **Squash**, **Own commits**, **Rebase**, **Conflict**, **Author**, **Committer** already
  exist. The new word is **Squash commit** (see Records).
- `kalfa/git/README.md`, "Rebase" and "What it never does", and `kalfa/git/src/Repository.ts` on main, `make`'s
  `rebase` (landed in https://github.com/kamp-us/tea-fabrika/pull/2315, slice 1 of ticket 1936).
- The rebase plan, `.kalfa/quests/kalfa-git-rebase-PLAN.md`: slice 2 (`git replay` on git 2.44 or newer) will put a
  `Raw.rebase` try between the rebase's checks and its merges. That is the hunk this plan also splits.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks` for "squash",
  "co-author" and "unreachable". Hits beyond the above: the glossary map (squash is one of Delivery's three ways to
  build a candidate) and three Effect pattern docs that use "squash" for errors, not commits. None answers anything
  here.
- Installed versions in the lockfile: `effect` 4.1.3 (patched), `@effect/vitest` 4.1.3, `vitest` 5.0.5. The calls
  used (`Effect.fn`, `Effect.annotateCurrentSpan`, `Option`) are the ones `Repository.ts` already uses at that
  version.

## How others do it

The Elm architecture and Erlang/OTP have nothing to say about writing a git commit; this is plain data work.

- **`git rebase -i` with `squash` or `fixup`** (git's own word for this): it replays each commit in turn and melds
  each into the one before. So its final files are the files of a plain rebase of the same commits. This is the
  ticket's rule. From git's rebase docs, "Interactive mode"; not fetched in this step.
- **`git merge --squash`**: one three-way merge of the tip into the current branch over their merge base, files
  staged, no commit made; the message it prepares lists every squashed commit. It handles a merge commit inside the
  branch. From git's merge docs; not fetched in this step.
- **GitHub's "squash and merge"**: one commit on the base with the branch's files and one parent. The default message
  lists the commits and adds `Co-authored-by` trailers. Known from use; not fetched in this step.
- **Gerrit** has no squash submit type; its cherry-pick type makes one new commit per change. Not fetched.

This plan takes git's own rebase-and-meld rule because the ticket says so. It takes GitHub's shape for the answer
(one commit, one parent, the base), and it adds no message of its own, because Delivery writes the whole message.

## The shape

```ts
// kalfa/git/src/Repository.ts, the service gains one member after `rebase`. Not a sketch: this is the contract.
readonly squash: (squash: {
  readonly upstream: CommitId;
  readonly commit: CommitId;
  readonly onto: CommitId;
  readonly author: Commit.Signature;
  readonly message: string;
}) => Effect.Effect<
  Option.Option<Commit.Commit>,
  | CannotRebase
  | Conflict
  | NulInMessage
  | TooLargeToWrite
  | NoSuchCommit
  | TooMany
  | TooLarge
  | UnreadableCommit
  | HistoryTooShort
  | Fails
>;

// `Raw` leaves it out, as it leaves out `rebase`: make writes it.
export type Raw = Omit<Repository["Service"], "writeCommit" | "rangePatchId" | "readText" | "rebase" | "squash" | "fetch"> & { /* as now */ };
```

```ts
// kalfa/git/src/Repository.ts, inside `make`. A SKETCH: the build picks the exact pieces. `rebase`'s body today does
// steps 1 to 5 inline; it splits into two private pieces both calls use, and `rebase` answers what it answers now.
type Line = ReadonlyArray<{ readonly commit: Commit.Commit; readonly parent: CommitId }>;

// Steps 1 to 4 of the rebase: walk the own commits, refuse a merge commit or a root, read the committer once, and
// check every commit the rebase will write. Writes nothing.
const ownLine = (ask: { upstream; commit; onto }) => Effect<{ line: Line; committer: Commit.Signature }, ...>;

// Step 5: one merge and one write per own commit, oldest first. Annotates `kalfa.git.conflicts` on the current span.
// (Ticket 1936's slice 2 puts its `raw.rebase` try here, so squash gets `git replay` with no change of its own.)
const replay = (line: Line, onto: CommitId, committer: Commit.Signature) => Effect<ReadonlyArray<Commit.Commit>, Conflict | Fails>;

squash: Effect.fn("git.squash")(function* (squash) {
  yield* Effect.annotateCurrentSpan({
    "vcs.ref.base.revision": squash.upstream,
    "vcs.ref.head.revision": squash.commit,
    "kalfa.git.onto": squash.onto,
  });

  // One time limit around every raw call, and one span, so the raw calls are not wrapped again.
  const made = yield* limited(
    Effect.gen(function* () {
      const { line, committer } = yield* ownLine(squash);
      const first = line[0];

      if (first === undefined) {
        return Option.none();                      // before the caller's message is checked, as CommitEdit's NoChange
      }

      const commit = { tree: first.commit.tree, parents: [squash.onto], author: squash.author, message: squash.message, committer };
      const refused = refusal(commit, settings.limits.bytes);  // a tree id is 40 characters, so the stand-in weighs what the real one will

      if (refused !== undefined) {
        return yield* refused;
      }

      const rebased = yield* replay(line, squash.onto, committer);
      const tree = rebased[rebased.length - 1].tree;  // the files a rebase of the own commits gives

      return Option.some(
        yield* raw.writeCommit({ ...commit, tree }).pipe(Effect.catchTag("NoSuchTree", Effect.die)),
      );
    }),
  );

  yield* Effect.annotateCurrentSpan({ "kalfa.git.commits": /* own commits */ });
  // and "kalfa.git.commit": the squash commit's id, when there is one
  return made;
}),
```

The order of the checks, each before anything is written:

1. `NoSuchCommit`, naming the first missing of `commit`, `upstream`, `onto` (the walk's own order, as the rebase).
2. `HistoryTooShort` in a shallow repository.
3. `TooMany` past `limits.commits` own commits.
4. No own commits: answer none. Nothing is checked or written after this.
5. `CannotRebase`, `merge` naming every merge commit sorted by id, else `root`.
6. For each commit the rebase will write, oldest first: `NulInMessage`, then `TooLargeToWrite`.
7. The squash commit: `NulInMessage` for the caller's message, then `TooLargeToWrite` with the settings' committer.
8. The merges, oldest first: the first that cannot combine fails `Conflict` naming its paths. The rebase's commits
   written before it stay, unreachable, as a refused rebase's do.

### The span (decision 1807)

| Call   | Span         | Attributes                                                                                                                                                                                                                                                        |
| ------ | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| squash | `git.squash` | `vcs.ref.base.revision` = upstream, `vcs.ref.head.revision` = commit, `kalfa.git.onto` = onto, `kalfa.git.commits` = how many own commits went in, `kalfa.git.commit` = the squash commit when there is one, `kalfa.git.conflicts` = how many paths on a conflict |

No message, name, email or path is ever an attribute, the caller's message and author included. The raw calls inside
end no span of their own, as in `rebase` and `rangePatchId`.

### Where the two adapters may differ

Only where the rebase's merges already differ: `/memory` merges by whole file, so every case the README lists for
`mergeTrees` holds for each own commit of a squash. The shared laws draw none of them.

## One value traced: Delivery lands a change request by squash

The store: `M0`, then main moved to `M1` (it changed `README`). The branch: `B1` (adds `a.txt`, author Ada) and `B2`
(changes `a.txt`, author Bo), on `M0`. The settings' committer is the bot; the clock reads second 1700000000.

1. Delivery calls `repo.walk({ include: [B2], exclude: [M1, M1] })` and gets `[B1, B2]`, oldest first. It takes
   Ada as the author and writes `Co-authored-by: Bo <bo@example.test>` into its message itself.
2. `repo.squash({ upstream: M1, commit: B2, onto: M1, author: Ada, message })`. One `limited` block starts. On
   `/process` on git 2.43, `ownLine`'s walk runs `cat-file --batch-check` (all three known), `rev-parse
   --is-shallow-repository`, `rev-list ... B2 --not M1 M1`, `cat-file --batch-check` and `cat-file --batch`: own
   commits `[B1, B2]`, each with one parent. The committer is the bot at 1700000000 +0000. `B1` and `B2` pass the NUL
   and size checks with that committer.
3. The squash commit passes its checks: the message holds no NUL, and with `B1`'s tree id standing in, parents `[M1]`,
   Ada and the bot, it is under `limits.bytes`.
4. `replay`: `mergeTrees({ mergeBase: M0, ours: M1, theirs: B1 })` gives `T1`, `writeCommit` gives `N1`;
   `mergeTrees({ mergeBase: B1, ours: N1, theirs: B2 })` gives `T2`, `writeCommit` gives `N2`. These are exactly the
   commits `repo.rebase({ upstream: M1, commit: B2, onto: M1 })` would answer.
5. `writeCommit({ tree: T2, parents: [M1], author: Ada, message, committer: the bot })`: `cat-file --batch-check`,
   `hash-object -t commit -w --stdin`, which prints `S`. Answer `Option.some(S)`. 16 commands in all: 5 for the walk,
   4 per own commit, 2 for the squash commit.
6. One span `git.squash` with `kalfa.git.commits` = 2 and `kalfa.git.commit` = `S`. No ref moved. `B1` and `B2` are as
   they were. `N1` and `N2` are in the repository with no ref on them; git's `gc` removes them in time.
7. `/memory`, seeded with the same commits, answers the same `S`: tree ids and commit ids are git's in both.
8. If `B2` had changed `README` as `M1` did, to other bytes: step 4's second merge fails `Conflict { paths: ["README"] }`
   and the answer is that failure; `N1` stays unreachable. If `B2` were a merge of `B1` and main: `CannotRebase {
   reason: "merge", commits: [B2] }` at step 5 of the checks, and nothing is written.
9. Delivery then points its candidate ref at `S` with `moveRef`, as for a merge commit.

## What fact is lost if not recorded now

- **Why squash's files come from a rebase and not one three-way merge, and what that costs** (the first doubt). The
  next reader would otherwise "fix" it to match GitHub. The README and the doubt above hold it.
- **That squash leaves the rebase's commits unreachable.** Someone counting objects would think it a leak. The README
  says it.
- Nothing else: a squash commit can be made again from the store, and nothing new is stored.

## Generators

The generators live in `kalfa/git/src/History.test-support.ts`. `squashCarrier(texture)` is `rebaseCarrier`'s
history and cases, unchanged, plus the squash-only branches below, and `SQUASH_CLASSES` is `REBASE_CLASSES` plus the
new labels, so S37's own class check does not change. Each case also carries a drawn caller author and message. The
model is the rebase model's answer read for squash: commits with at least one step give the last step's node (whose
tree id the law reads from `Seeded.trees`, as the rebase laws do); no steps give none; each failure stays as it is. One
carrier history holds every class, so each real-git run seeds one repository per law, and each class is reached in
every run from the run's drawn value.

Reused from the rebase carrier, each with the meaning the rebase plan gives it:

- (a) clean lines: one commit; three commits; deep paths; a deleted last file; a mode change; binary content; a
  link's target; names on the object prototype; a path `onto` also changed to the same bytes; a later commit that
  changes what an earlier one changed.
- (b) no own commits: `commit` reached by `upstream`; `commit` reached by `onto` only.
- (c) empty: a commit that starts empty; one that becomes empty; and, new, a branch of two commits where the second
  undoes the first, so the squash commit's tree is `onto`'s.
- (d) every message class and every signature class among the old commits, so the rebase's commits differ from the
  squash commit in everything but the tree.
- (e) conflicts: at the first own commit; at the third after two clean ones; every conflict class of the merge laws.
- (f) merge commits among the own commits (one, two, three), and one below the upstream, which squashes.
- (g) own commits that reach a root; a root and a merge together.
- (h) unknown ids: each of `commit`, `upstream`, `onto` missing; a tree's id as `onto`.
- (i) a shallow store.
- (j) the commits limit: exactly `limits.commits` own commits, and one more.
- (k) an own commit past `limits.bytes` with the new committer, while the squash commit is within it.
- (l) a NUL in an own commit's message.
- (n) `onto` already reaches the first commit of the branch, which is left out.

New for squash:

- (s) caller messages: empty; one line with no final newline; a title, a blank line, a body and two
  `Co-authored-by` lines; leading blank lines; CRLF line ends; ending in a character of one, three and four bytes;
  the same bytes as an own commit's message.
- (t) caller authors: every signature class of the draw, an author equal to the settings' committer, and one equal to
  the first own commit's author but at another time.
- (u) the squash commit's size: a caller message that makes the squash commit exactly `limits.bytes`, and one byte
  more, where every commit of the rebase is well within it.
- (v) a NUL in the caller's message: on a clean branch, on a branch whose merges would conflict, and on a branch with
  no own commits.
- (x) a branch that only a commit-by-commit merge conflicts on: its first commit changes file `f` where `onto` changed
  `f` to other bytes, and its second puts `f` back to the merge base's bytes, so one three-way merge of the tip would
  be clean.

## Laws

Laws use `it.effect.prop` from `@effect/vitest` 4.1.3 with Effect's own `Arbitrary`, as the landed laws do. S42 to S46
are in a new file `kalfa/git/src/Squash.test-support.ts`, whose `laws` `RepositoryTest.suite` calls, so every adapter
that runs `/test` runs them: on `/memory` at 100 runs, and on `/process` in the real-git file (I1) at 6 runs. The ids
S42 to S46 and T9 are free on main and on every open `kalfa/git` branch (ticket 1936's slice 2 plans P25, P26, I15;
the fetch branches use F ids).

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind (lint, type or test?) | Generator                    | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Where                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| S42, squash: for every clean case of (a), (c), (d), (n), (s) and (t) with own commits, the call answers some commit with parents `[onto]`, the tree of the model's last step, which is also the tree of the last commit `rebase` answers for the same three commits on the same store, the caller's author and message byte for byte, and the settings' committer at the clock's second; `walk({ include: [commit], exclude: [upstream, onto] })` answers the commits the model merged, in that order, with their authors byte for byte; the old commits read back as before, and no ref moves. memory 100 runs, process 6 | test                       | Effect Arbitrary: textureArb | give the squash commit the last rebased commit as its parent, (a) red; take the first rebased commit's tree, (a) red; take the committer from the first own commit, (d) red; leave `onto` out of the exclude, (n) red; append the own commits' messages after the caller's, as `git merge --squash` does, (s) red; add a final newline to a message with none, (s) red; take the first own commit's author, (t) red                                                                                                                               | kalfa/git/src/Squash.test-support.ts   |
| S43, none and empty: each case of (b) answers none and leaves the store's fingerprint as it was, even with a NUL in the caller's message; each case of (c) answers a commit, the branch that undoes itself with `onto`'s tree                                                                                                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: textureArb | answer a commit with `onto`'s tree when there are no own commits, (b) red; answer none when the squash commit's tree is `onto`'s, (c) red; check the caller's message before the own commits are read, (v) red                                                                                                                                                                                                                                                                                                                                    | kalfa/git/src/Squash.test-support.ts   |
| S44, conflicts and refusals: each case of (e) and (x) fails `Conflict` with the model's paths, the same paths `rebase` names on the same store; each case of (f) and (g) fails `CannotRebase` as `rebase` does, and writes nothing; a merge below the upstream squashes; no ref moves and the old commits read back as before. memory 100 runs, process 6                                                                                                                                                                                                                                                                  | test                       | Effect Arbitrary: textureArb | answer a commit on the tree of the merges before the conflict, (e) red; squash with one three-way merge of `onto` and the tip over their merge base, (x) red; delete the merge check, so the merge commit's first parent line is merged, (f) red; delete the root check, (g) red                                                                                                                                                                                                                                                                  | kalfa/git/src/Squash.test-support.ts   |
| S45, the order of the checks: (h) fails `NoSuchCommit` naming the first missing of `commit`, `upstream`, `onto`; (i) fails `HistoryTooShort`; (j) one past the limit fails `TooMany` and exactly the limit squashes; (l) and (v) fail `NulInMessage`; (k) and (u) one byte past `limits.bytes` fail `TooLargeToWrite` and exactly the limit squashes; each failure leaves the fingerprint as it was. memory 100 runs, process 6                                                                                                                                                                                            | test                       | Effect Arbitrary: textureArb | leave `onto` out of the walk, (h) red; answer none when the walk fails `HistoryTooShort`, (i) red; squash the commits the limit let through, (j) red; check only the squash commit's message, (l) red; check only the squash commit's size, since the rebase's commits are never reachable, (k) red; check the squash commit after the merges, so trees and commits are written, (u) red; count `>=` for `>`, (u) red; size the squash commit with the first own commit's message, (u) red; check the caller's NUL after the first write, (v) red | kalfa/git/src/Squash.test-support.ts   |
| S46, the span: each call (a clean case, a (b) case, a conflict) ends one `git.squash` span with the span table's attributes and no child span of a raw call; with a canary in every path, name, email and message, the caller's included, no attribute holds one. memory 100 runs, process 6                                                                                                                                                                                                                                                                                                                               | test                       | Effect Arbitrary: textureArb | write squash as a helper over the public service, as `mergeCommit` is, so `git.walk` and `git.rebase` show as children: red; annotate the first line of the caller's message, (s) red; leave `kalfa.git.commit` out: red                                                                                                                                                                                                                                                                                                                          | kalfa/git/src/Squash.test-support.ts   |
| S9 and S10, extended: the service's keys gain `squash`; `squash` among the writes moves no ref                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: textureArb | leave `squash` out of the service: red; let `squash` point `refs/heads/main` at its commit: red                                                                                                                                                                                                                                                                                                                                                                                                                                                   | kalfa/git/src/RepositoryTest.ts        |
| T9, the call's types: `squash` has exactly the input, the `Option<Commit>` answer and the error union of The shape, and needs nothing; `NoSuchTree` is not in it; `Raw` has no `squash`                                                                                                                                                                                                                                                                                                                                                                                                                                    | type                       | type                         | add `NoSuchTree` to the errors: red; answer `Commit` and not an `Option`: red; make `author` optional: red; require `squash` of an adapter, so the `@ts-expect-error` is unused: red                                                                                                                                                                                                                                                                                                                                                              | kalfa/git/src/Repository.types.test.ts |

**Every check that guards data has its class and its plant.** In call order: the walk's `NoSuchCommit` with `onto` in
it (h), the shallow check (i), the commits limit (j), the no-own-commits answer (b), the merge check (f), the root
check (g), each rebase commit's NUL check (l) and size check (k), the squash commit's NUL check (v) and size check (u),
the merge over each commit's own parent (e, x), the parent and tree of the squash commit (a). Each class passes every
check before its own, and each plant deletes or bends that check. The landed rebase laws S37 to S41 keep holding the
two private pieces, since `rebase` now runs through them too.

**Which file holds the guarding checks**, for the mutation gate: all of them are in `kalfa/git/src/Repository.ts`,
`make`'s `squash` and the two private pieces.

**Where each law runs.**

- S42 to S46, S9, S10 on `/memory`: plain files, on every pull request their change reaches, and on the laptop with a
  narrow path. T9 runs under `pnpm typecheck`.
- I1 runs S42 to S46 on `/process` with the real git binary, in `kalfa/git/src/ProcessRepository.integration.test.ts`,
  with no edit there: `RepositoryTest.suite` already runs there. It is the thin proof that real git answers what
  `/memory` answers. The laptop refuses that file by name, and pull requests and the merge queue run no
  `.integration.` law, so the lead starts a proof run after the build and before the review.
- No stand-in law for `/process`: its adapter does not change, and its command order for the rebase's merges is P24's.
- No law is host-only: none needs launchd, Electron, a real signal or the owner's Mac.
- No secret flows through this call, so no law is a `[secrets]` law. S46 checks that no message, name, email or path
  reaches a span.

**Each acceptance criterion and its laws.**

1. The base is the only parent, the files are the rebase's: S42 (against the model and against `rebase` itself).
2. The old commits stay as they were: S42, S44.
3. A conflict names the files: S44.
4. The committer from the settings, the whole message from the caller, no line added: S42, classes (s) and (d).
5. The authors can be read in order: S42's `walk` check, and the README's example.
6. Both adapters pass the same laws: S42 to S46 in `/test`, on `/memory` and on `/process` (I1).
7. One span `git.squash` through `Effect.fn`: S46.

## Real-git time budget

The real-git file stops its runs past 850 s of its 1020 s step (the file's own header). The rebase plan put the file
at about 800 s after its laws. This plan adds:

| Law on real git    | Runs | Commands per run, about | Why that few                                                                                                        |
| ------------------ | ---- | ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| S42                | 6    | 220                     | the rebase carrier's 12 clean cases plus the (s) and (t) ones, 5 + 4 per commit + 2 each, and one `rebase` per case |
| S43, S44, S45, S46 | 6    | 100 each                | one case per class; refusals stop after the walk's 5 commands                                                       |

That may pass 850 s. The tests step counts the commands with a counting stand-in, as the rebase laws did, and the lead's
proof run is the measure: past 850 s on its runner, the squash laws drop to 3 runs on `/process` before the review,
with `/memory` staying at 100.

## Files

One slice. Hunks named in shared files, since ticket 1936's slice 2, PR https://github.com/kamp-us/tea-fabrika/pull/2391
and the open fetch plans also touch this package.

| File                                                | Owner | Product lines expected | Change                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ----- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/git/src/Repository.ts                         | build | 75                     | Hunks: the service's doc list (a `squash` bullet after `rebase`'s); the service type (a `squash` member after `rebase`); `Raw`'s doc and its `Omit` keys (`"squash"` added); `make`'s doc (squash written once from four raw calls); `make`'s `rebase` body split into the two private pieces `ownLine` and `replay`, same behavior; a new `squash` entry after `rebase`                           |
| kalfa/git/README.md                                 | build | docs                   | Hunks: the call list at the top (a `squash` line); a new "Squash" section after "Rebase" (the call, the check order, what it leaves unreachable, why its files are a rebase's and not one three-way merge, the Delivery example with `walk` for the authors); "What it never does" (it writes the commits a rebase or squash makes, and "Squash and push come in later tickets" becomes push only) |
| kalfa/git/GLOSSARY.md                               | build | docs                   | **Squash commit**, after **Squash**                                                                                                                                                                                                                                                                                                                                                                |
| kalfa/git/src/History.test-support.ts               | tests | tests                  | Hunk: after `rebaseCarrier`: `squashCarrier`, `SQUASH_CLASSES`, the squash answer of the model, classes (c)'s new branch, (s), (t), (u), (v), (x)                                                                                                                                                                                                                                                  |
| kalfa/git/src/Squash.test-support.ts                | tests | tests                  | new: S42 to S46                                                                                                                                                                                                                                                                                                                                                                                    |
| kalfa/git/src/Rebase.test-support.ts                | tests | tests                  | Hunk: only `export` on the clock helpers (`ticking`, `startAt`) and the clean-case checker, if the squash laws reuse them; no law changes                                                                                                                                                                                                                                                          |
| kalfa/git/src/RepositoryTest.ts                     | tests | tests                  | Hunks: the import block (`Squash`); the tail of `suite`, beside `Rebase.laws`; S9's call list and S10's key list and writes                                                                                                                                                                                                                                                                        |
| kalfa/git/src/Repository.types.test.ts              | tests | tests                  | Hunk: T9, after T8                                                                                                                                                                                                                                                                                                                                                                                 |
| kalfa/git/src/ProcessRepository.integration.test.ts | tests | tests                  | no edit expected; a one-line run count for the squash laws only if the proof run passes 850 s                                                                                                                                                                                                                                                                                                      |

No root file changes: no new package, no lockfile, no new export (`squash` is a service call), no lint row.

**Order against other work.** Ticket 1936's slice 2 (`git replay`) changes the same `rebase` hunk of `make`. Whichever
lands second rebases onto the first: if slice 2 lands first, its `raw.rebase` try goes inside `replay`, so squash on
git 2.44 or newer uses `git replay` too; if this lands first, slice 2 puts that try inside `replay`. PR 2391 touches
`README.md`'s fetch section and `ProcessRepository.ts`, neither of this plan's hunks.

## Existing tools

- `squash` in `make`: searched the package. `rebase` already does every step but the last write, so squash reuses its
  steps. `MergeCommit.mergeCommit` and `CommitEdit.commitEdit` are helpers over the public service; that shape would
  end child spans (`git.walk`, `git.rebase`) and would not get `git replay` through slice 2's `Raw.rebase`, so it does
  not fit. Searched npm for "git squash": `git-squash-branch` is a command-line tool by its npm description, run in a
  working copy, so it cannot give both adapters one answer over this service; `isomorphic-git` has no squash.
- `ownLine` and `replay`, the two private pieces: not new code, but `rebase`'s body split in two so squash can check
  its own commit between them. Searched `Repository.ts` for a shared piece; only `refusal` and `committerAt` are
  shared today, and both are reused as they are.
- `squashCarrier` and the squash model in `kalfa/git/src/History.test-support.ts`: searched that file. `rebaseCarrier`
  and `rebaseModel` give every reused class and the trees; only the squash-only branches and the caller's author and
  message are new.
- `kalfa/git/src/Squash.test-support.ts`: searched the package's test files. `Rebase.test-support.ts` is the model, a
  laws file that `RepositoryTest.suite` calls, since squash is a service call every adapter must pass.

## New names

- `squash` and its fields `upstream`, `commit`, `onto`, `author`, `message`: git's `rebase -i` word, the rebase's
  three fields, and the merge commit helper's two. Source: https://git-scm.com/docs/git-rebase#_interactive_mode
- `git.squash`: the span, `git.<call>` as every span here.
- `ownLine`, `replay`: private helpers in `Repository.ts`. `replay` is git's word for putting commits on a new base
  (`git replay`); `ownLine` is the glossary's own commits, as a line of one parent each.
- `squashCarrier`, `SQUASH_CLASSES` (test data): the repo's word "carrier" for a generated history, and its classes.
- **Squash commit**: the domain word, in Records.

## Calls taken

- **The two doubts at the top**, at 70% and 75%.
- **`squash` is a service call that `make` writes, not a helper module, 85%.** The ticket asks for one span
  `git.squash`, and the rebase's calls give a call with no child spans. It shares the rebase's steps, so it shares any
  faster path an adapter gets for them (slice 2's `git replay`).
- **Files from the rebase's merges, 90%.** The ticket's first criterion says so. The doubt at the top is about what
  that costs Delivery, not about the rule.
- **The input is `{ upstream, commit, onto, author, message }`, 85%.** The rebase's three, so a stacked candidate can
  squash onto another candidate, and the merge commit helper's two. Delivery picks the author (decision 1833 is
  Delivery's rule), so git takes it as given.
- **The answer is `Option<Commit>`, none when there are no own commits, 80%.** The rebase answers `[]` there and
  `rangePatchId` answers none; a commit made of nothing would hide that the change request had no own commits.
- **None comes before the caller's message is checked, 80%.** As `CommitEdit`'s `NoChange` comes before its message
  check: nothing is written, so the message is never used.
- **`CannotRebase` and `Conflict` as landed, no new error, 80%.** A squash refuses exactly what its rebase refuses, for
  the same reason. A `CannotSquash` would be a second name for one thing.
- **The rebase's commits are written and left unreachable, 80%.** The merge call takes commit ids for `ours`, so each
  merge after the first needs the commit before it. A tree-level merge would change `Raw` on both adapters and would
  lose slice 2's replay. git's own `rebase -i` writes them too. The cost is one small commit object per own commit,
  removed by `gc`.
- **The authors come from `walk`, no new call, 80%.** `walk({ include: [commit], exclude: [upstream, onto] })`
  answers exactly the own commits squash uses, oldest first, and with no merge commit they are one line, so the order
  is fixed. Delivery needs the author before it calls squash, so a list inside squash's answer would come too late.
- **One committer time for the rebase's commits and the squash commit, 85%.** As the rebase reads it once.
- **No stand-in law for `/process`, 85%.** Its adapter code does not change; I1 runs the plain laws on real git.
- **Is any of this a setting?** No new setting and no new limit. `limits.time`, `limits.commits` and `limits.bytes`
  bound a squash as they bound a rebase. Not settings: rebase or three-way merge (the ticket fixes it; a later Delivery
  ticket could ask for a mode), the empty-squash rule (Delivery can read the tree), and the check order (both adapters
  must agree).

## Validation

- tests step: no dependency changes, so no install. Each plain law file alone, by path, with `nice -n 15 pnpm exec
  vitest run`, red on the missing call: the memory adapter's test file for S42 to S46, S9 and S10. The integration file
  is not run: the laptop refuses it. The commands each real-git law asks are counted on a counting stand-in, against
  the time budget's rows.
- build step: each plain law file green, `pnpm format`, `pnpm lint` (its law id check too), and each plant in the laws
  table run once and undone. S37 to S41 stay green after the split.
- The lead: a proof run of the real-git file before the review, read for the file's total time against the budget;
  the lead's own typecheck, for T9.

## Size

1. One slice, the call on both adapters: 75 lines (`Repository.ts`), plus the README section and one glossary term. It
   lands whole: Delivery's squash style (ticket 2258) can use it on both adapters, on any git from 2.40.

About 3 agent hours across the steps, 75% sure. The doubt: the squash carrier's (x) and (u) branches must be built so
the rebase model and git agree, and the real-git budget may force a cut of runs after the proof run. Priced at about
$10 a step at list price, as the rebase plan's were: tests, build, review, and one send-back.

Estimate: 4 steps, $40

## Records

- `kalfa/git/GLOSSARY.md` gains one term in the build, after **Squash**:

  **Squash commit**:
  The one commit a squash makes: the base as its only parent, the files a rebase of the own commits onto that base
  gives, and the author and message the caller gives.
  _Avoid_: squashed commit, squash merge, combined commit

- No new decision: the ticket and decision 1833 hold the design, and every call above is cheap to change before the
  first release. No pattern doc.

## What this cannot tell us

- Whether the owner wants a branch with a merge commit to land by squash (the first doubt). Nothing here measures how
  often Delivery will meet one.
- Whether an empty squash should be refused (the second doubt).
- How long the squash laws take on CI's real-git runner: the proof run is the first measure.
- Whether `git gc`'s default grace period is right for the unreachable rebase commits in the app's bare repository:
  the app owns its repository and its `gc`, and nothing here runs `gc`.
- Whether sha-256 repositories work: the package's ids are sha-1 only.

## Open questions

None.

The two calls under 80% are taken and listed at the top as doubts.

## Findings

None.
