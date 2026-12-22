---
summary: How a program is built and how programs meet, from its one job, location and pane requests to events and inputs, what it gets for free and its name.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-03, 2026-11-06 and 2026-11-15, in today's words.

How a program is built and how programs meet: one job, a location, how a program asks for a pane, how a person gets
back, how programs meet on events and inputs, what every program gets for free, and its name. What is inside one pane is
[window and chassis](../components/window-and-chassis.md); how a key reaches an input is [keys](../foundations/keys.md);
where a person places a program's views is [customization](./customization.md); the palette's one index is
[palette and picker](../components/palette-and-picker.md). The words are the
[Program](../../../kalfa/program/GLOSSARY.md) and [Window](../../../kalfa/window/GLOSSARY.md) glossaries'. The window rules are designed, with evidence from the retired app where it implemented them.

```text
one sitting, traced (designed; tickets made up)
<prefix> a        the inbox's glance opens; focus moves in: "inbox, 3 wait on you"
Enter on #193     the inbox asks the window manager to open inbox at #193, from t1, by a key
                  no inbox pane on this workspace: it opens beside t1, in half of t1's share
                  its neighbor would draw under 220px wide, so the neighbor folds; the new pane stays open
                  focus moves to the new pane, on #193; the glance closes
y                 the rec is picked; a polite status: "Approved. 2 left."
Esc               at the inbox's top level: focus goes back to t1, by the focus history
<prefix> a, Enter the inbox pane already open is focused and sent #193; no second pane
```

## Principles

- **One job, one set of states, every size draws it.** A glance, a pane and a box inside another program's view are
  views of the same states.
- **A program says where it is; the window manager says where its pane is.** A program never names a pane, a size or
  a side.
- **Nothing opens or takes focus without a person's press.**
- **The way back is one key, the same in every program.**
- **Programs meet on edges and sends, never by import.**
- **A program writes its states, its views and its inputs.** The rest comes from the window manager and the kit.

## Rules

### One job

- **Designed.** A program does one job and owns its states. Each of its views draws those states; a smaller size is
  another view, never another set of states (decided 2026-11-03).
- **Designed.** A second list of the same thing in another program is a bug: it moves into the program that owns the
  thing.
- **Designed.** A person's selection is view state, never the program's. A program's glance and its pane share one
  selection, so an action in one shows in the other at once ([customization](./customization.md)).
- **Designed.** A list and its detail fold to one view under about 520px wide.
- **Designed.** A tree and a board are two programs, not two modes of one. They share the row kinds and the kit's
  helpers, and no states.

### A location

- **Designed.** Every program has a location: a small value that says where it is, as a URL does. Its schema is the
  program's own and named for it, as `InboxLocation`, never a bare `Location`. Its args start it there:
  `inbox --question q-8`.
- **Designed.** A location is the pane's, not the program's: which question a pane shows is one pane's fact, so two
  people on one process can be in two places. Inside its pane a program moves with `navigate`, the pane keeps a back
  stack of locations, and back walks it.
- **Designed.** No pane id and no pixel size appears in any program's type.

### Opening a pane

- **Designed.** A program reaches another pane only by asking the window manager to open one. An open names a
  program and a location, or it is a fabsh line the person could have typed, checked the same as typing it. Both are
  the API: the program form ships first, and the line form ships once a typed line gets the same checks and the same
  words as fabsh (decided 2026-11-03).
- **Designed.** The window manager answers in words, never with a size: opened (new, focused or moved, beside which
  pane, which panes folded), or refused (no press behind it, no such program, a location the program's schema
  refuses, a line that does not fit, not allowed).
- **Designed.** Open or focus: when this workspace already has a pane of the same program, that pane is focused,
  unfolded, taken out of a zoom and sent the new location. Only when none is there does a new one start. "The same"
  means one pane per program per workspace, unless a program says one pane per location (decided 2026-11-03).
- **Designed.** A new pane takes half of the focused pane's share, after it: a sibling in a row, a nested row in a
  column. A zoom ends first. When a pane would draw under 220px wide, the line's other panes fold first, then the
  others in its row, the opener last. The pane asked for stays open, and a folded pane's room goes to the open pane
  before it (decided 2026-11-02).
- **Designed.** Two laws hold it: after any open, a workspace has at most one pane per program, or per location; and
  the focused pane is never folded or hidden under a zoom (WCAG 2.4.11).

### Only on a press

- **Designed.** Nothing opens or takes focus unless a person pressed or clicked just before. An open carries the press
  that caused it, and the window manager refuses one with none. A new question is a count in the top bar, never a
  pane, and an agent never moves focus ([shared panes](./shared-panes.md)).
- **Designed.** When a press opens a pane, the popover closes and the new pane takes focus on the same selection. A
  peek is the one exception: it opens beside and leaves focus on the list
  ([layers and popovers](../components/layers-and-popovers.md)).
- **Designed.** One thing is said: the focus move speaks for itself, a result is a polite status, and the status bar
  names the pane (WCAG 3.2.1, 3.2.2, 4.1.3).

### The way back

- **Designed.** Esc peels a program from the inside out: a note, then an unfolded part, then the one-view detail. At
  its top level a program may bind a `leave` input, and focus goes back. A terminal keeps Esc for itself (decided
  2026-11-03).
- **Designed.** `<prefix> ;` goes back to the pane focused before. Each workspace keeps its focus history, newest first
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/tezgah/Layout.ts), `recent`). Where focus goes after a close is on
  [window and chassis](../components/window-and-chassis.md).
- **Designed.** Back inside a pane walks that pane's own locations. The two scopes, inside a pane and between panes,
  are one key each, the same in every program.

### Programs meet on events and inputs

- **Designed.** A program never imports another program. It reaches another by an edge that a flow holds, by a send to
  a process, or by asking the window manager to open a pane
  ([decision 0020](../../decisions/0020-programs-meet-by-mail.md)). A caller can start a program on its own with
  its args and the [actors it needs](../programs/fabsh.md#actor-requirements).
- **Designed.** A program offers inputs, events and outputs. Its states are private. An input is a request, sent to one
  process. An event is something that happened, kept in order for whoever listens. An output is what is true now,
  worked out from states, and only the newest is kept ([3588](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- **Designed.** A flow wires one event to one input with an edge, and hears each event of its steps, in order. Two
  reviews with the same notes are two events ([3588](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886), [3589](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- **Designed.** An edge is checked like a TypeScript call when the flow reads it: the event must carry every field the
  input takes, by name. Every message is also checked against the receiver's inputs at its door.
- **Designed.** A program must not emit the same event twice for one thing that happened. A flow never drops
  look-alike events, so the program is where a repeat is caught
  ([Does land.fab run as designed when a real flow program runs it in memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)).
- **Designed.** A program never retries inside a step. It emits an event that says what went wrong, with a `why`, and
  a flow's capped edge decides whether to try again.
- **Designed.** Each kind of row is tagged with `_tag`, so a drawer matches every kind and the compiler finds a drawer
  that misses a new one.
- **Designed.** A fold two programs need moves below both, into the package that owns their facts.
- **Designed.** How a script wires programs, and one whole script, is on [fabsh](../programs/fabsh.md).

### What every program gets

- **Designed.** A button shows its input's key from the window's bindings, never typed by hand
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/programs/counter/src/window.tsx)).
- **Designed.** From its key rows a program gets its bindings, its palette rows, its fabsh words, its rows in the keys
  editor and `aria-keyshortcuts`, all from one table. No program types a footer of keys by hand, and the status bar's
  keys line shows only the inputs the program would take now.
- **Designed.** From its location it gets open or focus, back inside the pane, `<prefix> ;` and a saved place. From
  its views it gets the chassis: the title, the region, the empty word and the focus home.
- **Designed.** The kit holds view helpers, never parts that keep state: the list and detail that folds to one view,
  the row, and the action bar built from the key rows.
- **Designed.** A program hands the window manager the rows it can be found by, and the palette ranks them once for
  every program ([palette and picker](../components/palette-and-picker.md), decided 2026-11-06).

### A program's name

- **Designed.** A program's name is one word with one meaning. It is a noun for what the pane shows, plural for a list
  and singular for one (`experiments`, `experiment`), or a verb for a tool that does one thing to its input
  (`compare`, as Unix's `diff`).
- **Designed.** Small letters, about 2 to 9 of them. The length is advice, since two good names break it.
  Spell names out except for [`deps`](../programs/fabsh.md#inspecting-a-program), short for dependencies.
- **Designed.** None of [fabsh's reserved words](../programs/fabsh.md#the-seven-words), nor `use` or `from`, can be a program's name ([3610](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684), [3582](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706)), and no
  pipeline step, stream or state word already has it. A bare name means exactly one program. One word is the fabsh
  word, the title, the start of the pane's accessible name, and the key open or focus matches on. Its full name is
  `<pack>/<program>` ([decision 3430](../../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md)).
- The retired loader checked a program's full name as two parts, `<pack>/<program>`
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/packs/ProgramName.ts)). It accepted capital letters and underscores, which the
  rule above does not.
- **Designed.** A phrase around the name is written from the noun, never by gluing a number or a verb onto it: "3 in
  inbox", read as "inbox, 3 wait on you".

### What the window manager records

- **Designed.** Each open, opened, leave, close and refusal is kept, with the pane it came from and the press that
  caused it. Both exist only at that moment, and they are what settles by data which way back people use.

## What this page cannot tell us

- How one program hands rows to another (a tree, a filter, a drawer with nothing to draw yet) is not designed.
- Nothing ran in the app. The design was tried in a browser sketch of the window manager, outside the retired app.
- No screen reader has run. The order of a focus move and a polite status needs VoiceOver and NVDA.
- "The same pane" was walked only for the inbox.
- The Window glossary has no word for a location yet. It goes in with the pull request that builds open.
- Whether a person who closes the inbox after answering wants the opener back or the ticket beside it. A week of use
  with the recorded opens tells.
