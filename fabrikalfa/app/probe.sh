#!/bin/bash
# Throwaway probes for https://github.com/kamp-us/tea-fabrika/issues/4595. Never merge this branch. Run `node src/installed.test-support.ts` first.
# trial.patch is the plan writer's throwaway build of "the next job only opens the change". `git apply` it at the root to rerun with it.
# trial-g.patch is the same for "the change's writer outlives the job". Apply only one of the two.
#   With it, add -newpen to an open probe to kill the writer too and give the next job a new one, or -summon to see a typed summon refused.
# ./probe.sh <ref>-<mode>-<nth>-<how>...   up to three at once, about 100 seconds. What each one saw goes to out-<name>.txt in $OUT (default: /tmp).
#   ref   branch: a commit's write to the job's branch. change: the write that opens the change.
#   mode  before, after: the write is held before or after it happened. late: an orphan makes it after the first job is over.
#   nth   which of those writes (the edit has two commits).
#   how   open: the project stays open, the person kills the job, the write goes on. reopen: the project dies, opens, the job is killed at once.
#         twice: the same, and the project dies once more right after the kill. moved: a person moves the branch before the late write.
#         byhand: a person opens a change on that branch, then deletes the branch.
#   add -red  the edit's build fails, so the next job has to fix the change that is open.
cd "$(dirname "$0")"; OUT=${OUT:-/tmp}
one() { rm -f "$OUT/out-$1.txt"; PROBE=$1 PROBE_OUT="$OUT/out-$1.txt" timeout 200 pnpm exec vitest run --config vitest.integration.config.ts --testTimeout=190000 src/Probe.integration.test.ts > "$OUT/probe-$1.log" 2>&1; echo "$1 exit $?"; }
for p in "$@"; do one "$p" & done; wait
