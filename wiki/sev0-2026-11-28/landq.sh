#!/usr/bin/env bash
# Usage: landq.sh <pr> <sha> — retry sev.ts land until GitHub says merged; stop on failure or behind.
# Run from a checkout of main (a worktree of its own, not your work branch).
for i in $(seq 1 100); do
  out=$(node .agents/skills/sev/scripts/sev.ts land "$1" "$2" 2>&1)
  [ "$(gh api repos/kamp-us/tea-fabrika/pulls/$1 --jq .merged)" = true ] && { echo "MERGED $1 $(gh api repos/kamp-us/tea-fabrika/pulls/$1 --jq .merge_commit_sha)"; exit 0; }
  echo "$out" | grep -qE 'failure|behind|ERROR' && { echo "$out"; exit 1; }
  sleep 20
done; echo "$out"; exit 3
