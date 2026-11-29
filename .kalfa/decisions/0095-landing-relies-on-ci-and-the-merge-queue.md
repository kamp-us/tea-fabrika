# Landing relies on CI and the merge queue

On 2026-11-29 the owner removed `land.ts` and the merge gate behind it. A pull request lands when any session turns on
GitHub's auto-merge (`gh api -X PUT repos/<repo>/pulls/<n>/ccr/auto_merge -f merge_method=squash`), the required CI is
green, and the merge queue tests it on newest main and squash-merges it. We chose this because the gate's checks
(sections, new names, close lines, review records, the land log) cost more lanes and more rounds than the faults they
caught, and because the queue and required CI already stand in front of every merge, whichever session turns it on.

## What is gone

- `land.ts` (`check`, `queue`, `merge`, `admin`, `arm`, `wait`, `last`, `review`, `merged`) and its tests.
- The `pr/` and `ci/` modules only it used: the gate, queue, merge, arm and review paths, the ticket and close readers,
  the land log and its record under `runs/land/`, the changed-paths reader and the checks reader.
- The box tooling (`box.sh`, `drive.ts`, `chain.ts`) and its leftovers in `stepcommit.sh`: the lead-ticket checks
  (`unknown_ticket`, `shared_ticket`), the owner check, the per-package typecheck, and the plain step note on
  `refs/notes/fabrika`, which only `box.sh` and `chain.ts` read. Both are gone, so decision 0094's
  "What stays" lines on them no longer hold.

## What stays

- The steps (plan, laws and build, one review), the whole-class laws, the mutation guard check (`survivors.ts`),
  and required CI. The leak grep script stayed here at first; decision 0097 removed it the same day, so nothing runs
  before turning on auto-merge but the steps and required CI.
- `publish.ts` and the `pr/` modules it and the sev scripts use.
- An admin merge past the queue, only for a sev fix or a ready pull request in a sev0, now a plain `gh api` merge pinned
  to the head, run after the lead reads `ci-required` green there (the leak grep it once also waited on went with
  decision 0097).

## Consequences

- Decision 0093's recording half is gone: `land.ts review` wrote the `review` status, and no script writes it now. The
  reviewer's report is a pull request comment. Its other half, `ci-required` reading a verdict on the queue, was never
  built, so today nothing blocks a merge that the review did not pass: the lead turns on auto-merge only after
  `merge-ready`. A CI-side check is the place for that gate if it comes back.
- The doubt check and the `Closes` check move to CI, each as its own change. Until then a tracker ticket is closed by
  the lead with `tracker_close` after the merge.
