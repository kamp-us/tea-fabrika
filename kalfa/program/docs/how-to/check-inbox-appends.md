# How to check inbox appends

Use this to make the Ledger refuse an inbox entry that the process under that name could not read. A message its program
cannot read would end the process as a defect, so the check runs inside the append itself.

## Hand the admission to the Ledger

Build the admission over every program your app runs, and give it to your Ledger as you give any admission:

```ts
import { defaults, EntryId, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Process, Program, State } from "@kalfa/program";
import { JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import * as ProgramView from "@kalfa/program/view";
import { Effect, Layer, Schema } from "effect";

const Refresh = Schema.TaggedStruct("refresh", {});
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    yield* Seen.update((n) => n + 1);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

const admitted = ProgramView.admissions([board]);

const ledger = MemoryLedger.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer));
```

- On the Ledger's object on Cloudflare, pass `admissions: admitted` to the class. See
  [the Ledger's admission guide](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/docs/how-to/add-an-admission.md).
- Two different programs of one name in the list die when the layer is built. One program listed twice, or beside its
  supervised self, is one.

## Run the processes on the same Ledger

The admission finds a name's program by the newest `started` fact on `processes/<process name>`. So start the
processes with `ProcessLedger.layer`, on the same Ledger:

```ts
const app = Layer.mergeAll(
  ProcessLedger.layer({ place: Process.Place.make("app-1") }),
  JournalLedger.layer(),
).pipe(Layer.provideMerge(ledger));

const tryAppend = (stream: string, id: string, body: Schema.Json) =>
  Effect.flatMap(RemoteLedger, (remote) =>
    remote.append(stream, EntryId.make(id), { type: "refresh", body }).pipe(
      Effect.match({
        onFailure: (error) =>
          error._tag === "AdmissionRefused" ? `refused: ${error.reason}` : error._tag,
        onSuccess: (placed) => `kept at revision ${placed.revision}`,
      }),
    ),
  );

const program = Effect.gen(function* () {
  const process = yield* Process;
  yield* process.startChild(
    { name: Process.Name.make("board"), program: board },
    { id: "start-board" },
  );

  console.log(yield* tryAppend("inbox/board", "press-1", { _tag: "refresh" }));
  console.log(yield* tryAppend("inbox/board", "press-2", { _tag: "open" }));
  console.log(yield* tryAppend("inbox/nobody", "press-3", { _tag: "refresh" }));
  console.log(yield* tryAppend("notes/board", "note-1", { anything: true }));
}).pipe(Effect.scoped, Effect.provide(app));

Effect.runPromise(program);
```

```text
kept at revision 1
refused: the message does not fit board's inputs
refused: no program runs under nobody
kept at revision 1
```

## Know what it checks

- Ids starting with `timer:` are reserved. The body must decode with the program's inputs codec, the JSON form the journal saves messages in. A program with no
  inputs refuses every body.
- A `timeout` body is refused: timers fire from the process's own saved timers, never through an inbox.
- A name with no `started` fact is refused, and so is a program the list does not hold. Liveness is not checked: a name
  that ended keeps its newest program.
- Every stream but `inbox/` passes.
- The one-argument form leaves writers open.

## Check the writer too

Pass `ProgramView.admissions([board], { writer })` in place of the call above to require a live name or an owed
restart and apply [your writer rule](../reference/view.md#checking-writers). Keep the Ledger private. Bind each
writer to a host path that replaces the writer and identity slots before every append, including transaction writes.
Reading a slot alone cannot establish who supplied it.

For example, kalfa OS reserves `processes/`, `supervisor/`, `outputs/` and inbox `down` messages for the runner.
It requires a stamped sender chain and a known writer for all inbox messages. Other apps choose their own policy.

`ProcessLedger.layer` reads the inbox and hands its entries to the process: see
[How to feed a process from its inbox](./feed-a-process-from-its-inbox.md).

## See also

- [The inbox admission](../reference/view.md#the-inbox-admission).
