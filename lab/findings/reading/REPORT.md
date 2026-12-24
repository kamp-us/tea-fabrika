# Reading: the eight prototypes as an Effect maintainer would review them, and the API they point to

Branch `claude/lab-x-reading`, 24 December. Folder `lab/findings/reading/`. Prototype paths are under
`lab/contenders/`, upstream paths under `lab/node_modules/effect/src/` (Effect 4.2.2). "Upstream clone" is
`Effect-TS/effect` at `dae59779`. The programs in full are in [`README.md`](./README.md), the rules for library authors
in [`STYLE.md`](./STYLE.md).

## Verdict

**No prototype would be merged as it reads. The right surface is in pieces across several of them, and Effect already
ships the closest relative of a Kalfa program, which our idioms study did not read.**

1. **`effect/ui` is that relative.** `Component.define({ name, props, model, message, events })`, then
   `.logic({ init, update })` with no view, is a named thing with typed messages in, typed events out, arguments, one
   model that can be saved, and pure handlers. It is the Elm architecture, inside Effect. Notes, Watch and Brief run on
   it as it ships (`probes/`, 6 tests). All of it is marked `@stability experimental`.
2. **The API I would ship** declares like `Component`, implements like `Entity`, and holds state like a
   `Context.Reference` used as a `Ref`:

   ```ts
   export const Notes = Program.make("notes", {
     inputs: { save: { text: Schema.NonEmptyString } },
     events: { saved: { note: Note } }
   }).pipe(Undo.undoable)

   const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
   const noteIds = Sequence.make("note-ids")

   export const NotesLayer = Notes.toLayer({
     save: Effect.fnUntraced(function*({ text }) {
       const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false })
       yield* State.update(notes, Array.append(note))
       yield* Notes.emit("saved", { note })
     })
   }).pipe(Layer.provide(Undo.layer()))
   ```

3. **The most useful single finding for the design is about undo.** Whether a state may be turned back is a fact its
   owner knows and the program author does not. Of the seven prototypes that offer Notes with undo, six ask the
   program's author, and one (eventlog) lets the library say it. In the three I broke on purpose, forgetting it hands
   out a note id twice. One annotation on the state, `State.Reversible`, removes the question. Any prototype with named
   states can take it, and the atlas's own candidate kernel now has the same thing as an option, `forwardOnly: true`
   (`claude/lab-x-atlas`, `lab/findings/atlas/synthesis/lib/Sequence.ts`). **Against me:** fresh agents did not make
   this mistake. In all eight models whose Notes has undo, today's included, they added a second sequence and kept it
   out of undo, right the first time (section 4).
4. **This does not decide which engine to use.** It decides what an author types. The kernel behind it here is small
   (523 lines) because it leaves things out, listed at the end.

How sure I am: high that the surface works for these three programs and five libraries, since it passes the lab's
conformance suite. High on each naming precedent, since each is a line of source. Medium that it is the best reading:
I wrote it after seeing all eight, and no person or fresh agent has tried it. Round 1 of the agent experiment came in
as I closed this. It has one trial for each model and task, so it can show that a mistake happens and not how often. It
changed two things here: how strongly I put the undo finding, and a new test for renamed states. It changed no name.

### What was run

| Check | Result |
| --- | --- |
| `npx vitest run findings/reading` | 33 of 33 pass |
| `npx tsc --noEmit -p findings/reading` | clean |
| The lab's conformance suite C1 to C6, 25 seeds (`test/conformance.test.ts`) | 6 of 6 pass |
| Is that suite awake? Broken copies of my code | No dedupe: C2, C3, C4 fail. Append split in two: C4 fails. No `Reversible` on Sequence: C1, C2, C3, C4, C6 fail. An unchanged copy passes. The copies were deleted, so this row cannot be rerun from the folder |
| Effect's own checker over all eight and mine | `evidence/effect-checker.txt` |

## 1. Corrections to the idioms study

`lab/upstream/idioms/REPORT.md` is careful and most of it stands. It did not read `effect/ui`: its notes say `ui/` "was
left out of the counts and not read" (`upstream/idioms/notes/modules-services-state.md:636`). That changes four claims.

| The study says | What is there | What follows |
| --- | --- | --- |
| "Nothing upstream declares inputs, events and outputs side by side on one value" (1.3) | `Component.define` declares messages, events, props and model on one value (`ui/Component.ts:4508`) | Kalfa's declaration has a precedent. We do not have to invent its shape |
| "Events out. No module has a named outbound channel" (1.3) | `$.emit(...)` (`ui/Component.ts:939`, `:1002`), and a parent maps a child's events to its own messages with `onEmit`, which is Kalfa's connection | The verb is `emit`, and today's Kalfa already uses it |
| "The closest relative of a Kalfa program is `Entity`, for shape only" (1.3) | `Component` is closer on messages, events, arguments and state. `Entity` is closer on handlers given apart, one message at a time and a life on a server | Take the declaration from one and the implementation from the other |
| Rule 3: "Each message is a value of its own and a group is a list of them" | True for `Rpc`, `Entity`, `Tool`. The newest dialect uses a record of names to fields: `UiSchema.TaggedEnum({ save: { text } })` (`ui/UiSchema.ts:185`) | A record is idiomatic. It suits Kalfa better, since nobody passes one Kalfa message around alone |

Rules 1, 2 and 4 to 10 of the study hold, and I used them. I disagree with nothing else in its first table.
**A limit on this correction:** the module is experimental and made for screens. It is a precedent for a shape and a
word. That is weaker than seven modules agreeing, which is what `toLayer` has.

## 2. The reviews

Each is what I would write on the pull request. "Good" is what I would ask the others to copy.

### ideal: closest in taste, would be sent back for one thing

- **Good.** `State.update(notes, Array.append(note))` (`ideal/programs/Notes.ts:23`): free functions, state first, as
  `Ref` and `TxRef`. `Sequence.next(noteIds)` (:22), an opaque value with a function over it, as `Ref`. The option word
  `payload` (:20), as `Rpc.make`. The one prototype that refuses two states with one name even when their schemas match
  (atlas, "one name, one schema").
- **Good, and a real trade.** Handlers return their events and declare them in `says` (:20, :24). A handler that
  forgets to return one does not compile (`ideal/kalfa/Program.ts:12`; I compiled it). No other prototype has that, and
  neither does my API. The message for it is seven lines about `Generator`.
- **Send back: the declaration holds the handlers** (:19-46). Brief imports `Found` from `./Notes.ts`
  (`ideal/programs/Brief.ts:3`), so it loads Notes' code, Sequence and Undo to get one schema. Every upstream protocol
  splits these: `Entity.make` then `toLayer` (`cluster/Entity.ts:143`).
- **Send back: `...Undo.inputs({ keep: [Sequence.state(noteIds)] })`** (:48). A spread keeps the last of two inputs with
  one name and says nothing. `RpcGroup.merge` is the way (`rpc/RpcGroup.ts:55`). And `keep` asks the program for a fact
  that belongs to Sequence: `Sequence.state` is public only so that this line can be written.
- **Change:** a bare `function*` as the handler (:21) should be `Effect.fnUntraced`. `initial: []` (:14) should be
  `defaultValue: () => []`, as `Atom.kvs` and `Context.Reference`.
- **Change:** each event is typed twice, as a class name and a tag (:9-12), then again in `says`.
- **Question:** Undo reads `Step.history`, every step ever taken (`ideal/lib/Undo.ts:31`, `:49`). It is a lovely small
  library that makes the kernel keep the whole history in memory and never compact it.
- **Also:** `Watch.make({ folder, every })` (`ideal/programs/Watch.ts:27`) makes the program a function of its
  arguments, so there is no one `Watch` to import or connect to. Args belong in the declaration, as `props` and
  `Workflow` payload.

### service: right split, wrong state

- **Good.** `Program.make` holds schemas only and `Program.implement` the code (`service/programs/notes.ts:18`, :38).
  `defaultValue: () => []` (:14). `Effect.fnUntraced` handlers (:41). `Notes.say("saved", note)` is checked against the
  declaration (:44). `Every` saves its tick and its time together. The best error page of the eight.
- **Send back: a state is an Effect** (:36 `Effect.map(notes, ...)`, `service/kernel/State.ts:35`). Version 4 removed
  exactly this from `Ref`, because "the type system could not distinguish" the cell from reading it (upstream clone,
  `migration/yieldable.md:164-174`). Methods on it (`notes.update`, :43) are the second half of the same choice.
- **Send back: Undo is wired by hand in eight places** (:16, :23, :24, :31, :39, :59, :61, and the `except` list). A
  library that adds two inputs should bring their schemas, events and handlers.
- **Send back: one `around`** (:39). The program nests two wrappers itself, the wrapper is not told which input it
  wraps, and it cannot add an error type, so a rate limit cannot live there (`composition/service.ts`, held by a
  `@ts-expect-error`). `RpcMiddleware.Service` has all three (`rpc/RpcMiddleware.ts:287`).
- **Change:** `NotesLive` (:38) is the version 3 name. `Program.implement` returns its own kind of value where upstream
  returns a `Layer`.
- **Question:** each state is its own requirement, `State<"notes", A>` in `R`. Its own report says this "does almost no
  work". I agree, and dropped it: one `CurrentStep` tells the author the same thing.
- **Also:** Brief declares `Note` again (`service/programs/brief.ts:6`) although the split lets it import the schema.

### tx: a good cell, and wrappers people will forget

- **Good.** `Cell.get(notes)`, `Cell.update(notes, f)` (`tx/programs/Notes.ts:17`, :24), as `TxRef`. One `Effect.tx`
  explains the whole step. A small kernel that leans on Effect where it can.
- **Send back: `.pipe(undo.tracked)` on every handler** (:26, :42). The next handler will not have it, and nothing will
  say so. A library that covers a program should be added to the program (`RpcGroup.middleware`, `rpc/RpcGroup.ts:69`).
- **Send back: events are not declared.** `Process.say(Saved, { note })` (:25) takes any schema, so `Notes` has no list
  of what it emits, and a connection cannot check one.
- **Send back: I/O in the transaction.** `scan` asks the host inside its step (`tx/programs/Watch.ts:36`), and a
  transaction body may run again on conflict. The file knows this for the timer (:41) and not for the message.
- **Change:** `Cell` where the house word is State. `undo.undo` and `undo.redo` (:43-44) read as a stutter.
  `Cell.at(told, path)` (`Watch.ts:23`) is a family, and `Atom.family` is the known form (`reactivity/Atom.ts:1604`).
  `Effect.gen` inside an arrow should be `Effect.fnUntraced`.
- **Also:** `initial: []` as in ideal. Brief declares its own `Note` with other fields (`tx/programs/Brief.ts:4`).

### atom: the most Effect, and the wrong home

- **Good.** The state is a real upstream value with a `key` and a schema (`atom/programs/notes.ts:13`), and the view is
  a real derived atom that cannot be written (:18). Nothing to learn for someone who knows Atom. `told` as `Atom.family`
  (`watch.ts:17`) is the best "one state for each path" of the eight.
- **Send back: the requirement is `AtomRegistry`.** A handler needs what any screen component needs, so nothing in the
  types says "you are inside a step", and a write to a registry that is not a step compiles.
- **Send back: a payload is typed twice**, by hand in the handler (:22) and as a schema in the program (:44). They can
  drift until they no longer fit.
- **Send back: no undo in Notes.** `lib/undo.ts` takes `emit` as an argument (:70, :91) so that it need not import
  Kalfa. That shows the kernel has no public way for a library to say an event.
- **Send back: an undeclared event compiles.** `Program.say` (`atom/kernel.ts:40`) takes anything with a `_tag` and is
  not checked against `events: Schema.Union([...])` (:42). I compiled one to be sure.
- **Beware:** `Atom.map` over a writable atom gives a writable atom. The author had to find and write that down (:17).
- **Leans on** 85 uses of names marked unstable, the most of the eight (`evidence/effect-checker.txt`).

### cluster: the most upstream shape, and too much of it

- **Good.** The program is a real `Entity` of real `Rpc`s (`cluster/programs/notes.ts:33`). Annotations carry the
  policy (:34-35). `Missing` is a typed error to the caller (:10, :60). Nobody has to learn a Kalfa declaration.
- **Send back: the plumbing is in the author's file.** `key` in each payload with `primaryKey: (p) => p.key` on each Rpc
  (:23-31), and two annotations on each program (:34-35). A new Rpc that forgets `primaryKey` loses "the same message
  twice is one step", in silence. A Kalfa constructor must own these.
- **Send back: everything is said twice**, once to the caller and once to the world: `yield* saved.say(note)` then
  `return note` (:44-45). And `missing` is only an error, so a connected program never hears it.
- **Send back: events are loose values** (:18-20), not part of `Notes`. Nothing lists what Notes emits.
- **Send back: `skip: [noteIds.name]`** (:15), a list of strings. A typo compiles.
- **Change:** lowercase `state` and `event` next to `Entity.make` and `Rpc.make`. `undo.tracked` per handler, as in tx.
  `NotesLive`. `.pipe(inProcess)` (:70) hides a cast that belongs in the kernel.
- **Note:** upstream's `WithTransaction` (`cluster/ClusterSchema.ts:92`) is a very good reading of "this step is
  atomic".

### workflow: the best Undo, under the wrong metaphor

- **Good.** `Notes.toLayer(handlers)` (`workflow/programs/notes.ts:48`), the upstream name. **Undo is a `Layer`** that
  wraps the store (`workflow/lib/undo.ts:22`), which is how Effect composes: the program's handlers do not change at
  all.
- **Send back: `step("save", ...)` inside the handler `save`** (:27, :41). The name is typed twice, must be unique in
  the handler, and is the identity of the saved answer: `Activity`'s rules, now in every handler. If a message is one
  step the author should not write the word. `view("find", ...)` (:34) is a second kind of step to choose between.
- **Send back: undo needs a second program** (`notes-undo.ts:7`), with inputs, events and handlers spread together. The
  layer carries the behavior and nothing carries the protocol. That gap is why my API has `Program.merge`.
- **Send back: `leakingRequirements`** is reported on it by Effect's own checker, the only one of the eight.
- **Change:** positional `state("notes", schema, () => [])` (:8) should be an option bag. `program`, `state`, `step`
  lowercase. Payload types by hand (:26).
- **Beware:** `skip: (name) => name === noteIds.name` (`notes-undo.ts:24`) is again the program naming another library's
  state, now by string.

### eventlog: a different and honest idea, hard on the newcomer

- **Good.** The state is a fold of events (`eventlog/programs/notes.ts:25`), so there is nothing to migrate when its
  shape changes. `Saved({ id, text })` as a callable event reads well (:36). `gather` then `decide`
  (`watch.ts:42-54`) is the only prototype where the message handler itself asks the host outside the step, and says so
  in its shape. Best idea to steal if slow hosts matter.
- **Good: `whole: true`** (`lib/sequence.ts:13`). The Sequence says for itself that undo must not count. This is the
  one prototype where the owner of the state states the fact. My `Reversible` is the same thought for a plain state.
- **Send back: the author must learn event sourcing for a list of notes.** Two names for each thing (`Saved` and
  `active`), and the change is described far from the handler that makes it.
- **Send back: `except: [Found, Missing]`** (:30). The program must tell Undo which events are only answers. Forget one
  and `undo` takes back a search.
- **Change:** the first argument `"notes"` and the prefix in `"notes/saved"` (:10) repeat each other. `Schema.Number`
  for a count. Lowercase `event`, `fold`, `program`. `...undo.steps` spread (:57).

### sql: honest about storage, and not a programming model

- **Good.** For a table of notes the archive step is one statement (`sql/programs/notes.ts:39`). `Ask` (`watch.ts:17`)
  puts the host call outside the transaction and brings its answer back as a message, which is the same idea as
  `Command.Service` (`ui/Command.ts:1534`). `uses: [ids, undo]` (:20) names the libraries in one place.
- **Send back: the types stop at the string.** Table and column names are text (:18, :33, :39), so a renamed column
  compiles. `Undo.make({ tables: ["note"] })` (:14) is one more.
- **Send back: a migration in the first ten lines of the first example** (:17-19). `effect/sql` has a migrator for
  applications. A program author who wants a list should not meet it.
- **Send back: a host call is a small state machine**, with a `why` field to remember who asked (`watch.ts:18`, :40).
- **Send back: `uses` and `...undo.inputs`** (:20, :43): the library is wired twice, and the types do not
  tie the two together (`sql/kernel.ts:163`, `uses` is an optional list).
- **Change:** bare generators (:22), as in ideal.

### Today's Kalfa, for scale

`lab/reference/first-pack/notes.fab.ts`. Seven keys are required, four of them empty or default here (:25-45).
`Program.gen` is `Effect.gen` under another name (:49). `Program.emit(declaration, "saved", note)` (:53) has the right
verb and an argument too many. `yield* notes` (:50) is what version 4 removed. Its split of declaration and
implementation is right. Room words live in the event declaration (:11), which is a product feature no prototype has:
**whichever API wins needs a place for them**. An annotation on the event is the place I would try first. I did not
build it.

### What no single review shows

- **Four of eight write `Note` out again in Brief** (atom `brief.ts:5`, service :6, sql :5, tx :4), and tx's copy has
  already drifted: it has no `archived`. The other four import from the Notes file, and so load its handlers. Nobody had
  a cheap way to do the right thing.
- **Six of eight Briefs take the result of any search as the full list** (all but ideal :24 and service :29). `found`
  carries `text`, and the six ignore it. After `find "x"`, Brief forgets every other note. The conformance README asks
  for this rule (:37); the original spec says only "the full list". I read this, I did not run it. It is a hint that
  one event with two meanings is a poor protocol, and Notes might better emit `listed` and `found`.
- **Three words for one verb.** `say` in six, `emit` in eventlog, `return` in ideal. No upstream module exports `say`.
- **Two answers to "is a typed failure final?"** The atlas shows it: sent again under the same id, atom, eventlog, ideal
  and tx run the handler again; cluster, service, sql and workflow give back the first failure. This is a question for
  the owner, below.

## 3. The naming questions

**Is a durable state closer to a `Ref`, a service key, an `Atom` or a table?** A key when declared, a `Ref` when used.
Declaring it makes nothing, each process has its own value, and it has a default: that is `Context.Reference`
(`Context.ts:2312`). Two processes share the declaration and not the value, which is why it is not a `Ref`. Reading and
writing follow `Ref`: `get`, `set`, `update`, `modify`, free functions, not yieldable. It is not an `Atom`, because an
`Atom` is also a graph of derived values with a life on a screen. It is not a table, because the types then stop at the
name. What follows: the string key is the whole identity, a read needs `CurrentProcess`, a write needs `CurrentStep`, so
read-only code that writes does not compile.

**Is a program an `RpcGroup`, an `Entity`, a `Layer`, a record of handlers, or its own thing?** Its own thing, a
declared protocol, whose implementation is a `Layer`. Not an `RpcGroup`: a message has no reply type, and events go to
whoever listens. Not an `Entity`: `Entity` has no events, no arguments and no saved state. Not a bare `Layer`: then a
page could not import it. Not a record of handlers: that is what `ideal` does, and what makes Brief load Notes' code.
`Component` proves upstream also made it a thing of its own.

**Should a handler return its events or say them?** Emit them. (a) A handler emits none, one or many, in a loop, and
returning means building an array by hand (`ideal/programs/Watch.ts:43`). (b) A library must emit as well, and it is not
the one returning. (c) `emit` is upstream's word, and `say` already means something else in Kalfa: words in the room
(`kalfa/program/GLOSSARY.md:94`). **What it costs:** a handler that forgets to emit compiles. Returning catches that.
The pure component reading does not help: there the step value carries the events, `$.set(next).emit(...)`, and leaving
out `.emit` compiles too. How sure: 75%. In the experiment's first round no failed check in the tasks that add an event
was a forgotten one, apart from `connect`, whose wording its authors found at fault.

**Should a declaration be importable without its implementation?** Yes. Brief takes its two messages straight from the
senders: `heard: Notes.events.found`, `changed: Watch.events.changed`. The cost is one more name for each program
(`Notes` and `NotesLayer`). Forgetting the layer does not compile. In my folder both sit in one file for reading. To
gain the import, the declaration must sit in a file of its own, and Brief should import that one. My Brief does not do
this yet, so today it loads Notes' handlers, as I fault ideal for.

**How does a library carry private durable state and still be usable twice?** Its caller names the instance, and the
state hides behind an opaque type with functions over it: `const noteIds = Sequence.make("note-ids")`,
`Sequence.next(noteIds)`. `Atom.kvs({ key })`, `PersistedQueue` and `Activity` all take a name from the caller. Tested:
`two sequences count apart, because the program names each`. A library that covers a whole program, such as Undo, is
used once for each program and keeps its state under its package name. **Limit:** two libraries that pick the same key
are found only when both states are touched in one life of one process, and then as a defect, not a compile error.

**What is the thing Undo reads, and where does it live?** `Step.changes`: a list of `{ state, before?, after? }`, in the
kernel's `Step` module, beside `Step.invert` and `Step.apply`. "Changes" is the plain word, and
`SubscriptionRef.changes` is near it. Not `journal` (the whole saved record), not `history` (every step), not `diff` (it
holds whole values). Undo itself stays an ordinary library. Audit uses the same three facts, which is the reason it
belongs to the kernel and not to Undo.

**The word for one message handled all or nothing: step, turn, transaction or activation?** **Step.** Kalfa's glossary
has it with this meaning, and `effect/ui` calls the result of `update` a Step. "Turn" belongs to agents
(`kalfa/agents/GLOSSARY.md:28`), and both the program and the ledger glossary say to avoid it here. "Transaction"
promises `Effect.tx`: memory only, may run twice, no I/O. "Activation" is a cluster entity being loaded. "Activity" is
outside work whose answer is saved. The one clash: `kalfa/os/GLOSSARY.md:86`, "Step runner", means something else.

## 4. The composition test

Notes with Sequence, Undo, an audit trail and a rate limit, written in three prototypes and in my API
(`composition/*.ts`, each place numbered in a comment, 7 tests). I chose **ideal, service and tx**, the three whose
authors write plain values with no engine showing.

### What the author types

| Places in the program that name the library | ideal | service | tx | this API |
| --- | ---: | ---: | ---: | ---: |
| Sequence | 2 | 2 | 2 | 2 |
| Undo | 2 | 8 | 5 | 2 |
| Audit trail | 0 | 2 | 4 | 2 |
| Rate limit | 2 | 3 | 2 | 2 |
| **All four** | **6** | **15** | **13** | **8** |
| One more handler adds | 1 | 1 | up to 3 | 0 |
| One more library with state adds, for Undo | 1 name in `keep` | 1 name in `except` | 1 name in `except` | 0 |

ideal is the shortest at one handler. It has no audit library because its kernel keeps every step for ever, so the trail
is a read of `Step.history`. That is a real strength, paid for in storage.

### What the author must know

| | ideal | service | tx | this API |
| --- | --- | --- | --- | --- |
| How a library joins | spread, plus a call in each handler | spread, a list, a hook, four hand-written inputs | wrapper in each handler | `pipe` on the declaration, `Layer` on the implementation |
| Which states undo must leave | **every library's, by name** | **the same** | **the same** | nothing |
| Order of wrappers | none | by hand, inside out | by hand, in each handler | the order in the `pipe`: last is outermost |
| What tells you that you forgot | nothing | nothing for `except` | nothing for a handler | the compiler, for the layer |

### What happens when the author forgets

The story is save, save, undo, save, with a limit of three. Told what to keep, all four are right. With the list left
out:

| | Ids handed out | The limit |
| --- | --- | --- |
| ideal, service | 1, 2, **2** | lets a fourth message through |
| tx | 1, 2, **2** | holds, since its wrapper sits outside undo's |
| this API | 1, 2, 3 | holds. There is no list to leave out |

Three other places show the same trouble. In cluster, undo took back the
kernel's own event counter and the receiver then dropped a real event (`cluster/REPORT.md`, finding 6). In sql, undoing
a timer's tick stops the timer (`sql/REPORT.md`, T9 and line 112). In my own code, all five
libraries (Sequence, Undo, Every, Audit, RateLimit) keep books of their own, and all five needed the annotation.
**To be fair:** I built the annotation after seeing the failure, and any of the three could add it in a few lines. The
sql report says as much: "the kernel owns a state registry after all". It also moves the risk: a library author can
now forget the annotation, once, where a library test can catch it.

**What the agent experiment says, and it cuts against me.** The task `receipt` asks for a second sequence that undo must
leave alone. Fresh agents, one for each model, were all right at the first attempt, eight of eight where Notes has undo
(atom's has none; `claude/lab-x-change` at `276041f`, `results/outcomes.json`). In tx and service they copied the
`except: [ids]` line already there (s021, s014). Two things soften this. The task said in words that a number must never
come back after an undo, and the first sequence was already on the list as an example. So: **with an example in the file
and the rule in the request, agents extend the list correctly**, eight times out of eight. Whether they do so when
nobody mentions undo was not tested. I still prefer the annotation, because it takes the fact out of every program. I no
longer claim that authors are likely to get the list wrong.

### Another candidate, and what I would take from it

The atlas has since pushed a kernel of its own (`lab/findings/atlas/synthesis/`, at `ef49ac5`), and it bears on
composition. Its Notes says `states: [notes, noteIds], with: [Undo.library]`. I read it and its probe results. I did not
run it.

| | atlas candidate | this API |
| --- | --- | --- |
| Add Undo | one place, `with: [Undo.library]` | two: `pipe` and `Layer` |
| Add Sequence | three: make it, list it, use it | two: make it, use it |
| Two states with one name | refused before the process starts | a defect when the second is first used |
| Old code meets a field it does not know | refused, the field is kept | the field is dropped in silence |
| Handlers | inside the declaration, so Brief still imports Notes' code | apart |

**I would take its list of states.** It turns two failures I can only pin into refusals at the start. It belongs with
the handlers, not the declaration, since a caller of Notes has no business knowing its states: `Notes.toLayer(handlers,
{ states: [notes, noteIds] })`. The candidate also refuses a state that is used and not listed, so forgetting one is
loud. I did not build this. `with: [...]` is one place shorter than mine. Mine lets a test or a host choose the
library's layer and settings. For Undo alone, `with` reads better. For a rate limit with settings the two are even.

### Layer, spread or wrapper: which would an Effect author expect?

Both a combinator and a layer, each for its half. What a library **adds to the protocol** (two inputs, four events, an
error) is part of the type, so it goes on the declaration in a `pipe`. How it **works**, with its settings, is a
`Layer`. That is `RpcGroup` to the letter: `.merge`, `.middleware`, then the middleware's layer (`rpc/RpcGroup.ts:55`,
`:69`). Spread is for plain data. A wrapper for each handler is right only when one handler differs from the rest.

## 5. The rival reading, and what I would ask the owner

The house rule is to name the Elm answer first (`.kalfa/guidelines/practice/designing.md:39`). Here it is, and it runs.
A program is an upstream component: one model, pure handlers, host calls as data (`probes/component-libraries.ts`):

```ts
save: ($, { text }) => {
  const { present } = $.model
  const [id, ids] = Sequence.next(present.ids)
  const note: Note = { id, text, archived: false }
  return $.set(Undo.step($.model, { ids, notes: [...present.notes, note] })).emit(NotesEvents.saved({ note }))
}
```

| | Named states (what I would ship) | One model (Elm, `effect/ui`) |
| --- | --- | --- |
| All or nothing | the kernel sees to it | true by construction: a pure function that throws changed nothing |
| Host call in a handler | allowed, and holds the process while it waits | impossible: it is data, and its answer is a message |
| A library's state | hidden, found by its key | in the program's model, passed in and out by the program |
| Undo | 2 places | every handler calls `Undo.step`, and the program writes `keepIds` |
| Owned code | a kernel | a runner and a store, on an experimental module |
| Words to learn | State, Program, step | model, message, command, `$` |

Evidence: the same three programs, Sequence and Undo in both. In the Elm form the public `update(model, message, props)`
is enough to save and restart it (`probes/component.test.ts`, 4 tests).

**Q1. Named states, or one model?** I recommend named states: 80% sure. The lab's composition test is what decides it.
Libraries that keep private state are the point of Kalfa, and in Elm that state is the program's business. It also fits
decision 0005, which dropped tea from the program's API because authors had to learn Msgs, Cmds and cells. What would
change my mind: if most programs use no stateful library, or if slow host calls inside a step turn out to be the main
source of trouble. Cost of being wrong: every program is rewritten.

**Q2. Is a typed failure final for its message id?** Four prototypes and the atlas's candidate say yes, four say no.
Mine says no: a failed step keeps nothing, and the sender may send the same id again. "Yes" is better for a payment and
for a sender that cannot tell a refusal from a lost answer. "No" is better for "the host was down". I would ship "no"
and let a program that wants the other emit an event, which is saved. 60% sure. Reading cannot settle it.

Not questions, since the known way answers them: `step`, `emit`, free functions, `toLayer`.

What I read first: decision 0005, `designing.md`, the glossaries of program, agents, ledger and os, and a text search of
`.kalfa` for undo. `pnpm kalfa records search` could not run here (packages not installed, older Node), so a record
under another wording may exist. A record search should precede any proposal.

## 6. The errors as an author meets them

Each mistake is in `errors/mistakes.ts` under a `@ts-expect-error`; `errors/print.sh` writes the compiler's words to
`errors/ERRORS.txt`. "Checker" is Effect's own (`evidence/effect-checker.txt`), which the house runs on product code.

| The mistake | What `tsc` says, the useful line | Checker |
| --- | --- | --- |
| 1. Emit an undeclared event | `Argument of type '"adde"' is not assignable to parameter of type '"added"'.` | same |
| 2. Declare an input, forget its handler | `Property 'reset' is missing in type '{ add: ... }'` | same |
| 3. Write where only reading is allowed, or outside a step | `Type 'CurrentStep' is not assignable to type 'never'.` | `This Effect requires a service that is missing from the expected Effect context: CurrentStep` |
| 4. Add Undo and forget its layer, or forget the host | `Type 'Implementation<"undo"> \| Remember' is not assignable to type 'never'.` / `Type 'Worktree' ...` | the same form as 3, naming the service |
| 5. Use a state as if it were its value | `Type 'State<number>' must have a '[Symbol.iterator]()' method that returns an iterator.` | same |

Also held: an undeclared failure (`Type 'TooBig' is not assignable to type 'never'`), another program's event
(`Running<"notes">`), a connection that does not fit (`'"changed"' is not assignable to type '"heard"'`), and a wrong
field (`Did you mean to write 'text'?`). When a library brings an input the program has, the type becomes a sentence:
`Property 'toLayer' does not exist on type '"editor" and "undo" both declare the input "undo"'`.

**What reads badly.** 3 and 4 also carry "Consider adding 'undefined'...", a wrong hint from
`exactOptionalPropertyTypes`, and 4 prints the program's whole type first. 5 is the worst message, about iterators, for
what may be the most common slip of someone who knows today's Kalfa. I found no cheap way to improve it.

**What no compiler line holds.** `tsc` lets a forgotten `yield*` pass (`State.set(count, 1)` alone on a line does
nothing). Effect's checker catches it, so **that checker is part of the API**: a model judged by `tsc` alone looks worse
than it is in the house. A handler that never emits is caught by neither, nor is a missing `Reversible`.

**A warning about our own tags.** I marked the API `@stability experimental`, as upstream asks. The checker then reports
every use of it (286 in my folder). The same will happen with `effect/ui`, and with the unstable modules under the
prototypes: atom 85, sql 48, cluster 47, workflow 13, tx 6, ideal 2, service 0, eventlog 0.

## 7. What surprised me

- That Effect ships the Elm architecture with named events out, and that our first survey skipped the folder.
- That the hard part of Undo is not reading the changes. It is knowing which must stay.
- That a real bug came from the most idiomatic line. A layer's context carries the layer's own `Scope`, so background
  work forked in a handler's setup outlived its process, and the host was asked three times, not two. The process's
  `Scope` must be provided last (`kalfa/Process.ts`, the comment on `Scope.Scope`). Any prototype that builds handlers
  in a layer should check this.
- That eight of eight agents got right what I had called the easiest thing to forget.
- That the refusal of two states with one key caught a mistake of mine, in a test I wrote for this report.

## 8. What this cannot tell us

- **Whether people or agents read it better.** Nobody has. My API is not in the agent experiment, and should be, with
  the same tasks as the others. What its first round shows (45 trials, one for each model and task): `tag`,
  `rename-note` and `receipt` were right at the end in all 27, so easy changes do not tell the readings apart.
  `rename-state` was wrong at the end in 3 of 9 (service, ideal, sql). In service and ideal the agent saw that undo's
  saved entries hold the old name, wrote code to translate them, and by my reading of that code (s010, s040) that is
  what broke undo for new steps: the first step after the change of name is undone to an empty list, with no error. In
  sql it renamed the sequence and not the notes: that model has no thing called a state. One trial each, so this is a
  hint and not a rate.
- **Whether the surface survives a real engine.** My kernel has no inbox: a message whose sender dies is lost unless it
  is sent again. The atlas shows cluster, service, sql and workflow keep it, and atom, eventlog, ideal and tx do not.
  Mine has no guard against two live copies, never compacts, replays a connection from the first event at each start and
  leans on dedupe, and keeps every message id for ever.
- **Real crashes.** Kills are simulated between storage calls. No process was killed and no disk sync was tested.
- **Changing saved data.** A renamed state with no `renamedFrom` is silently empty, and old code that writes after new
  code silently drops the field it does not know. Both are pinned by tests named `BREAKS in silence`. The atlas shows
  the second in all eight as well, and its candidate refuses it. **What does hold:** with `renamedFrom`, undo and redo
  walk back and forth across the change of name with no code from the author, the very place two agents tripped (`undo
  and redo walk back and forth across the change of name`). An untouched new name falls back to the old one, so undoing
  in order lands right.
- **Args are not saved.** Starting a process again with other args is not noticed.
- **Host answers are not saved.** A handler that asks the host and dies asks again. `Every` can run its work again after
  a crash. service's `Step.once` and workflow's `Activity` handle this, and my API has no word for it yet.
- **The rest of the product.** Tools, permissions, rooms, supervision and views are not here. Room words need a home.
- **My own bias.** I designed after reading all eight, for the three programs they were judged on, and chose the two
  extra libraries myself. A library I did not think of may not fit `Middleware` and `Step.changes`.
- **Counting places is a proxy** for effort, by one reader, in programs with one handler.
