# A short style guide for Kalfa libraries

Fifteen rules. Each has its reason, an example, and what holds it: the compiler, a test, or only a reviewer. The
examples are from the code in this folder. Upstream paths are under `lab/node_modules/effect/src` (Effect 4.2.2).

**1. A state is a named key with a schema and a default.** Declaring it makes nothing.
Reason: the name is the only thing that finds the value again after a restart. `Atom.kvs({ key, schema, defaultValue })`
is the same shape (`reactivity/Atom.ts:2844`). The default is a function, so two processes never share one array.
Held by: the types.

```ts
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
```

**2. Read and write with free functions, the state first.** Do not make a state yieldable and do not put methods on it.
Reason: Effect 4 took yielding away from `Ref`, because the types could not tell "I have a Ref" from "I have an Effect
that reads it" (upstream `migration/yieldable.md:164-174`). Held by: the compiler (`errors/mistakes.ts`, 5a).

```ts
yield* State.update(notes, Array.append(note))   // not: yield* notes.update(...), not: yield* notes
```

**3. A library takes the name of its state from its caller when it can be used twice, and prefixes it with its package
name when it cannot.** Reason: two libraries that both save `count` would share it, and in seven of the eight prototypes
they do so with no error (atlas, `across.test.ts`, "one name, one schema"). Held by: a defect at first use when both
states are touched in one process, and a reviewer for the rest.

```ts
export const make = (key: string): Sequence => ...     // the caller names it: Sequence.make("note-ids")
const stacks = State.make("@kalfa/undo/stacks", ...)   // one for each process
```

**4. Say facts about a state on the state.** A state that only moves forward is annotated so, by whoever declares it.
Reason: its owner knows the fact and the program author does not. Leaving it to the program gave a reused id in three
prototypes (`composition/composition.test.ts`, the last three tests). `ClusterSchema.Persisted` is the same device
(`cluster/ClusterSchema.ts:47`). Held by: a reviewer. Nothing reminds you to write it.

```ts
State.make(`${key}/next`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false)
```

**5. Declare the protocol apart from the handlers.** The declaration is a plain value that a page, a test or another
program may import. Reason: Brief needs Notes' `found`, not Notes' code. `Entity.make` and `toLayer` are split the same
way (`cluster/Entity.ts:143`). Held by: a test (`a declaration is a value with no handlers in it`).

```ts
heard: Notes.events.found.annotate({ description: "Take the full list of active notes." })
```

**6. A message or an event is a record entry: the name, then its fields.** Use `Schema.Struct(...).annotate(...)` only
when it needs a description. Reason: that is upstream's newest form (`UiSchema.TaggedEnum`, `ui/UiSchema.ts:185`), and
the name is typed once. Held by: the types.

```ts
events: { saved: { note: Note }, missing: { id: Schema.Int } }
```

**7. Emit events, in the program's own voice.** `Notes.emit("saved", { note })`. Reason: `emit` is upstream's word
(`ui/Component.ts:1002`), one handler may emit none or many, and a library can emit too. Held by: the compiler for a
wrong name, wrong fields or another program's event. Not held: a handler that forgets to emit.

**8. Let the compiler find what a program needs. Never list needs by hand.** Reason: a list goes stale, `R` does not.
`Entity.toLayer` does it (`cluster/Entity.ts:170-178`). Held by: the compiler (`mistakes.ts`, 4b).

```ts
const worktree = yield* Worktree   // the layer now requires Worktree
```

**9. Name a service for the sentence the compiler will print.** Use `CurrentXxx` for what is only there for a while.
Reason: the name of a missing service is the error message: "This Effect requires a service that is missing ...
`CurrentStep`". Upstream has 27 `Current...` exports. Held by: a reviewer reading `errors/ERRORS.txt`.

**10. A library is added in two places: what it adds to the protocol in a `pipe`, how it works in a `Layer`.** Never by
object spread, and never in each handler. Reason: spread silently keeps the last of two same names, and a wrapper for
each handler is forgotten in the new handler. `RpcGroup.merge` and `.middleware` are the precedent
(`rpc/RpcGroup.ts:55`, `:69`). Held by: the compiler, for a missing layer (4a) and for a clash of names (6).

```ts
Program.make("notes", { ... }).pipe(Undo.undoable)
Notes.toLayer({ ... }).pipe(Layer.provide(Undo.layer()))
```

**11. Ask the world outside a step, and write in one.** Reason: a step holds the process, so a slow host inside it stops
every other message. Held by: a test for the timer (`a slow host does not hold up other messages`), and only a reviewer
for a handler, which may still ask inside its step.

```ts
const changes = yield* worktree.changes(folder)
yield* Step.run(Effect.forEach(changes, tell, { discard: true }))
```

**12. An expected failure is a `Schema.TaggedError` the program declares.** An answer such as "no such note" is an event,
not an error. Reason: a failed step keeps nothing, so nobody connected to the program would hear it. Held by: the
compiler for an undeclared error (7), a reviewer for the choice.

```ts
error: WorktreeError
```

**13. Write reusable handlers with `Effect.fnUntraced`, name layers `layer` or `layerXxx`, and import a module as a
namespace.** Never `Live`, never a bare generator, never a re-exported `Effect.gen`. Reason: these are upstream's own
rules (`effect/AGENTS.md:13-17`, upstream `migration/services.md:196-199`), and an agent already knows them.
Held by: a reviewer. `NotesLayer` is used only for the layer of a program in an example, where `layer` would be unclear.

**14. Write the doc comment in upstream's order: one sentence, When to use, Details, Gotchas, Example, tags.** A gotcha
says what the types cannot catch. Reason: agents read these on hover, and upstream has the rule written down (upstream
`.agents/skills/jsdocs/declarations.md`). Mark what is new `@stability experimental`: Effect's checker then reports
every use of it, so do this only when each consumer has decided to allow it (`evidence/effect-checker.txt`).
Held by: Effect's checker for the tag, a reviewer for the rest.

**15. When a state gets a new key, keep the old one in `renamedFrom`, and write nothing else.** Reason: a new key alone
is an empty state, and nothing says so. Do not translate undo's saved entries by hand: undo crosses the change of name
by itself, and in the agent experiment two of nine agents broke undo by adding such code. Held by: tests here (`undo and
redo walk back and forth across the change of name`), and only a reviewer in a program.

```ts
const cards = State.make("cards", { schema: Schema.Array(Note), defaultValue: () => [], renamedFrom: ["notes"] })
```
