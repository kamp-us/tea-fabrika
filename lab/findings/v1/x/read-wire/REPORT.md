# read-wire: a question that fails, and a question's answer, across upstream's wire

**Behind upstream's server the mend in the wiring is not needed to keep a wrong answer in. Upstream writes every
answer through its declared schema. So an extra field is cut and a wrong type is refused, on all three wirings, and
the door does it with no line of ours. A declared failure reaches the typed client as its class on all three. The
smallest right place for the check is the door, where the answer leaves the process.** Two things still get out:

- **A bug's text.** It went to the caller on all three wirings, from a question and from an input too. A mend of 20
  lines at the door keeps it in the host's log ([`serve.ts`](./serve.ts)).
- **The key of a wrong value**, when the key is data. Upstream's own refusal names the place. This one still stands
  on the two wirings with no check.

**One thing I was not looking for:** an input that fails with a failure it did not declare stops the whole process,
for every caller, and a reopen does not help. A question with the same fault hurts nobody else.

Run from `lab/`: `npx vitest run findings/v1/x/read-wire --maxWorkers=2`. 161 tests pass and 1 is `it.fails`. 129 of
them are the study's judge on the mended door. `npx tsc --noEmit -p findings/v1` is clean.

## What the caller of upstream's typed client gets

`plain` is candidate 2 as it is, `failing` is the `read-fail` wiring, `checked` is the wiring of `study/reads`. The
program is [`program.ts`](./program.ts). The tests also read each body that left the door, as text, so a cut made by
the client alone would show.

| The question                                   | `plain` and `failing`                            | `checked`                   | An input, all three                     |
| ---------------------------------------------- | ------------------------------------------------ | --------------------------- | --------------------------------------- |
| Answers right, a date too (control)            | the answer                                       | the same                    | the answer (no date tried)              |
| Fails with its declared failure                | `Missing`, its class. `catchTag` compiles        | the same                    | the same                                |
| One field too many, in an answer or a failure  | cut                                              | cut                         | cut                                     |
| A wrong type                                   | a defect: `Failed to encode response ... number` | a defect: `Expected number` | `Unanswerable`, nothing kept            |
| An undeclared failure                          | a defect, as above                               | a defect                    | **`Stopped`, and the process is over**  |
| One of the process's own failures, not its own | **comes through as a real `StepRefused`**        | a defect                    | `Stopped`, as above                     |
| Throws a bug                                   | **the bug's text**                               | **the bug's text**          | `Unanswerable`, **with the bug's text** |
| A wrong value under a key that is data         | a defect **that names the key**                  | the same                    | not run                                 |

`plain` and `failing` never differ on the wire. They differ in types: on `plain` a question that fails does not
compile, and the test program gets past that with a cast. The same message id again, and a reopen, gave the same end
for each row that was tried twice (right, declared, extra, wrong, bug).

**When the check in the wiring still does something.** Three cases, each a test:

1. A caller in the same process. `process.view` has no door, so the extra field and the wrong type get out there. The
   extra field needs no cast to compile.
2. A question that fails with one of the process's own failures. The door declares those for every call, so it cannot
   tell that this one is false.
3. The key in upstream's refusal. The checked wiring refuses first, and the mended door then hides that text.

## The time

The middle of 200 rounds, in ms, the wirings taking turns ([`times.json`](./times.json) is the second of two runs, the
first is in brackets). `TIMES=1` before the command writes it again.

| Rows   | Where                          | `plain`       | `failing`     | `checked`     |
| ------ | ------------------------------ | ------------- | ------------- | ------------- |
| 100    | in the same process            | 0.30 (0.29)   | 0.30 (0.29)   | 0.35 (0.34)   |
| 100    | the door, JSON text in and out | 0.83 (0.81)   | 0.84 (0.82)   | 0.90 (0.85)   |
| 100    | the typed client over the door | 1.84 (1.76)   | 1.84 (1.76)   | 1.85 (1.86)   |
| 10,000 | in the same process            | 0.46 (0.49)   | 0.45 (0.47)   | 4.31 (4.90)   |
| 10,000 | the door, JSON text in and out | 7.64 (7.59)   | 7.31 (8.18)   | 13.36 (14.59) |
| 10,000 | the typed client over the door | 19.66 (20.25) | 19.40 (20.31) | 24.25 (25.50) |

For 10,000 rows the check in the wiring makes the server's part about 1.8 times as long, and it does work that the door
does again. For 100 rows it is a few hundredths of a millisecond. The door in this table is the mended one.

## The mend of the leak

It belongs in the door. The kernel and the wiring do not know who asks, and the host wants the text: it stays in the
record and goes to the log. The core, for a question:

```ts
Effect.catchDefect(failures, (bug) => Effect.andThen(log(bug), Effect.die(Hidden)));
```

That is not enough. An input's bug is no defect by then: it is `Unanswerable` with the text in `problem`. A stopped
process gives its reason in `cause`, and so does the storage (`Unavailable`). So the mend also puts `Hidden` in those
three. `serve.ts` goes from 61 to 81 lines of code. I broke the mend in six ways, one at a time, and each broke a test.

What helps a caller is still told: a payload that does not fit, and "sent before with another content". That is why
the mend hides defects of questions alone.

**The smallest counterexample that stands:** a question that declares a record of numbers and answers
`{ HIDDEN: "wrong" }`. The refusal holds `["value"]["HIDDEN"]`. Upstream writes that text after our handler is done, so
`hide` never sees it. The `it.fails` test states the wanted behavior.

## The input that stops the process

An input that fails with what it did not declare is not caught by the wiring's `guarded`, which looks at answers and
bugs alone. The kernel then cannot save the failure, and stops. The message is on record already, so the next copy
meets it and stops as well. It needs a cast to compile, or code that was not compiled. The right place for that mend is
`guarded` in `lab/findings/author/kalfa.ts`, where a wrong answer is refused already. I did not build it.

## Where the check should be

**In the door, which upstream's server already is. I would not add the check to the wiring.**

- **Why.** The door must write each answer by its schema anyway, so the check is free there, and it holds on the plain
  wiring. In the wiring it is done a second time.
- **Cost.** No line for the check. 20 lines for the bug's text. The three cases above stay open, and a hand-made door
  that does not encode has no check at all: that is how the extra field got out in the study.
- **How sure.** High on what comes out: each cell is a test, on the wire's own text, but for the ones marked as not
  run. High that the wiring's check is double work behind this door. Medium on the advice: it rests on every outside
  caller coming through such a door. If a host hands `process.view` on by a road of its own, it needs the check there.

The type change of `read-fail` is still needed. Without it a question cannot fail in a declared way with no cast.

## My wrong guesses

- I said the refusal of a wrong type would hold the wrong value. It does not. It holds the place, so a key can leak.
- I said the mend would be under 10 lines. It is 20, since the text leaves by four fields and not by one.
- I said 15 to 40 ms for 10,000 rows, with the check adding 10 to 25 percent. The server's part is about 7.6 ms and the
  check adds about 75 to 90 percent. With the client in it, it is 20 ms and about 25 percent.
- I expected inputs to be the safe side. An undeclared failure there is the worst fault of all.
- Right: a declared failure comes as its class on all three, an extra field is cut on all three, a wrong type is
  refused on all three, and the bug's text goes out on all three.

## What this cannot tell us

- The wire is in memory. No socket, one caller at a time, one small program, one box.
- Effect here is 4.2.1. The `door-rpc` report says 4.2.2. Its attack tests pass here, but I did not run the two versions
  side by side.
- Upstream can be set to put the refused value in its text (its message has a form with "got ..."). I did not try that
  setting. A schema with a message of its own could also say anything.
- A question that sends a stream was not tried, nor the rival, nor `outputs`, which this door does not serve.
- The log was looked at for one question and one input. A process that has stopped logs its reason again for each call.
- `pnpm lint` and `pnpm lint-prose` were not run whole. `oxlint` on this folder is clean.
