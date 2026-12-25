# One kernel, from the parts the study recommends

A program is a page that says what goes in and what comes out, and an ordinary Effect that makes its states and gives one handler for each input.
One message is one step, and one step is one kept record. Everything runs on the product's own `@kalfa/ledger`.

Start with three programs: [`Notes`](./programs/Notes.ts), [`Watch`](./programs/Watch.ts), [`Brief`](./programs/Brief.ts). What was found is in [`REPORT.md`](./REPORT.md).

```sh
pnpm install --frozen-lockfile                        # at the root of the repo
cd lab && npm install && node candidates/joined/setup.mjs
npx tsc --noEmit -p candidates/joined
npx vitest run candidates/joined/breaks               # the counterexamples, 3 seconds
sh candidates/joined/run-conformance.sh /tmp/logs     # the shared suite and the kill sweeps, 1 minute
REAL=1 npx vitest run candidates/joined/real          # real processes and SIGKILL, 20 seconds
```

## A first program

`State`, `Command` and `Program` come from the kernel and never from `effect`:

```ts
import { Effect, Schema } from "effect";

import { Command, Connection, Process, Program, State, Step } from "../kalfa/index.ts";
import * as Undo from "../lib/Undo.ts";
```

[`examples/Todo.ts`](./examples/Todo.ts):

```ts
import { Context, Effect, Schema } from "effect";

import { Command, Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Task = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  due: Schema.NullOr(Schema.String),
});

/** What the program asks its host: when is it due? */
export class Calendar extends Context.Service<
  Calendar,
  {
    readonly find: (text: string, id: string) => Effect.Effect<string>;
  }
>()("todo/Calendar") {}

// The page others read: what goes in, what comes back, what is said, what can be looked at.
export const Todo = Program.make("todo", {
  inputs: { add: { text: Schema.NonEmptyString }, ...Undo.inputs },
  replies: { add: Schema.Int },
  events: { added: { task: Task }, ...Undo.events },
  views: { all: Schema.Array(Task) },
});

export const TodoLayer = Todo.toLayer(
  Effect.gen(function* () {
    // Construction: name everything the program has.
    const tasks = yield* State.make("tasks", {
      schema: Schema.Array(Task),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("task-ids");
    const undo = yield* Undo.make();
    yield* Todo.view("all", State.get(tasks));

    const findDate = yield* Command.make("find-date", {
      payload: { task: Schema.Int, text: Schema.String },
      success: Schema.String,
      run: ({ text }, { id }) => Calendar.use((calendar) => calendar.find(text, id)), // may wait
      onSuccess: (due, { task }) =>
        State.update(tasks, (all) => all.map((one) => (one.id === task ? { ...one, due } : one))),
    });

    // One handler for each input. Each is one step: all of it is kept, or nothing.
    return Todo.of({
      add: Effect.fnUntraced(function* ({ text }) {
        const task = { id: yield* ids.next, text, due: null };
        yield* State.update(tasks, (all) => [...all, task]);
        yield* Command.request(findDate, { task: task.id, text });
        yield* Todo.emit("added", { task });
        return task.id;
      }),
      ...undo,
    });
  }),
);
```

[`examples/run-todo.ts`](./examples/run-todo.ts) is its host. Run it twice on one file: the second run finds what the first one kept.

```ts
import { Effect, Layer } from "effect";

import { Process } from "../kalfa/index.ts";
import * as Disk from "../test/disk.ts";
import { Calendar, Todo, TodoLayer } from "./Todo.ts";

const calendar = Layer.succeed(Calendar, {
  find: () => Effect.delay(Effect.succeed("Friday"), "20 millis"),
});

await Effect.gen(function* () {
  const todo = yield* Process.make(Todo, { id: "mine" });
  const id = yield* todo.send("add", { text: "buy tea" }, { id: "message-1" }); // the same id again gives the same reply
  yield* Effect.sleep("100 millis");
  console.log(id, yield* todo.view("all"));
  yield* todo.send("undo", {});
  console.log(yield* todo.view("all"));
}).pipe(
  Effect.scoped,
  Effect.provide(Layer.provide(TodoLayer, calendar)),
  Effect.provide(Disk.open(process.argv[2] ?? "todo.db").layer),
  Effect.runPromise,
);
```

## The rules

1. **A step never waits.** A handler reads and writes states, says events, asks for commands and returns. A sleep, a promise or a fiber left running
   is a defect. What takes time, or touches the world, goes in a command's `run`.
2. **All or nothing.** Declare a typed failure with `error: AlreadyOut` in `Program.make`, and end a handler with `return yield* new AlreadyOut({ book })`. Then nothing of its step is kept and the sender gets the failure. If it dies of a
   defect, the process stops and the message is kept: fix the code and open again.
3. **The name is the identity.** Of a state, a command, a watcher, a connection. The order of your lines means nothing. Two things with one name are refused.
4. **Construction only makes things.** `State.make`, `Command.make`, `Program.view`, a library's `make`. It cannot read a state, wait or use a host service.
   It may depend on the arguments: `yield* Watch.args`.
5. **Host services live in `run`.** They become requirements of the program's layer. In a handler they do not compile. The time does not wait, so a handler may read
   `Clock.currentTimeMillis`.

## States

| You write                                              | It does                                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `State.make(name, { schema, defaultValue })`           | one saved value                                                                                                                 |
| `State.family(name, { schema, defaultValue })`         | one saved value for each key: `room("a", "b")`. Use it for what grows: a step costs time with the size of each value it touches |
| `State.get`, `set`, `update`, `updateAndGet`, `modify` | as with a `Ref`, inside a handler. A view can only `get`                                                                        |
| `State.remove(state)`                                  | back to before its first write, with nothing left on file but history                                                           |
| `reversible: false`                                    | undo leaves it alone. For counters                                                                                              |

A family cannot list its members. Keep the keys in a state of their own if you need that.

## Commands: work outside

`Command.make(name, { payload, success, error?, run, onSuccess, onFailure? })` in construction, `Command.request(command, payload)` in a step.

- The request is saved with the step, as name and payload. After a restart it runs with the saved payload, under today's code.
- `run` gets `{ id }`, which is the same at every try. It may run **more than once**: hand the id to whoever must not act twice.
- `onSuccess(value, payload)` and `onFailure(error, payload)` are steps like any other.
- One at a time in the order asked, unless `mode: "concurrent"`.
- `run` that dies is tried again five times. Then the request is stuck, others go on, and the host sees it in `process.requests`. If the program must know,
  turn the trouble into a typed `error`.
- `start: payload` is for work that goes on by itself: it is asked for whenever the process opens and none of it waits.

## Libraries

A library is a function you call in construction. There are no wrappers and no order to keep.

| Library                                                             | Use                                                                                                                                                        |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Undo.make()`                                                       | spread its handlers in, and `Undo.inputs`, `Undo.events` in the page. One undo takes back the person's last act with its answers. A timer's step is no act |
| `Sequence.make(name)`                                               | `yield* ids.next`: numbers never given twice                                                                                                               |
| `Every.look(name, { every, success, run, onChange })`               | looks outside, and takes a step only when the answer changed                                                                                               |
| `Every.make(name, interval, step)`                                  | a step at the first start, and then each time the interval has passed, over restarts too                                                                   |
| `RateLimit.make(name, { max, per })`                                | `yield* limit.take` in a handler                                                                                                                           |
| `Permission.make(name, why)`, `RateLimit.steps`, `Audit.make(name)` | look at each whole step. The first two may refuse it                                                                                                       |

**To write one that sees every step:** `Step.after(name, (step) => ...)`. It runs after the handler, and gets the finished step as a value:

```ts
step.kind; // "input", "answer" (of a command) or "start"
step.name; // the input or the command, and step.payload is what came with it
step.changes; // [{ state, redo, undo, reversible }]: the name of each changed state, and small patches of its saved form
step.events; // [{ tag, event }]
step.requests; // [{ command, payload }], none of them begun
```

`State.get(state)` in it reads the new value. Look at what changed and not only at the events, since undo changes states and does not say the old events again.
It may fail with `new Step.StepRefused({ reason })`: then nothing of the step is kept, the program cannot catch it, and `send` fails with it. It may write its own states, which must be
`reversible: false`. `lib/Audit.ts` is 12 lines. The host adds such a part without the program knowing: `Process.make(P, { id, with: part })`.

If one library is used twice in private, part them: `State.within("billing", Lib.make())`.

## The host

| You write                                                   | It does                                                                                                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Process.make(P, { id, args?, with?, settings? })`          | starts it, or goes on with what is saved under `id`. The newest start owns the process, and an older copy ends  |
| `process.send(input, payload, { id? })`                     | waits for the step, gives the reply. The same id again runs nothing and gives the same reply, a failure too     |
| `process.post(...)`                                         | waits only until the message is safe                                                                            |
| `process.view(name)`, `process.events`                      | reads with no record; every event from the first                                                                |
| `process.requests`, `retry(id)`, `abandon(id)`              | outside work that waits, and what to do with a stuck one                                                        |
| `process.ended`                                             | why this copy stopped: `TakenOver` or `Stopped`                                                                 |
| `Connection.make(name, { from, event, to, input, since? })` | carries an event of one process to an input of another. It starts with the next event, or with `since: "first"` |

**To ask another program something**, make it a command whose `run` is `other.send(input, payload, { id })`: [`examples/Desk.ts`](./examples/Desk.ts).
**For a listener that comes late**, say what changed in each event, and give the whole to whoever asks: [`examples/Shelf.ts`](./examples/Shelf.ts).

**In a test,** give the process a file of its own. `process.saved("tasks")` reads any state by name, in saved form, and `process.saved("told", "src/a.ts")` a member of a family. With Effect's `TestClock`, set `settings: { recheck: "1 day" }`: else a jump of the clock replays each second's look at the store.

## To change what is saved

At each open the saved data is held against the code. If they do not fit, `NotOpened` lists every reason with the line to write. Nothing is written, a running copy goes on, and the
code before still opens. `Process.look(P, { id })` tells the same without opening. **Do not take the new code back to get past a refusal: write the line.**

| Change                                                                             | What to write                                                               | Where                                               |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------- |
| A new field                                                                        | `Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("main")))` | in the schema of the state, input, event or payload |
| A state, family or command has a new name                                          | `renamedFrom: ["old"]`                                                      | in its options                                      |
| A library has a new name: `Sequence.make("ids")` is `Sequence.make("numbers")` now | `yield* State.rename("ids", "numbers")`                                     | in construction                                     |
| An input or event has a new name                                                   | `renamed: { old: "new" }`                                                   | in `Program.make`                                   |
| The program has a new name                                                         | `renamedFrom: ["old"]`                                                      | in `Program.make`                                   |
| Another shape, or another meaning (euros to cents)                                 | `migrations: { 1: State.migration(OldSchema, (old) => ...) }`               | in the state's options                              |
| A state, command or library is gone                                                | `yield* State.retire("name")`                                               | in construction                                     |

Leave these lines in the code: a process that was closed for a year may still need them. A migration runs once for each process. A new state starts with its `defaultValue`.
Undo goes over new names and new fields. A change from before a migration is refused with `cannotUndo`, and the next undo goes past it.

**If you write a library,** wrap what it makes, so that a refusal can speak of the line its user wrote and `State.rename` reaches all it keeps:

```ts
export const make = (name: string) => State.library(name, `Counter.make("${name}")`, State.make(`${name}/count`, { ... }))
```
