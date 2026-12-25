# Log of w-contract

Started 06:55 UTC, hard stop 07:20 UTC. 25 minutes, so the plan is cut to what can run.

## Hypotheses, written before any run

Table of moves (my guess before the guard is built). "Fits" means: every answer on record still decodes with today's schema.

| Move                                             | Guess                                      | Why                                                          |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------ |
| (a) input gets an optional field                 | safe                                       | old payloads on record still decode                          |
| (a2) input gets a required field                 | needs a word                               | old payloads no longer decode, the "same message" check dies |
| (b) answer gets a required field                 | needs a word                               | old answers miss the key                                     |
| (b2) answer gets a field with a decoding default | safe                                       | the schema fills it in                                       |
| (c) a failure is added                           | safe                                       | old answers and failures still decode                        |
| (c2) a failure is removed, one on record         | needs a word                               | the saved failure has no schema                              |
| (d) answer gets a fourth word                    | safe for the record, not for an old caller | a wider union reads old values                               |
| an input is removed with answers on record       | needs a word                               | nothing can read them                                        |
| an answer type changes (M2)                      | needs a word                               | number is not text                                           |
| a merge names one input twice (M1)               | refused when the program is made           | no order of words should pick a payload                      |
| an event's schema changes with events on record  | needs a word                               | a reader of old events dies                                  |
| an output is removed                             | safe for the record                        | outputs are not saved; an old caller gets a failure          |
| a read is added                                  | safe                                       | nothing saved                                                |

H1. Guard (a): decode every saved payload, answer and failure with today's schemas before the open. It finds exactly
the rows a replay would die on, and no other. Cost guess: under 100 ms for 10,000 answers.
H2. Guard (b): a fingerprint of the JSON schema of each input. It refuses more than it should: (a), (b2), (c) and (d)
change the fingerprint though every old answer fits.
H3. Guard (c): a replay that does not fit becomes a declared `Outdated`. Smallest, costs nothing at open, but the
fault shows only when a caller asks again.
H4. On a downgrade (a) still works, since it reads values, not versions. (b) refuses.
H5. `RpcGroup.prefix` gives two Undo contracts on one page with no owned code.

## Results of the first run (06:58 UTC)

- H1 held for answers, failures, payloads and removed inputs. See `guard.test.ts` and its snapshot.
- H2 held: the fingerprint moves on (a), (c) and (d), where every saved line still fits.
- H3 held in part. `declared` turns an answer or a failure that no longer reads into `Outdated`. It does NOT cover a
  payload move (a2) or a removed input (e): there the old caller's own line no longer fits the input, and the kernel
  dies before it looks at the record. That is a fault of the caller's line, not of the record.
- H4 held: a downgrade of (b) opens (a struct reads past a key it does not know), a downgrade of (d) is refused by name.
- H5 held for inputs. Outputs and handlers are plain records and need one owned helper of 4 lines, `prefixed`.

## Experiment 5, events and outputs. Hypothesis, before the run

The kernel already reads a saved event with today's schema and gives `Unreadable` for one that does not fit
(`Process.ts`, the `events` stream). So I expect: an event that gets a required field leaves old events `Unreadable`,
with no refusal at open and no defect. A removed output: the read fails, nothing is saved, the open is fine.

## Results of the later runs (07:00 UTC)

- Experiment 5: both guesses held (`events.test.ts`).
- Guard (c) as a kernel patch. Hypothesis before the run: two lines in `replyOf` turn the defect into `StepRefused`
  with the reason `outdated`, and nothing else in candidate 2's suite moves. Held: 12 pass in the patched copy.
  A failure on the way, told whole: my first copy used `tar`, which on this machine saves a link that points
  outside as a plain file, so every import of `effect` failed to parse. `cp -a` keeps the links.
- Two Undo libraries on one page: held on the first run.
