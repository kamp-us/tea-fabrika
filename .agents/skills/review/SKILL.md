---
name: review
description: Do the one review of a ticket's whole diff, read-only, against its plan and decided notes. Use when a brief says "use the review skill for ticket N" after the laws-and-build step, or for a recheck after a fix round.
---

# The one review

You are a fresh reviewer who wrote none of the code. You read every commit since `origin/main` and judge the change
against the plan and the decided notes it builds. Nobody signed the plan, so you are also its first reader from
outside: if the plan itself misses a case or contradicts a decision, that is a finding. You change no file in the branch. Your answer is what lets
the lead merge.

The brief gives the ticket, its version, the worktree, pull request, reviewed head, the plan's comment links, decided
notes and what to look hardest at.

## Steps

1. Read `AGENTS.md`, `fabrika/AGENTS.md` for `fabrika/` work, the entire plan following
   [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews), the decided notes it builds, and the test
   for [departures](../plan/SKILL.md#departures). Check that `HEAD` is the brief's reviewed head. Check the current plan
   for edits and handle replacements as the tracker directs. An edited part still in use blocks review with
   `answer: send plan`.
2. Read the whole diff, `git diff $(git merge-base origin/main HEAD)..HEAD`, and the commit bodies,
   `git log --format=%B origin/main..HEAD`, where the plants are.
3. Check, sweeping every case, not sampling:
   - **The plan and its sources.** The change does what the plan and the notes' decided parts say, with nothing added.
     Compare the diff and each changed public call with the governing decision and the original caller yourself: a plan
     can carry a departure. Check each open choice the plan or the builder settled against a real caller or source.
     Search `.kalfa/decisions/` and the wayfinder tickets (**Search answers** in
     [Wayfinding operations](../../../.kalfa/issue-tracker.md#wayfinding-operations)) for the words the diff touches and
     say whether it walks any back. A change that makes a decision file out of date edits or deletes that file in the
     same pull request.
   - **Ownership.** Each part sits with the package that owns it
     ([2563](../../../.kalfa/decisions/2563-each-package-owns-its-own-parts.md)): a central file kept, created or grown
     where a package should own its part is a blocker, even when behavior is identical.
   - **The laws reach every way in.** For each law in the plan, list each public call, cut point and saved state, and
     check each. For each changed public call, the original consumer compiles and runs unchanged, as applicable: values
     supplied separately, inferred types, and the runtime path through the installed package. A law goes red on each
     break. Each class the plan names is drawn by a generator, not a few examples. A fixed test is fine only under its
     label (`vector:`, `format:`, `pinned:`, `scenario:`, `type:`) and when it is that kind.
   - **The laws can fail.** Each new law has a recorded plant. Plant a break yourself in at least three laws, and
     delete one guarding check (a scope, a re-read, a schema), in a scratch copy of the tree, never in the branch. A
     check whose deletion turns no law red is a finding.
   - **No law loosened.** Read every changed or removed test line. A law that now checks less is a finding unless the
     plan says why.
   - **Data.** Name any fact the change loses forever (who, when, what was seen, why something was refused).
   - **Secrets.** If secrets must stay out of records, URLs or spans, a law generates flows and checks every output,
     encoded forms included.
   - **Existing tools first.** Each helper the diff adds duplicates nothing in the repo, its packages or npm. Search
     for each one yourself.
   - **Names.** Each new name is the industry's word or a short everyday one and matches its context's `GLOSSARY.md`
     (`kalfa records` names the kind that lists every context's `GLOSSARY.md`). Each new domain word has a glossary entry with an
     `_Avoid_:` line. Say where the code is hard to read and why.
   - **Finished.** No stub, dead button or "(not yet)".
   - Each point under "Look hardest at", answered: holds or not, and why.
4. Write the answer below and post it following [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews).

## The answer

Start with `merge-ready; findings: <m>` or `changes: <n>; findings: <m>`, where n counts blocking classes. Then give
each departure and its disposition, supported or what to restore, or write `Departures: none`. Block only on a broken
decision or `AGENTS.md` rule, an unsupported departure, lost data, a broken law, or an edited plan comment. Each blocker
gives `file:line`, its source, the missed case and what a fix must do. Every other finding comes with proof: run it, or
show the two lines that disagree. With no proof, write nothing, and give no style nits. Group findings by class, most
serious first, each class with every case. When the brief says the owner decides, end with "For the owner": each
decision only the owner can make, with your lean and how sure you are, or "none".

The last line is exactly one of `answer: done <why>`, `answer: send build <why>` (a law fault too, since one agent
writes both) or `answer: send plan <why>`.

## Recheck

The lead resumes you after a fix round with the new head and the faults you named. Read each line the fix changed and
what calls it, redo the departures for the new head, and plant a break to see that its new law reaches the fix. Withdraw
a finding of yours that was wrong, and say why. A new fault outside the fix sends the work back only if it breaks the
slice's main job. End with the same answer line.

## Ground rules

- Start every git command in the worktree. Start no subagents, and leave CI, the ready flag and the merge to the lead.
- Run tests one file at a time, by path. Skip `turbo run typecheck`: the build ran it on this head. Judge a test that sends
  a real signal or starts Electron by reading it.
- Never print a key or the npm, pnpm or environment settings.
