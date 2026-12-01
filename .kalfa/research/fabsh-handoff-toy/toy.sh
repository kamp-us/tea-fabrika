#!/bin/bash
# Throwaway only. No commands are taken from the intent or outbox.
set -eu
umask 077

enter_scratch_case() {
  cd -P -- "$1"
  case "$PWD" in
    /tmp/fabsh-handoff-toy.????????/case-*|/private/tmp/fabsh-handoff-toy.????????/case-*) ;;
    *) printf 'Not a toy scratch case: %s\n' "$PWD" >&2; exit 64 ;;
  esac
}

show_state() {
  intent=$(cat intent)
  step=$(cat step)
  receipt=unknown
  if [[ $(cat receipt-mode) == correlated ]] && cmp -s outbox intent; then
    receipt=matched
  fi
  printf 'toy: intent="%s" step=%s receipt=%s outbox-count=%s\n' \
    "$intent" "$step" "$receipt" "$(awk 'END { print NR }' outbox)"
}

expect_exit() {
  local status=0 expected=$1
  shift
  "$@" || status=$?
  if [[ $status != "$expected" ]]; then
    printf 'Expected exit %s, got %s\n' "$expected" "$status" >&2
    exit 1
  fi
}

demo() {
  local source root lane mode record expected
  source=$(cd -P -- "$(dirname -- "$0")" && pwd)
  root=$(mktemp -d /tmp/fabsh-handoff-toy.XXXXXXXX)
  local -a toy=(env -i PATH=/usr/bin:/bin /bin/bash "$source/toy.sh")
  local -a plain=(env -i PATH=/usr/bin:/bin /bin/bash "$source/bash-recover.sh")
  printf 'Disposable scratch: %s\n' "$root"

  for lane in unknown toy-first bash-first; do
    mkdir -- "$root/case-$lane"
    mode=correlated
    record='toy-001 send item=sample'
    expected=reconciled
    if [[ $lane == unknown ]]; then
      mode=unrelated
      record='item=sample'
      expected=pending
    fi
    printf '\n== %s ==\n' "$lane"
    expect_exit 75 "${toy[@]}" start "$root/case-$lane" "$mode"
    "${toy[@]}" inspect "$root/case-$lane"
    case "$lane" in
      unknown)
        expect_exit 2 "${toy[@]}" recover "$root/case-$lane"
        expect_exit 2 "${plain[@]}" "$root/case-$lane"
        expect_exit 2 "${toy[@]}" recover "$root/case-$lane"
        ;;
      toy-first)
        "${toy[@]}" recover "$root/case-$lane"
        "${plain[@]}" "$root/case-$lane"
        "${toy[@]}" recover "$root/case-$lane"
        ;;
      bash-first)
        "${plain[@]}" "$root/case-$lane"
        "${toy[@]}" recover "$root/case-$lane"
        "${plain[@]}" "$root/case-$lane"
        ;;
    esac
    "${toy[@]}" inspect "$root/case-$lane"
    [[ $(cat "$root/case-$lane/step") == "$expected" ]]
    [[ $(awk 'END { print NR }' "$root/case-$lane/outbox") == 1 ]]
    printf '%s\n' "$record" | cmp -s - "$root/case-$lane/outbox"
  done
  printf '\nPASS: every outbox still holds exactly one original record.\n'
}

case "${1:-demo}" in
  demo) [[ $# -le 1 ]]; demo ;;
  start)
    [[ $# == 3 && ( $3 == correlated || $3 == unrelated ) ]]
    enter_scratch_case "$2"
    set -C
    printf '%s\n' 'toy-001 send item=sample' > intent
    printf '%s\n' "$3" > receipt-mode
    printf '%s\n' pending > step
    : > outbox
    record='item=sample'
    if [[ $3 == correlated ]]; then record=$(cat intent); fi
    printf '%s\n' "$record" >> outbox
    printf 'A: appended "%s", exiting 75 before recording completion\n' "$record"
    exit 75
    ;;
  inspect|recover)
    [[ $# == 2 ]]
    enter_scratch_case "$2"
    show_state
    if [[ $1 == inspect ]]; then exit 0; fi
    if [[ $receipt != matched ]]; then
      printf 'toy: outcome unknown; no replay\n'
      exit 2
    fi
    case "$step" in
      pending) printf '%s\n' reconciled > step; printf 'toy: reconciled from receipt; no append\n' ;;
      reconciled) printf 'toy: already reconciled; no append\n' ;;
      *) printf 'toy: unrecognized step status; no replay\n' >&2; exit 2 ;;
    esac
    ;;
  *) printf 'Use: toy.sh demo | start SCRATCH_CASE correlated|unrelated | inspect SCRATCH_CASE | recover SCRATCH_CASE\n' >&2; exit 64 ;;
esac
