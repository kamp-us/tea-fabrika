# Can `Tool.make` and Effect replace `Program.ask`?

For https://github.com/kamp-us/tea-fabrika/issues/4078. Read and run at main `05b32921d219677aef36429b48c27d032dfe6cfe`. No product file is
changed on this branch: each form is a patch file, and `run.sh` applies it in a git worktree of its own.

## Answer

**No.** `Tool.make` and Effect cannot replace all of it. `Program.ask` is three things, and only the first can leave:

| Part                                                                                                         | Can it leave Program?                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asking again for up to a minute (`ask`, `AskWait`)                                                           | **Yes.** It works as the host's own wrapper around its provider. It costs what "What it costs" says                                                                         |
| Asking the host whether the sender may still ask, before each later try (`mayRetry`)                         | **Only if Program opens it to hosts.** It is private today. The one public way in, `Program.retryWhile`, answers a lost access by dropping the step, and the job stays open |
| Ending the job with nothing written, a bare end in the room, and the reason for the sender alone (`Refused`) | **No.** Only the runner can write that record, and it needs a mark to know when                                                                                             |

So `Program.ask` as a function can go, and `Program.Refused`, or some other mark with the same meaning, stays. The runner needs nothing of
`AskWait`.

## The smallest counterexample

A program that answers once, one message, one provider. The provider answers `denied`. The wish: the job ends, nothing is written or shown, the
room reads one bare end, and only the sender reads `denied`. On main, without `ask` or `Refused`:

| What the program does                                        | What comes of it                                                                     | Law |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | --- |
| fails with its own typed error, straight or from `Tool.make` | the job stays open: the original hang                                                | W1  |
| `Process.finish`                                             | ends as a success, and nobody reads why                                              | W2  |
| a final event with the reason                                | the whole room reads the reason                                                      | W3  |
| a defect or an interrupt                                     | the life dies, no end is saved, and the step runs again                              | W4  |
| `Effect.retry` inside a tool                                 | 21 calls, and the host is never asked whether the sender still has access            | W5  |
| `Program.retryWhile`                                         | stops when access is lost, but the job stays open, and the program cannot catch that | W6  |

The fresh reviewer built the nearest public way (V1 to V3): a bare final event of the program's own, and the reason put in a private box that the
host would have to build. It ends once, writes nothing and keeps the reason out of the room, at every cut. It is still another ending: it shows
an output, it is saved as an answer and not as a refusal, nothing is reported, and it stays open when access is lost between two tries.

## The two forms

1. **policy-out** (`1-policy-out.patch`). The loop and `AskWait` leave Program. A new `askAgain` in `fabrikalfa/app` wraps the four provider
   services that the ticket host installs. (`drop_criterion` and `reopen_criterion` have no installed provider on this main.) The six programs fail with `new Program.Refused(...)` by hand. `mayRetry` becomes an export for hosts.
2. **general-end** (`2-general-end.patch`, on top of 1). Program knows no refusal at all. Any typed error whose class is marked `final: true`, as an
   event is, ends a program that answers once, and its value goes to the sender. `Refused` is declared by each program.

|                                           | today                                  | policy-out                                     | general-end                                        |
| ----------------------------------------- | -------------------------------------- | ---------------------------------------------- | -------------------------------------------------- |
| Programs that call `Program.ask`          | 6                                      | 0                                              | 0                                                  |
| Programs that fail with a refusal by hand | 1                                      | 7                                              | 7, each with a class of its own                    |
| Public names in Program                   | `ask`, `AskWait`, `Refused`, `refusal` | `Refused`, `refusal`, and `mayRetry` for hosts | `mayRetry` for hosts, and a new meaning of `final` |
| What the runner knows                     | the class `Refused` and its two fields | the same                                       | the mark, and "some JSON"                          |
| Product files against today               |                                        | 15 files, +148 −86                             | 20 files, +217 −128                                |

Neither form removes lines overall. A program may import only `@kalfa/program`, so what leaves Program is copied into each program.

## What holds, on each form

The real `read_ticket` (asks straight in the step) and `assign_ticket` (asks inside a tool) run through the same fixed schedules on all three. Against
today, the provider hears the same calls at the same milliseconds, and the same messages are saved (C1).

| Guarantee ([INVENTORY.md](./INVENTORY.md))                                                              | Checked by                                     | policy-out                                                                                           | general-end                                                                       |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| G1, G17, G18, G26 only a refusal ends, only a program that answers once, reported once, no secret saved | RF1                                            | holds                                                                                                | **weaker**: E1, E2, E3 below                                                      |
| G2 no write, output, event or timer of the step                                                         | RF1, S1, S11                                   | holds                                                                                                | holds                                                                             |
| G3 end and reason in one record, at a cut before and after every journal write                          | RF2, S4 (128 cuts)                             | holds                                                                                                | holds for the ticket programs. **Broken** for a tool that lists a base class (E3) |
| G4, G5 a bare end for the room, the reason for the sender                                               | RF1, S7, E29, TS3                              | holds                                                                                                | holds                                                                             |
| G6 a script ends or takes its `ended` line                                                              | SR1                                            | holds                                                                                                | holds                                                                             |
| G7, G8, G9 both unavailable forms, last try at the limit, `denied` and `invalid` at once, no wait       | RF3, RF4, S1, S10                              | holds with the wrapper on. **Broken** without it (S9), and for a borrowed service (B1)               | the same                                                                          |
| G10 access lost between tries                                                                           | RF6, S2                                        | holds                                                                                                | holds                                                                             |
| G11 a paused job waits, a pause past the limit included                                                 | P6, S3                                         | holds                                                                                                | holds                                                                             |
| G12, G13 one input, one delivery id, one tool key, one saved tool answer                                | RF8, S1, S4                                    | holds                                                                                                | holds                                                                             |
| G14 a caught refusal goes on                                                                            | RF7                                            | holds                                                                                                | holds                                                                             |
| G15 types                                                                                               | RF5, `tsc`                                     | a program that forgets to handle `failed` does not compile. A host that forgets the wrapper **does** | the same                                                                          |
| G16 each program ends on every answer of its contract                                                   | AN1, AN2                                       | holds                                                                                                | holds                                                                             |
| G19 Cloudflare                                                                                          | C8, A15                                        | holds                                                                                                | holds, in the local stand-in, with the pack's own error only                      |
| G20 the provider acted, and the reply was lost with the process                                         | S5, S4                                         | holds                                                                                                | holds                                                                             |
| G21, G24 a reopening gives a whole minute, and does not wait                                            | S6, O3, O4, OF1                                | holds                                                                                                | holds                                                                             |
| G22 old journals                                                                                        | C2: 104 cut journals, each form on the others' | holds both ways                                                                                      | holds both ways for `Refused`. Main cannot open one with another value (E4)       |
| G23 hidden and missing read the same                                                                    | R5 (`Assignments`)                             | holds                                                                                                | holds                                                                             |
| G25 a check that cannot be made is the host's trouble                                                   | DE10                                           | holds                                                                                                | holds                                                                             |

The hang itself: with the mark taken off `read_ticket`'s error, the real `pickup` on a real project file never ends, for all three reasons (TS3 goes
red). With the mark, or with either form, it ends.

### Seven laws of the real ticket wiring go red

In `fabrikalfa/app/src/Tickets.integration.test.ts` main passes 24 of 24, and both forms fail the same 7: K2, K3 twice, K7, K9, E4 and E5. I had missed
this file. The reviewer found it. The laws listen at the installed service. With the policy below it, they no longer hear the tries that found
the record away. With only that changed (`3-ticket-laws.patch`: they count what the trouble used up, and wait by time), all 7 pass on both forms. So the
jobs end as before, on the real file and under real closings, and what is lost is the sight of each try at that place.

## What it costs

Regressions of both forms, not on main today:

- **A host that forgets the wrapper ends the job at the first short outage.** Main asks three times and answers, both forms ask once (S9). No type
  sees it. Two app laws, R3 and P6, went red for this reason, and pass when their stand-in provider is wrapped too.
- **A borrowed service loses the policy.** When a step's service comes from another process, the OS sends the call there, past the wrapper. Main asks
  three times and answers, both forms ask once and give no answer (B1). No ticket program borrows one today. That part I only read.
- **Only one law sees the wrapper missing in `Tickets.ts`.** With it taken out, TS1 to TS3 stay green, and so do the 14 app laws of four files (the
  reviewer's run), since the laws' own supports wrap again. K7 as changed in `3-ticket-laws.patch` goes red.

Regressions of general-end alone:

- A final error whose value cannot be saved kills the process at every start (E1). Main reports it and goes on.
- A final error with a secret field puts the secret in the journal as plain text (E2).
- A tool that lists a base class and fails with a final class made from it: a crash between the tool's saved answer and the end leaves the job open for
  good (E3). That is the hang again. Main has a near relative: a tool that lists `Program.Refused` beside an own error with the same tag.

Main is safe from the first two because `Refused` is one closed class with a reason of three words and a number.

## Gaps of today that no form changes

- Work done behind a last `unavailable` is told as `unavailable` (S7).
- A program that asks inside a tool stays open when access is lost before its first try (S8, `assign_ticket`). `read_ticket` asks straight in the step
  and has no such gap. Moving it into a tool would give it one.
- Four programs with `Program.retryWhile` have no end at all: https://github.com/kamp-us/tea-fabrika/issues/4327.

## Tool uses that change their number

This is what the sister study fell to. One use around all tries is safe: it is saved once, at whatever number of tries (S4, at every cut). One use for
each try can break. With the time read again on replay, a process that comes back two minutes later tells done work as given up (W7), and a provider
that knows its work by the tool's key does it twice (W8). Both can be mended by keeping the time in the saved answer and the work under the delivery
id (V2, the reviewer's). It then saves a row for each try, and a reopening gives no new minute.

## The fresh reviewer

One subagent got the code, the patches and the inventory, but no result and no reasoning beyond the comments in the code. It found, and I then ran again myself: E1 to E4, B1, V1 to V3, and
the ticket laws above, on policy-out for the first time. It also found mistakes of mine, now mended: S11 saved random ids and turned C1 red, S4 did not look at the tool's key, an
unused class, and a claim in `attacks.laws.ts` that was too strong. It could not change the number of tool uses in either real program.

## Repeat it

```sh
kalfa/program/prototype/ask-probe/run.sh         # the laws of this folder on all three, about a minute after the install
kalfa/program/prototype/ask-probe/run.sh --all   # also the repo's own laws and types on all three, and the hang on the real job: about 35 minutes
```

To see that the laws can fail: without the access check S2 and S3 go red, one try past the limit turns S1, S6 and S10 red, an error that is not final
turns 16 of 20 red, and a jitter off by 0.01 turns C1 red.

## What it cannot tell

- Nothing ran on real Cloudflare, or between two computers. The harness here uses a made-up guard and a journal in memory. The real file and the real
  guard come in only through the repo's own laws.
- The patches are prototypes. Three copies of the loop stand in them, two for laws, so laws like RF3 test a copy and not `askAgain` itself. S1 tests
  the real one.
- "No public way" rests on reading the public names of `@kalfa/program` and on two people's tries. It is not a proof.
- A timer or a script with a final error of its own, and an error class from a second copy of a module, were not run.
- general-end might be mended (save safely, forbid secret fields, check a tool's listed errors). I did not try. It would be a new public rule, and
  this study may not add one.
