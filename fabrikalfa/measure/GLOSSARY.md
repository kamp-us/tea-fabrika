# Measure

How this repository's work moves, read from GitHub's own events. Each word is one function in `src/Delivery.ts`.

## Language

**Window**:
Merges at or after `from` and before `to`. "24 hours" ends when GitHub was read, not when you look.
_Avoid_: period, range

**Opened to merged**:
The time from when a pull request opened to when it merged. It is time on the clock, with nights and waits in it.
_Avoid_: agent hours, effort, cycle time

**Review answer**:
A member's comment that starts with `merge-ready` or `changes: <n>`, as the
[review skill](../../.agents/skills/review/SKILL.md#the-answer) writes it, or that has it under one heading or note. It
counts for the commit it says it read: the one after "head", or the only one that the first sentence with a commit names
besides those it compares with. When the text leaves a doubt, the commit is **unknown**. An
older answer for the newest commit still stands when the later ones without a commit say the same.
_Avoid_: verdict (Delivery's word), approval

**Part**:
Where a merged pull request is between two events. Six parts add up to **opened to merged**:

- **Before the first answer** starts when it opens.
- **After changes** starts at `changes: <n>`. It holds the fix and the wait for the next review: no event separates them.
- **Reviewed, checks running** and **reviewed, nothing running** start at `merge-ready`. A required check of one of its
  commits had not finished, or none was at work and nobody had queued it.
- **In the queue** starts when it enters. A review answer in there changes nothing.
- **Out of the queue** starts when it leaves without merging.

_Avoid_: stage, phase

**Try**:
One entry into the queue and how it ended: merged, failed checks, conflict, by hand, or GitHub's other reasons.
_Avoid_: attempt

**Queue time**:
All the time in the queue, over every **try**.
_Avoid_: last try

**Machine wait**:
In the queue build that merged: the time on its longest path when the next job could start and no machine had it.
_Avoid_: runner time, CI time

**Waits for**:
What an open pull request needs next. The first that fits wins: the **queue** it is in; the **conflict** GitHub sees;
**changes** its newest answer asks for or a failed required check needs; **checks** that have not finished; a **review**
that names the newest commit; the **queue** it enters by auto-merge; **nobody**. Nobody means that no event shows a next
step.
_Avoid_: status, blocked

**Ticket a merge closed**:
A ticket that a merged pull request links to, closed as completed from 0 to 120 seconds after that merge.
_Avoid_: ticket to merge (most pull requests close none)

**Unknown**:
GitHub did not say, or gave only part of a list. Counted and named, never guessed. A total is null when nothing is
known, never zero. That holds too for a **window** that the saved file has no part of.
_Avoid_: n/a, 0

**Middle** and **slowest tenth**:
The nearest-rank 50th and 90th percentile. Under 10 values there is no slowest tenth, and the answer lists the values.
_Avoid_: average, typical
