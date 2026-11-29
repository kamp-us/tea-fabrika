---
summary: The owner called a sev0 because nothing lands; open it, land each fix and each ready pull request one at a time by admin merge, then close
---

# A sev0: nothing lands

Written from the sev0s of 2026-11-14 (the merge queue ran the full suite on every group) and 2026-11-18 (opened
01:23 Pacific; twenty fixes landed one at a time; closed 12:25 Pacific). Their field notes are
`field/notes/2026-11-14-ci-sev0-froze-ci-and-ended-as-a-sev1.json` and
`field/notes/2026-11-18-ci-sev0-integration-and-visual-laws-left-the-merge-line.json`. `sev.ts` is
`node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout, laptop or cloud: every session
shares one log, on the open GitHub issue labeled `sev-log`. An admin merge is `sev.ts land <pr> <sha>`, the sev's one merge command: it refuses until every check holds (the head 0 behind main; `ci-required` and `changes` a success and `select` and `typecheck` a success or skipped at `<sha>`; the newest review comment naming `<sha>` answers done, unless every file is a decision, a doc or a field note; a branch the sev names; no other land in flight), then admin-merges pinned to `<sha>` and logs it. Never merge by hand with `gh api ... /merge`.

## Trigger

The owner says "sev0". Nothing else opens one: not an agent, a reviewer, a red main or a cost you measured. When it looks like one, tell the owner in one line why a sev0 may
fit, and do not argue the level while a sev is on.

## Roles

- Incident commander: the lead session or the sev commander, in any session, laptop or cloud. It holds the state,
  picks the order, lands every fix and every ready pull request itself, one at a time, and tells the owner.
- The owner: calls it, empties the merge queue (an agent never does, and the lead's tooling refuses a dequeue),
  decides a loosened law.
- Fix owner: one agent per fix, on its own branch, until it lands. Only fix owners change code. It never merges:
  when its review answered done and `ci-required` is green at a head holding current main, it marks the pull
  request ready (`gh api -X POST repos/kamp-us/tea-fabrika/pulls/<pr>/ccr/ready_for_review` from a cloud session) and
  sends the commander `ready <pr> <full head sha>`.
- Scribe: the sev log issue, written by `sev.ts`, and the field note after.

## Steps

- [ ] `sev.ts open 0 --reason "<why>" --allow <first fix>`, in the background: it runs the cancel loop until the
  close. It freezes CI: every unfinished run is canceled except the allowed branches' runs, the merge queue's,
  main's own `check` run on a push, and a `survivors` run started by hand on main (the mutation guard check of a
  fix's review runs only there).
- [ ] `sev.ts status` shows the loop's last heartbeat. When the session that runs the loop may go away, or the
  heartbeat is older than three beats, start `sev.ts loop` in the background in a session that stays: the newest
  loop takes over, and the one before ends on its next read.
- [ ] Tell every agent, session and cloud job not on a fix to save where it is and stop. Tell each again when it ends.
- [ ] Ask the owner to empty the merge queue. Only the owner can see or empty it from a cloud session (GraphQL
  only), so name each pull request whose state says it is queued, when the pull requests show it.
- [ ] Size up: list the fixes and the ready pull requests. The order is the sev fixes first, then the format and
  code-quality sweeps, then the rest in the order they became ready, a child right after its parent. With no order from the owner, the fix the others
  wait on goes first.
- [ ] Merges go one at a time, and only the commander makes them. Lanes never merge and never turn on merge when
  ready in a sev0. Take the `ready <pr> <sha>` lines in the order below, and never start a merge while one is in
  flight. Right before each merge, read that the head still holds origin/main: a merge since the lane said ready
  may have moved main (on 2026-11-28, 2508 said ready one minute before 2486 changed the same file).
- [ ] The allow list holds only fix branches, allowed while they are built so their CI runs, and pull requests
  ready to land; never a lane that is not a fix and still building.
  `sev.ts next` replaces the list and prints what it dropped; `sev.ts allow` adds one. Tell a lane "hold" or "go"
  only after that command ran.
- [ ] A fix: `sev.ts next <branch>` makes it the only allowed branch. Its owner merges current main into its branch
  and pushes, waits for `ci-required` at the new head, and sends `ready <pr> <sha>`; then `sev.ts land <pr> <sha>`.
  Read its answer before the next fix.
- [ ] Any other ready pull request (its steps passed): `sev.ts allow <branch>`; its owner merges current main in,
  waits for `ci-required` at the new head and sends `ready <pr> <sha>`; then `sev.ts land <pr> <sha>`, which
  refuses a head behind main.
- [ ] Decision and docs pull requests land at once, with no wait for the end.
- [ ] A check that is not required and already known red elsewhere does not hold a land (`sev.ts land` reads only
  `ci-required`, `changes`, `select` and `typecheck`). Find its root cause
  and ticket it the same turn.
- [ ] An old native stack is removed once with `gh stack unstack <number>`, which only the owner can run from a
  cloud session; each layer lands on its own, bottom first.
- [ ] A fix that goes red: `sev-a-fix-is-red.md`. A second fix ready while one lands: `sev-two-fixes-at-once.md`.
  Main goes red: `sev-main-red-in-a-freeze.md`. GitHub's limit runs out: `sev-rate-limit-runs-out.md`.

## Exit

Every fix has merged, or the owner calls it off. Never when CI "looks better". Then `sev-close-and-walk.md`.

## Comms

- One line to the owner at open: the fixes, in order.
- One line at each fix that goes red.
- One line at close: how many pull requests to walk, and the level now.
