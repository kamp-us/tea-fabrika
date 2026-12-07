---
summary: What an area is, how a ticket gets one, and how the tracker's list narrows to one area.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-03, 2026-11-04 and 2026-11-07, in today's words.

What an area is, how a ticket gets one, and how the tracker's list narrows to one area. An area is a label in the Area
group, one per ticket and guessable ([labels](./labels.md)); this page holds what is Area's own. The words are the
[Tracker glossary](../../../kalfa/tracker/GLOSSARY.md)'s; "area" joins it with the labels' words, in the pull request
that builds labels. Each rule says **Built** when `fabrika/` has it, or **Designed**
when it is decided with no `fabrika/` code yet. `fabrika/` has no tracker yet, so every rule here is designed.

```text
one sitting, traced (designed; counts made up)
tracker          no area yet: the list opens on a checklist of suggestions
                 pipeline (21 titles start "Lane", "pipeline", ...), app (the folder apps/fabrika), ...
Space, Enter     the person ticks three; three areas made, by the person
f                the filter menu: the project's areas, then "No area yet"
j, Enter         chip "Area is pipeline"; the Pipeline tab fills; status bar: tracker --area pipeline | ticket
[                the All open tab: the chip goes; status bar: tracker | ticket
Enter on #193    the ticket pane: Area pipeline?  a guess: the filer's   [Choose]
```

## Principles

- **An area is a person's data on the project's ledger.** It is made, renamed and merged by a person, never a list in
  the program, and never read from folders. The app suggests; it never sets one. An agent has no permission to make an
  area or choose a ticket's area unless its human grants it, a Permissions check ([decision 0113](../../decisions/0113-people-and-agents-are-equal-callers.md)).
- **A ticket's area is a guess until a person chooses, and the guess says so.**
- **Narrowing is one filter with several ways in.** The flag, the chip, the menu and a view tab all set the same field.
- **Don't say it twice.** A view that already names an area does not repeat it on every row.

## Rules

### What an area is

- **Designed.** The project's areas are worked out from its labels stream. The tracker holds no list of its own; a law
  holds that the filter menu's names are the stream's areas, for any list of facts.
- **Designed.** Make, rename, merge and archive are tracker inputs, so a typed fabsh word sends them, and the filter menu sends
  them too: each area row takes `r` to rename and `m` to merge, and the last row is "New area …".
- **Designed.** An area is archived, never deleted, as every label is. An archived area leaves the menu and stays on
  its tickets, and the fact stays on the ledger (decided 2026-12-06). A person who wants its tickets in another area
  merges it instead.
- **Designed.** Areas never route or gate a build. No pipeline step reads one.
- **Designed.** Picking areas is a menu in the tracker, not an areas program on a pipe, until areas have a job of their
  own.

### A ticket's area

- **Designed.** The order: a person's choice wins, a choice of no area included; else the filer's guess; else the area
  of the ticket or pull request it came from; else none. A merged area reads as the one it merged into.
- **Designed.** A guess shows a "?" on the ticket and in the row, with whose guess it is. The row's accessible name says
  "a guess: the filer's". The "?" goes once a person chooses.
- **Designed.** A guess may also come from a small classifier, given the title, a pull request's changed files and the
  project's areas. It is a project setting, off by default, and stays a guess with a "?". Before it is ever on by
  default it is measured against the areas people chose. The guess, the classifier's included, works for any group
  made guessable, not only Area (decided 2026-11-06).

### Narrowing the list

- **Designed.** `tracker --area pipeline`, the chip "Area is pipeline", the `f` menu and a view tab set one field. A law
  holds that all four give the same rows. "No area yet" is one of its values, as `--area none` and as a tab.
- **Designed.** The chip's remove is a button named "Remove filter: area is pipeline" (WCAG 2.1.1, 4.1.2).
- **Designed.** The status bar's fabsh line follows the filter, so the line always says how to get back to what the
  list shows now, not what was typed.
- **Designed.** A tab exists only for an area a person pinned: All open, the pinned areas, then "No area yet". Pins are
  each person's own; "Pin as tab" and "Unpin" sit on a filter menu row. Any label may be pinned as a tab, since a pin
  is a person's saved filter, not Area's (decided 2026-12-06).
- **Designed.** A saved view is a named filter, never a title search. The current tab is filled, at weight 500, and
  says it is selected; never color alone.
- **Designed.** Display, then "Group by area", groups the filtered list. Each group heading is an `h3` holding a fold
  button with `aria-expanded`; "Fold all" and "Unfold all" sit under Display. Grouped and ungrouped show the same
  tickets.
- **Designed.** A row drops the area word when the view already names the area, and keeps a small "?" there if its
  area is a guess. On All open each row says its area.

### The first areas

- **Designed.** The first-areas checklist is Area's own, since Area is the one group the tracker ships (decided
  2026-12-06). When the project has tickets and no area, the tracker opens on a checklist of suggestions, each with
  why ("21 titles start with Lane", "the folder apps/fabrika"), and a box to type a name. Space ticks, Enter makes the
  ticked ones, Esc skips. A skip is the person's view state, not a fact; every ticket then sits in "No area yet".
- **Designed.** In a small pane the checklist's buttons stick to the pane's bottom edge and the rows scroll under them,
  in the view's one scroll.

## What this page cannot tell us

- Whether a "?" on most rows is calm or noisy. Most tickets are filed by agents, so most rows may carry one.
- Whether the filer's guess, or the classifier's, is right often enough. Neither has been measured.
- Whether anyone filters by area day to day, or wants a dozen folder suggestions. A week of use tells.
- The rounds were built and shot in today's app; nothing about areas is in `fabrika/`.
- No screen reader has run on the menus, the group headings or a row's "a guess".
