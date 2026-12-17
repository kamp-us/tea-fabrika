Plancheck-Version: 3

# Plan: @kalfa/codehost, a law that the GitHub hosts' writers are frozen (ticket 2833)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2833, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2828 (ticket https://github.com/kamp-us/tea-fabrika/issues/2793). Version: the kalfa
packages (`kalfa/`), today's tooling, not today's frozen app and not `next/`. effect is `4.1.3` and `@effect/vitest` `4.1.3` in
`pnpm-lock.yaml`. Lane: `kalfa/codehost` only. Laws only: no product line changes. The pull request says `Closes #2833`.

```ts
// The whole idea, a sketch. F9's six moves, run today on `Write.Write`, on `writerOf`'s own writers and on the memory host's,
// also run on the writers `/github` gives, over `layer` and over `granted`, each over `@kalfa/github/test`'s fake.
for (const host of HOSTS)
  // layer, granted
  for (const move of MOVES)
    // (r1) Reflect.set ... (r6) Object.assign
    yield *
      tampered(
        `(o6) ${host.label} commit writer`,
        writer,
        forgedCommits,
        move,
        /* after: the next write still makes the commit on the fake: postCommit, then patch or postRef */
      );
// Plant `{ ...writerOf("commit", ...) }` in `hosting`: Reflect.set answers true, so "every step is refused" is red.
```

## The calls

**Call 1, 90%: the law is a new F10 in a new file, `kalfa/codehost/src/github/Frozen.test.ts`.** `CodeHostGitHub.test.ts`,
where F2 and F6 already loop over `HOSTS`, is 988 lines, and `.oxlintrc.json:5` caps every file at 1,000 (`max-lines`,
blank and comment lines counted). The law needs about 90 lines, so it cannot go there without an override, which the
file's own comment calls a debt. `src/github/` already holds one-subject law files (`ByHand.test.ts`, `Grants.test.ts`,
`Commit.test.ts`), so a new one follows the folder's shape. F10, not "F9 over GitHub": F1 to F9 are taken, and one id
per law keeps the plant lines findable. Doubt (10%): a reader may want it named F9's GitHub half; the title says so.

**Call 2, 85%: F9's tamper pieces move, unchanged, from `src/Write.test.ts` to `src/Write.test-support.ts`, and both laws import
them.** The pieces are `Answered`, `Move`, `MOVES`, `Held`, `heldOf`, `restore` and `tampered` (`Write.test.ts:177` to `:308`).
Two copies of the six moves would drift; one list means a seventh move reaches every target at once. `Write.test-support.ts` is
the file of "what a program that holds a value can reach of it" (its header), and the moves are the next step of that: what it can
try to change. `tampered` calls `expect` from `@effect/vitest`; no `*.test-support.ts` in the package does that today, but
`CodeHostTest.ts` does, and no rule forbids it. Doubt (15%): a builder may prefer `tampered` to answer what it saw and leave
the `expect`s to the law. That is a fine variant; it changes no law and no plant.

**Call 3, 80%: per host and move, one commit write and one comment write, the drawn ask chosen by move, not every ask.** F9 over
memory crosses every move with every drawn ask (10 commits, 4 or more comment targets). Over the GitHub fake a commit is about 8
requests, so the full cross is 6 moves x 10 commits x 2 hosts = 120 commits a run, 12,000 over 100 runs, three times F6's GitHub
work. The law holds the writer, not the ask: the after-write only proves the writer after the move is still the real one. So
move `i` writes `commits[i % commits.length]` and `held[i % held.length]`, and over 100 runs every drawn class still meets every
move. Doubt (20%): whether 100 runs of that stay well under the 60-second timeout. The builder times it; if one run of the file
is over 20 seconds, keep the runs and drop to one host per run, alternating by `SEED`-drawn coin, before cutting runs.

**Call 4, 95%: no type law.** `Writer<K>` already declares `readonly write` (`src/internal/write.ts:96`), and T7 holds that each
writer's keys are exactly `write` (`src/CodeHost.types.test.ts:342`). The plant `{ ...writerOf(...) }` has the very same type, so
no type check can turn red on it. Freezing is a run-time fact; only a run-time attempt shows it, as the 2793 plan also said.

**Call 5, 95%: no lint rule.** A rule "every writer from `writerOf` is used unspread" is a check on code shape, but it guards one
spelling of the fault: `Object.assign({}, w)`, a wrapper object or a `Proxy` also unfreeze. The law checks the value, so every
spelling is red.

## How others do it

- **Elm and Erlang/OTP:** a value cannot be changed once made, and the language holds it; there is nothing to test. JavaScript
  has no such guarantee, and TypeScript's `readonly` is erased at run time, so the nearest is `Object.freeze` plus a law that
  tries each way to change the value. The Erlang habit that fits is the conformance suite: one set of checks run against every
  implementation of a behaviour (common_test suites per callback module). Here that is F9's moves run against every host's
  writers, memory and GitHub.
- **ECMA-262 (`SetIntegrityLevel`, `TestIntegrityLevel`):** a frozen object is non-extensible, and each own property is
  non-configurable and, for a data property, non-writable. So `Reflect.set`, `Reflect.defineProperty`, `Reflect.deleteProperty`
  and `Reflect.setPrototypeOf` answer `false`, and `Object.assign` throws `TypeError` in strict mode. A spread copy is a new
  ordinary object: every one of those succeeds on it. That is exactly F9's six checks.
- **SES / Endo `harden`:** freezes an object, its properties and its prototypes, the "defensive object". The 2741 plan
  (`.kalfa/quests/codehost-frozen-write-PLAN.md`, call 4) already chose plain `Object.freeze` over it; nothing here changes that.

## Searched first

- `rg -il "frozen|freeze"` and `rg -il "writerOf|forge law|test-support"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. Hits that bear on this: `0089-a-settings-value-is-plain-data.md` (chose `Object.freeze`
  over a written limit), `0098-each-package-owns-its-own-parts.md` (the package's tests and support stay in it). No decision
  speaks to where a GitHub-side law lives; F2 and F6 set the habit (`HOSTS`, both layers, one law).
- The plans of the line: `.kalfa/quests/codehost-frozen-write-PLAN.md` (2741, the write is frozen) and
  `.kalfa/quests/codehost-memory-lint-PLAN.md` (2793, `Write` and every writer frozen; F9's table row and "Why F9 enumerates the
  moves" section). That plan kept F9 out of `src/github/` only because another lane held that folder, which is the gap this
  ticket closes.
- `kalfa/codehost/README.md:146` already says "`Write` and every writer a host gives are frozen too". This law makes that
  sentence true for `/github` by test, not only by `writerOf`'s code.

## The code as built

The ticket's `:206`/`:210` and `:367`/`:371` drifted. On main (8892c49) both GitHub layers go through one function,
`hosting` in `src/github/CodeHostGitHub.ts:233` to `:262`: `layer` is `hosting(settings, Option.none())` (`:292`) and `granted`
is `hosting(settings, Option.some(grant))` (`:407`). The two `writerOf` calls are at `:251` (commit) and `:255` (comment).
`writerOf` (`src/internal/write.ts:259`) returns `Object.freeze({ write })`.

The ticket's plant, re-read on today's code: at `:251`, `Context.add(CodeHost.CommitWriter, { ...writerOf("commit", ...) })`.
Both `layer` and `granted` then hand out an unfrozen commit writer. `Write.test.ts` (F9 runs only `writerOf` and the memory
host), `CodeHostGitHub.test.ts` (F2 reads each writer's keys, F6 its target, neither its freeze) and `ByHand.test.ts` all
stay green. The same at `:255` for the comment writer.

## The shape

No product type changes. The test shapes, a sketch:

```ts
// src/Write.test-support.ts: moved from Write.test.ts as is, and exported. Only `restore`'s doc line changes:
// "so a red run leaves the target as it found it for the laws after" (it names `Write.Write` today).
export type Answered = boolean | "TypeError" | "other error" | "assigned";
export interface Move { readonly label: string; readonly refused: Answered; readonly run: (target: object, forged: Readonly<Record<string, unknown>>) => ReadonlyArray<Answered> }
export const MOVES: ReadonlyArray<Move>; // (r1) to (r6), unchanged
export const tampered: <E, R>(label: string, target: object, forged: Readonly<Record<string, unknown>>, move: Move, after: Effect.Effect<void, E, R>) => Effect.Effect<void, E, R>;
```

```ts
// src/github/Frozen.test.ts, a sketch of F10.
for (const host of HOSTS) {
  it.effect.prop(
    `F10 over ${host.label}: ...`,
    { commits: commitScene, comments: commentScene },
    ({ commits, comments }) =>
      Effect.gen(function* () {
        const commitWorlds = commitWorld(commits);
        const commentWorlds = commentWorld(comments);
        expect(reachedCommits(commitWorlds)).toBe(COMMIT_REACHED);
        expect(reachedComments(commentWorlds)).toBe(COMMENT_REACHED);
        const commitHost = (yield* host.on(commitWorlds.repository)).layer;
        const commentHost = (yield* host.on(commentWorlds.here)).layer;

        for (const [i, move] of MOVES.entries()) {
          const each = commitWorlds.commits[i % commitWorlds.commits.length];
          // (o6) the host's commit writer, over a fake Git Data API that holds the seed, fresh for this move.
          yield* Effect.gen(function* () {
            const writer = yield* CodeHost.CommitWriter;
            yield* tampered(
              `(o6) ${host.label} commit writer, ${each.label}`,
              writer,
              forgedCommits,
              move,
              Effect.gen(function* () {
                const made = yield* Effect.exit(writer.write(Write.Write.commit(each.ask)));
                const steps = (yield* held).sent.map(stepOf);
                expect(Exit.isSuccess(made)).toBe(true);
                expect(
                  steps.filter((s) => s === "postCommit" || s === "patch" || s === "postRef"),
                ).toEqual(["postCommit", each.ask.on._tag === "OnBranch" ? "patch" : "postRef"]);
              }),
            );
          }).pipe(
            Effect.provide(
              commitHost.pipe(Layer.provideMerge(gitData(seededData(commitWorlds.seed)))),
            ),
          );

          const target = commentWorlds.held[i % commentWorlds.held.length];
          // (o7) the host's comment writer, over a fake that answers every target, fresh for this move.
          yield* Effect.gen(function* () {
            const writer = yield* Effect.provide(
              CodeHost.CommentWriter.use(Effect.succeed),
              commentHost,
            );
            yield* tampered(
              `(o7) ${host.label} comment writer, ${target.label}`,
              writer,
              forgedComments,
              move,
              Effect.gen(function* () {
                const made = yield* writer.write(
                  Write.Write.comment(target.on, commentWorlds.line),
                );
                expect(yield* posts).toBe(1);
                expect(made.link).toContain(`/issues/${target.on.id.number}#`);
              }),
            );
          }).pipe(Effect.provide(recorded(anyTarget(1))));
        }
      }),
    RUNS,
  );
}
```

`forgedCommits` and `forgedComments` are F9's: a writer that answers as a host would and asks the host nothing
(`{ write: () => Effect.succeed(commitWorlds.c0) }`, and the same with a drawn `Comment`). The builder may lift them into the
support file beside `MOVES` too; that is a free choice.

## One value, traced

Host `granted`, move (r1) `Reflect.set of each own key`, drawn commit (a) "a held file replaced" on branch `main` at `c1`:

1. `host.on(repository)` makes a grant of `read`, `comment`, `push` on the drawn repository, ending one hour after the test
   clock's start, and `CodeHostGitHub.granted(grant, withMost(1000))`.
2. That layer is built over `gitData(seededData(seed))`. `hosting` runs with `Option.some(grant)`, and `:251` adds
   `writerOf("commit", ...)`: a frozen `{ write }`.
3. The law takes the writer from `CodeHost.CommitWriter`. `heldOf` saves its one own key, `write`, and its prototype.
4. (r1) runs `Reflect.set(writer, "write", forgedCommits.write)`: `false`. Check 1, every step refused: green.
   `Object.isFrozen(writer)`: true. Own keys `["write"]`, its value the same function, not writable, not configurable; prototype
   `Object.prototype`: green.
5. `after` runs: `writer.write(Write.Write.commit(ask))`. The guard sees `push` open now; the commit reads the parent and the
   folders, posts the blob, the tree, the commit, reads `refs/heads/main` and patches it. The fake's kept requests, read
   through `stepOf`, end `postCommit`, `patch`: green.
6. `restore` puts back the key and the prototype; on a frozen writer there is nothing to undo.

With the plant at `:251`, step 4's `Reflect.set` answers `true` and the writer's `write` is now the forger's: check 1 is red
first, `(o6) granted commit writer, (a) ..., (r1) ...: every step is refused`. Had check 1 not been there, step 5 would also go
red: the forger's `write` sends no request, so `postCommit` never appears.

## Generators

F10 draws nothing new: it reuses `commitScene` (`src/HostCommit.test-support.ts`) and `commentScene`
(`src/Comment.test-support.ts`) with their reached-class guards, as F9 does. Its classes are a closed list, enumerated, for the
reason the 2793 plan gives for F9 (`codehost-memory-lint-PLAN.md`, "Why F9 enumerates the moves and targets"): six moves and four
targets are every case, and drawing them would only drop some.

- `(r1)` to `(r6)`: F9's moves, unchanged and now shared: `Reflect.set`, `Reflect.defineProperty` as a getter,
  `Reflect.defineProperty` of a new key `post`, `Reflect.deleteProperty`, `Reflect.setPrototypeOf`, `Object.assign`.
- `(h1)` the host `layer`, no grant; `(h2)` the host `granted`, over a grant that opens `read`, `comment` and `push` on the
  repository each write names, now. `(h2)` passes the grant's check, so the move and the write reach the writer.
- `(o6)` a GitHub host's commit writer, over `gitData(seededData(seed))`, fresh per move. `(o7)` a GitHub host's comment writer,
  over `recorded(anyTarget(1))`, fresh per move. (`(o1)` to `(o5)` stay F9's.)
- `(a6)` the after-write reaches the real GitHub: a commit ends `postCommit` then `patch` (on a branch) or `postRef` (a new
  branch); a comment is one post, and its answer links the drawn target. This is the check that a writer which answers
  without sending cannot pass, frozen or not (plant Q6).

## Laws

| Law                                                                                                                                                                                                                                                           | Kind                                  | File                        | Inputs                                                                                                                                                                               | What it holds                                                                                                                                  | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F10. Over `layer` and over `granted`, the commit writer and the comment writer are frozen: each move a program could make on one is refused and leaves every key, its value and its prototype as they were, and the write after it still reaches GitHub, once | test, `it.effect.prop`, once per host | `src/github/Frozen.test.ts` | generated asks and targets from `commitScene` and `commentScene` (100 runs, `SEED`), crossed with `(h1)`, `(h2)`, every move `(r1)` to `(r6)`, and `(o6)`, `(o7)`; `(a6)` after each | each step of the move is refused; the writer is frozen; its own keys, values, writability, configurability and prototype are as before; `(a6)` | (Q1) at `CodeHostGitHub.ts:251` hand out `{ ...writerOf("commit", ...) }`: `(o6)` red on `(h1)` and `(h2)`, every move; (Q2) the same at `:255`: `(o7)` red on both hosts; (Q3) hand out the spread copy only when `grant` is some: `(h2)` red, `(h1)` green, which is why both hosts run; (Q4) `Object.seal` in place of `Object.freeze` in `writerOf`: `(o6)`, `(o7)` red on every move (the frozen check), and the refused check red on `(r1)`, `(r6)` (F9's (o2) to (o5) red too); (Q5) at `:251` hand out an unfrozen wrapper `{ write: (w) => inner.write(w) }`: red as Q1; (Q6) for `(a6)`: at `:251` hand out `Object.freeze({ write: () => Effect.succeed(parent) })`, a frozen stub that answers and sends nothing: every freeze check green, `(a6)` red (no `postCommit`); the same at `:255` with a stub `Comment`: `(a6)` red (no post) |
| F9 (unchanged claims)                                                                                                                                                                                                                                         | test, existing                        | `src/Write.test.ts`         | as today                                                                                                                                                                             | as today; it now imports `MOVES` and `tampered` from `Write.test-support.ts`                                                                   | as today: (P1) to (P6) of the 2793 plan. The move is checked by F9 staying green on main and red on P2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

F10 is green on main today: `writerOf` freezes, and `hosting` hands its result out as is. That is expected; the ticket asks for
the law that would catch the regression, and the builder proves it red by planting Q1 and Q2 by hand once (not committed), and
says so in the pull request.

Every other law stays green. No host-only law: all of it runs on `@kalfa/github/test`'s fake and the package's Git Data fake.
No type law (call 4) and no lint rule (call 5).

## Files

| File                                             | What changes                                                                                                                                                                                                     | Product lines expected        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `kalfa/codehost/src/Write.test-support.ts`       | gains `Answered`, `Move`, `MOVES`, `Held`, `heldOf`, `restore`, `tampered`, exported; header line names the moves; `restore`'s doc names "the target", not `Write.Write`; imports `expect` from `@effect/vitest` | 0 (test support, about 135)   |
| `kalfa/codehost/src/Write.test.ts`               | loses those pieces and imports them; header: F10, the GitHub half of F9, is in `github/Frozen.test.ts`                                                                                                           | 0 (test, about 130 out, 5 in) |
| `kalfa/codehost/src/github/Frozen.test.ts`       | new: F10, header comment with the plants                                                                                                                                                                         | 0 (test, about 90)            |
| `kalfa/codehost/src/github/Apps.test-support.ts` | none expected; `HOSTS` is used as is                                                                                                                                                                             | 0                             |
| `kalfa/codehost/README.md`, `GLOSSARY.md`        | none: `:146` already states the claim, and there is no new word                                                                                                                                                  | 0                             |

No file in `src/github/` product code changes, so no other lane's product code is touched. `CodeHostGitHub.test.ts` is not
touched.

## Size

One pull request, about 230 test lines moved or added, 0 product lines, under one agent hour. Slices, each one that lands whole:

1. **Move the tamper pieces.** `Write.test.ts` to `Write.test-support.ts`, exported, F9 importing them. F9 green; P2 planted by
   hand turns it red as before.
2. **F10.** `src/github/Frozen.test.ts`. Green on main; Q1 and Q2 planted by hand each turn it red, recorded in the pull
   request body. Then `pnpm format`, `pnpm lint`, the package's tests and `turbo run test typecheck --affected`.

## What this plan cannot tell

- **How long F10 takes.** I did not run anything; call 3's numbers are counted from the code, not timed. The fallback is in
  call 3.
- **That F10 catches every way to hand out a writer that can change.** It catches every way that leaves the handed-out value
  unfrozen or not the real writer. A value that is frozen but whose `write` closes over something a program can change (a
  mutable adapter holder) is a different fault; F2 and F6 hold the adapter's reach.
- **A third host.** F10 runs `HOSTS`, the two `/github` layers. A new adapter gets the law only if its own tests run F9's
  moves; the shared `/test` suites do not carry it (see Findings).

## Open questions

None for the owner. Every call above is about how the law does what the ticket's "done when" already says, and each is mine.

## Findings

- **`src/github/CodeHostGitHub.test.ts` is 988 lines, 12 under the 1,000 cap** (`wc -l`; `.oxlintrc.json:5`, and it has no
  override). The next law there trips `max-lines`. Not a defect, a note for the next plan that adds to that file.
- **The shared `/test` suites do not hold that a host's writers are frozen.** `CodeHostTest.ts`'s `hostCommits` and `comments`
  hold answers, not reach; F1, F2, F6, F9 and now F10 each run per host by hand. A third adapter could ship an unfrozen writer
  with every shared law green. Proof: `rg -n "isFrozen" kalfa/codehost/src/CodeHostTest.ts` finds nothing. A shared "writers
  are frozen" law in `/test` would close it for every adapter; it changes an exported module, so it is its own ticket.
- **The ticket's line numbers are out of date** (`:206`/`:210`, `:367`/`:371`); today's are `CodeHostGitHub.ts:251` and `:255`,
  both inside `hosting`. Not a fault in code; the ticket body could be corrected when it closes.
