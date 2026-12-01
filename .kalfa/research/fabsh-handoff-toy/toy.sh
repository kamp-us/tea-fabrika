#!/bin/bash
# Throwaway only. No commands are taken from the intent or outbox.
set -eu
umask 077

question='What can a fresh process safely do next?'
boundary='A sent the item and exited before recording completion.'
matched_action='Matched receipt: record completion without sending again.'
unlinked_action="Can't link receipt: leave pending; don't retry without more evidence."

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
  intent_record[i]=$(cat "$dir/intent")
  outbox_record[i]=$(cat "$dir/outbox")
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
        ${final_step[i]} != "$expected" || ${before[i]} != 1 || ${after[i]} != 1 ||
        ${intent_record[i]} != 'toy-001 send item=sample' || ${outbox_record[i]} != "$record" ]] ||
      ! printf '%s\n' "$record" | cmp -s - "$dir/outbox"; then
    printf 'Evidence check failed: %s\n' "$dir" >&2
    cat "$transcript" >&2
    exit 1
  fi
}

summary() {
  local total=0 count linked='' unlinked='' reset=''
  if [[ -t 1 && -z ${NO_COLOR+x} && ${TERM:-dumb} != dumb ]]; then
    linked=$'\033[36m'
    unlinked=$'\033[33m'
    reset=$'\033[0m'
  fi
  for count in "${duplicates[@]}"; do
    total=$((total + count))
  done

  printf '%s\n' 'Send handoff' \
    '  A sent, then exited. Step pending.' \
    "  B starts fresh, without A's history." ''
  printf '  %s%s%s\n' "$linked" 'Case: receipt includes the run ID' "$reset"
  printf '%s\n' '    Matches intent; confirms this send.' \
    '    Record completion; no resend.' ''
  printf '  %s%s%s\n' "$unlinked" 'Case: outbox has only the item' "$reset"
  printf '%s\n' '    Cannot link it to this send.' \
    '    Keep pending; seek more evidence.' ''
  printf 'Duplicate sends  %s\n' "$total"
  printf '  Outbox check: %s cases, toy and Bash.\n' "${#lanes[@]}"
  printf '%s\n' '' 'Same files, same receipt rule' \
    '  Toy   inspect shows receipt and step.' \
    '        recover applies the rule.' \
    '  Bash  Find intent, step, receipt-mode' \
    '        and outbox; compare, then act.'
}

json_report() {
  local i sep='' reason
  printf '{"schema_version":1,"scratch":"%s","cases":[' "$root"
  for i in "${!lanes[@]}"; do
    printf '%s{"id":"%s","receipt":"%s","step_before":"%s","step_after":"%s",' \
      "$sep" "${lanes[i]}" "${receipt[i]}" "${initial_step[i]}" "${final_step[i]}"
    if [[ $1 == --agent ]]; then
      case "${receipt[i]}" in
        matched) reason=outbox_matches_intent ;;
        unlinked) reason=outbox_has_no_run_id ;;
      esac
      # These strings are restricted to the checked toy records in run_case.
      printf '"run_id":"%s","evidence":{"intent":"%s","outbox_record":"%s","reason":"%s"},' \
        "${intent_record[i]%% *}" "${intent_record[i]}" "${outbox_record[i]}" "$reason"
    fi
    printf '"recovery_order":%s,"observer":{"outbox_before":%s,"outbox_after":%s,"duplicate_sends":%s}}' \
      "${order[i]}" "${before[i]}" "${after[i]}" "${duplicates[i]}"
    sep=','
  done
  printf ']}\n'
}

html_escape() {
  sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

html_report() {
  local matched_count="  Observer check: ${duplicates[0]} duplicate sends with toy first; ${duplicates[1]} with Bash first."
  local unlinked_count="  Observer check: ${duplicates[2]} duplicate sends after both tried recovery."
  local observer_note="Each outbox kept its ${before[0]} original record. A count alone can't link a record"
  local parity_note='to this step. Toy and Bash used the same files and permissions.'
  printf '%s\n' '<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Outbox handoff: run evidence</title>
<style>
  :root { color-scheme: light dark; }
  body { max-width: 42rem; margin: 2rem auto; padding: 0 1rem;
         font: 1rem/1.5 system-ui, sans-serif; }
  h1 { font-size: 1.65rem; line-height: 1.2; }
  h2 { font-size: 1.1rem; margin: 1.5rem 0 0; }
  p { margin: .4rem 0; }
  summary { cursor: pointer; padding: .35rem 0; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: .25rem 0 1rem; }
  code { overflow-wrap: anywhere; }
</style>
<main>'
  printf '<h1>%s</h1>\n<p>%s</p>\n' "$question" "$boundary"
  html_finding "$matched_action" "$matched_count"
  html_case toy-first 'Matched receipt, toy first'
  html_case bash-first 'Matched receipt, Bash first'
  html_finding "$unlinked_action" "$unlinked_count"
  html_case unknown 'Unlinked receipt, both try recovery'
  printf '<h2>Reading the counts</h2>\n<p>%s %s</p>\n' "$observer_note" "$parity_note"
  printf '<p>Disposable evidence: <code>%s</code></p>\n</main>\n</html>\n' "$root"
}

html_finding() {
  printf '<h2>%s</h2>\n<p>%s</p>\n<p>%s</p>\n' "${1%%:*}" "${1#*: }" "${2#  }"
}

html_case() {
  printf '<details name="case"><summary>%s</summary>\n<pre>' "$2"
  html_escape < "$root/$1.log"
  printf '</pre></details>\n'
}

demo() {
  local format=$1 source root i
  local -a lanes=(toy-first bash-first unknown)
  local -a before after initial_step final_step receipt duplicates order intent_record outbox_record
  source=$(cd -P -- "$(dirname -- "$0")" && pwd)
  root=$(mktemp -d /tmp/fabsh-handoff-toy.XXXXXXXX)
  for i in "${!lanes[@]}"; do
    run_case "${lanes[i]}" "$root/case-${lanes[i]}"
  done
  case "$format" in
    --agent|--json) json_report "$format" ;;
    --html) html_report > "$root/index.html"; printf '%s\n' "$root/index.html" ;;
    *)
      summary
      if [[ $format == --verbose || $format == --details ]]; then
        printf '\nDisposable evidence: %s\n' "$root"
        for i in "${!lanes[@]}"; do
          printf '\n== %s ==\n' "${lanes[i]}"
          cat "$root/${lanes[i]}.log"
        done
      else
        printf '\n%s\n' 'More: --details or --agent'
      fi
      ;;
  esac
}

case "${1:-demo}" in
  demo)
    [[ $# -le 2 ]]
    case "${2:---human}" in
      --human|summary|--agent|--verbose|--details|--json|--html) demo "${2:---human}" ;;
      *) printf 'Use: toy.sh demo [--human | --agent | --details | --verbose | --json | --html]\n' >&2; exit 64 ;;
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
