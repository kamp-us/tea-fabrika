# `State`

One named thing a process remembers between messages.

```ts
import { State } from "@kalfa/program";
```

## `make`

```ts
State.make(name, { schema, defaultValue }): State<Name, A>
```

| Option         | Type                                     | What it is                                                                               |
| -------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `name`         | a string literal                         | The state's name. A plain `string`, a text pattern or a union of words does not compile. |
| `schema`       | `Schema.Codec<A, unknown, never, never>` | How the value is saved. It needs no service, so any journal can encode it.               |
| `defaultValue` | `() => A`                                | The value before the first write. It is not saved until a step writes it.                |

Declare a state once, at the top level, as a library would. Its type is its own requirement, as a `Context.Service`
key's is.

## Calls

| Call               | Type                                           | Where                         |
| ------------------ | ---------------------------------------------- | ----------------------------- |
| `yield* state`     | `Effect<A, never, State<Name, A>>`             | A step, an init or an output. |
| `state.set(value)` | `Effect<void, never, State<Name, A> \| Write>` | A step or an init.            |
| `state.update(f)`  | `Effect<void, never, State<Name, A> \| Write>` | A step or an init.            |

- A read sees the step's own writes. `update` is handed the value the step sees now.
- The writes are kept together when the step ends well, and dropped when it fails.
- A state has no reset and no delete.
- Only a step and an init provide `Write`, so an output's `set` or `update` does not compile.
- A state used outside a step, an init or an output is the defect `a state was used outside a step or an outputs run`.

## Each process has its own value

The run takes every state out of the stream's requirements, so the app provides nothing per state. Each process opens
its own place in the journal, so one declaration used by two processes, or by two programs, gives each its own value.

## Saved as JSON

A value is saved in its JSON form, `Schema.toCodecJson` of its schema, so a `Date` is saved as text and read back as a
`Date`. A write its schema cannot encode is a defect. A state is decoded at its first read in a step, so a saved value
that no longer fits its schema is a defect there, not when the process starts.

## Two states of one name

A program lists no states, so a clash of names is found at two moments:

- With **different value types**, the run call does not compile: the program is a `StateClash<Name>`, which names the
  clash.
- With the **same value type**, the types cannot tell them apart. It is the defect
  `program <program>: two states are named <state>` at the first touch of the second one.

## Types

| Name             | What it is                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `State<Name, A>` | One state. It is an `Effect<A, never, State<Name, A>>` with `name`, `schema`, `defaultValue`, `set` and `update`. |
| `Any`            | Any state, whatever its name and value.                                                                           |
| `Write`          | The right to change states. It sits in the requirements of `set` and `update`.                                    |
