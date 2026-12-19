# Give Tracker an existing actor or a step to start

The [same script](tracker.fab) checks against three providers in six configurations. This experiment
tests a proposed meaning for `$provider as issues`. Main has no implementation of this syntax.

## Existing actor

```fab
from /packs/fabrika use github_issues, tracker

summon github_issues --repo kamp-us/tea-fabrika as board
summon tracker --provider @board as tracker
```

The root owns `@board`. Inside the script, `issues` names the same actor for the arrows in that flow.
Ending Tracker removes its connection. The other flow using the provider can continue.

## Step to start

```fab
from /packs/fabrika use github_issues, tracker

summon tracker --provider "github_issues --repo kamp-us/tea-fabrika" as tracker
```

Tracker starts its own provider step. Ending Tracker ends that child. The example builds on
[the quoted step proposed for a schedule](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642).
Neither form creates one actor per update.

| Fixture          | Starts a child                    | Uses the named project process |
| ---------------- | --------------------------------- | ------------------------------ |
| GitHub           | [Quoted](start-github-quoted.fab) | [Running](start-github.fab)    |
| Imaginary Linear | [Quoted](start-linear-quoted.fab) | [Running](start-linear.fab)    |
| Ledger           | [Quoted](start-ledger-quoted.fab) | [Running](start-ledger.fab)    |

The GitHub listener used by landing for pushes and CI is a different role. Its name alone gives no
evidence it can update an issue.

## Run the experiment

From the repository root, with Node.js 26 and the workspace dependencies installed, run

```sh
cd kalfa/program/prototype/flow-run/calls/ordinary/binding
node --test binding.test.mjs connections.test.mjs ledger-issues.test.ts
pnpm exec tsc --ignoreConfig --strict --noEmit --module nodenext --target esnext --allowImportingTsExtensions --types node --skipLibCheck evidence.ts ledger-issues.ts ledger-issues.test.ts
```

[The proposed check](bind.mjs) uses the prototype's parser, resolver and data checker. It also checks
that the adapter really takes the update and can stay running. Otherwise an empty `apply` could discard
the entire update or a terminal event could end the provider after the first success. A clock, a
one-shot process and an incompatible failure event all fail the check. Both startup forms use the same
four arrows. The only difference in the plan for that role is to start a checked step or attach to a
specific live process id.

## Check the behavior as well as the types

The [two adapters](adapters.mjs) store different data. One has a list of assignees, issue state and
comments. The other uses one assignee id, workflow ids and threads with replies. The [sample runner](simulation.mjs)
sends data through the checked arrows. [The tests](binding.test.mjs) compare the runs at each checkpoint.

| Event                                          | What each run must establish                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Assign Ada to ticket 7                         | Ada is responsible. Ticket 8 stays unchanged.                                                       |
| Offer q57 during an outage                     | Keep the failed attempt. The question has yet to appear.                                            |
| Post q57 and lose the reply                    | Recover, retry the same update and find one copy of the question.                                   |
| Noor replies                                   | Both provider formats yield the same ticket, question, member and notes.                            |
| Close, reopen, deliver the earlier close again | Leave the ticket open.                                                                              |
| Settle q57 in fabsh first, then ask q58        | Ignore the old answer and a person outside the allowed set. Only the eligible answer to q58 counts. |

An adapter that reports a successful reopen but leaves the issue closed passes the shape check and fails
the behavior check. [The evidence code](evidence.ts) checks incoming values with Effect Schema. It exposes
an observation record only on the `observed` case. A mismatched or missing observation leaves work pending.
An observation establishes the state at read time. It cannot identify which write caused that state.

## Run a Ledger provider on Program

[The provider](ledger-issues.ts) is a regular `Program.make`. It takes an `apply` message, checks the
saved change through a tool, then updates a ticket view with `State.make`. There is no second editable
ticket history. The program imports no database driver. [Its host](ledger-issues.test.ts) gives it
`JournalLedger.layer()` backed by SQLite, closes the database and opens it again.

```fab
from /packs/fabrika use ledger_issues, tracker

summon ledger_issues as board
summon tracker --provider @board as tracker
```

The [quoted form](start-ledger-quoted.fab) starts the same program. All six start files give
[tracker.fab](tracker.fab) the same four connections. The provider also accepts a local reply
containing the ticket, question and notes. A stamped member comes from `Program.Step`. A name in
the message cannot supply it. Only a candidate goes to the flow, which still has to check it.

- Assign Ada, display q57, lose the answer to the write, restart and show q57 again. One question remains.
  A made-up change, an altered prompt and a skipped change fail. Starting again with no unfinished step
  generates no new update.
- Close, reopen and retry the old close. The view stays open. Close again under a new id and retry
  the first close. Even though both say closed, the older change is still superseded.
- Interrupt the read inside a tool. The unfinished step runs again under the same tool key. Hand the
  program the same delivery twice directly, bypassing its inbox, and two steps invoke the tool with the
  same key. A different delivery id gives it a new key. All three ways leave one assignment.
  [The inbox](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/docs/how-to/feed-a-process-from-its-inbox.md)
  is where repeated sends can be recognized before they become two steps.

The data returned by the read tool and the member stamps are fixtures. Each ticket has a gapless
sequence of display changes in the test. Missing changes must arrive before later ones can apply.
[Program as shipped](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/README.md)
shows a value after a step via `Program.outputs`. Its candidate, success and failure values pass
the shared event decoder. The flow checker uses separate declarations. No production event bridge,
full ticket store or real permission check runs. The [two callers](../settle/README.md) separately
check that merging a change and recording a ticket close need different evidence.

## Shared actors

[Flow events](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) can have multiple listeners. In this
trial, opening a connection starts at the current saved position. Resuming uses the same id and the last
handled occurrence, following [the follow decision](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425).
A later actor under the same name inherits no work. Two simulated listeners on the same provider and
the same ticket hear both results. Only an exact pending update can settle in each log. This matching
rule belongs to the ticket example. It does not turn public events into replies to individual inputs.

[The joined graph test](connections.test.mjs) uses different local names for the same two processes.
One flow adds `@issues: synced -> @audit.record`. A second adds `@copy: retry -> @remote.apply`.
Each line passes alone. When `copy` is `audit` and `remote` is `issues`, the combined graph has an
uncapped loop. A different provider leaves an open chain. For all 512 simple directed graphs on three
actors, including self-loops, the check by process id agrees with a separate test of all six possible
orders. There are 25 acyclic graphs and 487 with a cycle. This extends the earlier
[room edit test](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863017738) to names bound by different flows.

## What is still open

The [verification rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863748095) is the goal. This is bounded evidence. The start reader handles only
the forms above. In the GitHub and Linear trials the runner, native data, membership, authorization,
saved event stream and recovery are fixtures. A JSON round trip represents a restart. The simulations assume a stable update id and a
provider journal saved together with a write. The [partial write trial](../provider.md) explores weaker
assumptions. A real provider can be unavailable, stale or wrong on both write and read.

The joined graph test covers simple uncapped connections. It leaves simultaneous edits, dynamic changes
to running contracts, caps and recovery to the full checker and runtime. [The Mac mini rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863776275)
with two laptops, live provider access, real keys and paid turns were outside this run.
