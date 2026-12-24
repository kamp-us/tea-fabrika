# Tree: today's process model as libraries

This folder asks how much of the process model has to be kernel. The answer and the evidence are in
[`REPORT.md`](./REPORT.md). Every guarantee, with its test, is in [`GUARANTEES.md`](./GUARANTEES.md).

A supervisor over two programs that know nothing about it ([`programs/Desk.ts`](./programs/Desk.ts)):

```ts
/** Keeps Notes and Watch running. A bug in one never stops the other. */
export const Desk = Supervisor.make("desk")

export const DeskLayer = Supervisor.layer(Desk, {
  children: [
    Supervisor.child(Notes, { name: "notes" }),
    Supervisor.child(Watch, { name: "watch", args: { folder: "repo" } })
  ],
  restart: Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 }))
})

/** Writes a note each time something it looks after ends. */
export const Log = Program.make("log", {
  inputs: {
    follow: { name: Schema.String },
    ended: Monitor.Down
  },
  error: Life.NoProcess
}).pipe(Life.acting)

export const LogLayer = Log.toLayer({
  follow: ({ name }) => Effect.asVoid(Monitor.monitor(Log, "ended", name)),
  ended: ({ process, reason }) => Life.send(Notes, "notes", "save", { text: `${process} ended: ${reason._tag}` })
}).pipe(Layer.provide(Life.layer))
```

The host opens a tree and starts the top of it:

```ts
const tree = yield* Tree.make({ programs: [Notes, Watch, Desk, Log] })
yield* tree.start(Desk, { name: "desk", id: "desk" })
yield* tree.send(Notes, "notes", "save", { text: "Buy oat milk" })
```

## How it works

1. **A request is an event of the step that makes it.** `Life.start`, `Monitor.monitor` and the rest act on nothing.
   They emit, and the step keeps the request or drops it with everything else. So no child runs that its parent forgot.
2. **The table is an ordinary program** ([`lib/Table.ts`](./lib/Table.ts)). It holds names, lives, monitors and links as
   saved state. The end of a life is one of its steps: monitors fire, links land, the name is freed, all or nothing.
3. **The tree makes it so** ([`lib/Tree.ts`](./lib/Tree.ts)). It runs one fiber for each process on record, carries
   messages, and reports ends. It keeps nothing itself, so a new host goes on from the journals.
4. **A supervisor is a program over that** ([`lib/Supervisor.ts`](./lib/Supervisor.ts)). Its state is its children and
   its messages are their ends. A flow is another ([`lib/Flow.ts`](./lib/Flow.ts)).

| Folder | What it is |
| --- | --- |
| `kalfa/` | The step kernel of `lab/findings/reading/kalfa/`, with four additions. `diff -r` shows them |
| `lib/` | The libraries. `Sequence`, `Undo` and `Every` are copies from the same study |
| `programs/` | Notes, Watch and Brief as they were, and Desk |
| `test/` | The laws, the cuts, the drawn models, why the kernel changed, and the shared suite |
| `real/` | Real Node processes on real files, and a size check |

From `lab/`:

```sh
npx vitest run candidates/tree              # 57 tests, about 20 seconds
npx tsc --noEmit -p candidates/tree
node candidates/tree/mutants.mjs            # breaks the code in 25 places, about 80 seconds
node candidates/tree/guarantees.mjs         # writes GUARANTEES.md and the counts
node candidates/tree/real/size.ts
```
