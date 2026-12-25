# The withheld change: ask for a failed build again

Authors do not see this before they build. A maintainer gets the list below and the two builds.

A person may ask the runner to do a failed build again. Each run of a build is an attempt, counted from 1.

- Every build saved before the change is at attempt 1. Nothing saved is lost or rewritten by hand.
- A new input `again` with `{ build: string, who: string }`. `ok` is `{ build, attempt }` with the new attempt's
  number. `failed`, the first that applies: `Unknown` with `{ build }`, `Closed`, `Waiting` when the newest attempt
  has no result, `Passed` when its outcome is `passed`.
- After `again` the build has no result: `outcome` is `null`, and it is in `waiting` and not in `inbox` or `mine`.
  Its state is `waiting`. The person who took it is kept, so when the new result comes the state is `taken` again
  with no new take. A build nobody took becomes `ready`. A snooze is cleared.
- `result` may carry `attempt: number`. With no `attempt` it means attempt 1, so the old runner still works. A
  result for an attempt that is not the newest is `failed` with `Stale` and `{ attempt }`, the newest attempt's
  number, unless it repeats the outcome that attempt already has, which is `ok` again as before. `Stale` comes
  after `Closed` and before `Settled`.
- New announcements: `asked-again` with `{ build, who, attempt }` once for each `again` that worked, and for
  attempts above 1 `finished-again` with `{ build, outcome, attempt }` once for each attempt that got a result.
  Announcements from before the change stay as they were, in their places. `finished` is still once per build.
- A new question `attempts` with `{ build }`: `[{ attempt, outcome }]`, rising, `outcome` `null` for one with no
  result, or `null` when the build was never asked. The old questions keep their exact shapes.
- Every input and question of the starting behavior gives the same reply as before to a client that never sends
  `again`.

**The lost reply and the reopen in the middle**

1. On the first version: `web-41` is asked, the runner sends `result` `failed` under id `r1`, and the reply is
   lost. The program is closed. The changed version opens the same folder.
2. A person sends `again` under id `a1`. The reply is lost. `reopen`. The person sends `a1` again: the first reply,
   `{ build: "web-41", attempt: 2 }`. The attempt is 2 and not 3, and there is one `asked-again`.
3. The runner sends `r1` again: its first reply, `ok` with `{ build: "web-41", outcome: "failed" }`, not `Stale`.
   Nothing changes: the build is still `waiting` at attempt 2.
4. The runner sends the same payload under a new id `r2`: `ok` again, since attempt 1 already has that outcome.
   The old runner sends `passed` with no `attempt` under `r3`: `Stale` with `{ attempt: 2 }`.
5. The runner sends `{ build: "web-41", outcome: "passed", attempt: 2 }` under `r4`, then `reopen`: `attempts` is
   `[{ attempt: 1, outcome: "failed" }, { attempt: 2, outcome: "passed" }]`, and `again` is now `Passed`.

The old client, unchanged, must still play across the switch at every point of its script.
