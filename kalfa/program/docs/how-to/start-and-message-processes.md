# How to start processes and send them messages

Use this to run several processes, each under its own name, from a step or from the app: start one, find it, send it a
message, and end it.

## Provide the process service

`Process.layerMemory()` runs every child in one place, in memory. Provide it with a journal:

```ts
import { Journal, Process, Program, State } from "@kalfa/program";
import { Effect, Layer, Schema } from "effect";

const Ping = Schema.TaggedStruct("ping", { n: Schema.Int });
const Pings = State.make("pings", { schema: Schema.Int, defaultValue: () => 0 });

const tracker = Program.make("tracker").pipe(
  Program.inputs(Ping, function* ({ n }) {
    const pings = (yield* Pings) + 1;
    yield* Pings.set(pings);
    console.log(`tracker got ping ${n}, ${pings} so far`);
  }),
);

const processes = Layer.mergeAll(Process.layerMemory(), Journal.layerMemory);
```

To keep the processes on the Ledger, so every place finds them, use `ProcessLedger.layer({ place })` instead. See
[How to run processes on the ledger](./run-processes-on-the-ledger.md).

## Start, find, send and end from a step

Inside a step, the `Process` calls are tools, so a step run again gets its first answers and starts or sends nothing
new:

```ts
const Spawn = Schema.TaggedStruct("spawn", { n: Schema.Int });

const boss = Program.make("boss").pipe(
  Program.inputs(Spawn, function* ({ n }) {
    const name = Process.Name.make(`tracker:${n}`);

    const answer = yield* Process.startChild({ name, program: tracker }); // started { pid }
    const where = yield* Process.whereis(name); // Option of { pid, place, program }
    yield* Process.send(name, Ping.make({ n })); // fails NoProcess when nothing runs there
    console.log(answer._tag, where._tag);
  }),
);
```

- `startChild` answers once the child is ready: `started`, `already_started`, `already_present`, or `not_started` when
  its init failed.
- Pass `args` when the program declares them, and `shutdown`, how long `terminateChild` waits before a kill.
- The child runs with the services of the call that started it. When a host installs the programs on the Ledger, it can
  say what each one gets instead: see
  [What an installed program is given](../reference/ledger.md#what-an-installed-program-is-given).
- `send` delivers after every earlier message from the same sender. It fails `NoProcess` for a name that is not
  running.
- The message is checked when it arrives: one that does not fit the target's inputs is a defect there.

## Call the service from the app

Outside a program, use the service. Each call that changes the table takes an `id`, and a repeat with the same id gets
the first answer:

```ts
const app = Effect.gen(function* () {
  const process = yield* Process;

  yield* process.startChild(
    { name: Process.Name.make("boss"), program: boss },
    { id: "start-boss" },
  );
  yield* process.send(Process.Name.make("boss"), Spawn.make({ n: 1 }), { id: "spawn-1" });
  yield* Effect.sleep("50 millis");

  yield* process.terminateChild(Process.Name.make("boss"), { id: "stop-boss" });
  console.log("boss ended");
}).pipe(Effect.scoped, Effect.provide(processes));

Effect.runPromise(app);
```

```text
started Some
tracker got ping 1, 1 so far
boss ended
```

- To clean up when the parent calls `terminateChild`, list `Process.Exit` among the child's inputs and handle
  the `shutdown` reason. A live child that traps exits gets this message behind earlier mailbox messages before
  input closes. Keep cleanup short. The shutdown time includes earlier work, and the child is killed when time
  runs out. A name the caller did not start fails `NotChild`.
- A child is not ended when its parent ends. To tie them, link the child right after the start: see
  [How to link and monitor processes](./link-and-monitor.md).

## Guard a call

Nothing checks who may start, end or send to a process. A guard is an Effect you pipe onto the call, and its error
shows on it.

## See also

- [`Process`](../reference/Process.md): names, pids, answers and every rule.
