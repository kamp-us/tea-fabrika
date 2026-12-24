#!/usr/bin/env bash
# Runs the whole probe, in a git worktree of its own at the commit the patches were made for. No product file of this checkout changes.
#   kalfa/program/prototype/ask-probe/run.sh          the side-by-side laws, about a minute after the install
#   kalfa/program/prototype/ask-probe/run.sh --all    also the repo's own laws on each form, and the real job's hang: about 35 minutes
# ASK_PROBE_TREE names the worktree (default: a new temporary folder). It is kept, and the last line says how to remove it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
main=05b32921d219677aef36429b48c27d032dfe6cfe
tree=${ASK_PROBE_TREE:-$(mktemp -d)/ask-probe}
probe=kalfa/program/prototype/ask-probe
export ASK_PROBE_OUT="$tree/.ask-probe-out"

git -C "$repo" cat-file -e "$main^{commit}" 2>/dev/null || git -C "$repo" fetch -q origin "$main"
if [ ! -e "$tree/package.json" ]; then
  git -C "$repo" worktree add -q --detach "$tree" "$main"
  (cd "$tree" && pnpm install --frozen-lockfile --silent)
fi
cd "$tree"
git checkout -q --force "$main"
git clean -qfd -- kalfa fabrikalfa .kalfa
mkdir -p "$probe"
cp "$here"/{desk,probe.config,probe.laws,compare.laws,attacks.laws,review.laws}.ts "$here"/tsconfig.json "$probe/"

form=today
to() { # moves the tree to a form, by the patches alone
  git checkout -q --force "$main" && rm -f fabrikalfa/app/src/AskAgain.ts kalfa/{os,program}/src/Asking.test-support.ts
  form=$1
  if [ "$form" != today ]; then git apply "$here/1-policy-out.patch"; fi
  if [ "$form" = general-end ]; then git apply "$here/2-general-end.patch"; fi
}
laws() { (cd "$probe" && FORM=$form nice -n 15 pnpm exec vitest run --config probe.config.ts --maxWorkers=2 "$@"); }
repo_laws() { nice -n 15 pnpm exec vitest run --maxWorkers=2 "$@"; }
real() {
  (cd "$1" && nice -n 15 pnpm exec vitest run --config vitest.integration.config.ts --maxWorkers=1 "${@:2}")
}

for each in today policy-out general-end; do
  to $each && echo "== $form: the probe's laws" && laws probe attacks
done
laws review -t E4 # writes the journal that the other forms then open
for each in today policy-out general-end; do
  to $each && echo "== $form: held against today, on the other forms' journals, and what the reviewer found" && laws compare review
  cp "$here/borrowed.test.ts" kalfa/os/src/ && FORM=$form repo_laws kalfa/os/src/borrowed.test.ts
  rm kalfa/os/src/borrowed.test.ts
done
if [ "${1:-}" = --all ]; then
  P=kalfa/program/src O=kalfa/os/src A=fabrikalfa/app/src
  node $A/installed.test-support.ts
  for each in today policy-out general-end; do
    to $each && echo "== $form: types, and the repo's own laws"
    for package in kalfa/program .kalfa/packs/fabrika kalfa/os fabrikalfa/app; do
      (cd $package && nice -n 15 pnpm exec tsc --noEmit -p .)
    done
    repo_laws $P/Refused.test.ts $P/ProcessLedger.{publications,given,openFirst,fault}.test.ts $P/Package.test.ts \
      $P/cloudflare/Registered.{supervision,recovery}.test.ts $O/{ScriptRefusal,HostWake,Bindings}.test.ts \
      .kalfa/packs/fabrika/answers.test.ts .kalfa/packs/fabrika/work/read_change_request.test.ts \
      $A/{TicketEndings,Assignments,ProviderPause,Tracker}.test.ts
    repo_laws $O/SendExport.test.ts -t E29
    real fabrikalfa/app src/TicketStart.integration.test.ts
    real kalfa/os src/OpenFirst.integration.test.ts
    # These laws listen above the wrapper. As they stand, both forms fail seven of them: see the README.
    if [ $each != today ]; then git apply "$here/3-ticket-laws.patch"; fi
    real fabrikalfa/app src/Tickets.integration.test.ts
  done
  echo "== the hang: the same program, its error no longer final. TS3 must fail."
  sed -i 's/"Refused", refusal, { final: true })/"Refused", refusal)/' .kalfa/packs/fabrika/tickets/read_ticket.fab.ts
  if real fabrikalfa/app src/TicketStart.integration.test.ts -t TS3; then echo "NO HANG: the plant changed nothing" && exit 1; fi
fi
echo "Every law held. What the laws saw: $ASK_PROBE_OUT"
echo "Remove the tree with: git worktree remove --force $tree"
