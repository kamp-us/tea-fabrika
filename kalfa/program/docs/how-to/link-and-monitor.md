# How to link and monitor processes

Use this when one process must hear that another ended. A **monitor** tells a watcher, once, with the reason. A **link**
ties two pids both ways, so each ends with the other, unless it traps exits and reads them as messages.

## Watch a process with a monitor

List `Process.Down` among the watcher's inputs, then call `Process.monitor` in a step:

```ts
import { Journal, Process, Program } from "@kalfa/program";
import { Effect, Layer, Schema } from "effect";

const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

const lander = Program.make("lander").pipe(
  Program.inputs(Schema.Union([Watch, Process.Down]), function* (message) {
    if (message._tag === "watch") {
      yield* Process.monitor(message.name); // a tool: a step run again gets the same ref
      return;
    }
    console.log(`lander: ${message.process} is down, ${message.reason._tag}`);
  }),
);
```

- When the watched pid ends, the watcher gets one down message with the ref, the process name, the pid and its exit
  reason.
- A name with no live pid gets a down message with `noproc` and no pid, at once.
- A restart is a new pid, so a monitor fires at a supervised death. Monitor again to watch the next life.
- `Process.demonitor(ref)` cancels a live monitor. It cannot withdraw a down message already owed.
- A watcher whose inputs do not take `Process.Down`, or a raw run call, dies at the `monitor` call. The watched process
  is never told.

## Tie two processes with a link

Listing `Process.Exit` among the inputs is the trap. A process that traps reads each linked pid's end as a message, and
lives on:

```ts
const keeper = Program.make("keeper").pipe(
  Program.inputs(Schema.Union([Watch, Process.Exit]), function* (message) {
    if (message._tag === "watch") {
      yield* Process.link(message.name); // linked { pid } | noproc
      return;
    }
    console.log(`keeper: a linked pid ended, ${message.reason._tag}`);
  }),
);
```

- A process that does not trap ends with the linked pid's reason, and tells its own links in turn. A partner's `normal`
  changes nothing.
- A link belongs to a pid: it is gone when either pid ends, so a restarted process has none.
- `startChild` links nothing. A parent that wants its child to end with it links the child right after the start, in
  the same step.

## Send an exit signal

`Process.exit(pid, "shutdown")` asks: a process that traps reads an Exit, any other ends as `shutdown`.
`Process.exit(pid, "kill")` ends it at once as `killed`, even when it traps.

## See both

```ts
const worker = Program.make("worker").pipe(Program.inputs(Watch, () => Effect.void));

const app = Effect.gen(function* () {
  const process = yield* Process;
  const start = (name: string, program: typeof worker | typeof lander | typeof keeper) =>
    process.startChild({ name: Process.Name.make(name), program }, { id: `start-${name}` });

  yield* start("worker", worker);
  yield* start("lander", lander);
  yield* start("keeper", keeper);

  const target = Watch.make({ name: Process.Name.make("worker") });
  yield* process.send(Process.Name.make("lander"), target, { id: "watch-1" });
  yield* process.send(Process.Name.make("keeper"), target, { id: "watch-2" });
  yield* Effect.sleep("50 millis");

  yield* process.terminateChild(Process.Name.make("worker"), { id: "stop-worker" });
  yield* Effect.sleep("50 millis");
}).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory)));

Effect.runPromise(app);
```

```text
lander: worker is down, shutdown
keeper: a linked pid ended, shutdown
```

The two lines can come in either order: each process runs on its own.

## Call them from the app

Outside a program, the plain service takes the caller: `process.link(name, caller)`, `process.unlink(pid, caller)`,
`process.monitor(name, { id, caller })` and `process.demonitor(ref, { caller })`. The caller must be a process this
place runs. The plain `exit(pid, signal, { id })` takes any caller or none. The app has no input, so it cannot
monitor.

## Run in different places

Give each running place its own [`ProcessLedger.layer({ place })`](../reference/ledger.md#processledger).
Use the same ordered Ledger in both places and install
[`InboxLedger.LiveNameAdmission`](../reference/ledger.md#inboxledger) on it. Keep the calls above.
To watch just the life you found with `whereis`, pass `{ name, pid }` to `Process.monitor`.

A watcher reads earlier sends before Down. If the watcher restarts, its monitors remain and its links
end. A fresh start under the same name gets neither. A direct kill interrupts a blocked step even
when the program lists `Process.Exit`. A linked death with reason `killed` can still be trapped.

This works while the places run. A signal alone does not wake a sleeping hosted runner.

## See also

- [Links and exit signals](../reference/Process.md#links-and-exit-signals) and
  [Monitors](../reference/Process.md#monitors).
