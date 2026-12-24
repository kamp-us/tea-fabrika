# Ask probe, step 1: who asks, and what is promised

Read at main `05b32921d219677aef36429b48c27d032dfe6cfe`. No product file is changed on this branch. Corrected after the prototype ran: the first
version missed the OS as a reader of the reason, the laws of the openings, the laws of `Tickets.integration` in the app, and G24 to G26.

## Callers

| Name                                         | Used by                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `Program.ask`, straight in the step          | `read_ticket`, `file_ticket`, `record_evidence`, `drop_criterion`, `reopen_criterion`                  |
| `Program.ask`, inside a `Tool.make`          | `assign_ticket` (its tool lists `Program.Refused` as its `error`)                                      |
| `new Program.Refused` by hand, with no `ask` | `read_change_request`                                                                                  |
| `Program.AskWait`                            | `kalfa/os/src/Bindings.ts` gives it the `scripts.ask-wait` setting. No app opens that layer yet (4009) |
| `Program.refusal`, a field of a contract     | the six above, and `pending_updates`                                                                   |

All program paths are under `.kalfa/packs/fabrika/`. The laws also use `ask` in made-up programs: in `kalfa/program/src` the tests `Refused`,
`ProcessLedger.openFirst`, `ProcessLedger.fault`, `ProcessLedger.given` and `cloudflare/Registered.supervision`, and in `kalfa/os/src` the
test `OpenFirst.integration` and the supports `Requests` and `RoomFlow`. `unassign_ticket`, `reserve`, `check_plan` and `verify_landing` use `Program.retryWhile`
instead, which has no end (4327).

## What the runner knows of it today

| Place in `kalfa/program/src`                     | What it knows                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `internal/process.ts`, `step`                    | a typed error that is `instanceof Refused` ends the program, if it answers once and is no script. The end and the reason are one record    |
| `internal/machine.ts`, `Ended.refused`           | the private reason beside that end (`reason`, `waited`), and `Model.refused`, the mark that this end has no output                         |
| `internal/ledgerPublications.ts`                 | the bare end is valid only beside that mark, and only for a program that answers once. `deliveryResults` gives the reason to the sender    |
| `cloudflare/internal/runner.ts`                  | writes such an end to the output stream as refused                                                                                         |
| `internal/given.ts`                              | hands `AskWait` from the host to each process, and hides it from a reader of outputs                                                       |
| `internal/tool.ts`, `mayRetry`                   | asks the host's guard whether the sender may still ask, and waits while the job is paused. `ask` and `retryWhile` use it. It is not public |
| `kalfa/os/src/SendResult.ts`, outside the runner | reads `reason` and `waited` by name, and turns them into the sentence the sender reads. `SendExport.ts` uses it too                        |

## The guarantees

"No law" means that I searched the tests for it and found none.

| #   | Guarantee                                                                                                                                                                   | Law today                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| G1  | A refusal ends a program that answers once. Every other typed error leaves each program open, also one named `Refused` (decision 0005)                                      | RF1                                                                                                                                 |
| G2  | That end keeps no write, output or event of the step, only the bare `ended`                                                                                                 | RF1. A timer started in the step: no law                                                                                            |
| G3  | The end and its reason are one record. A crash before or after it leaves one end, and the first saved answer stands                                                         | RF2                                                                                                                                 |
| G4  | The bare end is the same for all three reasons                                                                                                                              | RF1, S7, T2, C1, TS3                                                                                                                |
| G5  | Only the one whose message it answers reads why                                                                                                                             | E29 (memory), TS3 (real file, one person)                                                                                           |
| G6  | A script ends on it at one, two and three levels, or takes its line for `ended`, never the one for `failed`                                                                 | SR1                                                                                                                                 |
| G7  | An unavailable provider is asked again, in both forms (`failed` with `unavailable`, and bare), up to the limit, with a last try at the limit, and gaps of 6 seconds at most | RF3, K7, E5                                                                                                                         |
| G8  | `denied` and `invalid` end it at once, after one call                                                                                                                       | RF3                                                                                                                                 |
| G9  | The limit is one minute by default, a host can set it, and zero means one try                                                                                               | RF4, O8, C5 (`ProcessLedger.given`)                                                                                                 |
| G10 | Before each try after the first the host checks the sender again. One who lost access is refused as `denied`, and the provider hears nothing more                           | RF6                                                                                                                                 |
| G11 | A paused job asks nothing more until it goes on                                                                                                                             | P6 (`ProviderPause`), for `assign_ticket` and with `retryWhile`'s callers. For a direct caller: no law                              |
| G12 | Each try is the same request with the same delivery id                                                                                                                      | AN1 for one try. For more tries: no law                                                                                             |
| G13 | Inside a tool: one use, one key, and a refusal saved before a crash ends the next life without asking again                                                                 | RF8                                                                                                                                 |
| G14 | A program that catches the refusal goes on with its writes                                                                                                                  | RF7                                                                                                                                 |
| G15 | Types: a refusal left in the answer does not fit the program's results                                                                                                      | RF5                                                                                                                                 |
| G16 | Only a program that answers once uses `ask`, and each such program ends on every answer of its contract                                                                     | AN2, AN1                                                                                                                            |
| G17 | A program with an event that is not final, with none, or a script goes on after a refusal                                                                                   | RF1, S7 (`ProcessLedger.publications`). A script whose own step fails this way: no law                                              |
| G18 | The refusal is still reported once to Effect's `ErrorReporter`                                                                                                              | RF1                                                                                                                                 |
| G19 | On Cloudflare a refused step cut before its output was written is told as refused, never as an answer                                                                       | C8 (`Registered.recovery`), A15                                                                                                     |
| G20 | A provider that acted before its reply was saved is asked again with the same delivery id, so it can answer from its record                                                 | K2, K3, E4 (`Tickets.integration`) and R4 in the app. In `kalfa/program`: no law                                                    |
| G21 | A restart of the process starts the minute again                                                                                                                            | O3 (`ProcessLedger.openFirst`): after up to three closings the minute is whole again. K3, K9 for a job that goes on after a restart |
| G22 | An old journal, with no `refused` field, reads as before                                                                                                                    | written in 4331, no law                                                                                                             |
| G23 | A hidden ticket and a missing one read the same                                                                                                                             | R5. It is the provider's, and `ask` has no part in it                                                                               |
| G24 | A project opens without waiting for a long ask. The ask gives up after that opening, once, in an init too. A stop ends it                                                   | O3, O4, OF1, K9                                                                                                                     |
| G25 | When the host cannot check a later try, that is the host's trouble: no end is saved                                                                                         | DE10 (`ProcessLedger.fault`)                                                                                                        |
| G26 | What a typed error holds is not saved when it is failed straight in the step (a tool's listed error is saved)                                                               | RF1                                                                                                                                 |

## First check

`Refused.test.ts`, `ProcessLedger.publications.test.ts` and `ProcessLedger.given.test.ts` on that commit: 32 laws, all pass.
