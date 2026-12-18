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

1. Read `AGENTS.md`, `fabrika/AGENTS.md` for `fabrika/` work, each plan comment whole and in order
   (`gh api 'repos/{owner}/{repo}/issues/comments/<id>' --jq .body`; a later one overrides an earlier one), and the
   decided notes it builds. Check that `HEAD` is the brief's reviewed head.
   - Check that no plan comment was edited. For each, this prints nothing:
     `gh api 'repos/{owner}/{repo}/issues/comments/<id>' --jq 'select(.updated_at != .created_at) | .html_url'`.
     An edited plan comment is a blocker that ends in `answer: send plan`: the diff must be judged against a text you
     can name, and GitHub does not show what an edit changed. The lead posts the current text as a new comment and
     lists both links.
2. Read the whole diff, `git diff $(git merge-base origin/main HEAD)..HEAD`, and the commit bodies,
   `git log --format=%B origin/main..HEAD`, where the plants are.
3. Check, sweeping every case, not sampling:
   - **The plan.** The change does what the plan and the notes' decided parts say, and nothing they leave open. Judge
     each call the builder took that the plan did not spell out, with your own percentage. Search `.kalfa/decisions/`
     and the wayfinder tickets (**Search answers** in the tracker doc) for the words the diff touches and say whether
     it walks any back. A change that makes a decision file out of date edits or deletes that file in the same pull
     request.
   - **Ownership.** Each part sits with the package that owns it
     ([2563](../../../.kalfa/decisions/2563-each-package-owns-its-own-parts.md)): a central file kept, created or grown
     where a package should own its part is a blocker, even when behavior is identical.
   - **The laws reach every way in.** For each law in the plan, list each public call, cut point and saved state, and
     check each. Each class the plan names is drawn by a generator, not a few examples. A fixed test is fine only under
     its label (`vector:`, `format:`, `pinned:`, `scenario:`, `type:`) and when it is that kind.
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
4. Write the answer below and post it as one comment on the pull request, so a recheck can read it there.

## The answer

Start with `merge-ready; findings: <m>` or `changes: <n>; findings: <m>`, where n counts blocking classes. Block only
on a broken decision or `AGENTS.md` rule, lost data, a broken law, or an edited plan comment. Each blocker gives `file:line`, its source, the
missed case and what a fix must do. Every other finding comes with proof: run it, or show the two lines that disagree.
With no proof, write nothing, and give no style nits. Group findings by class, most serious first, each class with
every case. When the brief says the owner decides, end with "For the owner": two or three things, each with your lean
and percentage.

The last line is exactly one of `answer: done <why>`, `answer: send build <why>` (a law fault too, since one agent
writes both) or `answer: send plan <why>`.

## Recheck

The lead resumes you after a fix round with the new head and the faults you named. Read each line the fix changed and
what calls it, and plant a break to see that its new law reaches the fix. Withdraw a finding of yours that was wrong,
and say why. A new fault outside the fix sends the work back only if it breaks the slice's main job. End with the same
answer line.

## Ground rules

- Start every git command in the worktree. Start no subagents, and leave CI, the ready flag and the merge to the lead.
- Run tests one file at a time, by path. Skip `turbo run typecheck`: the build ran it on this head. Judge a test that sends
  a real signal or starts Electron by reading it.
- Never print a key or the npm, pnpm or environment settings.
