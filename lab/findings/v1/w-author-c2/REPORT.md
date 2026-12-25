# Three programs on candidate 2, by an author who did not build it

**Yes, I would choose this API.** Three programs (Calendar, Inventory, Room) took about five minutes of the lab's
clock, 395 lines, and 15 tests that pass. All three pages compiled on the first try, and 14 of the 15 tests passed on
the first run. The fifteenth was a question, not a bug. I read four example files and the test kit first, and opened
the kernel once and upstream once.

That speed is also the weak point of this evidence: I wrote by copying the builder's pages closely. See the last
section.

## The three worst things

1. **Nobody knows who sent a message.** A handler and a middleware see the payload and nothing else. So "only a member
   may say" checks a name the sender typed, and a non-member who writes another's name passes
   (`test/room.test.ts`, "WHAT THE API CANNOT SAY"). And "Undo of your own last message" cannot be said at all: the
   Undo contract's payload is `{ edit }`, so any click takes back the last edit, whoever made it. I wrote `unsay` by
   hand (12 lines) and it trusts `who` the same way.
2. **Undo is by whole state, and that decides how you must shape your state.** A held Undo button is refused as
   `changed` as soon as anyone else speaks, because the room's messages are one state
   (`test/room.test.ts`, "a held Undo button"). A family would give Undo by key, but a family has no list of its keys
   and a fold cannot be over a family (`Fold.make` takes `State`, the compiler says so). So an author picks one: a
   list that a fold, a read and a rule can walk, or Undo that survives other people's edits. Every one of my three
   programs picked the list.
3. **A rule on the contract does not cover every step, and a read cannot fail.** The never-below-zero rule is an
   `RpcMiddleware`, declared on four inputs. The timer's answer is a step too and is under no rule: a `Command`'s
   `onSuccess` has failure type `never`. And a read's code has failure type `never` while its contract accepts
   `error:`, so the contract can promise a failure no code can give. This is the smallest thing I found that the API
   cannot say: **a read that fails with a typed failure** (`stock("no such item")` must answer zeros).

## The counts

| Program   | Contract lines | Code lines | Casts | `as const` | Payloads typed by hand | Kernel or upstream opened | Compile errors I could not read | Wanted and not found |
| --------- | -------------: | ---------: | ----: | ---------: | ---------------------: | ------------------------: | ------------------------------: | -------------------: |
| Calendar  |             44 |         94 |     0 |          0 |                      0 |                         0 |                               0 |                    1 |
| Inventory |             39 |        115 |     2 |          1 |                      0 |                1 (kernel) |                               0 |                    4 |
| Room      |             32 |         76 |     3 |          0 |                      1 |              1 (upstream) |                               0 |                    3 |

Lines are counted after `oxfmt`, from the `the contract` mark to the `the code` mark, and from there to the end.
Tests: 277 lines, 15 pass (Calendar 4, Inventory 5, Room 6). `npx tsc --noEmit -p findings/v1` is clean.

No compile error came up while I wrote the pages. I then made six on purpose (see `LOG.md`, Probes). All could be
read, but four of them point at the `toLayer(` line and not at the handler, with the cause four to seven lines down
and the same `exactOptionalPropertyTypes` hint on each line.

## Every stumble, with the line that caused it

**Calendar**

- Wanted and not found: a way to keep a repeat other than by hand. Not the API's job, I think. One state with a
  `weekly` flag was right (`Calendar.ts`, `meets`).
- No stumble in the API. Undo of a move: `const edits = (yield* Undo.make("edits")).over([entries], { restores: [] });`
  plus two spreads. I do not know what `restores: []` means. I copied it.

**Inventory**

- A cast: `Object.entries(step.after.stock as typeof Stock.Type)`. A fold is given its states as `unknown` by name.
  The state's own name as a string (`step.after.stock`) is not checked: a typo there is `undefined` at run time.
- A cast: `}) as never,` at the end of `NeverBelowZero.of(...)`. A middleware that reads a state does not fit the
  type upstream gives it. I copied the cast from `guards.ts` without knowing what it hides.
- Opened the kernel: `candidates/joined/kalfa/Command.ts`, to learn if a `Command` can fail or be dropped. Jobs shows
  only `run` and `onSuccess`.
- Wanted and not found: a timer. `run: () => Effect.promise(() => outside.hold ?? ...)` is a promise the test holds.
  A real "30 minutes from now" needs a clock in `run`, and I did not learn what a reopen does to a sleep half done.
- Wanted and not found: a way to drop the timer when the hold ships. The answer still comes, and `onSuccess` must
  look and do nothing (`settle` returns `undefined`).
- Wanted and not found: an event from a fold. "Bolts are low" is the natural event here. A fold is pure and cannot
  emit, so `low` is an output a caller must poll.
- Wanted and not found: the rule over the timer's step (worst thing 3).
- A surprise that is good: Undo of a `reserve` is `Blocked` with no line of mine, since the step asked for outside
  work. A surprise I did not chase: `receive` after that may be blocked too.

**Room**

- A payload typed by hand, and a cast: `const { who } = payload as { readonly who: string };`. The middleware gets
  the payload as `unknown`, though the contract knows its schema.
- A cast: `}) as never,` on the middleware, as above.
- A cast: `step.after.messages as ReadonlyArray<Message>`, as above.
- Opened upstream: `node_modules/effect/src/rpc/RpcMiddleware.ts`, to learn if a middleware gets the payload.
  `guards.ts` reads only `rpc`.
- Wanted and not found: the sender (worst thing 1). What it costs: `who` in every payload (4 inputs), a check that
  trusts it, and an own `unsay` in place of the library.
- Wanted and not found: Undo under the member check. `undo` has no `who`, so `Member` cannot stand over it. I left
  Undo outside the check, so a non-member can take back a member's message.
- Wanted and not found: Undo that outlives another person's edit (worst thing 2).

**All three**

- `reads: {}` and the `query` helper: the test reads with ``p.p.view(`read:${tag}`, payload)`` through `as any`.
  A caller has no typed way to ask a read. I copied the helper into each test.
- The code of a declared middleware may be left out and the page compiles. It is refused when the process opens
  (`../test/guards.test.ts`, "has no code").
- The same message id twice answered the same and wrote once, in all three, with no code of mine.
- A reopen kept everything, in all three, with no code of mine.

## What this cannot tell us

- **I copied.** I had the builder's pages open and wrote the same shapes: one list state, `Sequence`, the Undo line,
  the search fold. An author with only a reference page, or a program far from Notes, Bank and Jobs, is not tested.
- **It was fast, so little was tried.** About five minutes on the lab's clock. No program here has two processes,
  a real clock, a large state, a schema change between versions, or a caller that is not the test kit.
- **The casts I copied may hide real faults.** I do not know what `as never` on a middleware lets through.
- **The compile errors were made on purpose,** small and one at a time. A real page with two faults at once may read
  far worse.
- **I did not measure cost.** The room's search fold builds the whole index again at each step, and each list is one
  state that is read and compared whole.
- **"Would I choose it" is against nothing.** I wrote on no other candidate tonight.
