# How to test a program

Use this to test a program's steps and outputs with Vitest: run it on a short stream with the memory journal, fake the
services its steps and tools use, and move time for its timers.

## Run it on a stream

A test is a run like any other. Send the messages, collect the outputs, and check them:

```ts
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Journal, Process, Program, State } from "@kalfa/program";

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });
const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* ({ n }) {
    yield* Total.update((total) => total + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);

describe("counter", () => {
  it.effect("shows the running total after each message", () =>
    Effect.gen(function* () {
      const shown = yield* Stream.make(Add.make({ n: 1 }), Add.make({ n: 2 })).pipe(counter(), Stream.runCollect);

      expect(shown).toEqual([1, 3]);
    }).pipe(Effect.provide(Journal.layerMemory)),
  );
});
```

Give each test its own `Journal.layerMemory`, so no test reads another's steps.

## Fake a service or a tool

A tool has no layer of its own. Provide the service its `execute` requires, with a fake, as for any service:
`Effect.provideService(Conversation, fake)`. See [How to do outside work once with a tool](./use-a-tool.md).

## Move time for a timer

`it.effect` runs on Effect's test clock, so a timer fires only when the test moves time. Fork the run, wait until the
step that sets the timer has ended, adjust the clock, then join:

```ts
const Nudge = Schema.TaggedStruct("nudge", {});
const Fired = State.make("fired", { schema: Schema.Finite, defaultValue: () => 0 });

const reminder = Program.make("reminder").pipe(
  Program.inputs(Schema.Union([Nudge, Process.Timeout]), function* (message) {
    if (message._tag === "nudge") {
      yield* Process.startTimer("1 hour");
      return;
    }
    yield* Fired.update((n) => n + 1);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Fired;
  }),
);

describe("reminder", () => {
  it.effect("fires once the hour has passed", () =>
    Effect.gen(function* () {
      const stepped = yield* Deferred.make<void>();
      const fiber = yield* Stream.make(Nudge.make({})).pipe(
        Stream.concat(Stream.never),
        reminder(),
        Stream.tap(() => Deferred.succeed(stepped, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );

      yield* Deferred.await(stepped); // the nudge's step ended, so its timer is set
      yield* TestClock.adjust("1 hour");

      expect(yield* Fiber.join(fiber)).toEqual([0, 1]);
    }).pipe(Effect.provide(Journal.layerMemory)),
  );
});
```

The input stays open with `Stream.never`, so the process lives until its timer fires. `Stream.take(2)` ends the run
after the second output.

## Test a journal you wrote

`@kalfa/program/test` holds `suite`, the laws every journal passes, and `step`, one step run alone. It is not meant for
outside use. See [The test entry point](../reference/test.md).

## See also

- [How to set a timer](./set-a-timer.md) and [How to handle a step's errors](./handle-step-errors.md).
