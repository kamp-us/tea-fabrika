# `Journal`

Where a process's steps are saved, so a confirmed step never runs twice.

```ts
import { Journal } from "@kalfa/program";
```

## `Journal`

`Context.Service` keyed `@kalfa/program/Journal`. It has no default, so a program run without one does not compile.

| Call | Type |
| --- | --- |
| `open(key)` | `(string) => Effect<Opened, never, Scope>` |

- Every process opens its own journal under its key, for as long as the scope lasts.
- A raw run call's key is its program's name. A started child's key is its process name, `#` and its start: the same
  across a supervised child's restarts, and new each time the name is started.
- What one key holds, and whether two opens of one key share it, is the journal's to say.
- `Opened` is opaque: only this package reads it, and no code outside it can make one.

## `Journal.layerMemory`

`Layer<Journal>`. A journal in memory. Each open is a new, empty journal, whatever the key, and all of it is lost when the
app stops. A process started again on a journal it opened recovers from it.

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
