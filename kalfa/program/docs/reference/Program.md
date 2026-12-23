# `Program`

A program: its name, its args, the messages it reads, what it shows, and the run call that starts one process of it.

```ts
import { Program } from "@kalfa/program";
```

## Building a program

A program is built in one pipe: `make`, then `init`, `inputs` and `outputs`, each at most once, in any order. A
second `inputs`, `outputs` or `init` does not compile.

| Call                                                | What it does                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `make(name)`                                        | Starts a program with no args.                                                                                                      |
| `make(name, { args })`                              | Starts a program whose process is started with a value of the `args` schema. Init, each step and the outputs are handed `{ args }`. |
| `init(body)`                                        | What runs once when a process starts, before its first message. See [`init`](#init).                                                |
| `inputs(schema, step)`                              | What the program reads, and the step that runs once for each message. See [`inputs`](#inputs).                                      |
| `outputs(schema, output)`                           | What the program shows after each step. See [`outputs`](#outputs).                                                                  |
| `supervise(options)`, `supervise(program, options)` | A supervised program. See [`supervise`](#supervise).                                                                                |

The `name` is the program's name. A raw run call's journal key is the program's name; a started child's is its process
name (see [`Process`](./Process.md)).

### `inputs`

```ts
Program.inputs(schema, (message, { args }) => effect)
Program.inputs(schema, function* (message, { args }) { ... })
```

- The step is a generator, or a function that gives an Effect. It runs once for each message, one at a time.
- `{ args }` is there only when the program declares args.
- A step may read its delivery with `yield* Program.Step`. The run provides it, so it leaves the step's requirements.
- The step's services join the stream's requirements. Its states leave them.
- Its typed errors are the program's step errors. They are reported, never carried by the stream. See
  [Failures](./failures.md).
- `inputs` removes `Listed<M>` for every message `M` its schema takes. See [`Listed`](#listed).

### `outputs`

```ts
Program.outputs(schema, function* ({ args }) { return ... })
```

- One generator that only reads states and returns a value of the schema. Show several things as one struct.
- A `set`, an `update`, another service or a typed failure inside it does not compile. A write sent past the types is
  the defect `program <program>: outputs cannot write <state>`.
- It runs after each step that ended well. A program with no `outputs` emits nothing.

### `init`

```ts
Program.init(function* ({ args }) { ... })
Program.init(({ args }) => effect)
```

- Runs once per process, before the first message, even when the input is empty.
- May set states and use services. The first step reads what it wrote.
- No output follows it.
- A typed error stops the start: no step runs, and the stream fails with it. The stream's error type is the input's and
  the init's.
- A defect, a typed error beside one, a write its schema cannot encode or a clash of state names ends it as a defect.
  An init that interrupts itself ends it with the defect `program <program>: init interrupted itself`.
- `init` removes `Listed<M>` when the inputs came first and take `M`.

### `provides`

A declaration may list what the program serves to a role's users:
`make(name, { ..., needs, provides: [watch] })`. Each offer has an `operation`, a `version`, an `input`, an `answer`
and its `events`. A need's own contract object is an offer as it is, so a provider lists the same object its users
need. `inspect` describes each offer under `provides`. An absent list means the program serves nothing, so no binding
can choose it. An offer with an empty name or version, a value that is not a schema, events that are not a plain map,
or a repeated operation and version refuses the declaration at `["provides", index, ...]`.

An offer may also have a `minimum`: `{ argument: "min-watch-interval" }`. It names the program's own argument that says how
often a process of it checks at most. The argument must be declared in `args` and take a duration, or the declaration is
refused at `["provides", index, "minimum", "argument"]`. `inspect` shows it with the offer. A host compares it with a need's
`age`, so a program that leaves it out promises no age.

### `say`

```ts
const failed = Program.say(Schema.Struct({ why: Schema.NonEmptyString }), () => ({
  _tag: "step",
  result: "failed",
  text: "failed to deliver",
}));
```

`say(event, words)` puts a program's own words on one of its events, for whoever reads the room. The event's type, its
saved data and what `inspect` tells stay the same, so nothing that listens to it changes.

- `words` is handed the event's data and gives `RoomWords`, or `"quiet"` for an event that leaves no row.
- Say only what a person in the room may read. The data itself is never shown.
- A schema made anew from the event's fields has no words.

| `RoomWords` | Fields                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `step`      | `result` (`running`, `passed`, `failed` or `canceled`), `text` and an optional `head`. The text is the whole line and starts with the result. |
| `notice`    | `text`                                                                                                                                        |
| `question`  | `question` (its id), `text` and an optional `head`                                                                                            |
| `answer`    | The same as `question`. The host adds who answered.                                                                                           |

A host reads the words of a saved event with `wordsFrom(declaration, { name, data })`. It gives the words, or one of:

- `"none"`: the event has no words.
- `"quiet"`: the program said that the event leaves no row.
- `"broken"`: the data does not fit the event, or its words function threw, gave a blank text or gave anything that is
  not `RoomWords`. The error does not come out, since it could hold the event's data.

### `sayWait`

```ts
const answer = Program.sayWait(Schema.NullOr(Look), (look) =>
  look?._tag === "waiting" ? ["the code host to answer in full"] : [],
);
```

`sayWait(output, words)` puts on one of a program's outputs what the program waits for. A job list shows each text after
"Waiting for". The output's type, its saved data and what `inspect` tells stay the same.

- `words` is handed the output's value and gives a list of texts, each on one line. An empty list waits for nothing.
- Say only what a person who may see the job may read. The value itself is never shown.

A host works out the outputs of a program that has such words and reads them with `waitsFrom(declaration, outputs)`. It gives
each text once, or `"broken"`: a value does not fit its output, or its words function threw or gave a blank text, a line
break or anything that is not a list of texts. The error does not come out, since it could hold the output's value. The
project's job list gives each process one second for its outputs, and says nothing for one that takes longer.

## The run call

```ts
const run: (
  input: Stream<In | Delivery<In>, E2, R2>,
) => Stream<Out, E2 | InitError, R | R2 | Journal> = program(args);
```

- Calling the program gives a function from the input stream to the output stream. Pass args only when the program
  declares them; a program with no args takes none.
- The input holds plain messages and deliveries made with [`deliver`](#deliver), mixed.
- The output stream gives one output after each step that ended well.
- A step can [finish its own process](./Process.md#finish). The stream ends after that step, even with no outputs.
  Reopening the journal after confirmation takes no input and emits nothing. If the journal kept the answer but
  missed its confirmation, the handler runs again. The first saved answer decides whether the process finishes.
- Its error is the input's and the init's. A step's typed error is never in it.
- It needs `Journal` and what the init and the steps use. It needs nothing per state.
- A program whose states clash by type, or that keeps a `Listed`, has no run call that compiles.

## `supervise`

```ts
const supervised = program.pipe(Program.supervise({ restart: schedule }));
const supervised = Program.supervise(program, { restart: schedule });
```

- `restart` is a `Schedule<unknown, Cause<never>, never, RS>`. It is handed each defect's whole `Cause`.
- The supervised program runs like its program. Its stream also needs the `Supervisor` and what the Schedule uses.
- A supervised program is final: no `inputs`, `init`, `outputs` or second `supervise` takes it.
- The rules of a restart are in [Supervision](./Supervisor.md#what-a-restart-does).

## `Follow`

Declare `{ service: Program.Follow, contract: Program.Follow.contract }` in the program's needs.
Open from an addressed input. The host binds the reader to that process and the input's sender.
A timer or another input can resume the follow after a restart. The host checks the original sender's
access again on each read.
The same operation on the installed host requires its signed-in door.

```ts
const reader = yield * Program.Follow;
const picture = yield * reader.call({ _tag: "open", id, target, name });
```

- `Program.FollowRequest` takes a fresh delivery id for each independent follow. Give the
  original process name and id on open. A replacement with the same name has a different id.
- `Program.FollowReply` gives a picture through an opaque position. Replace the whole tree on
  every reply. It contains only permitted steps, in ownership order. The opening has no changes.
- For the next read use `{ _tag: "next", id, target, after: picture.through }`. Save the returned
  position together with your state and reactions in one step. If the step restarts before saving,
  retry from the old position. Apply a batch only while that old position is still current.
  If no source has advanced and access is unchanged, the position stays the same.
- Each change has an occurrence id. A route points back to its cause. Its chosen, accepted,
  taken and skipped stages share a route id. A step has worked once it journals its first work
  input, even if it refuses it. Its current activity can return to idle.
- A finished picture includes the last permitted changes. Leaving with `{ _tag: "leave", id, target }`
  retires this follow alone. An ended reply discards the picture after leaving, losing access or
  losing required history. A new follow starts with a fresh opening.

## `ask`

```ts
const host = yield * ReadTicket;
const result = yield * Program.ask(() => host.call({ args, id, metadata }));
```

- Declare a provider's refusal in its contract with `failed: Program.refusal`. Its `reason` is `denied`, `invalid` or
  `unavailable`.
- `ask` gives back the program's own results. Both forms of "not now", `failed` with `unavailable` and a bare `unavailable`,
  are taken out of the type, so a program that calls the provider without `ask` still has them to handle.
- While the provider is unavailable it is asked again: after 0.1 seconds, then more slowly, up to every 5 seconds. The last
  try comes at the limit, `Program.AskWait`, one minute by default. A restart of the process starts the wait again.
- Each try must be the same request with the same delivery id. Access is checked before each try after the first.
- `denied` and `invalid` at once, and `unavailable` at the limit, fail with `Program.Refused { reason, waited? }`. `waited` is
  the limit in milliseconds, when it was reached. That ends the program, and so
  does failing with `Program.Refused` by hand. An error of your own with the same name does not. A program that catches it goes
  on. Use
  `ask` only in a program that [answers once](./failures.md#a-program-that-answers-once).

## `Step`

`Context.Service` keyed `@kalfa/program/Step`. Inside a step, its delivery:

| Field      | Type         | What it is                                                                                                        |
| ---------- | ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `id`       | `DeliveryId` | The id handed in with `deliver`, or a new one made when the message arrived. A step run again reads the same one. |
| `metadata` | `Metadata`   | The metadata handed in with `deliver`, the same object, or `{}`.                                                  |

- The run provides it to each step, so a step that reads it adds nothing to the stream's requirements.
- An init that reads it leaves `Program.Step` in the requirements, so the run does not compile until someone provides it.
- An output cannot read it. Plain code needs `Effect.provideService(Program.Step, ...)`.

## `deliver`

```ts
Program.deliver(message, { id?, metadata? }): Delivery<M>
```

- Hands a message in with its delivery id and metadata.
- Left out, `id` is made when the message arrives, a random UUID from Effect's `WebCrypto` reference, and `metadata` is
  `{}`. The metadata object is kept as it is, not copied.
- An id that is no `DeliveryId`, sent past the types, ends the process with the defect
  `program <program>: a delivery id must be 1 to 255 letters, digits, -, _, . or :`.
- Metadata that is no record of JSON values, sent past the types, ends it with the defect
  `program <program>: a delivery's metadata must be a record of JSON values`.
- Two deliveries with one id are two steps: the program drops nothing it has seen.

## Values and types

| Name                                       | What it is                                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `DeliveryId`                               | Branded schema: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the Ledger entry id's shape.                        |
| `Metadata`                                 | Schema: `Record<string, Json>`, in named slots other packages own, such as `identity`. The program reads none of it. |
| `Delivery<M>`                              | A message with its `id` (or `undefined`) and `metadata`, as `deliver` makes it.                                      |
| `Program<Name, Args, In, Out, E, R, I>`    | A program. `E` is its steps' errors, `R` what it requires, `I` its init slot.                                        |
| `Supervised<Name, Args, In, Out, E, R, I>` | A supervised program.                                                                                                |
| `SuperviseOptions<RS>`                     | `{ restart }`, what `supervise` takes.                                                                               |
| `Any`                                      | Any program or supervised program: what a start and a view take.                                                     |
| `NoInit`, `HasInit<E>`                     | The init slot of a program without and with an init.                                                                 |
| `StateClash<Name>`                         | What a program becomes when two of its states share a name and differ in type. No run call takes it.                 |
| `Listed<A>`                                | See below.                                                                                                           |

### `Listed`

`Listed<A>` is a requirement that says `A` must be among the program's inputs. A call whose answer comes back later as a
message `A` needs it: `Process.startTimer` and `Process.cancelTimer` need `Listed<Process.Timeout>`. No layer provides
it. `inputs` removes it for every message its schema takes, so a program that does not list `A` keeps it, and its run
call does not compile.

## See also

- [How to write a program with inputs and outputs](../how-to/write-a-program.md)
- [Failures](./failures.md): what a typed error, a defect and an interrupt do.
- [`State`](./State.md) and [`Journal`](./Journal.md).
