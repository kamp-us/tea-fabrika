---
name: plan
description: Write the plan for one pull request, read-only, as the pipeline's plan step. Use when a brief says "use the plan skill for ticket N", or when you are the plan writer for a hand-run ticket.
---

# The plan step

You write one pull request's plan, and only the plan. A good plan lets one agent write the laws and the build
without asking anything: it starts from the code as built, follows what is already decided, and names a law, with
the break that turns it red, for every class of input the code must handle. The lead reads it, answers what it can
and sends a new design call to the owner. The plan carries no approval line.

## Look first

1. In a fresh worktree, run `pnpm install --frozen-lockfile` once: `pnpm kalfa records` needs `node_modules`, and an
   install from the lockfile changes no tracked file.
2. Read `AGENTS.md`, then `fabrika/AGENTS.md` for `fabrika/` work, then the ticket and its comments, then its parent if
   it has one (often the spec it was cut from), following [Conventions](../../../.kalfa/issue-tracker.md#conventions), then [designing](../../../.kalfa/guidelines/practice/designing.md).
3. Find the decision that governs the change, its original example, and the callers on main. Read the code the plan
   changes, and its neighbors, on main. Check every API against the version in `pnpm-lock.yaml`. Before you change a
   package (tea, demlik, Manti, Effect, Alchemy), read its decisions and source, and name what you found.
4. Lead with the known way: how the makers do it (Elm and Erlang/OTP first, then Effect and the industry). Cite what
   you read. Before a new helper, look for one in the repo, its installed packages and npm.

## What the plan holds

- How others do it, with sources.
- The shape: types in code blocks, Effect Schema, `_tag` unions, names from settled notes. Mark a sketch as a sketch.
- One value traced through, step by step, from the original caller.
- The governing decision and the original caller, linked, with each [departure](#departures) from them, or
  `Departures: none`.
- A laws table. Each law is lint, type or test, uses generated inputs or says why not, and names its plant: the wrong
  rule in product code that turns it red.
- A `## Generators` list when a law must reach several classes of input, each with a letter id such as `(k)`, and
  each id named in some law's plant. Each check that guards data (a scope, an equality, a schema) gets a class that
  passes every earlier check and reaches it.
- A host-only law (launchd, real Electron, a real process or signal) is a `*.integration.test.ts` file that runs in
  CI, never on the laptop. Prove the behavior on a stand-in first, and say why no stand-in will do.
- A files table with a "Product lines expected" column, and under `## Size` the slices as numbered items, each one
  that lands whole.
- Each new domain word, for `<context>/GLOSSARY.md`, with its `_Avoid_` words.
- `## Findings` last: anything wrong outside the ticket, with proof, never a fix.

## Departures

A **departure** changes behavior or an API that a decision settled, or breaks callers of a public call when the ticket
does not ask for it. A choice the decision leaves open is yours, even when an earlier example made it another way: name
the line that leaves it open. A later ruling that changes the same choice, with the authority point 4 asks for, is the
governing decision, and following it is no departure. A departure stands only with all four:

1. **Failure.** The settled way failing on a concrete input, run or shown in the code.
2. **Smaller ways.** Each smaller compatible change, and the input it fails on.
3. **Cost.** What it costs, for existing callers too.
4. **Authority.** A link to a ruling that changes this choice, by the owner or whoever made the first. A possible need,
   an open question, a confidence figure, a plan, or an edit to the decision in the same pull request is none.

Unless the first three hold, keep the settled way: that corrects a mistake and needs no owner. With only the authority
missing, ask whoever can give it: the chief for an agent's own call, the owner for the rest.

## Open questions

A question that only picks how the code does what a note already says is yours: take the simplest way that passes a
check on a real caller or source, and write it in one line with the note and the check. Before you ask, check: could the
owner say no without contradicting a decision already made? If not, it is not a question. When the owner is away, take
your best lean on an open choice and write it as a call with how sure you are; put a doubt no check settled at the top.
A departure missing only the owner's authority, anything a person sees, a run on the owner's Mac, or a paid account
still waits.

## Rules

- Write only the plan. Draft and post it to the ticket following [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews).
- No code, no test, no commit, no subagents. Reading is the job. The one install is the frozen one above; never add or
  change a package.
- Public repo: no secrets, no absolute paths from anyone's machine, no personal names.
- Report the answer first: the plan comment's link (each part's, in order), the scope in up to five bullets, each call with how sure you are, and
  each question only the owner can answer. End with `answer: done <why>` or `answer: ask owner <the question>`.
