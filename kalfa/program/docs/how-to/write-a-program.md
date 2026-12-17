# How to write a program with inputs and outputs

Use this to write a program that reads messages, keeps states, and shows a value after each step: with args it is
started with, an init that runs once, a service its steps use, and several things shown at once.

## Declare the messages and the states

Give the program one schema for everything it reads. For several kinds of message, use a union of tagged structs.
Declare each state once, at the top level:

```ts
import { Journal, Program, State } from "@kalfa/program";
import { Context, Effect, Schema, Stream } from "effect";

const Push = Schema.TaggedStruct("push", { item: Schema.String });
const Pop = Schema.TaggedStruct("pop", {});
const Message = Schema.Union([Push, Pop]);

const Items = State.make("items", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Popped = State.make("popped", { schema: Schema.Finite, defaultValue: () => 0 });
```

A state's name is a string literal. Two states of one name and two value types make the run call fail to compile.

## Use a service in a step

A step can use any service. It joins the run's requirements, and the app provides it:

```ts
class Limit extends Context.Service<Limit, { readonly max: number }>()("app/Limit") {}
```

## Build the program

```ts
const stack = Program.make("stack", {
  args: Schema.Struct({ seed: Schema.Array(Schema.String) }),
}).pipe(
  Program.init(function* ({ args }) {
    yield* Items.set(args.seed); // the first step reads it
  }),
  Program.inputs(Message, function* (message) {
    if (message._tag === "push") {
      const { max } = yield* Limit;
      yield* Items.update((items) => [...items, message.item].slice(-max));
      return;
    }
    yield* Items.update((items) => items.slice(0, -1));
    yield* Popped.update((n) => n + 1);
  }),
  Program.outputs(
    Schema.Struct({ top: Schema.optionalKey(Schema.String), popped: Schema.Finite }),
    function* () {
      const items = yield* Items;
      const top = items.at(-1);
      return { ...(top === undefined ? {} : { top }), popped: yield* Popped };
    },
  ),
);
```

- `args` is optional. When the program declares it, init, each step and the outputs are handed `{ args }`, and the run
  call takes the value.
- `init` is optional. It runs once, before the first message. No output follows it.
- A step is a generator, as here, or a function that gives an Effect.
- `outputs` only reads states. To show several things, return one struct.

## Run it

```ts
const run = Stream.make(Push.make({ item: "a" }), Pop.make({})).pipe(
  stack({ seed: ["base"] }),
  Stream.runCollect,
  Effect.provide(Journal.layerMemory),
  Effect.provideService(Limit, { max: 10 }),
);

Effect.runPromise(run).then(console.log);
```

```text
[ { top: 'a', popped: 0 }, { top: 'base', popped: 1 } ]
```

The run needs the `Journal` and `Limit`, and nothing per state. Leave out either `provide` and the run does not
compile.

## See also

- [How to handle a step's errors](./handle-step-errors.md): a step that fails.
- [`Program`](../reference/Program.md) and [`State`](../reference/State.md).
