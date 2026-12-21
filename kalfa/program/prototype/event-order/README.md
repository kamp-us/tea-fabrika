# Flow event order trial

[The event order question](https://github.com/kamp-us/tea-fabrika/issues/3788) asks which of two
independent results goes first and what happens if the flow ends while a review is about to start.
This throwaway trial compares the choices considered before and during the design. It uses ordinary
programs with no dependencies on the Fabrika pack's programs.

The project rulings reached during the trial are recorded on the ticket.

- [Read results in saved order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900687040).
- [Read results already waiting before releasing new work](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900750415).
- [Reject conflicting endings](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900768386).

## Repeat the trial

From the repository root, use Node 26.13.0.

```sh
node --version
pnpm install --frozen-lockfile
```

The older scripts read three historical Git objects without checking them out. If any are missing,
fetch those objects from the repository on GitHub.

```sh
git fetch origin 36f6ef706e22f01e2b6cbede19a982ff1419d917
git fetch origin 8bfa1ebdbe4eafd083eee6eddac0ac28f5358941
git fetch origin 4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac
```

The experiment assertions run with these commands. Each script exits with an error if an assertion fails.

```sh
node kalfa/program/prototype/event-order/old.mjs
node kalfa/program/prototype/event-order/check.mjs
node kalfa/program/prototype/event-order/replay.mjs
node kalfa/program/prototype/event-order/scan.mjs
node kalfa/program/prototype/event-order/index.mjs
node kalfa/program/prototype/event-order/handoff.mjs
node kalfa/program/prototype/event-order/busy.mjs
```

For the human walkthrough, open [index.html](./index.html) in a browser, pick a case, then
run its actions or try your own. It compares the policies side by side using a static in-memory
model. Its restart action preserves saved state within the page. Reloading the page resets it.
The terminal scripts use the real local SQLite Ledger where indicated below.

External provider cost was $0. All example charges are simulated.

## What was checked

[race.fab](./race.fab) has two checks of the same commit. A passing CI check can send a paid review
request. A canceled docs check ends the flow. Variants treat cancellation as a notice or
send a review and end on one occurrence. A notification can arrive late, repeat or never arrive.

- [old.mjs](./old.mjs) loads the [original reducer and parser](https://github.com/kamp-us/tea-fabrika/tree/36f6ef706e22f01e2b6cbede19a982ff1419d917/kalfa/program/prototype/flow-run).
  It reproduces three failures. Reversed delivery loses an earlier occurrence, the first of two endings
  wins by written order, and the order of independent events changes how exhausted caps behave.
- [check.mjs](./check.mjs) uses the [earlier compiler](https://github.com/kamp-us/tea-fabrika/tree/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run)
  and [reader](https://github.com/kamp-us/tea-fabrika/tree/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser).
  Both parse the variants. The existing compiler catches missing routes and fields. An additional
  collision check rejects two possible endings, or a question with an ending, even when they are
  cap fallbacks. It permits exclusive alternatives on one edge, checks shared refill counts and
  treats different refill histories conservatively.
- [replay.mjs](./replay.mjs) compares notification-led and saved-order routing across real SQLite
  reopens before and after the parent saves its choice. Only the former can change the proposed choice
  with a changed notification. The latter processes cancellation first if saved first. Both preserve
  a committed choice. Repeating a saved turn adds no new occurrence. Two emissions from one turn and
  an equal new turn get three different send IDs. One occurrence can save a send and an ending in
  one parent turn. The ended owner makes that send ineligible.
- The same replay compares releasing sends immediately with waiting for results saved before the
  parent's turn. The waiting approach holds a send for an already saved cancellation or notice.
  A notice clears the hold. A quiet child or a cancellation saved after the parent turn does not
  extend the original boundary.
- [scan.mjs](./scan.mjs) tries reading the first unread event per source using the existing
  `RemoteLedger.read` interface and compares it with one local transaction. A single pass can miss
  a cancellation written after an initially empty read. Rechecking early empty sources fixes the
  tested race. Across 128 write schedules, every selected occurrence matches the transaction oracle.
  Empty observations may need another check. A failed read means the parent waits for evidence.
  With 128 sources and only the last reporting, the search makes 255 read calls. A mixed history
  with 257 non-event rows exposes 515 rows since the quiet source gets read twice.
- [index.mjs](./index.mjs) is an optional comparison using a private reference stream with one row
  per child publishing turn. Real Ledger admission and SQLite write the reference and original
  together. A refusal rolls both back, an exact retry adds neither and forged references are
  rejected. The three occurrences from two publishing turns take six reads even with 128 possible
  sources. This trades an extra row per publishing turn for fewer reads. Trusted ownership and
  publication are fixtures. The saved-order search requires no global Ledger API.
- [handoff.mjs](./handoff.mjs) tests saved intent, accepted inbox entry, handler taking the message,
  paid admission and late usage as distinct facts. A stop after acceptance preserves the original
  receipt and distinguishes untouched work from handling with unknown outcome. A revoked grant stays
  refused on retry even after regrant. A pause holds new work for rechecking. A delayed admission reply
  cannot start a retired attempt. After a paid attempt was claimed, a repeated late result records
  one simulated $0.40 usage entry and creates no new route.
- [busy.mjs](./busy.mjs) models eight rounds of four work slots while a busy flow keeps receiving input.
  Serving it first makes 32 decisions and leaves the other flow's eight accepted items untouched.
  Serving both gives 24 busy-flow decisions and handles all eight of the other flow's items.
  A stop after the first route keeps the other seven as history. A reader that missed all seven
  notifications recovers them on reopen with no repeated or skipped decision.

## What the trial cannot tell us

The scanner assumes stable, complete, authorized source identities and strictly increasing positions in
one Ledger. The replay uses fixed program identities and streams containing published turns. The handoff
uses simulated credentials, permissions and Mac attempt state. The busy test uses fixed schedules and
counts opportunities rather than elapsed time. Real network reads, prompt calls, provider billing,
arbitrary mixed journals, process signals and a live multi-flow scheduler are outside the trial.

The [outside research](../../../../.kalfa/research/flow-event-order-precedents.md) covers Erlang, Elm,
Linux readiness, Discord, SQLite, SCXML and Temporal and gives primary sources for their guarantees.
