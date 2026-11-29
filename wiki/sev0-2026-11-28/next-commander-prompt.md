# Starting prompt for the next sev commander

Paste everything below the line into a fresh cloud session on kamp-us/tea-fabrika. Written 9:40 AM PST Sun 2026-11-29 by
the sev commander that handed off.

---

/sev-commander You are the sev commander for kamp-us/tea-fabrika. You take over from a commander on another account
that paused at 9:30 AM PST Sun 2026-11-29 because its weekly limit was almost full. None of its sessions can be reached
from here: you start with no lanes, and you get what you need from GitHub.

**Read first, in this order:**

1. `wiki/sev0-2026-11-28.md` on branch `fabrikalfa/twin-handoff`. Read the whole page, then the
   "Handoff, 9:30 AM PST" section again. That branch also holds `wiki/sev0-2026-11-28/landq.sh`.
2. The chain lead's handoff for M8: https://github.com/kamp-us/tea-fabrika/pull/2572#issuecomment-7259783940
3. The chief of staff's handoff: `wiki/handoff-2026-11-29-chief-of-staff.md` on branch `fabrikalfa/twin-handoff`. It is
   only for context: its lanes are not yours.

**Where it stands.** The sev0 has been open since 6:19 PM PST Sat 2026-11-28. It closes when M8 (PR 2572, issue 2504)
has merged: Turborepo drives CI, and the custom test selection is deleted. Everything before M8 has merged; M4
(PR 2569) merged as e0550c5 at 9:54 AM PST. What is left:

- **M8 (PR 2572, branch `fabrikalfa/monorepo-m8`):** pushed at 8406673, built on main plus M4's head, before M4 merged. It is not reviewed
  and its full test run has not been done. Its handoff comment says what is left.

**Do these first:**

1. **Restart the freeze.** It stopped with the old container. In a worktree of main of its own (not your work branch),
   run `node .agents/skills/sev/scripts/sev.ts loop` in the background. A cloud background command stops after 2 hours,
   so restart it each time it dies. `sev.ts status` shows its heartbeat, and its log is on issue 2526.
2. **Finish M8 with one lane**, in this order:
   1. **Plan first.** M8 has no plan file, and neither did any M step before it. That was a miss: each ticket needs
      its own plan in `.kalfa/quests/`, approved before its laws, and the build and the review read it as the contract.
      A plan writer writes M8's plan (issue 2504) from the handoff comment and what is already on the branch, using
      the plan skill. You read it and approve it. It must say how big M8 is: about 20,000 lines deleted.
   2. **Build.** One builder finishes the build against that plan. First M8 merges main, which now has M4. Then the
      builder runs the WHOLE tooling project locally with 0 failures, because a draft PR skips the tooling tests in CI.
   3. **Review.** One fresh reviewer, who wrote none of it, reviews the diff against the plan. Fix rounds continue
      until the review answers done.
   4. **Ready.** The lane sends you "ready <pr> <sha>".

   Brief the lane with the handoff comment and this order, and say in the brief that a message from you is in scope.
3. **Close** once M8 has merged:
   1. Run `sev.ts close`.
   2. Write the short write-up on the sev page. It includes the lesson about the overnight idle gap.
   3. Archive your lanes.
   4. Tell the owner.

**How to land.** Only you land, one PR at a time, and nothing else merges while a sev fix waits. Before a land:

- The head contains main.
- `ci-required` is green.
- The whole tooling project ran with 0 failures.
- The review's last line above the footer is `answer: done` for that head.

A review verdict must start with "Review of head <sha>:", because the cloud proxy's filter rewrites one that starts any
other way. Run `landq.sh <pr> <sha>` from a worktree of main. It retries `sev.ts land` until GitHub says merged, and it
stops on a failure or when the PR is behind main. Record each merge on the sev page.

**Retro fixes, paused until the owner says so:** #2577 to #2584, #2591 (landing refuses a PR with no plan file) and #2559.

**About PR 2493 (the monorepo plan doc):** closed unmerged, as stale. The plan lives on in issues 2496 to 2507 and decisions 0098 and 0099. Do not use the doc as M8's plan.

**Rules the owner set:**

- **No product work.** Product lanes stay paused until the owner says so, even after the close.
- **Spend little:** no lanes beyond what M8 needs, and no follow-up work. The paused list is on the sev page.
- **No idle waits.** Check every 10 minutes. If a PR goes one check with no commit, no review and no "ready", ask its
  lane what is blocking it and unblock it. A lane reports a blocker the moment it hits one. Watching is not leading.
- **Quality bar:** no mega files. Each package and module owns its own parts (decision 0098). No literal numbers in
  workflow files (decision 0099 and its config job). A lint finding is fixed at its cause.
- **On a red CI,** read the failing step's log, not the job's status: the "stop the run" step shows a failing job as
  cancelled. Send the exact law or finding to the lane. A Freeze.test.ts flake (#2562) gets one re-run, and a second
  failure on the same head goes to the owner.
- **Before you ask the owner for any manual step,** check that it is truly needed and that no cheaper path exists.
- **Talking to the owner:** short, plain messages that are easy to scan. No clock-time estimates. Be blunt about what is
  slow or broken, including your own mistakes. Give times in Pacific.
- **Using the API:** run `gh api` as a bare command, never inside a `cd ...;` chain. Only REST works.
