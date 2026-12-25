#!/bin/bash
# Builds the unchanged programs and the data that people "already have". usage: BENCH=... setup.sh
cd "$(dirname "$0")"; : "${BENCH:?}"; ./assemble.sh
for m in construct beside owner record today; do (
  for d in "$m" "$m-slip" "$m-setting" "$m-write"; do rm -rf "${BENCH:?}/base/$d" "${BENCH:?}/seed/$d"; done
  ./make.sh $m base "$BENCH/base/$m"; ./make.sh $m slip-base "$BENCH/base/$m-slip"
  [ $m = today ] || ./make.sh $m setting-base "$BENCH/base/$m-setting"
  [ $m = today ] || ./make.sh $m write-base "$BENCH/base/$m-write"
  for d in $m $m-slip; do mkdir -p "$BENCH/seed/$d"; node --no-warnings hidden/seed.ts "$BENCH/base/$d" "$BENCH/seed/$d"; done
) & done; wait
