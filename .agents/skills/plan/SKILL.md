---
name: plan
description: Write the plan for one pull request, read-only, as the pipeline's plan step. Use when a brief says "use the plan skill for ticket N", or when you are the plan writer for a hand-run ticket.
---

# The plan step

You write one pull request's plan, and only the plan: one comment on the ticket. A good plan lets one agent write the laws and the build
without asking anything: it starts from the code as built, follows what is already decided, and names a law, with
the break that turns it red, for every class of input the code must handle. The lead reads it, answers what it can
and sends a new design call to the owner. The plan carries no approval line.

## Look first

1. Read `AGENTS.md`, then `fabrika/AGENTS.md` for `fabrika/` work, then the ticket and its comments, then
   its parent issue if it has one (often the spec it was cut from), then [designing](../../../.kalfa/guidelines/practice/designing.md).
2. Read the code the plan changes, and its neighbors, on main. Check every API against the version in
   `pnpm-lock.yaml`. Before you change a package (tea, demlik, Manti, Effect, Alchemy), read its decisions and
   source, and name what you found.
3. Check what is settled: `rg -il "<words>" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`, in
   two or three wordings, and read every hit.
4. Lead with the known way: how the makers do it (Elm and Erlang/OTP first, then Effect and the industry). Cite what
   you read. Before a new helper, look for one in the repo, its installed packages and npm.

## What the plan holds

- How others do it, with sources.
- The shape: types in code blocks, Effect Schema, `_tag` unions, names from settled notes. Mark a sketch as a sketch.
- One value traced through, step by step.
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

## Open questions

A question that only picks how the code does what a note already says is yours: decide it in one line and name the
note. Before you ask, check: could the owner say no without contradicting a decision already made? If not, it is
not a question. When the owner is away, take your best lean and write it as a call with how sure you are; under 80%,
put the doubt at the top. Anything a person sees, a run on the owner's Mac, or a paid account still waits.

## Rules

- Write only the plan. Draft it in the shared scratch folder as `t<n>-plan.md`, then post it as one comment on the
  ticket (`gh api repos/{owner}/{repo}/issues/<n>/comments -F body=@<file> --jq .html_url`). Over 65,536 characters
  (`wc -m`), post it in parts at `## ` headings, each opening with `Plan, part i of k`, in order. Never edit a posted
  plan comment: a change is a new comment.
- No code, no test, no commit, no install, no subagents. Reading is the job.
- Public repo: no secrets, no absolute paths from anyone's machine, no personal names.
- Report the answer first: the plan comment's link (each part's, in order), the scope in up to five bullets, each call with how sure you are, and
  each question only the owner can answer. End with `answer: done <why>` or `answer: ask owner <the question>`.
