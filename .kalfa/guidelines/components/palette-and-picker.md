---
summary: The palette and the picker, the one box that finds by name any input a person can send and any thing a program can be opened on.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-30, 2026-11-03, 2026-11-07 and 2026-11-08, in today's words.

The palette and the picker: one box that finds any input a person can send, and any thing a program can be opened
on, by name. A palette pick is one of the four equal ways to send an input, beside a binding, a typed fabsh word and an
agent's tool call ([3427](../../decisions/3427-people-and-agents-are-equal-callers.md)). Its layer is on
[layers and popovers](./layers-and-popovers.md). The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval) records the earlier behavior. The retired window had no palette.

```text
one sitting, traced (designed)
cmd+k        pick opens in the palette layer        Inputs (5), then Recent (5); "22 inputs, 5 recent"
#193         an exact id                            #193 on top, above Inputs, selected
             a trace's rows arrive late             they land in their own group; #193 stays where it is
cmd+k        the row's actions, in the same box     "Actions for #193": Open, Comment, Close
Esc          back one level                         on #193 again, the typed text kept
Enter        the ticket opens on #193               the box closes; focus goes back

in a pane
/            on the tracker                         tracker | pick | ticket: pick takes the tracker's place
Enter        pick sends the row on                  the ticket pane shows #193
```

## Principles

- **One box, and a program writes only its sources.** The window owns the box, the ranker, the keys and the back
  stack; no program draws its own palette.
- **Every input a person can send is reachable by name,** so losing a key never loses an input.
- **The selected row never moves** unless the person types.
- **Esc goes back one level,** and always gets out.
- **pick is one program,** drawn in the palette layer or in a pane.

## Rules

### What the palette is

- **Designed.** `cmd+k` opens the palette. It is a global binding like any other, so a person may rebind it.
- **Designed.** It lists every input a person can send by name, grouped by program, each with its fabsh word and its
  keys. A pick sends the same input its key would. An input that cannot run now is left out, never shown dead; in a
  mode, that mode's inputs come first under the mode's name, with its way out on top.
- **Designed.** The window manager's own inputs come first, named for the focused pane they act on.
- **Designed.** Nothing dims behind it, and every pane is inert under it.

### pick, the one picker

- **Designed.** pick is a filter program: rows in, one row out, and the row's type passes through. `cmd+k` runs it
  over the window's index in the palette layer. `/` on a list, or typing `pick`, runs it in a pane, as in
  `tracker | pick | ticket`. In a pane the next pane follows the selection; the palette has no preview.
- **Designed.** A program hands the window its rows as a pure function of its model, as its view is one. The window
  keeps one index, ranks once for every program, and keeps the last rows of a program that is not running. Picking a
  row opens that program on that row's place.
- **Designed.** A row has an id, a title, a hint and whether it is open work. The window keys a row by program and id,
  so two programs may share an id.

### The box

- **Designed.** Empty, the box shows Inputs (5) and Recent (5). Once you type, every source is a group in a fixed
  order: Inputs, Tickets, Panes, Traces, fabsh, Ask. Each shows its top 5 and an "All N" row that narrows the box to
  that program. Rows rank by a match at a word start, then open work, then newest. A narrowed box shows at most 500.
- **Designed.** An id typed exactly, in any case, puts its row above everything, for every program that has it. Exact
  means the whole text. `#` and a digit is a ticket's id; `#` and a letter is a room.
- **Designed.** A program may declare a short narrowing word. That word and a space turn into a chip with the
  program's name, and the box shows only its rows; Backspace on an empty box removes the chip. `?` lists every
  narrowing word; `@` lists people and agents, `>` makes the box a fabsh line, `#` lists rooms. The load refuses two
  programs with one word, a word that is a fabsh word, and a word that is one of the four symbols. The program's
  field for it is `prefix`; it is not the prefix key (Keys'), and the glossary map says so.
- **Designed.** `@` and a name, then Tab, then text asks that agent, and its answer streams in the box. The plain Ask
  row, always last, asks the person's default agent only when pressed; typing never starts a run. Esc while it streams
  stops it.
- **Designed.** fabsh is a source. When the text parses as a fabsh line, a "Run" row appears, ranked like any row and
  run only on Enter. `|` at the end of a line that gives rows turns the line into a chip, and the box finds in its
  rows.
- **Designed.** The selection is a row's id. Rows that arrive late land below it or in their own group; only typing
  resets it to the top match. If the selected row leaves, the next row down is selected. Up and Down wrap.
- **Designed.** Enter does a row's first action; `cmd+enter` its second. `cmd+k` inside the box swaps the list to that
  row's actions, its program's inputs, in the same box. Esc stops a streaming answer, then leaves the actions, then
  removes the chip, then closes the box, and focus goes back. A click outside closes it.

### Accessibility

- **Designed.** One combobox, done once, so every source gets it. The input keeps DOM focus; rows are options in a
  listbox, in named groups; `aria-activedescendant` names the selected row. The count is a polite status, said once
  after typing pauses ("23 tickets", "No results"). Every state has a word. A row's keys are in `aria-keyshortcuts`.

### Other boxes on the same layer

- **Designed.** `<prefix> ?` opens the keys program in a pane, not in this box (decided 2026-11-08: the keys program, with a list view and a keyboard map view, `keys --map`). Its rules are on
  [keys](../foundations/keys.md).
- **Designed.** The project box that `cmd+o` opens is the palette on a projects source, with "Open Folder…" as its
  last row, so `cmd+k` and `cmd+o` never stack: one replaces the other. This is a lean, about 80% sure; if the build
  finds it must be a second modal, the layers rules change first.

## What this page cannot tell us

- The joined pick is not built anywhere. Agents, rooms, fabsh lines, actions, Recent and `/` have no shot.
- 5 rows per group, 500 at most and the pause before the count is said are copied or guessed numbers.
- Whether one index ranks thousands of rows inside a tenth of a second is untested.
- No screen reader has run on a streamed answer or an actions list.
