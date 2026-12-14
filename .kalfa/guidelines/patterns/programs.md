---
summary: How a program is built and how programs meet, from its one job, location and pane requests to pipes, what it gets for free and its name.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-03, 2026-11-06 and 2026-11-15, in today's words.

**Replaced in part, noted 2026-12-14. Not yet written again.** Five decisions changed how programs meet and what a name
means. Where "Programs meet on pipes" or "A program's name" below differs from them, the decisions are right.

- [0132](../../decisions/0132-a-flow-is-data-steps-and-edges-with-no-if-while-or-for.md): the first flow language has
  no pipe, and edges do all the wiring.
- [0131](../../decisions/0131-a-program-emits-events-and-a-flow-hears-each-one-in-order.md): an edge joins one event to
  one input, and a flow hears each event in order, where a rule below has the newest whole value win.
- [0127](../../decisions/0127-a-bare-name-means-exactly-one-program-and-every-other-name-comes-in-with-use.md): a bare
  name means exactly one program.
- [0138](../../decisions/0138-fabsh-is-one-process-per-open-prompt-and-it-sends-one-input-per-line.md) and
  [0141](../../decisions/0141-a-persons-stop-or-kill-is-final-and-a-flow-that-is-gone-for-good-takes-its-steps-with-it.md):
  fabsh keeps six words that no program may take.

How a program is built and how programs meet: one job, a location, how a program asks for a pane, how a person gets
back, how programs join on pipes, what every program gets for free, and its name. What is inside one pane is
[window and chassis](../components/window-and-chassis.md); how a key reaches an input is [keys](../foundations/keys.md);
where a person places a program's views is [customization](./customization.md); the palette's one index is
[palette and picker](../components/palette-and-picker.md). The words are the
[Program](../../../kalfa/program/GLOSSARY.md) and [Window](../../../kalfa/window/GLOSSARY.md) glossaries'. Each rule
says **Built** when `fabrika/` has it, or **Designed** when it is decided with no `fabrika/` code yet.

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
- **Programs meet on pipes and sends, never by import.**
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
- **Built.** `<prefix> ;` goes back to the pane focused before. Each workspace keeps its focus history, newest first
  (`fabrika/packages/libfabrika/src/tezgah/Layout.ts`, `recent`). Where focus goes after a close is on
  [window and chassis](../components/window-and-chassis.md).
- **Designed.** Back inside a pane walks that pane's own locations. The two scopes, inside a pane and between panes,
  are one key each, the same in every program.

### Programs meet on pipes

- **Designed.** A program never imports another program. It reaches another by a pipe that a line wires, by a send to
  a process name, or by asking the window manager to open a pane
  ([decision 0020](../../decisions/0020-programs-meet-by-mail.md)). Each program also runs alone, from its args.
- **Designed.** Inside one line, the next program follows on the pipe: `inbox | ticket`. Across lines, a ticket goes
  by an open, since a pipe joins one chain and cannot fan in (decided 2026-11-02).
- **Designed.** A pipe has no fit check: each value is checked against the reader's inputs at its door, as every
  message is. Each kind of row is tagged with `_tag`, so a drawer matches every kind and the compiler finds a drawer
  that misses a new one.
- **Designed.** A pipe is an edge in a flow, and the flow hears each child's whole current value, the newest winning
  ([decision 0121](../../decisions/0121-flow-replaces-the-runtime-pipe.md)).
- **Designed.** A tree goes flat on a pipe: rows depth first, each naming the row above it in `parent`. A program
  builds the tree again in its own states, and a row whose parent is missing goes to the top.
- **Designed.** A drawer has nothing of its own. `outline` with nothing piped in says "No rows yet. Pipe some in:
  tracker | outline."
- **Designed.** A filter is a program, rows in and rows out, and never reads around the pipe. A row left upstream
  shows as a stub, "Ticket 143", never a made-up title.
- **Designed.** A fold two programs need moves below both, into the package that owns their facts.

### What every program gets

- **Built.** A button shows its input's key from the window's bindings, never typed by hand
  (`fabrika/programs/counter/src/window.tsx`).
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
- **Designed.** Small letters, about 2 to 9 of them, no abbreviation. The length is advice, since two good names break
  it.
- **Designed.** No fabsh built-in, pipeline step, stream or state word already has the name. One word is the fabsh
  word, the title, the start of the pane's accessible name, and the key open or focus matches on. Its full name is
  `<pack>/<program>` ([decision 0114](../../decisions/0114-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md)).
- **Built.** A program's full name is checked as two parts, `<pack>/<program>`
  (`fabrika/packages/libfabrika/src/packs/ProgramName.ts`). It still takes capital letters and underscores, which the
  rule above does not.
- **Designed.** A phrase around the name is written from the noun, never by gluing a number or a verb onto it: "3 in
  inbox", read as "inbox, 3 wait on you".

### What the window manager records

- **Designed.** Each open, opened, leave, close and refusal is kept, with the pane it came from and the press that
  caused it. Both exist only at that moment, and they are what settles by data which way back people use.

## What this page cannot tell us

- Nothing ran in the app. The design was tried in a browser sketch of the window manager, not in `fabrika/`, which has no
  open yet.
- No screen reader has run. The order of a focus move and a polite status needs VoiceOver and NVDA.
- "The same pane" was walked only for the inbox.
- The Window glossary has no word for a location yet. It goes in with the pull request that builds open.
- Whether a person who closes the inbox after answering wants the opener back or the ticket beside it. A week of use
  with the recorded opens tells.
