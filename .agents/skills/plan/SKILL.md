---
name: plan
description: Write the plan for one pull request, read-only, as the pipeline's plan step. Use when a brief says "use the plan skill for ticket N", or when you are the plan writer for a hand-run ticket.
---

# Plan one change

Show what has to hold, where it could break and how the builder and reviewer will know. Write only the plan.
Read `AGENTS.md`. In a new worktree run `pnpm install --frozen-lockfile` before looking up records.
Keep the checkout read-only after that. No commits or subagents.

## Start with the caller

Read the [ticket, comments and parent](../../../.kalfa/issue-tracker.md#conventions) and
[designing](../../../.kalfa/guidelines/practice/designing.md). Find the governing decision and original example.
Check the code on main, its neighbors and the installed versions. Cite the relevant approach from the makers and industry.
Check the repo, installed packages and npm for existing tools before proposing a helper.

Trace one value from the real public call through to its result. Show what the caller can supply today, including
separately typed inputs. What would disprove the central claim? Name the input, the place in the code and the
observable wrong answer. A search for in-tree uses can miss a valid consumer.

When the change saves state or acts on the outside world, ask of every point where work can stop between two such
steps: what survives, who resumes it with no unrelated call or restart to help, and what prevents a repeat? A restart
counts only when the contract promises it. Let the answers pick the laws.

## What the builder needs

- Link the decision and original caller. State each [departure](#departures) with evidence or `Departures: none`.
  Distinguish settled behavior from an implementation sketch. Show changed types and calls before and after.
  Name new domain words with their glossary and `_Avoid_` words.
- For every class of input choose lint, type or test. Give the expected result independently of the implementation
  and the **plant**, a deliberate fault that the law must catch. Show how generators reach each class, including
  each guard after all earlier checks pass. When a claim says never, nothing or every, name which inputs can
  interact and how a missed combination would be caught. List a small set in full. Give a large one a generator
  or an invariant. Explain any fixed case.
- For host-only behavior, say what a stand-in can prove and which gap needs a `*.integration.test.ts` run in CI.
  Identify human and hardware steps up front. A paid account needs permission even with no extra charge.
- Size the change in files, product lines and agent hours. Show what lands whole. Give the lead evidence of
  unrelated faults separately.

## Departures

A departure changes behavior or an API a decision settled, or breaks a public caller outside the ticket's scope.
A later authorized ruling on the same choice governs. A departure needs all four kinds of evidence.

1. **Failure.** Show the settled way failing on a concrete input in a run or in code.
2. **Smaller ways.** Rule out each smaller compatible fix with the input it fails on, in a run or in code.
3. **Cost.** Include the cost to existing callers.
4. **Authority.** Link a ruling changing this choice by the owner or whoever made it. A plan or decision edit
   in the same change cannot authorize itself. Confidence grants no authority.

If any of the first three is missing, restore the settled behavior. With only authority missing, refer the call
to the chief for an agent's own choice, the owner for the rest.

## Open questions

When the requirement leaves the method open, choose the simplest compatible approach you can support from a
real caller or source. Say what you checked and flag any remaining doubt up front. Resolve settled questions
yourself. Use approvals already given within their scope. A new design call, visible change, use of the owner's
machine, spending or release still needs its required permission, even when the owner is away.

## Publish

Follow [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews). Report the links in order, scope,
calls, evidence, how sure you are and any decision still needed. End with `answer: done <why>` or
`answer: ask owner <the question>`.
