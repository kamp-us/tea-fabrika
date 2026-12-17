Plancheck-Version: 3

# Plan: @kalfa/codehost, a shared `/test` law that a host's writers are frozen (ticket 2876)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2876, found in the plan and review of
https://github.com/kamp-us/tea-fabrika/pull/2874 (ticket https://github.com/kamp-us/tea-fabrika/issues/2833). Version: the kalfa
packages (`kalfa/`), today's tooling, not today's frozen app and not `next/`. effect and `@effect/vitest` are `4.1.3` in
`pnpm-lock.yaml`. Lane: `kalfa/codehost` only, plus one line of `.oxlintrc.json` if the lead allows it (call 4). Laws and test
support only: no product line changes. The pull request says `Closes #2876`.

```ts
// The whole idea, a sketch. The freeze check moves into the suites every adapter runs. H11 joins `hostCommits` and W7 joins
// `comments`, so any runner that calls them (memory, GitHub, a third adapter) gets it, and the tallies fail if it is skipped.
for (const move of MOVES)
  // (r1) Reflect.set ... (r6) Object.assign
  for (const { label, ask } of world.commits)
    // every drawn ask, (a) to (h)
    yield *
      onHost(
        world,
        Effect.gen(function* () {
          const writer = yield* CodeHost.CommitWriter; // the subject's own host, fresh for this case
          yield* tampered(
            `(o8) ${label}`,
            writer,
            forged,
            move,
            Effect.map(madeHere(world, ask), (seen) =>
              checkMade(world, `${label}, ${move.label}`, ask, seen),
            ),
          );
        }),
      );
// Plant `{ ...writerOf("commit", ...) }` at MemoryHost.ts:625: Reflect.set answers true, so H11 on "memory" is red.
// The same at CodeHostGitHub.ts:251: H11 on "github commits" is red.
```

## The calls

**Call 1, 90%: H11 is a new law of `hostCommits` and W7 a new law of `comments`, not a new suite function.** The ticket says "a
law in the shared `/test` suites, run by every adapter". A separate `frozenWriters(...)` export would be one more call a third
adapter's runner could forget. Inside the two suites, the law runs wherever the suite runs, and `COMMIT_LAWS` and `COMMENT_LAWS`
gain `"H11"` and `"W7"`, so the tallies that already exist (M2 in `MemoryHost.test.ts:833`, GC0 in `github/Commit.test.ts:48`, J4
in `github/CodeHostGitHub.test.ts:125`) go red if the law is cut short or left out. No runner file changes for that. The law
reaches the host only through the subject's own fields (`host`, `branch`, `commit`, `comments`), so it needs nothing new from a
runner.

**Call 2, 85%: the "the write after the move still reaches the host" check is the suite's own success check, not a per-host one.**
F9's (o4) read the memory host's state, and F10's (o6) and (o7) read GitHub's requests. A shared law can only read what a
`CommitSubject` and a `CommentSubject` give. So H11 reuses H1's `checkMade` (a new id, never a seeded one; the branch is at it;
the host holds it with one parent, the ask's message and the rule's files; no other branch moved), and W7 reuses W1's check
(the host then holds exactly one comment, with the answer's id, on that target, with the very text). Both are stronger than
(o4) and (o5). What is dropped for `layer` is the request-level detail of (o6) and (o7): see "Where each old check lands".

**Call 3, 80%: every drawn ask crosses every move, on a fresh host per case.** F10 picks `commits[i % commits.length]` for move
`i` and says "over the runs, every drawn class meets every move". That is not true: the world's lists have a fixed order (10
commits at `HostCommit.test-support.ts:351`, 7 held targets at `Comment.test-support.ts:235`), so move `i` always meets ask `i`,
and commits 6 to 9 and the seventh target never meet a move (Findings). F9's (o4) and (o5) did cross everything, so a cheaper
pick would lose coverage that exists today. Cost, timed on this box: H1 on GitHub (10 commits a run, 100 runs) took 1.7 s and
F10 over `layer` (6 commits and 6 comments a run) 1.8 s, so H11 on GitHub (60 commits a run) is about 10 s and W7 (42 comments a
run) about 8 s, well under the 60-second timeout. Doubt (20%): CI boxes are slower. The builder times both; if either is over 30
s in CI, say so in the pull request and the lead picks, rather than cutting the cross silently.

**Call 4, 75%: the host commit suite moves out of `CodeHostTest.ts` into a new `src/HostCommitTest.ts`, the way the grant suite
already lives in `AccessGrantTest.ts`.** `CodeHostTest.ts` is 1,412 lines under a `max-lines` cap of 1,416
(`.oxlintrc.json:126`, "may shrink, never grow"; the group comment at `:122` says kalfa files are split when next touched).
H11 and W7 need about 95 lines, so something must leave. The commit section (`CodeHostTest.ts:534` to `:1049`, about 515 lines)
moves whole into `HostCommitTest.ts` as `hostCommitSuite(name, subject, options, done)`, with `CommitSubject`, `COMMIT_LAWS`
and its helpers; `CodeHostTest.ts` keeps `hostCommits` as a three-line wrapper that passes `done`, as `accessGrants` does at
`:103`, and re-exports `COMMIT_LAWS` and `type CommitSubject`. H11 then sits beside `checkMade`, the check it reuses.
`CodeHostTest.ts` ends near 950 lines, under 1,000, so its override line is no longer needed. The config's own comment
(`.oxlintrc.json:67`) says "Delete an entry when its file is split". That file is outside this lane, so it is a question for the
lead (below); with no answer, leave the line, which is harmless (a cap above the size). Doubt (25%): the narrow way is a new
`WriterTest.ts` holding only H11 and W7 with a slimmer copy of the success check, called from the two `describe` blocks for
+4 lines. It lands under the cap by one or two lines, and `pnpm format` wrapping an import would break it, and it copies
`checkMade`. I pick the split for those two reasons, not for size.

**Call 5, 85%: the six moves and `tampered` move from `Write.test-support.ts` to a new `src/Moves.test-support.ts`.** `/test`
must import them. `Write.test-support.ts` imports `MemoryHost.ts` (`:12`), and today nothing `/test` loads does (checked: the
imports of `CodeHost.test-support.ts`, `HostCommit.test-support.ts`, `Comment.test-support.ts` and `AccessGrantTest.ts`). The
README says a runner "needs no `/memory`" (`README.md:353`); loading it through `/test` would bend that. The moved block is
`Write.test-support.ts:296` to `:431` (`Answered`, `Move`, `MOVES`, `Held`, `heldOf`, `restore`, `tampered`), unchanged; it needs
only `expect` from `@effect/vitest` and `Effect`. `Write.test.ts` and `github/Frozen.test.ts` import from the new file.

**Call 6, 85%: F9 keeps (o1) to (o3) and loses (o4) and (o5); F10 keeps `granted` and loses `layer`.** (o1) is `Write.Write`
itself, and (o2), (o3) are `writerOf` over a counting adapter: none is a host, so they stay in `Write.test.ts`, as the brief
asks. (o4) and (o5) are the memory host's writers: H11 and W7 on the "memory" runner hold them. F10 over `layer` is H11 and W7
on the "github commits" and "github comments" runners. F10 over `granted` stays: no shared suite runs on `granted` (the GitHub
subjects build `layer`, `GitData.test-support.ts:657` and `CommentSubject.test-support.ts:144`), and it cannot, since W3 posts to
targets in other repositories, which a grant on one repository refuses with another reason. And only `granted` catches a writer
spread only when there is a grant (plant Q3 of the 2833 plan).

**Call 7, 95%: no type law and no lint rule.** Same reasons as the 2833 plan's calls 4 and 5
(`.kalfa/quests/github-writers-frozen-PLAN.md`): the plant `{ ...writerOf(...) }` has the very same type, and a lint rule would
catch one spelling (spread) and miss `Object.assign({}, w)`, a wrapper or a `Proxy`. The law checks the value.

## How others do it

- **Erlang/OTP:** one set of checks run against every implementation of a behaviour; `common_test` suites are written once
  and run per callback module. Elm needs none of this: a value cannot change, and the compiler holds it. JavaScript only has
  `Object.freeze` at run time, so a law must try each way to change the value.
- **Go's standard library:** `testing/fstest.TestFS` is one function every `fs.FS` implementation calls in its own test to get
  the whole contract checked, and `golang.org/x/net/nettest.TestConn` does the same for `net.Conn`. That is the shape of
  `CodeHostTest.suite`, `hostCommits` and `comments` today; this ticket puts the freeze check in that same place.
- **ECMA-262 `SetIntegrityLevel` / `TestIntegrityLevel`:** on a frozen object `Reflect.set`, `Reflect.defineProperty`,
  `Reflect.deleteProperty` and `Reflect.setPrototypeOf` answer `false` and `Object.assign` throws `TypeError`; on a spread copy
  every one succeeds. That is the six moves, unchanged.
- **In this repo:** `AccessGrantTest.ts` is a suite split out of `CodeHostTest.ts` and loaded by it (`CodeHostTest.ts:11`,
  `:103`); call 4 follows it.

## Searched first

- `rg -il "frozen|object\.freeze"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`: decision 1981
  (freeze, not a written limit) bears on it; the runbook hit is `--frozen-lockfile`, not this.
- `rg -il "shared (law|suite)|adapter (law|suite)|contract test|/test"` over decisions and patterns: no decision says where a
  shared adapter law lives. `effect-tests-run-in-it-effect.md` sets `it.effect.prop` with the shared seed, which the suites use.
- The plans of the line: `codehost-frozen-write-PLAN.md` (2741), `codehost-memory-lint-PLAN.md` (2793, F9),
  `github-writers-frozen-PLAN.md` (2833, F10; its Findings raised this ticket).
- `.oxlintrc.json:5`, `:67`, `:122` and `:126`: the 1,000-line cap, the "delete an entry when its file is split" rule, and
  `CodeHostTest.ts`'s cap of 1,416.

## The code as built

On main (da40c6f):

- Writers are made by `writerOf` (`src/internal/write.ts:245`), which returns `Object.freeze({ write })`.
- The memory host adds them at `src/MemoryHost.ts:625` (commit) and `:632` (comment), then `Context.add` at `:640` and `:641`.
- Both GitHub layers go through `hosting` (`src/github/CodeHostGitHub.ts:235`): the commit writer at `:251`, the comment writer at
  `:255`. `layer` is `hosting(settings, Option.none())`, `granted` is `hosting(settings, Option.some(grant))` (`:407`).
- `CodeHostTest.hostCommits` runs on "memory" (`MemoryHost.test.ts:497`) and "github commits" (`github/Commit.test.ts:45`);
  `CodeHostTest.comments` on "memory" (`MemoryHost.test.ts:814`) and "github comments" (`github/CodeHostGitHub.test.ts:122`).
- `rg -n isFrozen kalfa/codehost/src/CodeHostTest.ts` finds nothing, as the ticket says.

The brief's plant, on today's code: `const commits = { ...writerOf("commit", ...) }` at `MemoryHost.ts:625`. Every shared law
stays green (the writer still writes); only F9's (o4) is red, and that is a memory-only law a third adapter would not have.

## The shape

No product type changes. Test shapes, a sketch:

```ts
// src/Moves.test-support.ts: Write.test-support.ts:296 to :431, moved as is.
export const MOVES: ReadonlyArray<Move>; // (r1) to (r6)
export const tampered: <E, R>(label: string, target: object, forged: Readonly<Record<string, unknown>>, move: Move,
  after: Effect.Effect<void, E, R>) => Effect.Effect<void, E, R>;
```

```ts
// src/HostCommitTest.ts: CodeHostTest.ts:534 to :1049 moved, then H11 added. A sketch.
export interface CommitSubject<R> {
  /* as today */
}
export interface CommitSuiteOptions {
  readonly runs: number;
  readonly timeout: number;
} // as GrantSuiteOptions: no import cycle
export const COMMIT_LAWS: ReadonlyArray<string> = [
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "H7",
  "H8",
  "H9",
  "H10",
  "H11",
];

export const hostCommitSuite = <R>(
  name: string,
  subject: CommitSubject<R>,
  options: CommitSuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  // ...as today, with `made` split in two so H11 can run the inside under a tampered writer:
  const madeHere = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    Effect.gen(function* () {
      /* today's body of made */
    });
  const made = (world: CommitWorld, ask: HostCommit.HostCommit) =>
    onHost(world, madeHere(world, ask));

  describe(`${name}: the host commit laws of a code host adapter`, () => {
    // H1 to H10 as today.
    // Plant: hand out `{ ...writerOf("commit", ...) }` (o8 red, every move); `Object.seal` for `Object.freeze` in `writerOf`;
    // hand out a frozen stand-in that answers the ask's parent and writes nothing (a new id red).
    it.effect.prop(
      "H11 the commit writer is frozen: ...",
      { drawn: commitScene },
      ({ drawn }) =>
        Effect.gen(function* () {
          const world = commitWorld(drawn);
          expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);
          // A forger's writer answers as a host would, and asks the host nothing.
          const forged = { write: () => Effect.succeed(world.c0) };

          for (const move of MOVES) {
            for (const { label, ask } of world.commits) {
              yield* onHost(
                world,
                Effect.gen(function* () {
                  const writer = yield* CodeHost.CommitWriter;
                  yield* tampered(
                    `(o8) ${name} commit writer, ${label}`,
                    writer,
                    forged,
                    move,
                    Effect.map(madeHere(world, ask), (seen) =>
                      checkMade(world, `(o8) ${label}, ${move.label}`, ask, seen),
                    ),
                  );
                }),
              );
            }
          }
          yield* done("H11");
        }),
      run,
    );
  });
};
```

```ts
import * as Comment from "./Comment.ts"; // a value import now: W7's forged answer is a Comment
// src/CodeHostTest.ts, a sketch of what changes.
import { type CommitSubject, type CommitSuiteOptions, hostCommitSuite } from "./HostCommitTest.ts";
import { MOVES, tampered } from "./Moves.test-support.ts";
export { COMMIT_LAWS, type CommitSubject } from "./HostCommitTest.ts";

export const hostCommits = <R>(
  name: string,
  subject: CommitSubject<R>,
  options: CommitSuiteOptions,
): void =>
  hostCommitSuite(name, subject, options, (id) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set()).add(id));
    }),
  );

export const COMMENT_LAWS: ReadonlyArray<string> = ["W1", "W2", "W3", "W4", "W5", "W6", "W7"];

// Inside `comments`' describe, after W6. Plant: hand out `{ ...writerOf("comment", ...) }` (o9 red); a frozen stand-in that
// answers a made-up Comment and posts nothing (the host-holds check red).
it.effect.prop(
  "W7 the comment writer is frozen: ...",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);
      const forged = {
        write: () =>
          Effect.succeed(
            new Comment.Comment({
              id: Schema.decodeSync(Comment.CommentId)(drawn.id),
              link: Schema.decodeSync(Comment.Link)(
                `https://host.invalid/${world.here}/issues/1#c-${drawn.id}`,
              ),
            }),
          ),
      };

      for (const move of MOVES) {
        for (const target of world.held) {
          yield* onHost(
            world,
            Effect.gen(function* () {
              const writer = yield* CodeHost.CommentWriter;
              yield* tampered(
                `(o9) ${name} comment writer, ${target.label}`,
                writer,
                forged,
                move,
                Effect.gen(function* () {
                  const answer = yield* commentOn(target.on, world.line);
                  const held = yield* subject.comments;
                  expect(said(answer), `(o9) ${target.label}, ${move.label}: a comment`).toBe(
                    "a comment",
                  );
                  expect(
                    held.map(plainComment),
                    `(o9) ${target.label}, ${move.label}: the host holds it, and only it`,
                  ).toEqual(
                    Result.isSuccess(answer)
                      ? [{ id: answer.success.id, on: targetKey(target.on), text: world.line }]
                      : [],
                  );
                }),
              );
            }),
          );
        }
      }
      yield* done("W7");
    }),
  run,
);
```

The after-write goes through the context (`commitOf`, `commentOn`), not the held reference. It is the same object, and that is
how a program reaches a writer.

## Where each old check lands

Nothing is removed without a home. Each row is one check of F9 or F10 today.

| Old check                         | What it held                                                                        | Where it lands                                   | What changes                                                                                                                                                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F9 (o1) `Write.Write`             | each move refused; constructors after it make real writes                           | stays in `Write.test.ts`                         | none                                                                                                                                                                                                                                      |
| F9 (o2) `writerOf` commit writer  | each move refused; the adapter is handed the ask once                               | stays                                            | none                                                                                                                                                                                                                                      |
| F9 (o3) `writerOf` comment writer | the same for comments                                                               | stays                                            | none                                                                                                                                                                                                                                      |
| F9 (o4) memory commit writer      | each move refused; the commit is new to the host and held                           | H11 (o8) on the "memory" runner                  | stronger: `checkMade` also checks the branch, one parent, the message, the files and that nothing else moved                                                                                                                              |
| F9 (o5) memory comment writer     | each move refused; the host holds exactly that comment                              | W7 (o9) on the "memory" runner                   | the same check, read through `subject.comments`                                                                                                                                                                                           |
| F10 `layer` (o6)                  | each move refused; the commit is made, `postCommit` then `patch` or `postRef`, once | H11 (o8) on "github commits"                     | the request sequence is not read after a move; the fake's state is (branch at a new commit, one parent, nothing else moved). The request sequence of a commit on `layer` stays pinned by GC1 to GC10 (`github/Commit.test.ts:96`, `:534`) |
| F10 `layer` (o7)                  | each move refused; one post; the answer links the target                            | W7 (o9) on "github comments"                     | "one post" becomes "the fake then holds exactly one comment" (the fake stores only on a post, `CommentSubject.test-support.ts:91`); the link's shape stays pinned by J1 (`github/CodeHostGitHub.test.ts:482`)                             |
| F10 `granted` (o6), (o7)          | as above, over a grant                                                              | stays in `github/Frozen.test.ts`, `granted` only | its false "every class meets every move" comment is corrected (Findings)                                                                                                                                                                  |

## One value, traced

Runner "memory", move (r1) `Reflect.set of each own key`, drawn ask (a) "a held file replaced" on branch `x` at `c1`:

1. `onHost(world, ...)` builds `subject.host(world.seed)`, that is `MemoryHost.layer(seeded(seed), withMost(1000))`. At
   `MemoryHost.ts:625`, `writerOf` gives a frozen `{ write }`, added under `CodeHost.CommitWriter`.
2. H11 yields the writer. `tampered` saves its one own key, `write`, and its prototype.
3. (r1) runs `Reflect.set(writer, "write", forged.write)`: `false`. Every step refused: green. `Object.isFrozen`: true. Own keys
   `["write"]`, the same function, not writable, not configurable; prototype `Object.prototype`: green.
4. `after` runs `madeHere(world, ask)`: the branches before, `commitOf(ask)` through the context's writer (the same object), the
   branches after, `subject.branch(repository, x)` and `subject.commit(repository, id)`.
5. `checkMade`: the id is none of `c0`, `c1`, `cf`; `x` is at it; the host holds it with parents `[c1]`, the message, and the
   files the rule gives; only `x` moved: green.
6. `restore` has nothing to undo on a frozen writer. The next case builds a new host.

With the plant at `:625`, step 3's `Reflect.set` answers `true` and `write` is now the forger's: red first at
`(o8) memory commit writer, (a) ..., (r1) ...: every step is refused`. Without that check, step 5 would still go red: the forger
answers `c0`, a seeded id.

## Generators

H11 and W7 draw nothing new: `commitScene` and `commentScene` with their reached-class guards, as H1 and W1 do. The moves and
targets are a closed list, enumerated, for the reason the 2793 plan gives for F9: six moves are every case, and drawing them would
only drop some.

- `(r1)` to `(r6)`: the six moves of `Moves.test-support.ts`, unchanged.
- `(o8)` the commit writer of the subject's host, fresh per case; `(o9)` the comment writer of the subject's host, fresh per case.
  These replace `(o4)` to `(o7)` on `layer` and memory. `(o1)` to `(o3)` stay F9's; `(o6)`, `(o7)` stay F10's, over `granted`.
- The asks: every one of `world.commits`, classes (a) to (h) and (r), and every target of `world.held`, classes (a), (b), (c), each
  crossed with every move (call 3).
- `(s)` a writer that is frozen and real for every move but writes nothing: a plant, not an input (P4, P8). It passes every freeze
  check and reaches the after-write check, so that check is shown to do its own work.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                 | Kind                                                      | File                                                                                      | Inputs                                                                                      | What it holds                                                                                                                 | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H11. The commit writer is frozen: on a new host of the world, each move a program could make on the host's commit writer is refused and leaves every key, its value and its prototype as they were, and each drawn ask after it still makes its commit as H1 says                                                                                   | test, `it.effect.prop`, in the shared `hostCommits` suite | `src/HostCommitTest.ts`, run by `MemoryHost.test.ts` and `github/Commit.test.ts`          | `commitScene` (100 runs, `SEED`); every ask (a) to (h), (r) × `(r1)` to `(r6)`, on `(o8)`   | each step refused; the writer frozen; keys, values, writability, configurability, prototype as before; `checkMade` after      | (P1) `const commits = { ...writerOf("commit", ...) }` at `MemoryHost.ts:625`: H11 red on "memory", every move, and no other H law red; (P2) `{ ...writerOf("commit", ...) }` at `CodeHostGitHub.ts:251`: H11 red on "github commits" (and F10 over `granted`), no other H law red; (P3) `Object.seal` for `Object.freeze` in `writerOf` (`internal/write.ts:246`): H11 red on both runners (and W7, F9 (o2), (o3)); (P4) at `MemoryHost.ts:625` hand out `Object.freeze({ write: (w) => Effect.succeed(w.attributes["vcs.ref.base.revision"]) })`, a frozen stand-in that answers the parent and writes nothing: every freeze check green, "a new id, never a seeded one" red (H1 red too, as it should be) |
| W7. The comment writer is frozen: on a new host of the world, each move a program could make on the host's comment writer is refused and leaves every key, its value and its prototype as they were, and a comment on each held target after it posts, and the host then holds that one comment with the answer's id, on that target, with the line | test, `it.effect.prop`, in the shared `comments` suite    | `src/CodeHostTest.ts`, run by `MemoryHost.test.ts` and `github/CodeHostGitHub.test.ts`    | `commentScene` (100 runs, `SEED`); every target (a), (b), (c) × `(r1)` to `(r6)`, on `(o9)` | as H11, then the held-comment check                                                                                           | (P5) `const comments = { ...writerOf("comment", ...) }` at `MemoryHost.ts:632`: W7 red on "memory", no other W law red; (P6) the same at `CodeHostGitHub.ts:255`: W7 red on "github comments" (and F10 over `granted`); (P7) as P3; (P8) at `:632` a frozen stand-in that answers a made-up `Comment` and posts nothing: freeze checks green, "the host holds it, and only it" red                                                                                                                                                                                                                                                                                                                          |
| M2, GC0, J4 tallies (existing, unchanged code)                                                                                                                                                                                                                                                                                                      | test, scenario                                            | `MemoryHost.test.ts:833`, `github/Commit.test.ts:48`, `github/CodeHostGitHub.test.ts:125` | the suite's own tally; no generated input says which laws a suite names                     | every law in `COMMIT_LAWS` and `COMMENT_LAWS`, now with H11 and W7, ran to its end                                            | (P9) drop H11's `yield* done("H11")`, or the whole H11 block: M2 and GC0 red; the same for W7: M2 and J4 red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| F9, narrowed to (o1) to (o3)                                                                                                                                                                                                                                                                                                                        | test, existing                                            | `src/Write.test.ts`                                                                       | as today                                                                                    | `Write.Write` and every writer `writerOf` makes are frozen; the write after each move is the real one and reaches its adapter | as today's F9 plants: drop `Object.freeze` from `Write` or from `writerOf`; `Object.seal` or `Object.preventExtensions` in its place on `Write`; export a fresh `{ ...Internal.Write }`. Its plant "freeze the writers in `MemoryHost.layer` and not in `writerOf`" is still red on (o2), (o3), and now on H11, W7 too                                                                                                                                                                                                                                                                                                                                                                                      |
| F10, narrowed to `granted`                                                                                                                                                                                                                                                                                                                          | test, existing                                            | `src/github/Frozen.test.ts`                                                               | as today, one host                                                                          | as today, for `granted`                                                                                                       | P2 and P6; and (Q3) hand out the spread copy only when `grant` is some: F10 red, H11 and W7 green, which is why it stays                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| K3 (existing)                                                                                                                                                                                                                                                                                                                                       | test, scenario                                            | `src/Package.test.ts:201`                                                                 | none                                                                                        | `/test` exports exactly its names                                                                                             | unchanged: no new runtime export (`CommitSuiteOptions`, `CommitSubject` are types). Plant: export `hostCommitSuite` from `CodeHostTest.ts`: K3 red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

The new laws are green on main: every writer today is frozen and real. That is expected. The builder commits the laws first,
then proves each red by planting P1, P2, P5 and P6 by hand, one at a time, not committed, and runs only that runner's file
(`MemoryHost.test.ts -t "H11|W7"`, `github/Commit.test.ts -t H11`, `github/CodeHostGitHub.test.ts -t W7`). The pull request body
quotes the first red line of each and says which other laws stayed green. P4 and P8 are run once each the same way.

No host-only law: all of it runs in memory and on `@kalfa/github/test`'s fake and the package's Git Data fake. No type law and no
lint rule (call 7).

## Files

| File                                                                             | What changes                                                                                                                                                                                   | Product lines expected                             |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `kalfa/codehost/src/Moves.test-support.ts`                                       | new: the block `Write.test-support.ts:296` to `:431`, moved as is; a header line                                                                                                               | 0 (test support, about 140)                        |
| `kalfa/codehost/src/Write.test-support.ts`                                       | loses that block; header lines 4 and 5 point to the new file                                                                                                                                   | 0 (about 136 out)                                  |
| `kalfa/codehost/src/HostCommitTest.ts`                                           | new: `CodeHostTest.ts:534` to `:1049` moved, with its imports; `hostCommitSuite` takes `done`; `made` split into `madeHere` and `made`; H11 added; header like `AccessGrantTest.ts`'s          | 0 (test tool, about 580)                           |
| `kalfa/codehost/src/CodeHostTest.ts`                                             | loses the commit section; `hostCommits` wraps `hostCommitSuite`; re-exports `COMMIT_LAWS`, `type CommitSubject`; W7 added; `COMMENT_LAWS` gains `"W7"`; header line 1 says H1 to H11, W1 to W7 | 0 (test tool, about 515 out, 60 in; ends near 950) |
| `kalfa/codehost/src/Write.test.ts`                                               | F9 loses (o4), (o5), `holdsCommit` and the imports they alone used; title and header say "every writer `writerOf` makes", and that the hosts' half is H11 and W7 of `/test`                    | 0 (test, about 75 out)                             |
| `kalfa/codehost/src/github/Frozen.test.ts`                                       | runs on `granted` only; header says the `layer` half is H11 and W7; imports from `Moves.test-support.ts`; the false coverage line corrected                                                    | 0 (test, about 10 changed)                         |
| `kalfa/codehost/src/github/Commit.test.ts`, `src/github/GitData.test-support.ts` | header comments: "H1 to H10" becomes "H1 to H11"                                                                                                                                               | 0 (2 lines)                                        |
| `kalfa/codehost/README.md`                                                       | `:350` and `:574` H1 to H11, `:360` W1 to W7, each with a clause that the suite checks the host's writer is frozen; `:146` adds that the shared suites hold it for every adapter               | 0 (about 6 lines)                                  |
| `.oxlintrc.json`                                                                 | only if the lead allows: delete `:126`, as `:67` asks once a file is split                                                                                                                     | 0 (1 line out)                                     |
| `kalfa/codehost/GLOSSARY.md`                                                     | none: no new word a caller sees                                                                                                                                                                | 0                                                  |

No product file changes. `CodeHostGitHub.test.ts` (988 lines) is not touched.

## Size

One pull request: about 720 test lines moved, about 110 added, about 85 removed, 0 product lines. About two agent hours, most of
it the commit-suite move and the red runs. Slices, each one that lands whole:

1. **Split the moves out.** `Moves.test-support.ts`, with `Write.test.ts` and `Frozen.test.ts` importing it. F9 and F10 green.
2. **Split the commit suite out.** `HostCommitTest.ts` and the `hostCommits` wrapper; no law changes. Every runner and tally green;
   `CodeHostTest.ts` under 1,000 lines.
3. **H11 and W7.** Added to the two suites; `COMMIT_LAWS`, `COMMENT_LAWS` grow. Green on main; P1, P2, P5, P6 planted by hand,
   each red, recorded in the pull request.
4. **Fold F9 and F10.** F9 loses (o4), (o5); F10 runs on `granted` only; README and headers. Then `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, and `--affected` once at the end.

## What this plan cannot tell

- **CI time.** The 10 s and 8 s are counted from local timings of H1 and F10, not run. Call 3 says what to do if CI is slower.
- **Every way to hand out a changeable writer.** H11 and W7 catch a writer that is not frozen, or not the real one. A frozen writer
  whose `write` closes over something a program can change is another fault; F2 and F6 hold the adapter's reach.
- **That a third adapter calls the suites at all.** The tallies only check the laws a runner asked for. A runner that never calls
  `hostCommits` or `comments` gets no law, as today.

## Open questions

For the owner: none. Every call is about how the law does what the ticket's "done when" already says.

For the lead:

- Delete `.oxlintrc.json:126` (outside lane, 1 line) once `CodeHostTest.ts` is split under 1,000? Lean yes.

## Findings

- **F10's comment overstates its coverage.** `github/Frozen.test.ts:51` says "over the runs, every drawn class meets every move",
  but move `i` writes `commits[i % commits.length]` and `held[i % held.length]` over fixed-order lists: 10 commits
  (`HostCommit.test-support.ts:351`, counted) and 7 held targets (`Comment.test-support.ts:235`). With 6 moves, commits 6 to 9 and
  the seventh target ((c) "a change request here, an issue there") never meet a move. The 2833 plan's call 3 makes the same claim.
  H11 and W7 cross everything (call 3); slice 4 corrects the comment on the `granted` half.
- **`pnpm exec vitest` warns "node_modules are out of sync with your lockfile"** on this box (da40c6f). Tests still ran; not
  looked into further.
