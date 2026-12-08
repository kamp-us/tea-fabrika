# Prototype: three ways to write a program

Throwaway. This branch is never merged.

**The question:** how should a program be written with `@kalfa/program`? Today's `Program.make(...).pipe(Program.inputs(OneUnion, oneHandler), Program.outputs(schema, generator))` reads oddly. This folder writes one real program, `build`, three ways and runs each on today's runtime and memory journal. It asks two things along the way: how a handler does slow work the Effect way, and whether one input declaration can also feed a State, an output and a Tool.

Each variant is a thin layer over today's `Program`, so all three run for real.

## Run

From `kalfa/program`:

```sh
node prototype/run.ts a      # or b, or c
nice -n 15 ../../node_modules/.bin/tsc -p prototype
```

Each run sends the same 8 messages and prints build's outputs after each one. All three print the same table.

## What all three share

- `input.ts`: `Input.make(tag, fields)`. It is a schema, a `TaggedStruct`, so it also feeds a State, an output and a deferred Tool's answer. It starts bare. Its one extra is `Input.from("runtime")`, a marker of who may send it, which nothing enforces yet. `Started` is the first one.
- `shared.ts`: build's inputs, its four states, the fake coder, and the two ways to do slow work:
  - **Wait in the step:** `RunTests` is a Tool. The journal keeps its answer, and the inbox waits meanwhile.
  - **Hand it off:** `Write` is a deferred Tool. Its answer comes back later as build's `pushed` input. Its Effect needs `Program.Listed<Pushed>`, the same type today's timers use. A program that does not list `Pushed` gets an error type instead of a program.
- **Init is a message.** `started` is the first message, sent once by the runtime. Today's `Program.init` is not a step, so a Tool in it dies ("used outside a step"). A message is a step, so a hand-off works there.

## Variant A: face, then work

`variant-a-face.ts`, `variant-a-build.ts`. The way Effect writes a cluster `Entity`: `Face.make("build", { args, inputs, outputs })`, then `Build.toProgram(Effect.gen(...))`, which reads `Build.args` and returns `Build.of({ started, edited, pushed, fix })`.

- **Size:** 25 lines for build's program part.
- **Reads well:** the face stands alone. A route, fabsh's checks or a graph can type-check against `Build` without loading its work. Setup can read args and services in one place.
- **Awkward:** two names per program (`Build` and `build`). The setup Effect runs before every message (8 of 8 here), so it must only read.
- **The types catch:** a missing or extra handler (`of`), a hand-off whose answer is not listed (`toProgram` gives the error type).

## Variant B: one pipe, one combinator per input

`variant-b-pipe.ts`, `variant-b-build.ts`. Closest to today: `P.make("build", { args }).pipe(P.input(Started, h), P.input(Edited, h), ..., P.outputs({ status: Now, ... }))`.

- **Size:** 19 lines, the shortest.
- **Reads well:** each input sits next to its handler. No setup and no second name. `{ args }` is typed in every handler, inferred from the pipe.
- **Awkward:** no face apart from the work: to know what build takes, you build it. An input with no `P.input` is simply not read, so nothing says one was forgotten. Each handler that needs args takes `{ args }` again.
- **The types catch:** a hand-off whose answer is not listed (`P.outputs` gives the error type). Not a missing input, since nothing lists inputs apart from their handlers.

## Variant C: a class

`variant-c-class.ts`, `variant-c-build.ts`. The way Effect 4 writes a service class: `class Build extends Program.Class<Build>()("build", { args, inputs, outputs }, ({ ticket }) => ({ started, edited, pushed, fix })) {}`, then `Build.program` runs.

- **Size:** 23 lines.
- **Reads well:** one name, one declaration. The face (`Build.inputs`, `Build.outputs`) and the work are in one place. Handlers close over the args directly.
- **Awkward:** the work had to be a plain function of the args, not an Effect, and it had to be the class call's third argument. With `make` inside the options object, or with an Effect around the handlers, TypeScript lost the handlers' message types (`Property 'file' does not exist on type { _tag: string }`). So C has no setup Effect: no services in setup. Effect's own `Context.Service` class puts `make` in the options; we could not.
- **The types catch:** a missing handler, a hand-off whose answer is not listed (`Build.program` is the error type).

## What the trace caught, in every variant

- The same push arriving twice ran the tests twice (`test runs: a1f3, b7c2, b7c2`). A handler has to guard its own repeats, or the runtime has to drop them.
- The fix round works: `fix` sets status back to `writing`, so the next `pushed` enters `pushed` again.

## What this cannot tell us

- How each reads at 10 inputs, or in fabsh, which is a program too.
- Anything about restart: the run uses the memory journal and never stops a process.
- `Input.from` is a marker only. Nothing checks the sender.
