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

receipt_status() {
  if [[ $(cat "$1/receipt-mode") == correlated ]] && cmp -s "$1/outbox" "$1/intent"; then
    printf '%s\n' matched
  else
    printf '%s\n' unlinked
  fi
}

outbox_count() {
  awk 'END { print NR }' "$1/outbox"
}

show_state() {
  step=$(cat step)
  receipt=$(receipt_status .)
  printf 'toy: intent="%s" step=%s receipt=%s outbox-count=%s\n' \
    "$(cat intent)" "$step" "$receipt" "$(outbox_count .)"
}

expect_exit() {
  local status=0 expected=$1
  shift
  "$@" || status=$?
  printf 'exit: %s\n' "$status"
  [[ $status == "$expected" ]] || {
    printf 'Expected exit %s, got %s\n' "$expected" "$status" >&2
    return 1
  }
}

# The observer compares snapshots. Recovery reads only the case files.
run_case() {
  local lane=$1 dir=$2 mode=correlated record='toy-001 send item=sample'
  local expected=reconciled expected_receipt=matched recovery_exit=0
  local -a toy=(/usr/bin/env -i PATH=/usr/bin:/bin /bin/bash "$source/toy.sh")
  local -a plain=(/usr/bin/env -i PATH=/usr/bin:/bin /bin/bash "$source/bash-recover.sh")
  mkdir -- "$dir"
  if [[ $lane == unknown ]]; then
    mode=unrelated
    record='item=sample'
    expected=pending
    expected_receipt=unlinked
    recovery_exit=2
  fi
  local transcript="$root/$lane.log"
  if ! expect_exit 75 "${toy[@]}" start "$dir" "$mode" > "$transcript" 2>&1; then
    cat "$transcript" >&2
    exit 1
  fi
  before[i]=$(outbox_count "$dir")
  initial_step[i]=$(cat "$dir/step")
  receipt[i]=$(receipt_status "$dir")
  "${toy[@]}" inspect "$dir" >> "$transcript"
  case "$lane" in
    unknown|toy-first)
      order[i]='["toy","bash","toy"]'
      expect_exit "$recovery_exit" "${toy[@]}" recover "$dir" >> "$transcript"
      expect_exit "$recovery_exit" "${plain[@]}" "$dir" >> "$transcript"
      expect_exit "$recovery_exit" "${toy[@]}" recover "$dir" >> "$transcript"
      ;;
    bash-first)
      order[i]='["bash","toy","bash"]'
      expect_exit "$recovery_exit" "${plain[@]}" "$dir" >> "$transcript"
      expect_exit "$recovery_exit" "${toy[@]}" recover "$dir" >> "$transcript"
      expect_exit "$recovery_exit" "${plain[@]}" "$dir" >> "$transcript"
      ;;
  esac
  "${toy[@]}" inspect "$dir" >> "$transcript"
  after[i]=$(outbox_count "$dir")
  final_step[i]=$(cat "$dir/step")
  duplicates[i]=$((after[i] - before[i]))
  if [[ ${initial_step[i]} != pending || ${receipt[i]} != "$expected_receipt" ||
        ${final_step[i]} != "$expected" || ${before[i]} != 1 || ${after[i]} != 1 ]] ||
      ! printf '%s\n' "$record" | cmp -s - "$dir/outbox"; then
    printf 'Evidence check failed: %s\n' "$dir" >&2
    cat "$transcript" >&2
    exit 1
  fi
}

summary() {
  printf '%s\n' \
    'What can a fresh process safely do next?' \
    'A sent the item and exited before recording completion.' \
    '' \
    'Matched receipt: record completion without sending again.' \
    "  Observer check: ${duplicates[0]} duplicate sends with toy first; ${duplicates[1]} with Bash first." \
    '' \
    "Can't link receipt: leave pending; don't retry without more evidence." \
    "  Observer check: ${duplicates[2]} duplicate sends after both tried recovery." \
    '' \
    "Each outbox kept its ${before[0]} original record. A count alone can't link a record" \
    'to this step. Toy and Bash used the same files and permissions.'
}

json_report() {
  local i sep=''
  printf '{"schema_version":1,"scratch":"%s","cases":[' "$root"
  for i in "${!lanes[@]}"; do
    printf '%s{"id":"%s","receipt":"%s","step_before":"%s","step_after":"%s",' \
      "$sep" "${lanes[i]}" "${receipt[i]}" "${initial_step[i]}" "${final_step[i]}"
    printf '"recovery_order":%s,"observer":{"outbox_before":%s,"outbox_after":%s,"duplicate_sends":%s}}' \
      "${order[i]}" "${before[i]}" "${after[i]}" "${duplicates[i]}"
    sep=','
  done
  printf ']}\n'
}

demo() {
  local format=$1 source root i
  local -a lanes=(toy-first bash-first unknown)
  local -a before after initial_step final_step receipt duplicates order
  source=$(cd -P -- "$(dirname -- "$0")" && pwd)
  root=$(mktemp -d /tmp/fabsh-handoff-toy.XXXXXXXX)
  for i in "${!lanes[@]}"; do
    run_case "${lanes[i]}" "$root/case-${lanes[i]}"
  done
  case "$format" in
    --json) json_report ;;
    *)
      summary
      printf '\nDisposable evidence: %s\n' "$root"
      if [[ $format == --verbose || $format == --details ]]; then
        for i in "${!lanes[@]}"; do
          printf '\n== %s ==\n' "${lanes[i]}"
          cat "$root/${lanes[i]}.log"
        done
      else
        printf '%s\n' 'Rerun with --details for the transcript or --json for data.'
      fi
      ;;
  esac
}

case "${1:-demo}" in
  demo)
    [[ $# -le 2 ]]
    case "${2:-summary}" in
      summary|--verbose|--details|--json) demo "${2:-summary}" ;;
      *) printf 'Use: toy.sh demo [--details | --verbose | --json]\n' >&2; exit 64 ;;
    esac
    ;;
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
