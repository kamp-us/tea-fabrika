#!/bin/sh
# Builds each way's kernel in `kernels/`: a copy of the lab's kernel with that way's patch. Run from anywhere.
set -e
cd "$(dirname "$0")"
rm -rf kernels
mkdir kernels
for way in refuse saved saved-fit named version look; do
  cp -R ../../../../candidates/joined/kalfa "kernels/$way"
  patch -s -p1 -d "kernels/$way" < "$way.patch"
done
