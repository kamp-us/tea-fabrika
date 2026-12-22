---
summary: What a window stacks over its panes, who owns each layer and takes the keys, and how popovers, menus, sheets, floats, peeks and tooltips behave.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-30 and 2026-11-03, in today's words.

What a window stacks over its panes, who owns each layer, who takes the keys, and how popovers, menus, sheets,
floats, peeks and tooltips behave. The words are the [Window glossary](../../../kalfa/window/GLOSSARY.md)'s: a layer is
one level of what a window stacks, low to high, workspace, sheet, float, popover, palette, tooltip. The palette's own
rules are on [palette and picker](./palette-and-picker.md). The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval) records the earlier behavior. The retired window had no layer above the workspace.

```text
one sitting, traced (designed)
ctrl+b a      the inbox opens as a popover; it takes the keys      status bar: INBOX
Space         the ticket beside unfolds in place (a peek)        focus stays on the list
Enter         focus moves into the ticket pane; the popover goes
              its answer opens as a sheet on t2 only               status bar: SHEET · on t2; only t2 is inert
cmd+k         the palette, the one window-wide modal               every pane is inert, nothing dims
Esc           the palette closes; focus back in the sheet
Esc           the sheet closes; focus back in t2
```

## Principles

- **A few named layers, in one fixed order, owned by the chassis.** No program picks a stacking number.
- **Every layer has an owner, and goes when its owner goes.**
- **What is on top and who takes the keys are two facts, and both are said.**
- **One modal at a time, on the smallest owner.** Esc peels the top layer, and focus goes back.
- **Nothing covers what you are working on.**
- **A look opens in place before it floats.**
- **What opens over the panes is the product.** It looks like a program's view; the bars look like a terminal.

## Rules

### Layers

- **Designed.** Six layers, low to high: workspace, sheet, float, popover, palette, tooltip. The chassis draws them in
  that order. A program says "a sheet" and the chassis places it; only the chassis sets a stacking number.
- **Designed.** A lint holds it: a stacking number (`z-index`) anywhere but the chassis's one layer table fails. Today's
  version tried this lint (experiment 240, [pull request 648](https://github.com/kamp-us/tea-fabrika/pull/648), closed
  unmerged): all 4 fires on the old code were real, and none were false.
- **Designed.** Owners: a sheet belongs to its pane; a float is a whole pane lifted, owned by that pane; a popover
  belongs to the top bar item that opened it; the palette belongs to the window; a tooltip to the part it names.
- **Designed.** A pane that closes, folds or is hidden by a zoom takes its layers with it, and focus goes where
  [window and chassis](./window-and-chassis.md) says. A half-typed sheet hidden by a zoom keeps its draft.
- **Designed.** When a layer takes the keys, the status bar names it in words, as a mode's word: `INBOX`, `PALETTE`,
  `SHEET · on t2`. The prefix key and F6 reach the window manager under every layer.
- **Designed.** A key goes to the palette first, then a popover, then the focused pane's sheet, then the focused pane.
- **Designed.** The palette is the one window-wide modal. Every pane is inert under it, and nothing dims behind it.
- **Designed.** A program's modal is a sheet on its own pane, at most one per pane, and only that pane is inert under
  it. Other panes keep working.
- **Designed.** Esc closes the top layer and nothing else, and focus goes back to what opened it.
- **Designed.** A layer that leaves the keys below never covers the focused pane or row.
- **Designed.** A look at another program's thing unfolds a folded pane beside the list, in place. Focus stays on the list
  and the peek follows the selection; Space or Esc folds it back, and Enter moves focus in. This is the one open that
  leaves focus where it was.
- **Designed.** A float is the person's choice: a place rule, per program, may lift its pane. A program never asks to
  float.

### Popovers

- **Designed.** What opens over the panes uses the sans and the same type scale and colors as a program's view.
  Monospace is only for what a person types: a fabsh line, a path, a hash. A ticket number, a pane id, a key and a
  time use the sans with tabular digits.
- **Designed.** The top bar, the status bar and each pane's title bar stay monospace.
- **Designed.** A popover is a raised box of rows: 8px radius, 4px padding, a 1px edge and a layered shadow. A row is
  32px for one line and 44px for two; the active row is a full-row fill.
- **Designed.** One row says one thing: an icon for its state (never color alone), a sentence-case title at weight
  500, one muted line under it, and a time or the row's keys at the right.
- **Designed.** Inside a popover a key is a keycap with the platform's own glyphs. The bars write keys in plain text.
- **Designed.** A popover takes the role of what it holds: a menu for rows that each send an input, a combobox with a
  listbox inside a dialog for the palette, a dialog when it has fields, a tooltip for a name.
- **Designed.** Focus moves in; arrows move; a typed letter jumps to the next row that starts with it; Enter acts;
  Esc closes and puts focus back; Tab or a click outside closes. One popover at a time.
- **Designed.** It comes in over 120ms with a fade and a 0.96 scale from its anchor, and leaves at once. With reduced
  motion it only fades.
- **Designed.** A popover with no rows shows one calm line and what to expect, never a blank box.
- **Designed.** A key no row shows sits in the popover's footer, built from the owner's bindings, never typed by hand.
- **Designed.** A popover is not a mode, and neither is a sheet.
- **Designed.** The close question is not a popover. It stays in the status bar and the pane's title bar.

### Glance and tooltip

- **Designed.** A glance is a program's small view, opened from the top bar as a popover. It draws the same model as
  that program's pane, so moving or answering in one shows in the other.
- **Designed.** A tooltip shows a part's name and its keys after 700ms, then 300ms between neighbors, on hover or on
  keyboard focus. It never opens while a popover or the palette is open. It can be dismissed, hovered, and stays until
  then.

## What this page cannot tell us

- No screen reader has run. The sheet, the inert panes and the layer words need a VoiceOver run, and whether
  VoiceOver reads a row's keys well enough is open.
- Whether a sheet in a small pane is cramped, and whether two ways to open a folded pane (a focus move and a peek) confuse,
  is untested.
- Whether a sheet sits under or over a float: no float has been drawn beside a sheet. The lean is under.
- Whether the layer lint misfires on other CSS: experiment 240 saw only 4 fires, in the former daily-use app.
- Whether a side panel inside a view is a section of that view or another program's pane is not decided.
