#!/usr/bin/env bash
# Reads one day of Actions history into raw/, once. One request for each run, so a day is about 800: look at your limit first.
#   ./fetch.sh 2026-12-23T01 2026-12-23T14     hours in UTC, first and last, at most 1000 runs between them
set -euo pipefail
repo=kamp-us/tea-fabrika
mkdir -p raw/jobs
for page in $(seq 1 10); do
  gh api "repos/$repo/actions/runs?per_page=100&created=$1:00:00Z..$2:59:59Z&page=$page" \
    --jq '{workflow_runs:[.workflow_runs[]|{id,name,event,head_sha,head_branch,created_at,updated_at,conclusion}]}' > "raw/runs-$1-$page.json"
  [ "$(jq '.workflow_runs|length' "raw/runs-$1-$page.json")" = 100 ] || break
done
for page in 1 2 3 4 5; do
  gh api "repos/$repo/pulls?state=all&sort=updated&direction=desc&per_page=100&page=$page" \
    --jq '[.[]|{number,ref:.head.ref,created_at,closed_at}]' > "raw/pr-$page.json"
done
jq -r '.workflow_runs[]|select(.conclusion!="skipped")|.id' raw/runs-*.json | sort -u | while read -r id; do
  [ -s "raw/jobs/$id.json" ] || {
    gh api "repos/$repo/actions/runs/$id/jobs?per_page=100&filter=all" \
      --jq '{jobs:[.jobs[]|{run_id,run_attempt,name,conclusion,created_at,started_at,completed_at,runner_id}]}' > raw/jobs/part
    mv raw/jobs/part "raw/jobs/$id.json"
  }
done
git log origin/main --since="${1%T*} 00:00 -3 days" --format=%H > raw/main.txt
