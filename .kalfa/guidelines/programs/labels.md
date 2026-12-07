---
summary: When something on a ticket is a label and when it must be its own fact, who may make and set one, and how a group allows one label or many.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-06, in today's words.

When something on a ticket is a label, and when it must be its own fact: what a label is, who may make and set one,
how a group allows one label or many, and how a label that grows a job becomes its own concept. The words are the
[Tracker glossary](../../../kalfa/tracker/GLOSSARY.md)'s. "Label" and "label group" are not in it yet: they go
into it in the pull request that builds labels (decided 2026-12-06). Area is the first label group, and its own rules
are on [areas](./areas.md). Each rule says **Built**
when `fabrika/` has it, or **Designed** when it is decided with no `fabrika/` code yet. `fabrika/` has no tracker yet, so every
rule here is designed.

```text
one sitting, traced (designed; names and counts made up)
tracker            #193 shows "pipeline?": its filer guessed "lane", since merged into pipeline
Enter on #193      the ticket pane; its Labels row: Area pipeline? (the filer's guess)
l                  the label menu: Area as a radio list (pipeline marked "guess"), then flaky, stale
Space on pipeline  the guess becomes the person's choice
Space on flaky     a checkbox: flaky added
Enter              one fact, labeled {add: [1, 3], drop: []}, by the person
                   the row loses its "?"; the status, the assignee and the turn do not change
```

## Principles

- **Nothing decides on a label.** A label is for people to find, filter and group work. If code needs to branch on a
  thing, that thing is a fact with its own type.
- **What moves with the work is worked out from facts, never a label.** Status, done, whose turn, blocked: the test is
  whether it would go stale if nobody touched it.
- **A typed value is a field or a link.** A person, a ticket, a date, a number or an ordered level is its own fact.
- **A label is a number with a name.** People make and set it. An agent has no permission to make or set a label
  unless its human grants it, and may add a guess when it files. Who may send which input is a Permissions check, the
  same for a person and an agent ([decision 0113](../../decisions/0113-people-and-agents-are-equal-callers.md), decided 2026-12-06).
- **A label that grows a job leaves the labels.** It becomes its own concept and keeps its numbers.

## Rules

### What may be a label

- **Designed.** No pipeline step, gate, plan, turn, notification or sort order reads a label. A lint holds that no step
  imports the labels' fold, and a law that a step answers the same with every `labeled` fact removed.
- **Designed.** Nothing that changes as work moves is a label. The status is worked out from the ticket's facts, as the
  Tracker glossary says, and shows in words, never as a label's color.
- **Designed.** An assignee, a parent, a blocked-by link, a related link, a date, a number or a priority is its own fact
  with its own picker. A label's value comes from a short, closed list of words. Which of these facts exist is decided
  in the tracker slice that adds each one.

### Making and setting labels

- **Designed.** A label has a number and a name. A ticket holds the number, so a rename touches no ticket and a merge
  moves every ticket at once. A name is trimmed, 1 to 32 characters, and unique in its group, ignoring case.
- **Designed.** A person makes, renames, merges, archives and sets labels. Each act is one fact on the project's labels
  stream, with who wrote it, so a person's label and an agent's guess never look alike.
- **Designed.** An agent that files a ticket may add a guess, for a group made guessable. A person's choice wins over
  every guess, a choice of none included. A guess shows as a guess, with a "?" and whose it is.
- **Designed.** Archive, not delete: an archived label stays on its tickets and leaves the menu. This holds for every
  group, Area included (decided 2026-12-06).
- **Designed.** Every label is the project's, for everyone on it. A person's own marks are pins and saved views.

### Groups

- **Designed.** A group is made as one-per-ticket or many-per-ticket, and never changes. A label outside any group is
  many. The fold refuses a fact that would leave two labels of a one-per-ticket group on a ticket, so the writer names
  the old one in `drop`.
- **Designed.** A follow-up ticket takes only its source's guessable groups, and only as a guess. Its other labels are
  a person's words about that one ticket.
- **Designed.** The tracker ships one group, Area. No kind group (bug, feature, chore) ships; a person may still make
  one for finding work, and it routes nothing.
- **Designed.** The day a group needs an owner, a default assignee, a date or a rule that acts, it becomes its own
  facts. Its labels keep their numbers, so no ticket moves.

### The label menu

- **Designed.** `l` in the ticket pane opens one label menu over the Labels row: groups as sections, Area first. A
  one-per-ticket group is a radio group, a many group is checkboxes, each named (WCAG 4.1.2, 1.3.1). A choice in a
  one-per-ticket group replaces the old one; a second press in a many group removes.
- **Designed.** The same `labeled` fact can be sent by a typed fabsh word, `label 193 area=pipeline +flaky -stale`, with
  Tab completing names. A list filter takes `--label flaky` and `--label area=pipeline`.
- **Designed.** The menu is Manti's `Combobox` in a `Popover`, patched to take groups and custom row content, and the
  same change goes to Manti. The palette's pick needs the same change.
- **Designed.** Accepting many guesses at once, from the list, is the second slice. Its "select all" uses Manti's
  half-checked `Checkbox`.
- **Designed.** A label's name always shows. Its color is never the only cue, and text on a colored fill reads 4.5:1.

## What this page cannot tell us

- Whether anyone will make a group besides Area. If not, the general shape is ahead of need.
- Whether a choice that replaces in a one-per-ticket group surprises anyone over time.
- The evidence is one other project's labels, its 3,000 newest issues, not all.
- No screen reader has run on the menu's radio and checkbox groups.
