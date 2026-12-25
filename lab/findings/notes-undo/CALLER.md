# What is the smallest Program an author should have to write?

**Design record, 25 December 2026.** The earlier proposal below is a sketch. The [executable comparison](./REPORT.md)
changed the Undo part of it. The two [runnable](./observed/Notes.mts) [callers](./writers/Notes.mts) use only Effect.
They neither import Kalfa nor implement the whole program shown here.

[Kalfa OS](../../../kalfa/os/package.json) is the operating system. [Fabrika](../../../README.md) is a project pack.
The question is how much of their programming model can live in ordinary libraries usable without either one.

## Three views of one notebook

| Who asks | What must be available | Failing shortcut |
| --- | --- | --- |
| A process reopens | Notes, pins, next ID, draft, history and whatever else determines future behavior | Two empty [private collections](./probes/private-history.mts) can yield different answers to Undo. |
| A person reverses Save | The previous notes and pins, and the draft if Save cleared it | Restoring the entire notebook can reuse an ID. |
| Brief reads active notes | A filtered, read-only view, at a particular revision | The last search answer can be filtered or obsolete. |

A program has startup arguments, operations, events and outputs in this proposal. The existing
[declaration](../../../.kalfa/decisions/3654-a-programs-declaration-is-four-maps-from-a-name-to-a-plain-schema.md)
uses inputs. A typed reply on an operation is a design question. There is no change to that decision here.

- A reply answers a particular request. If a reply was lost, a retry of that request should receive the same answer.
- An event records something that happened. Undo does not make an already delivered event disappear.
- An output answers what is true now. The next scan should see the updated active notes after Undo, even if nobody searched.

[The lab example](https://github.com/kamp-us/tea-fabrika/blob/d77013a0531ca3cb691cd2072f0f1491adf1ba1a/lab/findings/construction/examples/7c-output.test.ts)
saved milk and bread, searched, archived milk, then reopened. Recovering the original answer yielded both.
Reading the active notes yielded bread. Undo restored both to the output.
A [later candidate](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/programs/Notes.ts)
uses `inputs`, `replies`, `events` and `views`. Its `find` also emits an event. The sketch below keeps search private to the caller.

## Earlier Notes caller

**Design sketch.** This combines Effect 4.2.2 with proposed Kalfa bindings. It has not been compiled as a unit. Compare the [running prototype](https://github.com/kamp-us/tea-fabrika/blob/d77013a0531ca3cb691cd2072f0f1491adf1ba1a/lab/findings/construction/programs/NotesWithReplies.ts). It calls the search operation `search`. I kept the installed spelling `find`.

A tool can read the contract without constructing the implementation. Each operation owns its input, success and expected error. An omitted error means `never`. For a configured program, startup arguments belong to the instance.

```ts
import { Effect, Schema } from "effect"
// Program, State, Sequence and Undo stand for the proposed modules.

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
})
const List = Schema.Array(Note)
const Text = Schema.Struct({ text: Schema.String })
const Id = Schema.Struct({ id: Schema.Int })

class EmptyNote extends Schema.TaggedError<EmptyNote>()("EmptyNote", {}) {}
class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  operations: {
    save:    { payload: Text, success: Note, error: EmptyNote },
    find:    { payload: Text, success: List },
    archive: { payload: Id,   success: Schema.Void, error: Missing }
  },
  events: { saved: Id, archived: Id },
  outputs: { active: List }
})
```

The outer Effect acquires handles for this process. Each inner Effect handles one request. The same private read supplies search and the output.

```ts
const EmptyList = List.pipe(
  Schema.withConstructorDefault(Effect.sync(() => []))
)

export const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", EmptyList)
    const ids = yield* Sequence.make("note-ids")

    const active = Effect.map(State.get(notes), all =>
      all.filter(note => !note.archived)
    )

    const save = Effect.fn(function* ({ text }: typeof Text.Type) {
      if (!text.trim()) return yield* new EmptyNote({})
      const note = { id: yield* ids.next, text, archived: false }
      yield* State.update(notes, all => [...all, note])
      yield* Notes.emit("saved", { id: note.id })
      return note
    })

    const find = Effect.fn(function* ({ text }: typeof Text.Type) {
      const query = text.toLowerCase()
      return (yield* active).filter(note =>
        note.text.toLowerCase().includes(query)
      )
    })

    const archive = Effect.fn(function* ({ id }: typeof Id.Type) {
      const all = yield* State.get(notes)
      const note = all.find(n => n.id === id && !n.archived)
      if (!note) return yield* new Missing({ id })
      yield* State.set(notes, all.map(n =>
        n.id === id ? { ...n, archived: true } : n
      ))
      yield* Notes.emit("archived", { id })
    })

    return { operations: { save, find, archive }, outputs: { active } }
  })
)
```

A successful `save` allocates an ID. If the transaction fails, a new note can use that ID. The caller gets a note and listeners get an id. Remove the announcement and its declaration and the caller still gets the same note. `find` returns an answer without broadcasting it. The caller can still choose a shared room as its destination.

## The two edits

Search can change in one place. Empty text still returns every active note. Here a word matches a substring, so `cart` matches `src/cart.ts`.

```diff
-      const query = text.toLowerCase()
-      return (yield* active).filter(note =>
-        note.text.toLowerCase().includes(query)
-      )
+      const words = text.toLowerCase().split(/\s+/).filter(Boolean)
+      return (yield* active).filter(note => {
+        const line = note.text.toLowerCase()
+        return words.every(word => line.includes(word))
+      })
```

The first sketch let the application pick the edits. Give the library a durable identity and only the state it is allowed to restore. Keep each original handler intact.

```diff
-    archive: { payload: Id,   success: Schema.Void, error: Missing }
+    archive: { payload: Id,   success: Schema.Void, error: Missing },
+    undo: Undo.undo,
+    redo: Undo.redo

     const ids = yield* Sequence.make("note-ids")
+    const edits = yield* Undo.make("edits", notes)

-    return { operations: { save, find, archive }, outputs: { active } }
+    return {
+      operations: {
+        save: edits.track(save),
+        find,
+        archive: edits.track(archive),
+        undo: edits.undo,
+        redo: edits.redo
+      },
+      outputs: { active }
+    }
```

`Undo.undo` and `Undo.redo` are contracts with no input or success payload. Each declares typed errors for an empty stack or a conflict. In this sketch the new history starts empty. The library uses the handle's stable saved key. The original notes keep their name, schema and contents. No handler body changes.

This is a proposed library interface. The [lab library](https://github.com/kamp-us/tea-fabrika/blob/7b8f776d814c45c488f3bbcbfbac87bbf0079f8b/lab/findings/construction/lib/Undo.ts) uses `around`, one fixed history name and a view of step changes. It wraps handlers that return `void`. The wrapper above must also preserve the original answer, typed error and services.

## What this example exposed

The single `edits.track` above concealed two choices. Who may undo the edit? What is the edit allowed to restore?
The [first executable version](./observed/Notes.mts) observes every registered value.
The [second](./writers/Notes.mts) separates read access from the services needed to change a value.

```ts
copyFromScratchpad: edits.record(copyFromScratchpad),
saveFromScratchpad: edits.with(draft).record(saveFromScratchpad),
```

Here the type of Copy requires the notebook writer and Save requires both writers before wrapping.
The exported handlers keep the note and `"empty draft"` result types. The example's `satisfies Implementation`
only checks that all service requirements have been met. A real Program declaration would have to check
the inputs, results and errors as well. The example stores a serialized snapshot explicitly.

Keep [stable names declared once](../../../.kalfa/decisions/1825-a-programs-state-is-named-states-declared-once.md).
Changing a local variable or construction order must preserve identity. Changing a saved key needs a mapping.
A service used to authorize a write during one call has a different lifetime from a saved name. Effect's
[service key](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/Context.ts)
selects a slot in a context. A field name alone cannot identify a particular open notebook across contexts.
Whether library authors can avoid explicit writer tags without losing useful diagnostics is open.

## Three kinds of history

1. [Effect 4.2.2](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/Effect.ts#L16255-L16279)
   tracks a version, a value and a write flag for each transactional reference during one attempt.
   It [clears that record](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/Effect.ts#L16510-L16513)
   when the attempt ends. An extra read can lead to a retry.
2. [tea 0.40.1](https://github.com/kamp-us/demlik/blob/c9b406a03c17472c0531e1f757deccc3e5246fd1/packages/tea/docs/reference/persistence.md#L43-L51)
   appends opaque batches to a stream. The fenced form checks the expected head. Kalfa already builds
   [a fenced store](../../../kalfa/program/src/internal/journal.ts#L184-L185) over that interface.
   [The ledger](../../../.kalfa/decisions/0009-ledger-is-the-storage.md) stores committed work.
   [Program keeps its opened journal opaque](../../../kalfa/program/src/Journal.ts#L31-L38).
3. [Undo](./writers/Undo.mts) remembers the edit owner, affected views and before and after values.
   It can reverse one part of a committed step while retaining the rest. In an installed program,
   reversing the edit would be a new commit. Recovery still needs to restore the actual latest commit.

These prototypes check the first and third pieces with JSON between processes. They do not replace
[tea as the engine](../../../.kalfa/decisions/0004-tea-is-the-engine.md). A durable implementation must commit
the updated history, state, reply and events together before reporting success. Writing a snapshot after
an in-memory transaction leaves a crash window.

## A future check with three programs

Save a note about `src/cart.ts`. Connect Brief later. For an explicit local Git scan, have an authorized
connection read the active notes and pass the result and changed paths to Brief. Archive that note and check
that a fresh scan no longer matches. Search for something unrelated, reopen, undo the archive and scan again.
The note should match under its original ID. A retry of an older scan should use its original reading.

This is a proposed check. It needs its own evidence for delivery, access, restart and code changes.
The Undo example uses no live Git, agent, installed shell or network service.
