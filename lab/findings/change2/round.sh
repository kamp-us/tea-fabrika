#!/bin/bash
# Collects the transcripts, grades what has handed back, counts. usage: BENCH=... round.sh <transcripts folder>
cd "$(dirname "$0")"; node collect.mjs "$1"; node gradeall.mjs; node table.mjs
