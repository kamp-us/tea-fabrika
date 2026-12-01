#!/bin/bash
# Ordinary Bash recovery. Read the same files directly, with no toy verbs.
set -eu
[[ $# == 1 ]]
cd -P -- "$1"
case "$PWD" in
  /tmp/fabsh-handoff-toy.????????/case-*|/private/tmp/fabsh-handoff-toy.????????/case-*) ;;
  *) printf 'Not a toy scratch case: %s\n' "$PWD" >&2; exit 64 ;;
esac

printf 'bash reads intent, receipt-mode, step, outbox (in order):\n'
cat intent receipt-mode step outbox
if [[ $(cat receipt-mode) != correlated ]] || ! cmp -s outbox intent; then
  printf 'bash: outcome unknown; no replay\n'
  exit 2
fi
case "$(cat step)" in
  pending) printf '%s\n' reconciled > step; printf 'bash: reconciled from receipt; no append\n' ;;
  reconciled) printf 'bash: already reconciled; no append\n' ;;
  *) printf 'bash: unrecognized step status; no replay\n' >&2; exit 2 ;;
esac
