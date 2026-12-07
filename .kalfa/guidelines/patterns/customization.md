---
summary: Who decides where a program shows up, so a program offers views, the person places them and the chassis draws them, starting with the inbox.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-08 (the inbox's two views) and the leans proposed the same day, in today's words. Rules marked **Lean** were proposed and never decided.

Who decides where a program shows up: a program offers views, the person places them, and the chassis draws them. Its
first case is the inbox, a program with a pane view and a small glance view in the top bar. The top bar's glance slot
and the float are on [window and chassis](../components/window-and-chassis.md) and [layers and popovers](../components/layers-and-popovers.md);
this page does not repeat them. Each rule says **Built** when `fabrika/` has it, **Designed** when it is decided with no
`fabrika/` code yet, or **Lean** when it was only proposed. `fabrika/` has a thin inbox program that holds rows and draws
nothing yet.

```text
one sitting, traced (designed)
the builder on #7 sends you a message   the glance's count goes 1 -> 2; nothing takes focus
<prefix> a                              the glance opens: Your turn, then Messages
Down, Down, r                           a reply box opens inside the builder's row
"go ahead", Enter                       the reply is sent; the row says so; the popover stays
shift+o                                 the inbox opens in a pane beside, on that row
Space                                   a look unfolds under the row; focus stays on the list
```

## Principles

- **A program offers; the person places; the chassis draws.** A program says which views it has, never where they go.
- **One list, seen two ways.** A program's glance and its pane show the same rows and share one selection.
- **Every action a view shows is one of the program's inputs.** A button carries its key, and the palette and fabsh
  reach the same input.

## Rules

### The inbox

- **Designed.** The inbox is one list in two groups: Your turn on top (questions waiting on you, and tickets stuck on
  you), then Messages, what an agent or a person sent you (decided 2026-11-08). "Messages" is a heading a person
  reads, in the [Chat glossary](../../../kalfa/chat/GLOSSARY.md)'s sense of a message, not a code word. The glance and the pane show the same rows, the
  same groups and one selection.
- **Designed.** A message is answered inline: `r` opens a reply box inside its row, and Enter sends it. Nothing opens a
  pane on its own.
- **Designed.** Space unfolds a look at the row's thing in place, under the row, and focus stays on the list. A
  person's place rule may float it instead.
- **Designed.** "Open all" is the inbox's own input, with its key printed on its button, a palette row and a fabsh
  word. The glance's footer is built from the inbox's key rows, never typed by hand. With a row selected, it opens the
  inbox pane on that row.
- **Designed.** The groups are named groups in a listbox. A new row is a polite status message, never a focus move
  (WCAG 4.1.3).

### Placing a program

- **Lean, 65%.** The top bar has one glance slot. Any program with a glance view may fill it, and the person chooses
  which, by a palette row or one line in their user configuration. The inbox fills it by default.
- **Lean, 70%.** A program has no way to add itself to the top bar. Its glance view is its only way on, and only the
  person puts it there.
- **Lean, 70%.** A program never says where a pane opens. By default it opens beside the pane it came from. A person's
  place rule, keyed by program name, may float it, and a palette row clears the rule. A float never hides the focused
  row (WCAG 2.4.11).
- **Designed.** The person's choices, the glance slot and the place rules, are settings, not ledger facts. A reply is a
  fact, with its writer's own clock beside the ledger's time.

## What this page cannot tell us

- The designs ran in a headless browser on today's app, not in Electron, and no screen reader has run.
- Whether anyone changes the glance slot, and whether Messages crowds Your turn. A week of use tells.
- Whether `shift+o` for "Open all" feels right; `o` was already taken.
- How many glance slots the top bar holds is not decided.
