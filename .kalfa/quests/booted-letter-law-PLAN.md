# Plan: the booted path's letter check is dead, so it goes, and a law holds why (ticket 2928)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2928, found by the review of
https://github.com/kamp-us/tea-fabrika/pull/2899 (https://github.com/kamp-us/tea-fabrika/pull/2899#issuecomment-7284355012).
The pull request says `Closes #2928`. Version: `next/`, `@kampus/libfabrika` only. Read on main at `de68197`.
Installed: effect 4.1.3, fast-check 4.10.2, `@demlik/tea` from the catalog (its `applyCell` read in
`node_modules/@demlik/tea/dist`). Out of scope: the supervisor's `limited` cell (ticket 2927,
https://github.com/kamp-us/tea-fabrika/pull/2930, which also moves the supervisor walk out of
`supervisor.laws.test.ts`), and the crash word `stepped` gets (ticket 2929).

```ts
// The whole change, a sketch. Runner.ts, in `booted`, after `complete(begin)`:
// before
if (j?._tag !== "stepping" || j.attempt.letter !== letter) {
// after
// `complete` took the begin, and a begin opens only its own letter's attempt (law J14): this narrows the type.
if (j?._tag !== "stepping") {
```

## The answer

**The letter check can never fire.** Right after `complete(begin <pid>/init)` returns, the journal is `stepping` with
letter `<pid>/init`, always. Three facts, each with its line:

1. **`complete` only returns if the journal changed.** `complete` (`runtime/Runner.ts:785-791`) keeps the model it
   had, calls `send`, and fails with `LedgerError bad_row` when `send` hands back that same object. `send`
   (`Runner.ts:768-781`) runs `applyCell(supervisor, s, msg)[0]`, and `applyCell` just calls the one matching cell
   (`node_modules/@demlik/tea/dist/chunk-TKW44EIR.js:357-363`, no copy). So when `complete` returns, `supervision` is
   the begin cell's new object, saved and installed (`Runner.ts:777-778`).
2. **The begin cell makes a new object in one case only, and that case opens the begin's own letter.** The cell
   (`runtime/internal/supervisor.ts:399-412`) answers `unchanged(s)`, the same object (`supervisor.ts:234`), unless
   the journal is `idle` on the begin's process. Then it builds the attempt from the msg's own fields
   (`{ ...fields, seq: s.seq + 1 }`, so `letter` is `m.letter`), and for phase `"saved"`, which `booted` sends
   (`Runner.ts:1449`), the journal is `stepping` on that attempt. A `stepping` journal for another letter is not
   `idle`, so begin refuses it and `complete` fails first, before the check is reached.
3. **Nothing else writes the journal in between.** The read at `Runner.ts:1453` follows `complete` with no I/O
   between, and every writer of `supervision` runs under the runner's one permit: `booted` runs from `load`
   (`Runner.ts:1839`) inside `ready`, and every `ready` caller is inside `permit.withPermit` (the call wrapper at
   `Runner.ts:2632`, and `place`/`settle` at `:2476`, `:2496`, `:2546`, `:2576`). `step` says the same
   (`Runner.ts:1316`: "The permit excludes an active callback"). Even if another fiber did run in that gap, it could
   not move `stepping <pid>/init` to `stepping <other>`: that needs a `finished`, `abandoned` or `threw` for this
   attempt's seq, then a new `begin` from `idle`, a whole step.

That matches what the 2899 review saw: deleting the letter part left six runtime law files green. The same review found
begin's own `_tag !== "idle"` clause dead for a like reason.

So the plan removes the letter part, and adds law J14, which holds the supervisor promise the removal now rests on. The
`_tag !== "stepping"` part is also unreachable, but it stays: it is what narrows `j` to a `stepping` journal for
TypeScript, so `j.attempt` type-checks. It keeps its `LedgerError bad_row`, the same answer `complete` gives a journal
that refuses work.

## How others do it

- **Elm.** `update` is a pure function, and the caller uses the model it returns. Nobody re-checks the new model
  against the msg that made it: the update function's own tests hold that. Here the supervisor is a tea machine
  (`supervisor.ts:325`), so its law file is where the promise belongs, not a re-check in the runner.
- **Erlang/OTP.** The programming rules say "Do not program defensively": code trusts its inputs and lets a real
  break crash (https://www.erlang.se/doc/programming_rules.shtml, section 5.4). A `gen_statem` caller never re-reads
  the state to check the transition it just asked for.
- **This repo.** The 2899 review left begin's dead `idle` clause with a note rather than a law, and 0065 says the
  supervisor decides and the runner reports (`.kalfa/decisions/0065-program-processes-follow-otp.md`). A check in the
  runner that the supervisor did its job is the runner deciding twice.

## The shape

Product code: one line in `Runner.ts:1455` loses `|| j.attempt.letter !== letter`, and one comment line goes above it.
`letter` stays in use (`Runner.ts:1447`, the begin msg). Nothing else in product code changes. `supervisor.ts` is not
touched, so the 2927 lane cannot conflict.

The law goes in a new file, `runtime/internal/supervisor.begin.laws.test.ts`, not in `supervisor.laws.test.ts`:
https://github.com/kamp-us/tea-fabrika/pull/2930 rewrites that file's top and moves its walk out, so an edit there
would conflict. It uses the real `supervisor` and `applyCell`, as `supervisor.limit.laws.test.ts` does, with its own
small helpers (`boot`, `apply`), copied in shape, not imported (the limit file does not export them).

```ts
// A sketch of J14. The oracle is built from the begin msg, never from the reducer.
it("T2928 J14: a begin the journal takes opens exactly its own attempt; one it refuses leaves the same model", () => {
  const reached = new Set<string>();
  fc.assert(
    fc.property(cases, ({ name, model, msg }) => {
      reached.add(name);
      const [next] = applyCell(supervisor, model, msg);
      const takes =
        model.journal._tag === "idle" && model.journal.process === msg.process;

      if (!takes) {
        expect(
          next,
          `${name}: a refused begin is the same object, so complete fails`,
        ).toBe(model);
        return;
      }

      const { _tag: _t, ...fields } = msg;
      const attempt = { ...fields, seq: model.seq + 1 };
      expect(next.journal).toEqual(
        msg.phase === "fresh"
          ? { _tag: "checking", attempt }
          : { _tag: "stepping", attempt },
      );
      expect(next.seq).toBe(model.seq + 1);
    }),
    { seed: SEED, numRuns: RUNS },
  );
  expect(reached).toEqual(new Set(["a", "b", "c", "d", "e", "f"]));
});
```

`cases` is `fc.oneof` over the six generators below, each tagged with its id, so every class is drawn at the fixed seed
and the last line proves it. `SEED = 119120` and `RUNS = 600` (100 per class on average), as the limit file uses 119120.

## Generators

Each builds an idle model with the real reducer, `boot(pid)` then `k` (0 to 5) cycles of `begin saved` + `finished`
on that pid, so `seq` varies and is the reducer's own. The begin under test has a generated letter: half the draws are
`<pid>/init`, as `booted` sends, half `fc.string({ minLength: 1, maxLength: 40 })`. Build and `at` are generated as in
`supervisor.limit.laws.test.ts` `attempts`.

- `(a)` idle on the begin's process, phase `saved`. The begin is taken: `stepping` on its own letter. This is what
  `booted` relies on.
- `(b)` idle on the begin's process, phase `fresh`. Taken: `checking` on its own letter (A11 holds the letter only for
  a walk's fresh begins; this holds the whole attempt).
- `(c)` idle on another process (`fcProcessIds`, filtered to differ). Passes the `idle` check and reaches the process
  check: refused, same object.
- `(d)` `stepping` on the same process for another letter: the model above, then `begin saved` with a letter that
  differs from the one under test. This is the ticket's exact worry: a stepping attempt for a different letter just
  before `begin <pid>/init`. Refused, same object.
- `(e)` `checking` on the same process: the model above, then `begin fresh` on another letter. Refused, same object.
- `(f)` a journal that is no longer work: `(d)`'s model, then `threw` for its seq (`writing_exit`). Refused, same
  object.

Begin has two data checks, the `idle` tag and the process match. `(c)` passes the first and reaches the second.
`(d)`, `(e)` and `(f)` stop at the first (and would at the second too, as the 2899 review found).

## Laws

| Law      | Kind                                                                       | Inputs                    | Plant (product code that turns it red)                                                                                                                                                                                   | Red on                         |
| -------- | -------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| J14      | test, `supervisor.begin.laws.test.ts`                                      | generated, `(a)` to `(f)` | P1: begin's refused branch answers a copy, `[{ ...s }, []]`, for a non-idle journal (`supervisor.ts:401`). `complete` would then pass, and `booted` would read the old attempt: the very case the deleted check guarded. | `(d)`, `(e)`, `(f)`            |
| J14      |                                                                            |                           | P2: drop `\|\| s.journal.process !== m.process` (`supervisor.ts:400`)                                                                                                                                                    | `(c)`                          |
| J14      |                                                                            |                           | P3: the saved branch opens `stepping` on `{ ...attempt, letter: m.build }` (`supervisor.ts:410`)                                                                                                                         | `(a)`                          |
| J14      |                                                                            |                           | P4: the fresh branch opens `checking` on `seq: s.seq` (`supervisor.ts:409`)                                                                                                                                              | `(b)`, and A11 does not see it |
| existing | test, `runtime/RunnerInitTest.ts:225` (init throws, the crash is observed) | generated                 | none new: it keeps running `booted`, so the removal must leave it green                                                                                                                                                  |                                |

J14 is green on main as is: it holds behavior the supervisor already has. The laws commit adds it alone; the build
commit then removes the letter part, and every law stays green. Each plant runs on a scratch copy, never the branch.

No law can go red for the removal itself, because no input reaches the removed part: that is the finding. J14 is the
law that goes red if that ever stops being true, which is what the ticket's "or shown dead" half asks for.

## One value traced

Process `P`, a fresh load whose init throws:

1. `ready` (`Runner.ts:1825`) holds the permit, `live` is null, so `load` (`:1839`) runs `booted(init(null))`
   (`:1504`).
2. Init fails with a `ProgramDown` with no `source`, so `booted`'s catch runs (`:1439-1441`).
3. The journal is `idle { process: P }`, `seq` 7. `complete(begin { process: P, letter: "P/init", phase: "saved" })`
   runs. The cell (`supervisor.ts:399`) takes it: `stepping { attempt: { process: P, letter: "P/init", seq: 8, ... } }`,
   a new object, saved and installed (`Runner.ts:777-778`). `complete` sees a new object and returns.
4. `j` is that `stepping` journal. The tag check passes; the letter is `"P/init"` by step 3, so the deleted part would
   have been false too.
5. `observed(threw { seq: 8 })` records the crash (`:1463`), and the call fails with `down`.

If the journal had been `stepping { letter: "P/other", seq: 7 }` at step 3 (class `(d)`), begin answers the same
object, `complete` fails with `bad_row` at `Runner.ts:789`, and step 4 is never reached.

## Files

| File                                                                          | Change                                                              | Product lines expected                                                                          |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `next/packages/libfabrika/src/runtime/Runner.ts`                              | `booted`: drop the letter part at `:1455`, add the one-line comment | 2 (1 changed, 1 added); the file stays under its cap of 3291 in `.oxlintrc.json:229` (3284 now) |
| `next/packages/libfabrika/src/runtime/internal/supervisor.begin.laws.test.ts` | new: J14 and its six generators                                     | 0 (about 110 test lines)                                                                        |

No new rows in `layer-rules.json`: the `next-runtime` row's path `next/packages/libfabrika/src/runtime` covers the new
file, and it imports only what `supervisor.limit.laws.test.ts` already imports.

## Size

1. One slice, about 1 agent hour: the laws commit (J14, green on main, each plant run once and its red class written in
   the commit body), then the build commit (the `Runner.ts` line). Checks: `pnpm format`, `pnpm lint`, the new file
   and `RunnerInitTest`'s drivers by path, then `turbo run test typecheck --affected` and `pnpm check` once at the end.

## Words

No new domain word. J14 says "takes" and "refuses" as the supervisor's comments already do.

## Calls I made

- Remove the letter part rather than write a law for it: no input reaches it (above). 95% sure.
- Keep the `_tag !== "stepping"` part as the type narrowing, with a comment, rather than reshape `complete` to hand back
  a typed attempt. The reshape would touch `supervisor.ts` while the 2927 lane changes it, for no behavior change. 85%
  sure; if the owner wants no unreachable branch at all, that is a small follow-up ticket after 2927 lands.
- Law name J14: main's highest J law is J13 (`supervisor.laws.test.ts:1292`), and the open 2930 lane adds `T2927 L1`
  to `L4`, no J. The `T2928` prefix follows `supervisor.limit.laws.test.ts`'s `T2853 L1`. 90% sure the name is free at
  merge; the builder re-checks with `git grep -n "J14" origin/main -- next` before committing.
- A new law file, not an edit to `supervisor.laws.test.ts`, to stay clear of 2930. 90% sure.

## Open questions

None for the owner.

## Findings

1. **`booted` does not abandon a stuck attempt, so one failed save can leave a throwing init stuck on `bad_row`.** Not
   in this ticket and not proven by a run (about 75% sure, from reading). `step` abandons a pending `checking` or
   `stepping` attempt before its begin (`Runner.ts:1317-1323`); `booted` does not. Trace: `booted`'s begin opens
   `stepping P/init`, then the `threw` save in `observed` (`Runner.ts:1463`) fails on storage. Its error is mapped to
   `down` (`:1467`), so the call fails with the program's crash and the journal stays `stepping P/init`. The next call
   on the same runner skips the interruption capture (`woke` is already true, `Runner.ts:1250`), `live` is still
   null, so `load` runs init again, init throws again, and begin refuses the non-idle journal: `complete` fails with
   `bad_row` (`Runner.ts:789`), and the crash is never observed. Every call on that runner object repeats this until a
   new object wakes and its `ensure` captures the attempt as interrupted (`Runner.ts:1252-1272`). Worth a ticket with
   a stand-in store that fails one recovery save.

## What this plan cannot tell us

- The plants were not run; this step only reads. The laws commit runs each one.
- Fact 3 rests on every writer of `supervision` holding the permit. I checked every `ready` caller and every `begin`
  sender (`Runner.ts:1327`, `:1445`); I did not walk every `send` call site (35 in the file) for the permit.
