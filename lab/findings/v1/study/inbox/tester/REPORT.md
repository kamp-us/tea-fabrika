# Build inbox: the tester's report

**The answer.** 121 checks: 56 of the starting behavior and 65 of the withheld change. All 121 pass on the good
controls. All 8 planted faults are caught, each by at least one check. No fault went uncaught.

## The checks

- `startChecks(name, open)`: 56 checks. 25 plain ones, the same 25 again with a `reopen` after every input, and 6
  with two callers at the same moment (`Promise.all`).
- `changeChecks(name, before, after)`: 65 checks. 9 of the change itself, each across a switch of version on one
  folder, and the 56 starting checks again on a folder that the old version opened first.
- `startList` and `changeList` give the same checks as data (`{ name, run }`), so a control can run one body.
- Each check makes its own folder under the system's temporary folder, closes what it opens and removes the folder.
- Almost every check ends with a `reopen` and compares all that a caller can see, before and after: the
  announcements and every question for the names and times the checks use.
- Every declared failure is sent through one helper that also proves it changed nothing.

## The controls

`core.ts` is the control implementation, plain TypeScript, saved as `inbox.json` in the folder. `good.ts` is the
starting behavior, `goodChanged.ts` the change, and `wrong.ts` the wrong versions. A wrong version is the good one
with one branch switched, not a copy of the text: one flag in `core.ts` for each fault. I chose that for time, and
so that a wrong version cannot drift from the good one by accident.

`controls.test.ts` is green as a whole: 129 tests, the 121 checks and one test for each fault. The test of a fault
runs every check body and expects the named check to reject.

| Fault                        | What is wrong                                   | Checks that fail | The check named in `controls.test.ts`                             |
| ---------------------------- | ----------------------------------------------- | ---------------- | ----------------------------------------------------------------- |
| `replay-runs-again`          | a message id sent again runs again              | 5 of 56          | the same message id again gives the first reply and nothing new   |
| `reopen-loses-announcements` | announcements are not saved                     | 38 of 56         | the whole history: every announcement once, in order              |
| `two-takers`                 | a taken build can be taken by a second person   | 7 of 56          | race at the same moment: two people take one ready build          |
| `result-after-close`         | a result is accepted after the close            | 8 of 56          | race in order: close, then result                                 |
| `failed-ask-announces`       | an `ask` that fails with `Known` announces      | 3 of 56          | ask: Known with the state, in every state, and it changes nothing |
| `again-announced-twice`      | one `again` announces `asked-again` twice       | 5 of 65          | the lost reply and the reopen in the middle, steps 1 to 5         |
| `no-stale`                   | a result for an old attempt lands on the newest | 2 of 65          | result with an attempt: none means 1, an old attempt is Stale     |
| `again-drops-holder`         | `again` forgets the person who took the build   | 1 of 65          | again: a taken build keeps its person                             |

`again-drops-holder` is caught by one check only. That is the thinnest cover in the set.

## Details the specs leave open, which the checks do not look at

Starting behavior:

- The reply to an input or a question whose name the spec does not list.
- A payload with a missing or wrongly typed field, other than `until`. For `until` only `-1`, `-2` and `1.5` are
  checked: a string or a missing `until` is not.
- The same message id sent again with a different input or payload.
- Whether a failure with no fields has a `data` key at all: `data` absent and `data: undefined` both pass.
- The order of keys in a reply. Extra keys are not open: each reply is compared whole.
- Who wins a race at the same moment. The checks take either winner and ask that the two replies, the state and
  the announcements agree.
- The place of the loser's reply in time: only the final picture is compared.
- A snooze by the same person with a new `until` on a `ready` build that another person snoozed (anyone may).
- `now` that is not a whole number, and an `inbox` or `mine` question with no `now`.
- Whether `close` on an already closed build by a third person changes the `by` of the `closed` announcement: the
  checks do ask that there is still one `closed`, with the first closer.

The change:

- Whether the `ok` of a `result` that carries `attempt` also carries `attempt`. The checks match `build` and
  `outcome` only for those. A `result` with no `attempt` must give exactly `{ build, outcome }`.
- A result for an attempt above the newest, or an `attempt` that is 0, negative or not a whole number.
- `attempts` asked of the OLD version: not checked.
- Whether `again` by a person who is not the holder of a taken build is allowed. The change lists no `NotYours`
  for `again`, so the checks expect it to work.
- Whether a repeat of an old attempt's outcome on a CLOSED build is `Closed` or `ok`. The change says `Stale` comes
  after `Closed`, so the checks expect `Closed` for a non-repeating old result on a closed build, and do not send
  the repeating one.

## Choices I made alone

- The change checks run the old inputs on the new version with a history from the old one, and compare the full
  list of announcements, so old announcements must stay in their places.
- A race of two `again` at the same moment is checked (one new attempt, the other `Waiting`), though the change
  does not name it as a race. It follows from the `Waiting` failure.
- Two more races of the starting behavior are checked because the failures imply them: two results with two
  outcomes, and two asks of one name.

## What this cannot tell us

- The controls share one core, so a fault in my reading of the spec is in the good version and the checks alike.
  Nothing here was run against either author's build.
- The good control does all its work in one turn of the event loop. Its races at the same moment are never truly
  interleaved, so the `Promise.all` checks are proven able to fail only through `two-takers` and
  `failed-ask-announces`, not through a real lost update.
- `reopen` in the control reads the file again. It does not kill a process.
- `npx tsc --noEmit -p findings/v1` reports no error in this folder. It does report errors in
  `findings/v1/x/ids/Things.ts`, which is not mine and which I did not read or change.
- `pnpm lint-prose` was not run: the link checker is not on this box.

## End state

- Branch: `claude/study-inbox-tester`
- Commit: the one that adds this folder (its hash is in the session's last message).
- Checks: 121 (56 start, 65 change). Faults planted: 8. Caught: 8. Not caught: 0.
