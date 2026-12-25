#!/bin/sh
# Experiment 4. Copies the lab's kernel and findings to a temp folder, takes the right to refuse out of
# `Step.after` (the watcher's failure type becomes `never`), and type-checks every project there.
# Run from `lab/`: sh findings/v1/w-libs/take-away.sh
set -u
lab=$(pwd)
tmp=$(mktemp -d)
mkdir -p "$tmp/lab/candidates" "$tmp/lab/findings"
cp -a "$lab/candidates/joined" "$tmp/lab/candidates/joined"
for each in "$lab"/findings/*/; do
  name=$(basename "$each")
  [ -f "$each/tsconfig.json" ] && cp -a "$each" "$tmp/lab/findings/$name"
done
rm -rf "$tmp/lab/findings/v1/w-libs"
cp "$lab/tsconfig.json" "$lab/package.json" "$tmp/lab/"
ln -s "$lab/node_modules" "$tmp/lab/node_modules"
ln -s "$lab/../kalfa" "$tmp/kalfa"
check() {
  cd "$tmp/lab"
  for project in candidates/joined findings/*/; do
    "$lab/node_modules/.bin/tsc" --noEmit -p "$project" 2>&1 | grep "error TS" | sed "s#$tmp/lab/##"
  done | sort -u
}
# The copy lacks some folders, so it has errors of its own. Only the errors that the change adds are printed.
check > "$tmp/before.txt"
step="$tmp/lab/candidates/joined/kalfa/Step.ts"
sed -i 's/Effect\.Effect<void, StepRefused, CurrentStep | State\.CurrentProcess>/Effect.Effect<void, never, CurrentStep | State.CurrentProcess>/; s/watcher: (step: Whole) => Effect\.Effect<void, StepRefused, R>/watcher: (step: Whole) => Effect.Effect<void, never, R>/' "$step"
echo "lines changed in Step.ts: $(grep -c "Effect.Effect<void, never, R>\|void, never, CurrentStep | State.CurrentProcess" "$step")"
check > "$tmp/after.txt"
echo "errors before: $(wc -l < "$tmp/before.txt"), after: $(wc -l < "$tmp/after.txt"). New ones:"
comm -13 "$tmp/before.txt" "$tmp/after.txt"
rm -rf "$tmp"
