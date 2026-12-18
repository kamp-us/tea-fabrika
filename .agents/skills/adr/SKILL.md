---
name: adr
description: Record one owner decision as an ADR in `.kalfa/decisions/`. Use on "record this decision", "write it down", "ADR for X", and when a pull request builds a hard-to-reverse, surprising choice with a real trade-off.
---

# adr

Decisions live in `.kalfa/decisions/`, one file each, named by the number of the pull request that adds it:
`3712-slug.md`. Numbers 0001 to 0096 are older; they came in batches and keep their numbers. The format is the ADR
format in the `domain-modeling` skill: a title, then one to three sentences of context, what we decided and why. Read the ADR format (`.agents/skills/domain-modeling/ADR-FORMAT.md`) before you write one (that file
lands with the domain-modeling skill).

Write an ADR only when all three hold: the decision is hard to reverse, a reader of the code would
find it surprising, and it was a real trade-off between options. Anything else is a setting, a
guideline in the docs, or nothing to record.

A decision file lands in the pull request that builds what it explains: the code, or for a rule the file that holds
the rule. While work is still being planned, a decision's one home is the answer on its ticket, and no file is written.
A ruling that ends an existing decision file, or a line of one, leaves the file as it is: the ticket names the file and
the line, and the pull request that changes what the file explains edits or deletes it.

Every line of a decision is the owner's ruling or a fact you checked. A guess of your own (an order, a limit, what may
come later) goes on the ticket as an open point.

Draft a new decision as `.kalfa/decisions/0000-<slug>.md`. Once its pull request is open, rename it with `git mv` to
the pull request's number, written as GitHub gives it, with no extra zeros, and push again. If the pull request is
already open when you write the file, use its number from the start. One decision per pull request: a pull
request that would add two is split, so no two decisions share a number.

**Open first, then look.** Once the pull request is open, and before you queue it, hand the decision to a subagent
with a fresh context window. It reads every line, side sections too, against what other sessions decided since your
work began: decisions merged to main, open pull requests that add one, and on a wayfinder map the newest progress note
or answer on each ticket another session holds or has closed since. Its job is to find a disagreement, never to
confirm a fit. Answer each line it reports in the pull request's body, whatever score it gave: fixed, or why both
hold. A line that disagrees with an owner's ruling goes to the owner.
