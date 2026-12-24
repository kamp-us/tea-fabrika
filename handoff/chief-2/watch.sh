#!/bin/bash
# ends when main moves, or when a queue entry is gone and main did not take it
cd /home/user/tea-fabrika
q(){ git ls-remote origin refs/heads/main 'refs/heads/gh-readonly-queue/main/*'; }
prs(){ grep -o 'pr-[0-9]*' <<<"$1" | sort -u; }
s=$(q); m0=$(awk '$2=="refs/heads/main"{print $1}' <<<"$s")
for i in $(seq 1 110); do sleep 60; r=$(q); [ -z "$r" ] && continue
 m=$(awk '$2=="refs/heads/main"{print $1}' <<<"$r")
 if [ "$m" != "$m0" ]; then date -u; git fetch -q origin main; git log --oneline $m0..origin/main; echo "queue: $(prs "$r"|xargs)"; exit 0; fi
 gone=$(comm -23 <(prs "$s") <(prs "$r"))
 if [ -n "$gone" ]; then date -u; echo "OUT of the queue without a merge: $gone"; exit 0; fi
 s="$r"; done; echo "no change"
