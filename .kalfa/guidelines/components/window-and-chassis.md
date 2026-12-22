---
summary: The window and its chassis, from the top bar, status bar and each pane's title bar to dividers, resize mode, folded panes, zoom and the welcome page.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-28, 2026-11-01, 2026-11-03 and 2026-11-08, in today's words.

The window and its chassis: the top bar, the status bar, each pane's title bar, the dividers and resize mode, folded
panes, zoom, and the project window with its welcome page. Its words are the
[Window glossary](../../../kalfa/window/GLOSSARY.md)'s; how a key reaches an input is [keys](../foundations/keys.md), and what opens
over the panes is [layers and popovers](./layers-and-popovers.md). The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval) records the earlier behavior.

```text
one window, traced (retired app)
ctrl+b          the status bar: "prefix", the keys the next press takes, "Esc cancel" at the right
%               tezgah splits the focused pane right; the new pane opens with the word "Opening"
ctrl+b x        "close t2? (y/n)" in the status bar and in t2's title bar, said once to a screen reader
y               t2 closes; focus goes to the next pane in reading order
(shrink)        a pane drawn under 220x120 folds in its place; the focused pane never folds
Enter on fold   its pane takes focus and opens
```

## Principles

- **A pane stays quiet and says every fact in words.** Color only adds. When a quiet color cannot carry a fact, add a
  word or a shape, never more color.
- **Every part is reached by keys.** A pointer gesture always has a key twin.
- **Fold, not tabs.** A pane folds in its place, so the layout reads the same folded or open.
- **The chassis is the window manager's.** A program never names a pane, a size or a side, and knows nothing about
  folds or zoom.
- **Size belongs to the window.** A layout is kept in percent; each window folds what does not fit its own size.

## Rules

### The top bar

- **Designed.** The top bar says in words whether the window is online, and says so again when the link drops.
- **Designed.** It also holds the workspace list, the line that shows the focused workspace's fabsh line, and the
  items that say how a part is (agents, sync, what waits on you). Each item opens its lines on a click or a key.
- **Designed.** It has a glance slot: a program's small view, opened as a popover. The person picks which program
  fills it, the inbox by default, and a program never adds itself to the bar. How many slots is not decided.
- **Designed.** On macOS, the app's icon and the word "fabrika" sit centered. They take no room, do nothing, are
  hidden from screen readers, and go whole when any item comes within 24px. A pane's title bar never carries the icon.

### The status bar

- **Designed.** One line under the panes, monospace. When the prefix key arms, it leads with "prefix", lists the keys the
  next press can take from the one key table, and ends with "Esc cancel". Neither end is ever cut, and no pane moves.
- **Designed.** It shows the close question, `close t2? (y/n)`, and a refusal in words, such as a split with no room.
- **Designed.** In a mode it leads with the mode's name in words, then its keys, then the way out at the right. It
  shows the mode and the armed prefix even when the bars are hidden.
- **Designed.** It names the layer that takes the keys, as a mode's word is named (see
  [layers](./layers-and-popovers.md)).
- **Designed.** It adds to a pane's title bar and never holds the only copy of a fact.

### A pane's title bar

- **Designed.** A `header`, not a button, with no tab stop, monospace, and no line under it. In order: the mark, the
  program's name, the state word, then the pane's id at the far right.
- **Designed.** The state is a word, never color alone: Opening, Online, Missing, or Ended with its reason.
- **Designed.** Each open pane is one region whose accessible name starts with its program, so a landmark list reads as a
  list of programs. The focused pane carries `aria-current`.
- **Designed.** The id and the state word are never cut; the name cuts first, with an ellipsis.
- **Designed.** A pipe shows as a letter in the mark's slot over a wash of the pipe's color; a plain pane shows a dot
  in the same slot, so the name never moves.
- **Designed.** A pane's mode, `zoomed`, `closing` and an open sheet each show as a word in the state slot and in the
  pane's accessible name.
- **Designed.** A summoned agent shows as a 12px mark by the id: a rounded square with a star for an agent, a circle
  for a person. Shape and name carry it; its color only adds.

### Focus

- **Designed.** One focus per workspace. `<prefix>` with `h j k l` or the arrows moves it by direction, `<prefix> o` and F6
  move to the next pane, Shift-F6 to the one before, and `<prefix> ;` back to the pane focused before.
- **Designed.** Focus in the window manager follows DOM focus, and DOM focus follows it: a click or Tab into a pane focuses
  it, and a move lands where that pane's view state says focus was and how far it was scrolled. The window manager keeps
  view state for each person, so a return or a reload lands in the same place (decided 2026-12-06).
- **Designed.** After a close, focus goes to the newest pane in the workspace's focus history that is still open, else
  the next pane in reading order, as tmux and i3 do (decided 2026-11-03). The retired window implemented reading order only.
- **Designed.** The focused pane's edge and title wash change and its name takes weight 500. Its body stays plain.
- **Designed.** Hovering a pane changes nothing, and hover never moves focus.

### Dividers and resize mode

- **Designed.** A 4px divider sits between two open panes. At rest it is not a tab stop, and a screen reader skips it.
- **Designed.** Dragging a divider resizes, and the resize says its percent.
- **Designed.** A prefix key enters resize mode. The status bar shows RESIZE and a screen reader hears "Resize mode
  on". `h j k l` move the focused pane's divider, which is a focused separator only while it moves. Escape or Enter
  leave. It is the window manager's mode.

### Folded panes

- **Designed.** A window folds a pane it would draw under 220x120 in the pane's place, a thin bar 22px upright in a
  row, 20px lying in a column. The focused pane never folds. A split whose panes are all folded draws as one bar
  that names them all.
- **Designed.** A folded pane is a button named "open" and its pane's name. Enter, Space or a click focuses its pane,
  which opens it, and so does a `<prefix>` direction move. Tab onto a folded pane only highlights it and moves no
  focus, and F6 skips it (decided 2026-11-01). A folded pane is no region and holds no view.
- **Designed.** A person folds a pane on purpose with `<prefix> f` or a double-click on its title bar. The fold is
  kept on the pane, and an unfold puts every size back.
- **Designed.** There are no tabs. The last open pane cannot fold.

### Zoom

- **Designed.** `<prefix> z` draws the focused pane alone; again undoes it. The word `zoomed` shows in the title bar
  and is said once. Folding the zoomed pane ends the zoom.
- **Designed.** "Zoom" alone means pane zoom. Page zoom and window zoom are always written in full.

### Closing, empty and ended

- **Designed.** `<prefix> x` asks the close question, assertive once; `y` closes the pane and stops its process. The last
  pane of a workspace cannot close.
- **Designed.** A pane whose view has not arrived shows one word where it will start, with no spinner and no skeleton.
- **Designed.** A pane whose process ended stays, with the reason in its title bar.
- **Designed.** A pane follows its remain on exit when its process ends: never, when it failed (the default), or
  always.
- **Designed.** A pane waiting for its process to stop shows a dashed edge and the word `closing`, with no extra box.
- **Designed.** While the link is lost, panes are inert and the top bar says why.

### What a screen reader is told

- **Designed.** Two live regions, made at boot: a polite one and an assertive one. A focus move, output and typing say
  nothing. A burst of messages is joined into one line.
- **Designed.** Under forced colors and more contrast, edges and focus stay visible.

### The project window and its welcome page

- **Designed.** A window with no project shows a welcome page: "Open a folder to start", one line under it, the recent
  projects (name, faint path, time), and "Open Folder…" last. No pane, no shell. The former daily app had it.
- **Designed.** In a project window, the project's name sits after the window buttons, in sans, as a button with a
  chevron. Its accessible name says the project and "switch project".
- **Designed.** A click on that name, or `cmd+o`, opens one box over the panes: "Open a project…", the recent
  projects, and "Open Folder…" last, which opens the system's folder sheet. A project already open says "open", and
  Enter focuses its window.
- **Designed.** The window draws the welcome page, the button and the box; the app opens windows and the system sheet.
  A projects pane and a rail beside the panes were weighed and not taken.

## What this page cannot tell us

- No screen reader has run on the chassis. What a region's name, `aria-current`, the close question and the folded panes
  sound like in VoiceOver and NVDA is unknown.
- The look values (edge steps, focus weight, folded pane widths) were judged on shots and mockups, not in daily use.
- Whether people fold on purpose, or close and reopen, is unknown until the person-asked fold is built.
- The project window was designed for the former app. This page leaves startup on projects open.
