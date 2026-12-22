---
summary: The inbox, where a person answers the questions the machine puts to them, most in one key, and how it learns from the picks.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-02, 2026-11-07 and 2026-11-08, in today's words.

The inbox: where a person answers the questions the machine puts to them, most of them in one key, and how the inbox
learns from the picks. Its two views, the glance in the top bar and its pane, and its Messages group are on
[customization](../patterns/customization.md); this page does not repeat them. The words are the
[Tracker](../../../kalfa/tracker/GLOSSARY.md) glossary's: question, pick, rec, note, settled, snooze. The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/programs/inbox) records the earlier behavior.

```text
one sitting, traced (designed; tickets made up)
<prefix> a   the glance: "3 questions, 1 stop · about 2 min"
             #193 Approve plan version 2?   Recommended  Approve · 95% sure · Did this need you?
Space        the plan's open questions unfold under it; the question stays in view
y            the rec is picked; #193's question is settled; a polite status: "Approved. 2 left."
             #194 Merge these rule changes?   (an exam question: never automatic)
n            not the rec: a note opens, and it is required; Enter picks the other with the note
             #195 Build ran out of its limit. Go on?   No rec: the price is unknown.   (no y)
o            every pick, numbered: 1 more, 2 stop
2            stop is picked
             #196 stopped at review: no review at this head   (a stop: no y or n; Enter opens it)
```

## Principles

- **Most questions are one key.** `y` picks the rec, `n` says why not, `o` shows every pick.
- **One queue, one line each, the rec beside it.**
- **Seal the rec first, then record what the person saw and did.**
- **Trust is earned per narrow kind, by blind agreement, and undone in one press.**
- **Code answers what code can; a stop shows as a stop.**

## Rules

### The program

- **Designed.** The inbox is its own program, `fabrika/inbox`. The retired program held notice rows from the brain and drew nothing ([retired program](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/programs/inbox/src/program.ts)).

### The queue

- **Designed.** Every question a person owes is in one queue, across every ticket and repository, oldest first.
  Questions of one kind run together, the oldest kind first, and the oldest question still leads its group (decided
  2026-11-02).
- **Designed.** The top says how many and about how long: "3 questions, 1 stop · about 2 min". The minutes come from
  the person's own past time per kind; until a kind has 20 picks, 30 seconds a kind, marked "about".
- **Designed.** After a pick, the next question is selected and focus stays where it was. `j` and `k` or the arrows
  move, and `h` snoozes one. A polite status says what happened and what is next (WCAG 4.1.3).
- **Designed.** One source feeds the top bar's count, the Dock badge, the glance and the pane, so they never tell two
  stories.

### One question

- **Designed.** A question is one line, at most 120 characters. Beside it sits the rec as a labeled row:
  "Recommended", the pick, its percent sure. Its reason and its cost follow on their own line. A rec is always one of
  the question's picks.
- **Designed.** The evidence is folded under the question. Space unfolds it, and the question stays in view.
- **Designed.** A question with no rec says so in words, such as "No rec: the price is unknown", and offers no `y`.
- **Designed.** "Rec" is a word, never a color or a primary button alone (WCAG 1.4.1). The question labels its region,
  so a screen reader hears the question first, then the rec.

### Keys

- **Designed.** `y` picks the rec. `n` means "not the rec" on every kind, even when the rec is the pause: with two
  picks it takes the other, with more it shows them, and a one-line note is required and goes to the step that runs
  next. `o` lists every pick by number, the rec included (decided 2026-11-02).
- **Designed.** A pick with no rec in view may carry a note too, so a person can still tell the next step something
  (decided 2026-11-08).
- **Designed.** Each key has a button with the key printed on it, built from the inbox's key rows. The keys work only
  while the inbox's glance or pane has focus, and a person can rebind them (WCAG 2.1.1, 2.1.4).

### What is recorded

- **Designed.** The rec is written on the question before anything draws it, so a rec can never be written after the
  person picked.
- **Designed.** A pick records which key, how long the question was on screen with focus, which parts were unfolded,
  and whether the rec was shown or hidden. These are on the window's clock, which decides nothing. A pick covers what
  was drawn, by the hash of what the person saw.
- **Designed.** A pick may carry an optional mark, at the end of the "Recommended … sure" line, before the pick: this
  needed me, or the agent could have worked it out. No mark never means yes or no (decided 2026-11-07 and 2026-11-08).
- **Designed.** Attention is counted per merged ticket: its questions, the messages a person got, and the minutes
  from question to pick. It is a count, and it never caps or cuts a question.

### Learning from the picks

- **Designed.** One question in five hides its rec until the person picks, by a seeded draw. Only these blind
  questions count toward agreement.
- **Designed.** When one kind (what is asked, the step that asks, the rec's pick and the repository) has 30 blind
  questions in a row that went the person's way, the inbox offers one press, `a`, to make that kind automatic, with
  the bound in words: "at worst about 1 in 10 would not". One press undoes it. After that, 1 in 10 of that kind is
  still asked blind.
- **Designed.** An automatic pick is code's, never a person's: it shows as a quiet row on the ticket and is told once
  per sitting, joined ("2 done for you").
- **Designed.** Exam, spend and security questions never go automatic.

### Stops

- **Designed.** A stop a step can fix never reaches the inbox. One that does shows as a stop, with its reason and
  where the work goes on, never with `y` or `n`. Enter opens it.
- **Designed.** A change that adds a kind of question says why only a person can answer it, and what it costs a
  person a week: questions a week times minutes each.

### The look

- **Designed.** On a ticket, the question is one quiet bar under the ticket's title, with no box, scrolling with the
  ticket. "Recommended" shows once, and a lighter line sits under the picks (decided 2026-11-08).
- **Designed.** A selected row is a full-row fill with stronger text, marked `aria-selected`, never a colored bar on
  one side. Every other card is one quiet box, nothing nested in it. Text takes two grays, never a third.

## What this page cannot tell us

- Whether kinds are narrow enough for any to reach 30 blind agreements. Two weeks of blind questions tell.
- How much a blind question slows a person, and whether `n` is read as "no" whatever the rec.
- Whether `y` from the small glance is pressed too fast on a plan. The unfolded parts on each pick show it.
- The former daily app showed this design. The later inbox drew nothing. No screen reader has run.
