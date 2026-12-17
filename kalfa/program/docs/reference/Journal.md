# `Journal`

Where a process's steps are saved, so a confirmed step never runs twice.

```ts
import { Journal } from "@kalfa/program";
```

## `Journal`

`Context.Service` keyed `@kalfa/program/Journal`. It has no default, so a program run without one does not compile.

| Call        | Type                                       |
| ----------- | ------------------------------------------ |
| `open(key)` | `(string) => Effect<Opened, never, Scope>` |

- Every process opens its own journal under its key, for as long as the scope lasts.
- A raw run call's key is its program's name. A started child's key is its process name, `#` and its start: the same
  across a supervised child's restarts, and new each time the name is started.
- Every open of a key is counted on its journal, and the newest open owns it: an older open's next save is refused with
  `Journal.TakenOver`. A restart on the same open is no new open. See [Takeover](./ledger.md#takeover).
- `Opened` is opaque: only this package reads it, and no code outside it can make one.

## `Journal.layerMemory`

`Layer<Journal>`. A journal in memory, one log per key, all of it lost when the app stops. A second open of a key finds
the first's log and takes it over. So two raw run calls of one program under one memory journal are one process: the
second carries on the first's log, or takes it over while the first still runs. A process started again on a journal it
opened recovers from it.

## `Journal.TakenOver`

`Journal.TakenOver { key, open, newest }`, tag `TakenOver`. A save refused
because the journal was opened again: `key` is the key it was opened under, `open` this copy's open count, `newest` the
newest open the journal holds. Nothing of the save is written. It is a defect: the life dies of it, a started child ends
its pid with the exit reason `taken_over`, and a supervised process is never restarted on it. Its message is
`the journal <key> was opened again: open <open> is not the newest, <newest>`.

## The journal on the Ledger

`JournalLedger.layer()`, from `@kalfa/program/ledger`, keeps each journal on the Ledger stream `journal/<key>`. See
[The ledger entry point](./ledger.md#journalledger).

## What is saved, and when

- A message is written before its step runs, and the step's end after: its writes, or its typed error. A step whose end
  the journal holds is **confirmed**, and never runs again.
- A typed error is reported before its step is confirmed.
- A tool's answer is kept before the tool's use ends. See [`Tool`](./Tool.md).
- A timer is kept with its step's writes. See [Timers](./Process.md#timers).
- Messages and states are saved in their JSON form, `Schema.toCodecJson` of their schema.

## Recovery

A process started again on its journal goes on from what it holds:

- It gets the last kept values, and runs again only the step that has no end there: one cut off by a hard stop, or one
  that ended on a defect. That step runs before any new message.
- The step shows its end once, as any step's: its output, its typed error, reported as it ended, or its defect, which ends
  the process again. Nothing is replayed from the start.
- An init that was cut off or failed is not confirmed, so the next start runs it again.
- A step can run again after its writes were kept, if the process stopped between keeping them and confirming the step.
  The writes of the first run stand, and the second run's are not kept. A typed error can be reported twice, never not
  at all.
- A recovered step reads the delivery id and metadata its first run read, and its span carries
  `kalfa.program.recovered: true`.

The laws every journal passes live in the package's own tests; they are not shipped.
