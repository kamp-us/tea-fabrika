# The matched study and the three futures

Asked for by the engineering chief on [the ticket](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8058874249),
with [these controls](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8058813360). This file was
written and pushed before any worker of the study started. The 23 workers before it (`../w-*/`) began before these
controls and are not part of it.

## The question

Can someone who did not design Kalfa write a useful program, and then hand it to someone else to change?

**The engineering chief's prediction, fixed first:** the simpler author API helps on the first build and loses its
advantage when someone else has to change the program.

## What is compared

- **Candidate 2:** [`../candidate2/`](../candidate2/) (`kalfa.ts`, examples in `pages.ts` and `guards.ts`, `Fold2.ts`,
  `UndoContract.ts`), with the Undo library `../../edits/lib/Scoped.ts`.
- **The rival:** [`../rival/`](../rival/) (`Machine.ts`, examples in `pages.ts`, `Undo.ts`, `Others.ts`).

Both at the revision this file was pushed in. An author may read its own API's folder, the test kit
(`../test/kit.ts`) and the kernel under it. No author may read a `w-*` folder, the other API's folder, another
worker's folder, or the ticket.

## The unit and the measure

The unit is one matched application: the same behavior built once on each API. Two applications, chosen before any
result: **Notes with a brief** (replacement) and **room reservations** (contention). Build inbox and outline were
dropped for want of session slots, not for any result.

**Primary measure:** after a fresh maintainer makes the withheld change, does the unchanged public client still work,
and do all required behaviors survive a reopen? The first unassisted build is recorded apart. Outcomes are shown as
pairs, with ties, unfinished pairs and reasons. No winner from counts of tests.

## Roles, five for each application

| Role                  | Does                                                                                                                                                                                                             | Sees                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Client author         | the calls a caller makes and the replies it must get, as data, through [`port.ts`](./port.ts)                                                                                                                    | `SPEC.md`, the port. No implementation                          |
| Tester                | checks that run against any implementation of the port: a normal case, restart, replay, and a known-good and a deliberately wrong implementation as controls. Also the checks of the withheld change, kept apart | `SPEC.md`, the port, the withheld change. No implementation     |
| Author on candidate 2 | the application and an `open` for the port                                                                                                                                                                       | `SPEC.md`, the port, candidate 2                                |
| Author on the rival   | the same                                                                                                                                                                                                         | `SPEC.md`, the port, the rival                                  |
| Maintainer            | the withheld change, on both versions, in the order below                                                                                                                                                        | both authors' folders, the change, the pinned client and checks |

Same model for every role (the lab's default for a child session), same wording between the two authors of a pair
but for the API's name and folder, same time. The withheld change is in no file at the authors' revision.

## Order

Drawn before the start with `random.seed(4078)` and `random.sample(['candidate 2', 'the rival'], 2)`, which gave
candidate 2 first: the maintainer of **Notes** changes **candidate 2** first, then the rival. The maintainer of
**reservations** takes the other order: **the rival** first, then candidate 2.

## Known exposure, written before the start

- Both APIs ship a Notes example of their own, so the Notes pair is not an independent build on either side. It is
  kept because the change (replacement under a brief) is the one the first programs need. Reservations has no example
  on either side.
- The director wrote the port and both `SPEC.md` files, having built candidate 2 and the rival. The client authors
  write the calls and replies.
- The 23 earlier workers' folders are in the tree. Authors are told not to read them, and cannot be stopped.

## The three futures

Exploratory, kept apart from the scored comparison. For each, a builder studies a historical system and makes a small
working demonstration, and a skeptic writes the simplest thing we can do today and fixes, before seeing the demo, a
test that could disprove the demo's advantage. Both get the same scenario and the same saved input:
[`futures/moment/input.json`](./futures/moment/input.json), [`futures/two-futures/input.json`](./futures/two-futures/input.json),
[`futures/teach/input.json`](./futures/teach/input.json). Scripted actors cannot show that people prefer it.
