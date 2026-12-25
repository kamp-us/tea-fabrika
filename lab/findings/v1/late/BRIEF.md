# Late probes: one tiny check each

You are one of thirty workers. Your name is `q<N>-<role>`, given in your prompt. **Hard stop: 07:50 UTC** by
`date -u +%H:%M`. Push what you have at 07:49 UTC, finished or not. If your prompt names another time, this file wins.
You have about ten minutes of work. Work
alone: start no subagents. These probes are kept apart from the scored study.

## What to do, in this order

1. Make the folder `lab/findings/v1/late/q<N>-<role>/`. Write `NOTE.md` there with your prediction in two lines.
   Commit it and push to your branch `claude/late-q<N>-<role>` before anything else.
2. Set up only if you run code: `cd lab && npm install`, then
   `node candidates/joined/setup.mjs && node findings/edits/setup.mjs && node findings/author/setup.mjs && node findings/v1/setup.mjs`.
3. Write ONE tiny test file in your folder and run it from `lab/` with `npx vitest run <your folder>`.
4. Add to `NOTE.md`: the exact command, what you saw, or "not run" with the reason. End with one line on what
   this cannot show. Commit and push. Open no pull request. Send no message.

## Your role

- `example`: one minimal runnable example of the wanted behavior on the lab's code as it is. It passes or it shows
  the gap.
- `control`: the plainest way to get the same behavior with no special mechanism, on the same input. Independent of
  the example.
- `counter`: the smallest input that breaks the wanted behavior, or a note that you found none and what you tried.

## Your question

| N   | The wanted behavior                                                                                               | Where to look first                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | A lost Brief reply is sent again after a note was edited, and the count of notes does not change                  | `study/notes/{c2,rival}/open.ts`, `study/port.ts`                                    |
| 2   | The first version opens a record again after the new version only read a new state's default                      | `study/back/back.test.ts`, `study/reservations/maintainer/c2/`                       |
| 3   | Two tasks with the same words are told apart after one is moved                                                   | `study/futures/teach/`                                                               |
| 4   | A decision's line is reworded while its copy in the appendix stays, and the pointer does not pick the copy        | `study/futures/moment/`                                                              |
| 5   | Work sent by a preview that is later rejected stays local: the recorder of real requests sees 0                   | `study/futures/two-futures/`                                                         |
| 6   | Who sent a message is still known after one program forwards it to another                                        | `w-sender/`, `w-talk/`                                                               |
| 7   | A read for a note that is not there answers a typed `NoNote`, not `null`                                          | `study/notes/maintainer/c2/`, `candidate2/kalfa.ts`                                  |
| 8   | Undo never says it took back work that already ran outside                                                        | `../edits/lib/Scoped.ts`, `w-outside/`, `w-attack-undo/`                             |
| 9   | An Undo that was still good before an upgrade of the program is still good after it                               | `../edits/`, `w-replace/`                                                            |
| 10  | The count of real switches in the reservations client: the script has 40 moves and the last point does not switch | `study/reservations/client/run.ts`, `study/reservations/maintainer/*/change.test.ts` |

Paths are under `lab/findings/v1/`. Read only what you need.

## Rules

Change nothing outside your folder. Made-up data and recorders that send nothing. No paid calls, no outside
services. Public repo: no secrets, no personal names. Plain words, short sentences, no em dashes. End your commit
message with the attribution lines your session gives you.
