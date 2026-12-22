# Failures

What a typed error, a defect and an interrupt do to a step, an init and a process, and every defect the package names.

## A step

A failed step drops its writes and any request to finish. It shows nothing.

If the journal kept a successful last step but lost its confirmation, the handler runs again.
A typed error on that retry is reported, but the saved success still supplies the final output.

| How it failed                                                                                                        | What happens                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A **typed error**, an error in the step's type                                                                       | It is reported to Effect's `ErrorReporter`, with the step's `Program.Step` in the reporting fiber's context, and the process goes on, unless it [answers once](#a-program-that-answers-once). The next message starts from the values before the failed step. |
| A **defect**: `Effect.die`, a throw, a write its schema cannot encode                                                | The process ends. The stream fails with the step's reasons, in order, and nothing is reported.                                                                                                                                                                |
| A typed error **beside a defect** in one `Cause`                                                                     | A defect too: it becomes a defect that holds the same error value, as `Effect.orDie` does.                                                                                                                                                                    |
| A step that **interrupts itself**: an `Effect.interrupt` in its body, or a child fiber it joins that was interrupted | A defect. The stream ends with `program <program>: a step interrupted itself`, an `Error` whose `cause` is the step's `Cause`.                                                                                                                                |

### A program that answers once

A declared program **answers once** when it declares at least one event and every event is final. A typed error of a step
ends such a program, since nothing else would. The package reads this from the declaration. There is nothing to switch on.

- The journal keeps one record: the end, and no write, timer, output or event of the step. The error is still reported.
- Its only event is `{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }`. It is the same for every error, so whoever
  follows the program learns that it ended, never why.
- When the error is [`Program.Refused`](./Program.md#ask), the same record keeps its reason for whoever sent the message.
  `ProcessLedger.deliveryResult` gives it to a host, which shows it to that sender alone.
- **Who can end it this way:** anyone whose message it takes, with a message that fails. That is the job's own sender, or
  another member who may use its room. A message that works ends it too, and use of the room also allows a stop.
- A program with an event that is not final, one with no event, a script and a program made with `Program.inputs` go on after a
  typed error, as the table says.

### What the stream and the reporter see

- The stream's error is the input's and the init's, never a step's. So the stream's `Cause` holds no typed error of a
  step, and a `Stream.mapError` or `Stream.tapError` on it never sees one.
- `ErrorReporter.make` never reports one error object twice, so a step that fails twice with one shared object is
  reported once. That is Effect's rule. A reporter made by hand, without `make`, hears it twice.
- The reporting fiber's context holds the failed step's `Program.Step`, with its delivery id.

## An init

- A typed error stops the start: no step runs, nothing is shown, and nothing is reported or saved. The stream fails with
  the init's typed errors, in order.
- A defect, a typed error beside one, a write its schema cannot encode or a clash of state names ends it as a defect.
- An init that interrupts itself ends it with `program <program>: init interrupted itself`.
- A started child whose init failed answers `not_started`. See [`startChild`](./Process.md#startchild).

## How a process stops

A step can finish its own process. The caller can also end the input, interrupt the fiber or set a time limit.

| Stop                                                                               | What happens                                                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`Process.finish`](./Process.md#finish) inside a step                              | The successful step keeps its writes and shows its output. The run ends before taking another message. |
| **Gentle:** the input stream ends                                                  | The last step runs to its end, its output is shown, and the run ends well.                             |
| **Hard:** the fiber that runs the stream is interrupted, as with `Fiber.interrupt` | The step in flight is interrupted at once, its writes are dropped, and nothing is shown or reported.   |
| **Time limit:** `Effect.timeout` around the run                                    | When it runs out, the process stops as in a hard stop, and the run fails with `Cause.TimeoutError`.    |

A hard stop during an init interrupts it, as it would a step. A started process ends each pid with an
[exit reason](./Process.md#exit-reasons).

## Every defect the package names

`<program>` is the program's name, `<state>` a state's.

| Defect                                                                                | When                                                                                                    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `program <program>: two states are named <state>`                                     | Two states of one name and one value type, at the first touch of the second.                            |
| `program <program>: outputs cannot write <state>`                                     | An output writes a state, sent past the types.                                                          |
| `a state was used outside a step or an outputs run`                                   | A state is read or written in plain code.                                                               |
| `program <program>: a step interrupted itself`                                        | See above.                                                                                              |
| `program <program>: init interrupted itself`                                          | See above.                                                                                              |
| `program <program>: a delivery id must be 1 to 255 letters, digits, -, _, . or :`     | A delivery id is no `DeliveryId`, sent past the types.                                                  |
| `program <program>: a delivery's metadata must be a record of JSON values`            | Metadata is no record of JSON values, sent past the types.                                              |
| `tool <name> was used outside a step`                                                 | A tool in an init, an output or plain code.                                                             |
| `program <program>: step <id> used tool <tool> where its first run used <tool>`       | A step run again uses another tool where its first run used a kept one.                                 |
| `program <program>: step <id> cannot keep a tool's answer`                            | The engine gave the step no way to keep a tool's answer: a bug under the package.                       |
| `program <program>: the saved Model does not fit, so step <id> has no answers`        | A step runs again on a journal whose saved answers no longer read.                                      |
| `program <program>: a message ended no step`                                          | The engine ended a message with no step's end: a bug under the package.                                 |
| `only a step can finish a process`                                                    | An init, an output or plain code uses `Process.finish`.                                                 |
| `a process call was used outside a step`                                              | `Process.startChild` and the other in-step calls, outside a step.                                       |
| `<call>: <caller> is not a process this place runs`                                   | The plain `link` or `unlink` with a caller this place does not run.                                     |
| `program <program>: its inputs do not list Process.Down, so it cannot monitor <name>` | A watcher whose inputs do not take every down message calls `monitor`.                                  |
| `program <caller>: a process with no name in the table cannot monitor <name>`         | A raw run call calls `monitor`.                                                                         |
| `process <caller> cannot stop monitor <ref>: another process made it`                 | `demonitor` on another watcher's ref.                                                                   |
| `a timer's length must be finite and not negative`                                    | `startTimer` with a negative, infinite or `NaN` length.                                                 |
| `a timer was set outside a step or an init`                                           | `startTimer` or `cancelTimer` anywhere else.                                                            |
| `program <program>: a timer fired, and the program does not take Process.Timeout`     | A program built past the types without `Process.Timeout` among its inputs.                              |
| `the journal <key> was opened again: open <open> is not the newest, <newest>`         | [`Journal.TakenOver`](./Journal.md#journaltakenover): a save of an open that is no longer the newest.   |
| `the journal <stream> holds an open that does not fit, at <seq>`                      | An `opened` record on the journal that is no open's shape.                                              |
| `the journal <stream> holds open <count> after open <count>, at <seq>`                | An open whose count is not one more than the open before it.                                            |
| `the journal <stream> conflicted twice in a row with no newer open`                   | The memory journal met a second conflict in a row on one save: a bug under the package.                 |
| `ProgramUnavailable`                                                                  | The journal on the Ledger could not keep a step. See [`JournalLedger`](./ledger.md#programunavailable). |

The view entry point's own throws and the facts stream's defects are on [The view entry point](./view.md) and
[The ledger entry point](./ledger.md#processledger).
