#!/bin/bash
# Collects the transcripts and grades what has handed back. usage: BENCH=... round.sh <transcripts folder>
cd "$(dirname "$0")"; node collect.mjs "$1"; ./gradeall.sh 2>&1 | grep -v "has not handed back"; node table.mjs --list > "$BENCH/table.txt"
