# What is the smallest Program an author should have to write?

See [Program v1 from the shell](./PROGRAM.md) for the later recommendation and [the tests that changed it](./CHECKS.md).

**Design record, 25 December 2026.** The earlier proposal below is a sketch. The [executable comparison](./REPORT.md)
changed the Undo part of it. The two [runnable](./observed/Notes.mts) [callers](./writers/Notes.mts) use only Effect.
They neither import Kalfa nor implement the whole program shown here.

[Kalfa OS](../../../kalfa/os/package.json) is the operating system. [Fabrika](../../../README.md) is a project pack.
The question is how much of their programming model can live in ordinary libraries usable without either one.

## Three views of one notebook

| Who asks                 | What must be available                                                            | Failing shortcut                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A process reopens        | Notes, pins, next ID, draft, history and whatever else determines future behavior | Two empty [private collections](./probes/private-history.mts) can yield different answers to Undo. |
| A person reverses Save   | The previous notes and pins, and the draft if Save cleared it                     | Restoring the entire notebook can reuse an ID.                                                     |
| Brief reads active notes | A filtered, read-only view, at a particular revision                              | The last search answer can be filtered or obsolete.                                                |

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
import { Effect, Schema } from "effect";
// Program, State, Sequence and Undo stand for the proposed modules.

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const List = Schema.Array(Note);
const Text = Schema.Struct({ text: Schema.String });
const Id = Schema.Struct({ id: Schema.Int });

class EmptyNote extends Schema.TaggedError<EmptyNote>()("EmptyNote", {}) {}
class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  operations: {
    save: { payload: Text, success: Note, error: EmptyNote },
    find: { payload: Text, success: List },
    archive: { payload: Id, success: Schema.Void, error: Missing },
  },
  events: { saved: Id, archived: Id },
  outputs: { active: List },
});
```

The outer Effect acquires handles for this process. Each inner Effect handles one request. The same private read supplies search and the output.

```ts
const EmptyList = List.pipe(Schema.withConstructorDefault(Effect.sync(() => [])));

export const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", EmptyList);
    const ids = yield* Sequence.make("note-ids");

    const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));

    const save = Effect.fn(function* ({ text }: typeof Text.Type) {
      if (!text.trim()) return yield* new EmptyNote({});
      const note = { id: yield* ids.next, text, archived: false };
      yield* State.update(notes, (all) => [...all, note]);
      yield* Notes.emit("saved", { id: note.id });
      return note;
    });

    const find = Effect.fn(function* ({ text }: typeof Text.Type) {
      const query = text.toLowerCase();
      return (yield* active).filter((note) => note.text.toLowerCase().includes(query));
    });

    const archive = Effect.fn(function* ({ id }: typeof Id.Type) {
      const all = yield* State.get(notes);
      const note = all.find((n) => n.id === id && !n.archived);
      if (!note) return yield* new Missing({ id });
      yield* State.set(
        notes,
        all.map((n) => (n.id === id ? { ...n, archived: true } : n)),
      );
      yield* Notes.emit("archived", { id });
    });

    return { operations: { save, find, archive }, outputs: { active } };
  }),
);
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

## Which edit did the person see?

**Proposed behavior, 25 December 2026.** Either pane can show **Undo Save**. Both send the same Notes command.
Ordinary scratchpad Undo stays local. A person asking to reverse typing should never lose a saved note.

In [the running comparison](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/test/edits.test.ts#L249-L267),
the default scratchpad Undo removed the pinned note and restored the text. With `shared: "refuse"` it left both
alone. Notes Undo then reversed the whole Save. The [caller](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/after/stepwide.ts)
left Save and Copy untouched.

There is a catch. [The library](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/lib/Scoped.ts#L116-L127)
checks what other commands registered. Removing Notes Undo could let scratchpad Undo reverse Save again.
That is a [prediction to check](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8052989641).
Give each command its own limit instead. Notes can select a change to notes or pins and also restore the draft.
Scratchpad can select and restore only the draft. Refuse the whole edit if any reversible change exceeds that limit
or conflicts with later work. Never skip the blocked edit to find an older one. An issued ID stays issued.

```ts
// Proposed userland rule. The two calls work independently, in either order.
const inNotes = edits.over([notes, pins], { mayAlsoRestore: [draft] });
const inDraft = edits.over([draft]);
```

**A second prediction.** One person sees Undo Save for edit 41. Someone else archives that note at 42.
The old button sends `undoNotes({})`. [The handler](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/lib/Scoped.ts#L143-L164)
selects the latest matching edit. It would undo the archive. Both changes are valid on their own.
The message lost which one the person meant.

### Can a Notes button send scratchpad Undo by mistake?

**Typecheck, 25 December 2026.** Yes, when both use plain integers. Brand the edit number by the command that
may take it. The same mistaken wire then fails to compile. Either pane can still show the same Notes button.

The [two reopened notebooks](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/test/edits.test.ts#L156-L185)
show why a choice needs more than a label. Both drafts are empty. Only one can safely undo Save.
A view can show the reason in the other. Only the ready case carries an edit number.

This caller extends [DeskBefore](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/Desk.ts#L51-L64) with the two Undo inputs.
It uses the existing [view and send methods](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/candidates/joined/kalfa/Process.ts#L60-L82).
Reading the view produces data. Matching it builds a local Effect. The [send implementation](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/candidates/joined/kalfa/Process.ts#L600-L620)
accepts the message when that Effect runs. Reading the view again on click could silently choose a different edit.

```ts
import { Effect, Schema } from "effect";

import { type Process, Program } from "../../candidates/joined/kalfa/index.ts";
import { DeskBefore } from "./Desk.ts";

const NotesEdit = Schema.Int.pipe(Schema.brand("NotesEdit"));
const DraftEdit = Schema.Int.pipe(Schema.brand("DraftEdit"));

const choice = <S extends Schema.Top>(edit: S) =>
  Schema.TaggedUnion({
    Empty: {},
    Blocked: { of: Schema.String, reason: Schema.String },
    Ready: { of: Schema.String, edit },
  });

const NotesChoice = choice(NotesEdit);
const DraftChoice = choice(DraftEdit);
const Result = Schema.Literals(["undone", "changed", "blocked"]);

export const Desk = Program.make("desk", {
  views: { ...DeskBefore.views, nextInNotes: NotesChoice, nextInDraft: DraftChoice },
  inputs: { ...DeskBefore.inputs, undoNotes: { edit: NotesEdit }, undoDraft: { edit: DraftEdit } },
  replies: { ...DeskBefore.replies, undoNotes: Result, undoDraft: Result },
  events: DeskBefore.events,
  error: DeskBefore.error,
});

export const undoButton = (desk: Process.Process<typeof Desk>) =>
  Effect.map(
    desk.view("nextInNotes"),
    NotesChoice.match({
      Empty: () => null,
      Blocked: ({ of, reason }) => ({ label: `Undo ${of}`, reason }),
      Ready: ({ of, edit }) => ({
        label: `Undo ${of}`,
        run: desk.send("undoNotes", { edit }),
      }),
    }),
  );

export const draftButton = (desk: Process.Process<typeof Desk>) =>
  Effect.map(
    desk.view("nextInDraft"),
    DraftChoice.match({
      Empty: () => null,
      Blocked: ({ of, reason }) => ({ label: `Undo ${of}`, reason }),
      Ready: ({ of, edit }) => ({
        label: `Undo ${of}`,
        run: desk.send("undoDraft", { edit }),
      }),
    }),
  );
```

**Reproduce the typecheck.** In a disposable checkout of [the tested revision](https://github.com/kamp-us/tea-fabrika/commit/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd),
save the block as `lab/findings/edits/Choice.ts`. From the repository root run

```sh
pnpm install --frozen-lockfile
cd lab
npm ci --ignore-scripts --no-audit --no-fund
node candidates/joined/setup.mjs
node findings/edits/setup.mjs
./node_modules/.bin/tsc --noEmit -p findings/edits
```

TypeScript 7.1.2 checked the original project and both buttons. The lab installs Effect 4.2.2, but
[the setup script](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/setup.mjs) links this folder to the Ledger's Effect 4.2.1.
The checks below used that linked version. Start each row from the code above.

| Change to the Notes button                                          | Compiler result                   |
| ------------------------------------------------------------------- | --------------------------------- |
| Replace the match with just a null check, then read `of` and `edit` | TS2339 on both fields             |
| Leave out the blocked case                                          | TS2741                            |
| Read `edit` in the blocked case                                     | TS2339                            |
| Send an empty payload                                               | TS2741                            |
| Send the number 41 directly                                         | TS2322                            |
| Use plain `Schema.Int` for both brands and send `undoDraft`         | **Passed with the wrong command** |
| Keep the brands and send `undoDraft`                                | TS2322                            |
| Read `nextInDraft` with `NotesChoice.match`                         | TS2379                            |

**Limits.** The brand distinguishes the buttons in TypeScript. Both numbers still have the same wire format.
A program can issue the wrong choice, and a client can send a stale number. The compiler cannot check either.
The [lab's current lookup](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/lib/Scoped.ts#L128-L141)
can clear history and emit an event. A read-only view cannot use it as written. Share a pure decision between
the view and the handler. Leave the final check and all writes in the step.

### What the handler still has to prove

This part is a proposal. The checks above compiled the caller only. The Notes view could return
`{ _tag: "Ready", edit: 41, of: "save" }` on the wire. Either pane's **Undo Save** button sends the target
it read to that process. Ordinary scratchpad Undo stays local.
In one step, compare the edit with the current choice and check the changes before applying any of them.

| What happened after Save  | Reply     | Effect                                                                   |
| ------------------------- | --------- | ------------------------------------------------------------------------ |
| Someone archived the note | `changed` | Leave the archive alone. Show the new choice.                            |
| Someone typed bread       | `blocked` | Save is still next in Notes. Keep the new draft.                         |
| Someone ran a search      | `undone`  | Remove the note and its pin, restore the old draft and keep the next ID. |

Both refusals leave history and content alone. A successful reversal and its history change commit together.

The [step position](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/candidates/joined/kalfa/Step.ts#L25-L40)
already identifies an occurrence in one process. The [history entry](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/edits/lib/Scoped.ts#L98-L107)
would need to keep that number. Two saves can have the same label. A later unrelated read can change the process
revision without changing the choice. An edit number by itself grants no access.

Test a second Save with the same text, a read, a later draft edit, and the original command after reopening.
On Redo, try the Redo step's position as the new occurrence so an old Undo request cannot reverse it.
The lab has yet to establish that behavior or how to migrate history saved without positions.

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
