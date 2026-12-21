# How to set a timer

Use this when a process must act later: set a timer on itself, from a step or its init, and handle the one `timeout`
message it gets when the time comes.

## List the timeout, then set the timer

`Process.Timeout` must be among the program's inputs, or its run call does not compile:

```ts
import { Journal, Process, Program, State } from "@kalfa/program";
import { Effect, Schema, Stream } from "effect";

const Nudge = Schema.TaggedStruct("nudge", { after: Schema.Finite });
const Waiting = State.make("waiting", {
  schema: Schema.Array(Process.Ref),
  defaultValue: () => [],
});

const reminder = Program.make("reminder").pipe(
  Program.inputs(Schema.Union([Nudge, Process.Timeout]), (message) =>
    Effect.gen(function* () {
      if (message._tag === "nudge") {
        const ref = yield* Process.startTimer(message.after); // millis, "5 minutes", a Duration, or a DateTime
        yield* Waiting.update((refs) => [...refs, ref]);
        return;
      }
      // { _tag: "timeout", ref, at }: `at` is the point the timer was set for, never the time it fired.
      yield* Waiting.update((refs) => refs.filter((ref) => ref !== message.ref));
    }),
  ),
  Program.outputs(Schema.Finite, function* () {
    return (yield* Waiting).length;
  }),
);
```

- `startTimer` takes a point, a `DateTime`, or a length from now, and answers the timer's ref. A point already past fires
  at once.
- To set one when the process starts, call `startTimer` in `Program.init`, after `inputs` in the pipe.
- `Process.cancelTimer(ref)` ends one of the process's own timers. A ref that already fired changes nothing.
- A process holds many timers. A new one never replaces an old one, and none repeats: set the next one when a timeout
  comes.

## In a declared program, give it a `timeout` handler

A program made with `Program.make(name, { inputs, ... })` and `Program.implement` lists no `Process.Timeout`. It gets
its timers from a `timeout` handler instead. With one, `init`, every input handler and the handler itself may call
`startTimer` and `cancelTimer`. Without one, none of them compiles.

```ts
import { Process, Program, State } from "@kalfa/program";

const { Duration, Schema } = Program;

const Waiting = State.make("waiting", {
  schema: Schema.Array(Process.Ref),
  defaultValue: () => [],
});

export const declaration = Program.make("reminder", {
  args: {},
  inputs: { nudge: Schema.Struct({ after: Schema.Duration }).annotate({ actions: [] }) },
  events: {},
  outputs: { waiting: Schema.Finite },
  startup: { actions: [] },
  needs: [],
});

export const implementation = Program.implement(declaration, {
  init: () =>
    Program.gen(function* () {
      yield* Process.startTimer(Duration.minutes(5));
    }),
  inputs: {
    nudge: ({ after }) =>
      Program.gen(function* () {
        const ref = yield* Process.startTimer(after);
        yield* Waiting.update((refs) => [...refs, ref]);
      }),
  },
  // One step per fired timer: `{ _tag: "timeout", ref, at }`.
  timeout: ({ ref }) => Waiting.update((refs) => refs.filter((one) => one !== ref)),
  outputs: () =>
    Program.gen(function* () {
      return { waiting: (yield* Waiting).length };
    }),
});
```

- The timer is the process's own: `inspect` shows no `timeout` input, and an addressed send of a raw timeout is
  refused.
- A declaration that also has an input named `timeout`, or a `timeout` that is not a function, is refused by `bind`
  with `InvalidProgram`, reason `handler`, at `["timeout"]`.
- `Program.Clock`, `Program.DateTime` and `Program.Duration` are effect's own modules, so a pack entry can do time
  math without importing `effect`.

## Run it

The timer fires on the app's `Clock`. The input must stay open for the process to live until then:

```ts
const run = Stream.make(Nudge.make({ after: 20 })).pipe(
  Stream.concat(Stream.fromEffect(Effect.sleep("100 millis")).pipe(Stream.drain)),
  reminder(),
  Stream.runCollect,
  Effect.provide(Journal.layerMemory),
);

Effect.runPromise(run).then(console.log);
```

```text
[ 1, 0 ]
```

One timer was waiting after the nudge, and none after its timeout.

## Know when it fires

- It never fires early. Every due timer runs as one step, earliest first, under the delivery id `timer:<ref>`.
- In a step, the timer's ref and point are kept on the journal, so a step run again gets both back.
- A timer is kept with its step's writes, and dropped with them when the step fails typed.
- A timer that fell due while the process was down fires late, once, as the first step of the next life.
- Only a step or an init sets or cancels a timer, on its own process.

## Test it without waiting

In a test, move time with `TestClock.adjust`, so nothing waits on real time. See
[How to test a program](./test-a-program.md#move-time-for-a-timer).

## See also

- [Timers](../reference/Process.md#timers).
