# Throwaway fabsh handoff toy

If the first process exits after an external write, what can a fresh process inspect and safely do next? In this toy it can record completion from a matching recipient receipt. Without one, it leaves the step pending and will not retry without more evidence. This is not fabsh.

From the study checkout, run:

```sh
/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo
```

No setup, services, or agents. The default shows what the next process can learn and do, then the observer's duplicate counts. Add `--details` (or `--verbose`) to `demo` for the full subprocess transcript and checked exit codes, or `--json` for versioned evidence facts from the same checks. Each demo invocation runs fresh cases.

For a browser view on this Mac, open a report built from a fresh run:

```sh
open "$(/bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo --html)"
```

The page is a local file, not a server. Open a case to read its actual transcript. With a keyboard, use Tab to select a case and Space to open it.

The demo prints the path to a new private, disposable `/tmp/fabsh-handoff-toy.*` folder. It leaves the files there so you can look at them and delete that folder afterward. To inspect again, pass the printed folder's `case-unknown`, `case-toy-first`, or `case-bash-first` directory to `toy.sh inspect` instead of running `demo`.

## What happened on this Mac

In each isolated case, process A writes the intent `toy-001 send item=sample` and a `pending` step, appends one real line to the local recipient's `outbox`, and exits with status 75 before recording completion. No signals. Each `inspect` and recovery is a new process with a clean environment. It gets the scratch case path, not A's history. The two receipt cases start with identical contents and permissions; they reverse who recovers first. Ordinary Bash uses `cat`, `cmp`, and `printf` on the same files as the toy.

Excerpts from the run, in order:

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

PASS: every outbox still holds exactly one original record.
```

The demo checks the initial and final step statuses, counts, and exact original outbox bytes in each case. `--json` separates each case’s receipt and step statuses from its `observer` counts. The full transcript for each case is also left in the scratch root as a `.log` file. It also passed with macOS `sandbox-exec` denying network access and filesystem writes outside the toy scratch prefix:

```sh
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*) (deny file-write*) (allow file-write* (regex #"^/(private/)?tmp/fabsh-handoff-toy[.][A-Za-z0-9]+(/|$)"))' /bin/bash .kalfa/research/fabsh-handoff-toy/toy.sh demo
```

## What this shows, and what it does not

The keyed recipient record is the receipt in the `correlated` cases: its bytes tie this run and step to the exact intended item. There is no second receipt write to lose. Everyone can read the outbox in the `unrelated` case too, but a payload alone is not evidence that the recipient committed it for this run and step. The count is for the observer, not proof of receipt. `pending` only means local completion was not recorded.

**No recovery path appends.** That is what prevents duplicates here, not the intent, the stable ID, or recipient-side duplicate suppression (there is none). The receipt lets both implementations change `pending` to `reconciled` without another send. The toy verbs put the relevant state and refusal in one place; they do not give the next process access to any facts Bash lacks.

This was one controlled exit point, one write per case, and sequential processes on a local filesystem. It does not show behavior after power loss or concurrent recovery, exactly-once execution of arbitrary effects, or whether the toy makes a fresh agent more likely to discover the safe next action. A later blind comparison would give separate fresh agents either interface, with the same files, permissions, receipt contract, and task, then measure whether they identify the outcome and avoid a second append. No such agents were run here.
