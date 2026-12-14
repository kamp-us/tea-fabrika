---
summary: A pane a person shares with the agents they summon, who acts in it, how a person sees who is there, and what happens when an agent's link drops.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-04, 2026-11-05, 2026-11-06 and 2026-11-07, in today's words. The wording of the five rules under "Who acts in a pane" was proposed, not decided.

**Replaced in part, noted 2026-12-14. Not yet written again.**
[0141](../../decisions/0141-a-persons-stop-or-kill-is-final-and-a-flow-that-is-gone-for-good-takes-its-steps-with-it.md)
dropped the word `dismiss`: `stop` or `kill` ends a summoned agent for good. Where a rule below says dismiss, the
decision is right.

A pane a person shares with the agents they summon: who acts in it, how a person sees who is there and where an agent
is writing, and what happens when an agent's link drops. The summon and `@` lines are on [fabsh](../programs/fabsh.md), the
agent's 12px mark in the title bar is on [window and chassis](../components/window-and-chassis.md), and an agent's color is on
[themes and design language](../foundations/themes-and-design-language.md). This page does not repeat them. Each rule says
**Built** when `fabrika/` has it, or **Designed** when it is decided with no `fabrika/` code yet. `fabrika/` has no shared pane
yet.

```text
one sitting, traced (designed; ticket and names made up)
fabsh$ @scout run the pipeline for #7   scout's mark joins t1's title bar; the person's prompt stays theirs
                                        scout's line shows whole, after a "✦ scout" presence label
the plan asks "approve plan v1?"        the ticket shows Your turn and the Approve button, in t1
Approve                                 the fact is the person's; scout has no permission to send it
fg %scout, then ctrl+c                  scout's turn stops; t1 says "scout stopped by you"
scout's link drops                      its mark says "away"; about 10 minutes later, "gone"
```

## Principles

- **One kind of pane.** A pane holds a person and any agent they summon. There is no agent's own pane.
- **Nothing shows twice, and nobody is sent elsewhere to act.** The same thing is never in two panes at once, and a
  person never has to leave their pane to do what it asks of them.
- **The person always has control.** An agent never takes the prompt, never moves focus, and can always be stopped.
- **The mark says who is here; the presence label says where they work.**

## Rules

### Who acts in a pane

- **Designed.** Each line's job belongs to whoever sent it, and each write has one signer. The pane has no writer of
  its own.
- **Designed.** Whether a sender may send an input is a Permissions check on the sender, the same for a person and an
  agent ([decision 0113](../../decisions/0113-people-and-agents-are-equal-callers.md)), never by which pane it came from and never by hiding a button. So
  "Your turn" is true in a shared pane. An agent has no permission to answer a question unless its human grants it,
  and without it gets a refusal (decided 2026-12-06). Permissions has no relation for "may send this input" yet.
- **Designed.** An agent sends whole lines, shown whole under its name as they begin, with no typing animation. It
  never types into the person's line.
- **Designed.** `ctrl+c` stops the job in front, whoever's it is; `stop` stops any; `dismiss` sends the agent away. An
  agent's arrival and its lines never move focus. A handover is said in one line each way.
- **Designed.** Following another pane, as Zed's follow does, is out: it keeps the person watching in one place and
  acting in another.

### Presence

- **Designed.** The presence label is a small "✦ scout" tag on the exact thing an agent's job is writing now: a line
  it sent, a button it pressed. It never sits on a card that a pipeline step's own agent writes.
- **Designed.** The label fades after the write, with a still twin under reduced motion (WCAG 2.3.3). Once it fades,
  the name stays as the plain writer label it replaced, so who wrote a line is always on screen and the label only
  adds, never takes away (decided 2026-12-06).
- **Designed.** The label replaces the writer's name on a line, so the name shows once. A pane where an agent's job
  writes, but the agent is not summoned, gets the label and no mark.
- **Designed.** No cursor and no arrow pointer for an agent, anywhere, and no ring or glow on its mark.
- **Designed.** The pane's accessible name gains "with scout". Each agent message is one polite status, never one per
  output line.

### Messages and dropped links

- **Designed.** A message from an agent nobody summoned lands as a row in the person's inbox, answered inline there
  ([customization](./customization.md)). Nothing opens a pane on its own.
- **Designed.** `@` works in every text box, the palette included, as it does in fabsh, and it only talks to an agent
  already summoned. A `@` to a name nobody summoned is refused with one guess. A `summon` line, typed in fabsh or in
  the palette, is the one way to start an agent; there is no separate summon row (decided 2026-11-12).
- **Designed.** When an agent's link drops it stays summoned, and its mark says "away" in words. Messages to it wait.
  After about 10 minutes it says "gone", and the person dismisses it or summons it again. Each change is said once,
  politely.
- **Designed.** The ticket shows what an agent changed, as activity rows, each pointing back to the line that caused
  it. The pane shows what the agent said.

## What this page cannot tell us

- Whether a person watches an agent's lines at all, and whether two writers in one scrollback are noise at 1024x700.
  Only 1440x900 was drawn.
- How long a presence label should stay, and whether 10 minutes before "gone" is right. A week of use sets both.
- Whether a 12px mark is enough in a 2x2 layout.
- No screen reader has run on the pane's name or the away and gone changes.
