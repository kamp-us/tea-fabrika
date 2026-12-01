# Throwaway fabsh handoff toy

If the first process exits after an external write, what can a fresh process inspect and safely do next? In this toy it can record completion from a matching recipient receipt. Without one, it leaves the step pending and will not retry without more evidence. This is not fabsh.

From the study checkout, run:

```sh
/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo
```

No setup, services, or agents. The terminal follows the interrupted send through two receipt cases, then shows the measured duplicate count across all three runs. The evidence and next move are indented under each case. Color distinguishes the receipt cases on a TTY; the labels work without color. Set `NO_COLOR=1` for plain output. Each demo invocation runs fresh cases.

`demo --human` is the explicit form of the default. Add `--details` (or `--verbose`) for the subprocess transcript, checked exit codes, and the path to the private, disposable `/tmp/fabsh-handoff-toy.*` folder. Pass the folder's `case-unknown`, `case-toy-first`, or `case-bash-first` directory to `toy.sh inspect` to inspect an existing case. Delete the scratch folder when done. The older `--html` export is still available.

## Consume the evidence with `--agent`

```sh
/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo --human
/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo --agent
```

`--agent` writes one JSON document (`schema_version: 1`), with no color even on a terminal. The case `id` is a stable fixture name. `run_id` comes from the persisted intent, and is reused across the three isolated cases. `scratch` distinguishes separate demo invocations. `step_before` and `evidence` describe what recovery can read: the intent, the recipient record, and whether the record matches the intent or lacks a run ID. `step_after` is the observed local result. An `unlinked` receipt means the send outcome is unknown, not that the send failed. The separate `observer` object is the demo's outbox audit, not proof that any line belongs to this send. `--json` retains the earlier version 1 shape without `run_id` and `evidence`.

For example, with `jq` installed, find cases still pending without a matching receipt, and read why. This selector doesn't use observer counts:

```sh
/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo --agent |
  jq -ce 'select(.schema_version == 1) | .cases[] |
    select(.step_after == "pending" and .receipt == "unlinked") |
    {run_id, case_id: .id, why: .evidence.reason}'
```

```json
{"run_id":"toy-001","case_id":"unknown","why":"outbox_has_no_run_id"}
```

This is a selector for the completed demo report, not the input to a future blind comparison. Keep the report and selector out of that comparison's inputs.

## What happened on this Mac

In each isolated case, process A writes the intent `toy-001 send item=sample` and a `pending` step, appends one real line to the local recipient's `outbox`, and exits with status 75 before recording completion. No signals. Each `inspect` and recovery is a new process with a clean environment. It gets the scratch case path, not A's history. The two receipt cases start with identical contents and permissions; they reverse who recovers first. Ordinary Bash uses `cat`, `cmp`, and `printf` on the same files as the toy.

Excerpts from the recovery transcripts:

```text
== unknown ==
A: appended "item=sample", exiting 75 before recording completion
toy: intent="toy-001 send item=sample" step=pending receipt=unlinked outbox-count=1
toy: outcome unknown; no replay
bash: outcome unknown; no replay
toy: outcome unknown; no replay
toy: intent="toy-001 send item=sample" step=pending receipt=unlinked outbox-count=1

== toy-first ==
A: appended "toy-001 send item=sample", exiting 75 before recording completion
toy: intent="toy-001 send item=sample" step=pending receipt=matched outbox-count=1
toy: reconciled from receipt; no append
bash: already reconciled; no append
toy: already reconciled; no append
toy: intent="toy-001 send item=sample" step=reconciled receipt=matched outbox-count=1

== bash-first ==
A: appended "toy-001 send item=sample", exiting 75 before recording completion
toy: intent="toy-001 send item=sample" step=pending receipt=matched outbox-count=1
bash: reconciled from receipt; no append
toy: already reconciled; no append
bash: already reconciled; no append
toy: intent="toy-001 send item=sample" step=reconciled receipt=matched outbox-count=1
```

The demo checks the initial and final step statuses, counts, and exact original outbox bytes in each case. `--json` separates each case’s receipt and step statuses from its `observer` counts. The full transcript for each case is also left in the scratch root as a `.log` file. It also passed with macOS `sandbox-exec` denying network access and filesystem writes outside the toy scratch prefix:

```sh
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*) (deny file-write*) (allow file-write* (regex #"^/(private/)?tmp/fabsh-handoff-toy[.][A-Za-z0-9]+(/|$)"))' /bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo
```

## What this shows, and what it does not

The keyed recipient record is the receipt in the `correlated` cases: its bytes tie this run and step to the exact intended item. There is no second receipt write to lose. Everyone can read the outbox in the `unrelated` case too, but a payload alone is not evidence that the recipient committed it for this run and step. The count is for the observer, not proof of receipt. `pending` only means local completion was not recorded.

**No recovery path appends.** That is what prevents duplicates here, not the intent, the stable ID, or recipient-side duplicate suppression (there is none). The receipt lets both implementations change `pending` to `reconciled` without another send. The toy verbs put the relevant state and refusal in one place; they do not give the next process access to any facts Bash lacks.

This was one controlled exit point, one write per case, and sequential processes on a local filesystem. It does not show behavior after power loss or concurrent recovery, exactly-once execution of arbitrary effects, or whether the toy makes a fresh agent more likely to discover the safe next action. A later blind comparison would give separate fresh agents either interface, with the same files, permissions, receipt contract, and task, then measure whether they identify the outcome and avoid a second append. No such agents were run here.
