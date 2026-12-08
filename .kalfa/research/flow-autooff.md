---
summary: Should a saved flow that ends `stalled` or `stopped` over and over be switched off by the platform, who is told, how the off state is shown so it hides nothing, and whether the limit is the author's or the platform's, read from Erlang/OTP and Akka supervisors, systemd start limits, Kubernetes restarts and CronJobs, GitHub Actions and Dependabot, Zapier, Make, Power Automate, Airflow, Temporal and the circuit breaker pattern.
---

# Should a flow that keeps failing or stalling switch itself off?

Question (index C38, decision 48, [flow-enduser.md](flow-enduser.md) lesson 6 and decision 3): a saved flow is started
again and again, by a schedule or a trigger. If its runs keep ending `stalled` or `stopped`, should the platform turn
it off? Who is told? How is "off" shown so it does not hide a flow that matters? Is the limit the author's or the
platform's? Every spelling below is a placeholder. Read on 2026-12-08. No model was run, so the cost of this file is
$0.00.

## The answer

**Yes, switch it off, but only on a narrow, closed rule, and make "off" the loudest thing in the list.** Of the
systems I read, Zapier, Make, Power Automate, systemd, OTP and Akka stop repeated failure on their own, Airflow and
Temporal can if told to, and Kubernetes never does for a CronJob. Where the off state is quiet, people work around it:
GitHub's inactivity rule has user-written "keep alive" scripts. Where it is loud and has a reason (Power Automate,
Dependabot), I did not look for workarounds.

1. **Count only bad ends, as a streak of run ends from the durable record.** A bad end is a run that ended `stalled`,
   or `stopped` because no route took a reserved answer (`limit`, `over`, `timeout`, `down`, `error`). A `-> stopped`
   the author wrote is a chosen end and does not count. A `done` resets the streak. Zapier does not count "Safely
   halted" or handled errors, and Make does not count warnings (lesson 1).
2. **The platform sets a default; the author may only tighten it.** Platform default (placeholder: 3 bad ends in a
   row), a smaller number free, a larger number or `never` only with a person's grant. The limit lives on the
   schedule, not in the line grammar, so page 1 stays the same size (lesson 4).
3. **"Off" is its own state with a reason, a time and the runs that caused it.** It is never the same switch a person
   flips. It sorts first in `fabsh ls`, it is printed at the top of every later run of that flow, and it never drops
   a start: held starts are listed (lessons 2, 7).
4. **Tell the owner at the next-to-last bad end and again at off, through the same door a person's question uses.**
   Zapier names a 24 or 72 hour warning for Team and Enterprise plans. Make mails by default. Power Automate warns 30 days before
   one of its off rules. GitHub's notice is not documented (lesson 5).
5. **Off stops the platform's starts, never a person's.** Temporal, Airflow and Kubernetes all keep a manual start
   working. The person turns it on again, and for the first run after that one bad end puts it back off (lessons 6,
   12).

**What it costs.** About 520 new lines and 20 agent hours, in six places, if `Program.schedule` exists (it is
designed, not built: [glossary, Schedule](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md)).
If it does not yet, add that work first. Sized by analogy with the end-line and `why` work in
[flow-enduser.md](flow-enduser.md) P5 (240 lines, 7 hours) and the notice door in [flow-hitl.md](flow-hitl.md). Not
measured.

| Part | Lines | Agent hours | Place |
| --- | --- | --- | --- |
| Bad-end test: one pure function over a run's end record, with its closed list | 40 | 1 | spec, run record |
| Streak fold over the ends of one saved flow; `off` and `on` entries on the schedule's own stream | 120 | 5 | the schedule wrapper, Ledger |
| Display: `ls` order, reason line, note on every later start, end-line count | 70 | 2 | fabsh printer |
| Notice to the owner at N-1 and at off, keyed so a restart tells nobody twice | 70 | 3 | person door |
| Held starts and the `on` choice (replay the latest per key, replay all, skip) | 90 | 4 | schedule wrapper |
| Tests: a replay of recorded run histories, reset, restart, two writers | 120 | 4 | test files |
| Sheet paragraph, glossary words, the checker hint | 30 | 1 | docs |

**How sure.** About 65% that "yes, on a narrow rule, loudly" is the right call. About 85% that the off state must be
separate from a person's pause and carry a reason. About 55% on "tighten freely, widen by grant". About 40% on the
number 3 and on counting a streak instead of a ratio; the only way to settle those is to replay real run histories
(proposal P9). About 60% on the line counts.

## Lessons, ranked

Ranked by how much each one changes the design. Each is tagged steal, avoid or open.

### 1. steal: count only the ends that mean "broken", from a closed list

Every system that turns work off on failure also names ends that do not count. Zapier: "Safely halted" runs and
"Handled error" runs "will not turn off" the Zap
([How to troubleshoot errors in Zaps](https://help.zapier.com/hc/en-us/articles/8496037690637)). Make: a warning does
not count, and some errors turn the scenario off at once without waiting for the count
([Overview of error handling](https://help.make.com/Overview-of-error-handling)). systemd: a start whose conditions
failed "do[es] not count towards the rate limit"
([systemd.unit, StartLimitIntervalSec](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)).
Circuit breakers say the same: "Not all errors should trip the circuit, some should reflect normal failures"
([Circuit Breaker, bliki](https://martinfowler.com/bliki/CircuitBreaker.html)). Our closed list already exists:
[flow-provenance.md](flow-provenance.md) lesson 10 calls a run an error end only when it is `stalled` or `stopped` by
an unrouted reserved answer. A route the author wrote (`limit -> stopped`) is a chosen end. A handled recovery is
`done (handled: ...)` and does not count. Without this rule a healthy fix loop that hits its cap on purpose would
switch its own flow off.

### 2. steal: off is a state of its own, with a reason, a time and evidence

Power Automate shows a suspended flow as "suspended", not as "off", and gives it a reason from a short closed list
(`AlwaysFailingDetected`, `AllActionsFailingDetected`, `NeverTriggeringDetected`, `ApiCallOverageDetected`, and two
billing reasons) and a time
([Limits and configuration, flow suspension](https://learn.microsoft.com/en-us/power-automate/limits-and-config)).
Dependabot, when it pauses itself, puts a banner on "all open Dependabot pull requests", on the repository's Settings
page and on the alerts list, and unpauses when a person acts
([update pull requests no longer generated](https://docs.github.com/en/code-security/reference/supply-chain-security/troubleshoot-dependabot/dependabot-updates-stopped)).
Avoid Airflow's version. Its scheduler pauses a DAG after N failed runs by setting the same `is_paused` flag a person
sets; the only trace is one log row whose owner is "scheduler"
([DagRun source, 3.0.2](https://airflow.apache.org/docs/apache-airflow/3.0.2/_modules/airflow/models/dagrun.html)).
Seen from the list, an auto-paused DAG and a DAG someone paused last year look the same. That is how a flow that
matters stays off unseen.

### 3. steal: the streak is a fold over durable ends, never a counter in memory

systemd flushes a unit's rate-limit counters when the unit is unloaded: "configuring start rate limiting for a unit
that is not referenced continuously has no effect"
([systemd.unit](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)). OTP calls its limit a "built-in mechanism" of the supervisor, so it lives and dies with that process
([Supervisor Behaviour](https://www.erlang.org/doc/system/sup_princ.html)); kubelet's backoff timer resets after
10 minutes of healthy running
([Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)). A saved flow may run once a day
or once a week, and the host may sleep between runs. A counter that dies with the process would never reach 3. Our
rule: the streak is a fold over the run ends on the Ledger, one end per run, so a restart or a replay counts a run once
(index lessons 7, 8, 10; [flow-provenance.md](flow-provenance.md) one record per run). Order by the Ledger, not a clock
(C67).

### 4. steal: a platform default, with the author able to tighten it; widening needs a person

Where there is a limit, it has a default and the author can move it. OTP: intensity 1 and period 5 seconds unless set
([Supervisor Behaviour](https://www.erlang.org/doc/system/sup_princ.html)). systemd: 5 starts in 10 seconds, and "0"
turns it off ([systemd-system.conf](https://www.freedesktop.org/software/systemd/man/latest/systemd-system.conf.html)).
Make: 3 in a row, changeable per scenario. Zapier: on, with an override "Keep running if errors occur"
([Zap is not running](https://help.zapier.com/hc/en-us/articles/8496216132621-Zap-is-not-running)). Power Automate: 14
days, fixed. The engines default to none: Airflow's default is 0, "meaning that the dags are never paused", and the
feature is "experimental"
([configuration reference](https://airflow.apache.org/docs/apache-airflow/stable/configurations-ref.html)); a Temporal
Schedule pauses on failure only when its policy says so ([Schedule](https://docs.temporal.io/schedule)). Tools for
non-programmers default on; engines for programmers default off. Our readers are both, and the index says "no limit by
default; a missing bound is refused" for caps inside a run. Resolution: the limit is on the schedule (host policy), not
in flow data, so an agent cannot write `never` into a flow it hands over. A smaller number narrows what a failing flow
may spend and is free. A larger number or `never` widens it, so it takes a person's grant (index lesson 16: authority
and spendable things only narrow; [flow-hostgrant.md](flow-hostgrant.md), [flow-caprouting.md](flow-caprouting.md)).

### 5. steal: tell the owner before, and again at off

Who is told, by system. Zapier: the account owner, by email, with a grace period of 24 hours (Team) or 72 hours
(Enterprise) before the Zap is turned off; the page names no grace period for other plans
([Zap is not running](https://help.zapier.com/hc/en-us/articles/8496216132621-Zap-is-not-running)). Make: an email at
once and a digest after 5 minutes for errors, and by default an email "when Make automatically disables your
scenario", changeable per organization
([Manage your email preferences](https://help.make.com/manage-your-email-preferences.md)). Power Automate: "Be sure to
monitor email", and the 90 day no-trigger rule warns owners and co-owners 30 days ahead
([Limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config)). The circuit breaker article: "Usually
you'll also want some kind of monitor alert if the circuit breaker trips", and "any change in breaker state should be
logged" ([bliki](https://martinfowler.com/bliki/CircuitBreaker.html)). GitHub's page for the 60 day rule says nothing
about who is told; people report an email and a banner in forum posts, and others report no warning (see GitHub in the source notes). Our
door: a person is a program with a reply door ([flow-hitl.md](flow-hitl.md)). The notice is one typed message to the
owner, keyed (`off` plus the flow and the last bad run) so a restart resends the same key and nobody is told twice.
Send it at N-1 ("one more bad end turns this off") and at off. Cap repeats like a reminder (hitl P4, 3).

### 6. steal: off stops the platform's starts, never a person's

Temporal: a paused Schedule has "no effect", yet "you can still force manual actions by using the `temporal schedule
trigger` command", and the pause-on-failure policy applies only to a run "started by a Schedule"
([Schedule](https://docs.temporal.io/schedule)). Airflow: paused DAGs "do not schedule task instances, although you
can trigger manual runs"
([Dags](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dags.html)). Kubernetes: suspend "does not
affect Jobs that the CronJob has already started"
([CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)). The counter-example is systemd:
manual starts count against the limit, so a person debugging can lock themself out and needs `reset-failed`
([systemd.unit](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)). Rule: a run started by a
person neither counts nor resets the streak, and a person's start always works on an off flow, with the first line
saying so.

### 7. steal: off holds starts, it does not drop them

Zapier holds work for a flow that cannot run, keeps the trigger data, and lets a person replay it
([troubleshoot errors](https://help.zapier.com/hc/en-us/articles/8496037690637)). Temporal can "Backfill" the actions
a paused Schedule skipped ([Schedule](https://docs.temporal.io/schedule)). Kubernetes starts only "the most recent
missed schedule" after unsuspend ([CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)).
GitHub's 60 day rule simply stops runs. Our index says a failure is never a silent drop (lesson 12), and the delivery
design already has a cursor per reader ([flow-delivery.md](flow-delivery.md)), so a held start is a position in the
stream, not a lost message. `on` must say what to do with them: replaying a three-day-old push is wasteful, since a
late answer is dropped ([flow-gates.md](flow-gates.md)). Open: the default (P6).

### 8. steal: retry, step restart and breaker are three layers; state the product

The Azure pattern page: retry "enables an application to retry an operation with the expectation that it eventually
succeeds", a breaker "prevents an application from performing an operation that's likely to fail", and retry logic
should "stop retry attempts if the circuit breaker indicates that a fault isn't transient"
([Circuit Breaker pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker)). OTP warns
about stacking: the total "will be the product of the intensity values of all the supervisors above", so two levels of
10 give 100 ([Supervisor Behaviour](https://www.erlang.org/doc/system/sup_princ.html)). We have three levels already:
the step's restart policy ([glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md):
"when it runs out, the process stops and waits for a person"), the run's caps ([flow-agents.md](flow-agents.md) P2),
and now the flow's streak. The end line should print the worst case, "3 bad ends x 2 restarts per step". Do not add a
fourth layer.

### 9. avoid: counting a person's slowness as the flow's failure

Zapier's "On hold" and "Safely halted" are not errors ([troubleshoot errors](https://help.zapier.com/hc/en-us/articles/8496037690637)).
OTP's `transient` child "is restarted only if it terminates abnormally", so a normal end is not a failure
([supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html)). A flow that waits on a person ends in
`timeout` when the person does not answer ([flow-hitl.md](flow-hitl.md)). Three timeouts in a row because the
reviewer is on leave would switch off a healthy flow. Do not count a person's `timeout`. Show it as its own count in
`ls` and let the asked party's own escalation handle it (hitl lesson 6).

### 10. open: a streak or a ratio

Make counts consecutive errors (3). Zapier counts a ratio: "Errors 95% of the time it runs" and "Has run more than 20
times in the past 7 days", so it needs a minimum sample
([Zap is not running](https://help.zapier.com/hc/en-us/articles/8496216132621-Zap-is-not-running)). resilience4j's
breaker is a rate over a sliding window with `minimumNumberOfCalls`
([CircuitBreaker](https://resilience4j.readme.io/docs/circuitbreaker)). OTP and systemd use a count inside a window.
A streak is the one a person can say in one sentence ("three bad ends in a row"), which the 15 minute bar wants. It
misses a flow that alternates: ticket 7 bad, ticket 8 done, ticket 7 bad. A ratio catches that and needs a sample
size we do not have. Start with the streak. Replay real histories before choosing (P9). Unmeasured.

### 11. avoid: mixing "failing" with "nobody looks"

GitHub turns scheduled workflows off after 60 days with no repository activity
([Events that trigger workflows, schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)),
Dependabot after 90 days of untouched pull requests, Power Automate after 90 days with no trigger. These guard
against waste, not failure. They have a side effect: people write "keep alive" scripts that re-enable the workflow so
the timer never runs out ([gh-workflow-immortality](https://github.com/PhrozenByte/gh-workflow-immortality), written by
a user, not by GitHub). A timer on a stand-in for attention teaches people to fake the attention. Keep our off reason
about failure only. If we ever want an idle rule, give it its own reason and make the stand-in real (Dependabot resumes
only when a person acts on a pull request).

### 12. open: does anything probe by itself after off

The circuit breaker has a half-open state: after a wait, "a limited number of requests" pass, and "if any request
fails, the circuit breaker ... reverts to the Open state" at once
([Circuit Breaker pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker)). systemd
lets a timer or socket start the unit again once the interval has passed. Zapier, Make, Power Automate and Airflow
wait for a person, as far as the pages I read say. A breaker guards a remote call that recovers on its own, so a probe is cheap. A saved flow that stalls is
usually a bug in the line or a step, which waiting does not fix ([flow-cutstep.md](flow-cutstep.md) lesson 11: a drift
failed the same way in 3 of 3 lives), and each probe can spend dollars. Take only the half-open rule that costs
nothing: after a person turns the flow on, one bad end puts it back off (probation of 1). No automatic probe in v1.

## What each source area says

The lessons hold the main facts. This part adds only what they leave out.

- **Erlang/OTP and Akka.** Intensity and period: "If more than MaxR number of restarts occur in the last MaxT seconds,
  the supervisor terminates all the child processes and then itself", and the next supervisor up restarts it or ends
  too. Defaults 1 and 5. The point is "to prevent a situation where a process repeatedly dies for the same reason, only
  to be restarted again". The tuning advice is worth copying: a burst limit and a sustained rate are two questions; 5
  in 30 seconds is one restart per 6 seconds for ever, which "gives you a chance to observe the failures"; 5 in an
  hour gives up on one stray crash almost an hour later, so "regard those crashes as separate incidents"
  ([Supervisor Behaviour](https://www.erlang.org/doc/system/sup_princ.html)). A `temporary` child is never restarted
  and a `transient` one only after an abnormal end
  ([supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html)). Akka Typed has the same shape,
  `restart.withLimit(maxNrOfRetries = 10, withinTimeRange = 10.seconds)`, and a watching parent gets a `ChildFailed`
  signal "which will contain the cause"
  ([Fault Tolerance](https://doc.akka.io/libraries/akka-core/current/typed/fault-tolerance.html)). The chain ends at a
  parent that hears a reason. In kalfa it ends at a person, so the reason must be readable by one.
  [flow-programlife.md](flow-programlife.md) read these pages for `down`; the new use is one level up.
- **systemd.** A unit that hits its start limit is not restarted by `Restart=`, "however, they may still be restarted
  manually or from a timer or socket at a later point, after the interval has passed". `StartLimitAction=` adds an
  optional step, none by default. `OnFailure=` starts other units when one enters "failed", which is how a service
  tells somebody ([systemd.unit](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)). A failed
  unit stays "failed", with its exit status, until restarted or `reset-failed`
  ([systemctl](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)), and `systemctl --failed` lists
  them: the off state sits in a list people already check.
- **Kubernetes.** It never turns a repeating thing off. A crashing container restarts with a delay of 10, 20, 40
  seconds up to 5 minutes and shows as `CrashLoopBackOff` with a restart count
  ([Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)). A Job has a cap per run,
  `backoffLimit`, default 6; past it "there is no automatic Job restart" and the failure "requires manual
  intervention" ([Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/)). A CronJob keeps creating Jobs
  whatever happened to the last ones, keeps `failedJobsHistoryLimit` (default 1) failed Jobs, and has a manual
  `suspend` ([CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)). I found no automatic
  suspend on repeated failure, and no reason given. Our run caps are the Job's `backoffLimit`; this file is about the
  CronJob level that Kubernetes leaves to a person.
- **GitHub.** Scheduled workflows are "automatically disabled when no repository activity has occurred in 60 days",
  public repositories only
  ([Disabling and enabling a workflow](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow)).
  The page does not say who is told. A forum post quotes a warning email and an Actions-tab banner
  ([discussion](https://github.com/orgs/community/discussions/184653)); I could not confirm either from GitHub's pages.
- **Zapier, Make, Power Automate.** Zapier: "Errors 95% of the time it runs" and "Has run more than 20 times in the
  past 7 days"; the page covers Classic Zaps only, and the page for newer Zaps I did not read. Make: "The default
  number of consecutive errors is 3"; off at once for instant (webhook) triggers and for three error kinds
  (`AccountValidationError`, `OperationsLimitExceededError`, `DataSizeLimitExceededError`)
  ([Overview of error handling](https://help.make.com/Overview-of-error-handling)); connection and timeout errors are
  retried with backoff from 1 minute to 24 hours
  ([Exponential backoff](https://help.make.com/exponential-backoff)). The pages do not say why instant triggers go
  first, or whether the retried errors count. My reading: the three immediate kinds are ones waiting cannot mend, and
  the retried kinds are ones it can. Power Automate: "Flows with errors, 14 days", a time and not a count, the
  platform's own ([Limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config)).
- **Airflow and Temporal.** Airflow 2.9 added `max_consecutive_failed_dag_runs`, "(experimental)", default 0. Its code
  looks at the last N runs by logical date and pauses when all are `FAILED`; I read no reset on a code change. Temporal's
  Schedule has a "Pause-on-failure" policy: a run that ends "with a failure or timeout (but not Cancellation or
  Termination) causes the Schedule to automatically pause", with a caveat for overlapping runs
  ([Schedule](https://docs.temporal.io/schedule)). Temporal is the closest match to ours: a schedule wrapper around a
  workflow, an opt-in policy, a note saying why. The kalfa glossary already puts overlap and missed starts on
  `Program.schedule`; this belongs beside them.
- **The circuit breaker.** It wraps a call, counts recent failures, trips past a threshold and fails fast, and a
  half-open state lets a few calls test recovery
  ([article](https://martinfowler.com/bliki/CircuitBreaker.html),
  [Azure pattern page](https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker)). To steal: a
  time-based counter so stray failures do not trip it, thresholds per kind ("10 for timeouts but 3 for connection
  failures"), a manual force-open and reset, every state change logged. Not to steal: it guards a caller from a slow
  supplier, a latency problem. A flow's runs are not calls waiting on one supplier, so it is a picture of the states,
  not a recipe. Azure says not to use it "as a substitute for handling exceptions in the business logic", which
  matches our rule that a route handles a failure first.

## A trace that tries to break the idea

A saved flow `ship`: `build --ticket $ticket as b | review.check as r1 { changes max 2 -> b.fix } | ci.check as c
{ red max 2 -> b.fix }`, started on each push by the schedule wrapper. No route takes `limit` on `red`. Limit: 3 bad
ends in a row (placeholder). The step restart policy is 2. A row number is also the run's id where a row is a run. The
awkward case: main goes red, so every run's CI fails for a reason that is not the flow's.

| Row | When | What happens | End | Counts | Streak | State |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Mon 09:00 | ticket 5, all green | `done` | no | 0 | on |
| 2 | Mon 11:00 | ci step dies once, restart 1 of 2 mends it; one fix round | `done (handled: restart 1, red 1)` | no | 0 | on, `ls` shows the handled count |
| 3 | Tue 09:00 | main is red; ci says red, fix, red | `stopped: red limit` | yes, no route took `limit` | 1 | on |
| 4 | Tue 10:00 | a person runs the line by hand on a branch; same end | `stopped: red limit`, started by a person | no | 1 | on; neither counted nor reset |
| 5 | Tue 11:00 | ticket 7; same | `stopped: red limit` | yes | 2 | on; notice to the owner: "one more turns `ship` off" |
| 6 | Tue 11:00 | the hub restarts and replays run 5's end | run 5's end is read again | no, same run id | 2 | on; no second notice (same key) |
| 7 | Tue 13:00 | ticket 8; same | `stopped: red limit` | yes | 3 | **off**: reason `bad-ends 3`, evidence runs 3, 5, 7; notice sent |
| 8 | Tue 15:00, Wed 09:00 | two pushes arrive | not started | no | 3 | off; 2 starts held, listed |
| 9 | Wed 10:00 | main fixed; the owner runs `on`, picks "replay the latest per ticket" | run 9 starts, `done` | no | 0 | on, probation 1 |
| 10 | Wed 12:00 | ticket 9; the reviewer step is down for an hour: `stopped: down` | `stopped` | yes | 1 | **off at once** (probation) |

Where it breaks, and what I did about it.

- **Row 3 to 7: the flow is off for a reason that is not its fault.** Main was red. Switching off is still right,
  because every run spends agent money on fix rounds that cannot win. But the notice must name what the three runs had
  in common (the same `ci.check` red, the same unrouted answer), so the owner reads "ci is red" and not "ship is
  broken". Evidence is a list of run ids plus the reason of each end. This is the part I trust least.
- **Row 4.** If a person's run counted, a person debugging would trip the limit (systemd's trap). If it reset the
  streak, a lucky hand run would hide a real streak. It does neither.
- **Row 6.** An in-memory counter would count run 5 twice and switch off at row 6. A fold over one end per run does
  not.
- **Row 10.** Probation of 1 switched the flow off on a one-hour outage right after a person fixed the real problem.
  That is the price. A person can turn it on again in one line. The alternative (no probation) lets three bad runs
  spend money before the next stop. I keep probation, at 55%.
- **A flapping step (not shown).** If the ci step dies and its restart mends it on every run, every run is `done
  (handled: restart 1)`, the streak stays 0 and the flow never trips. [flow-programlife.md](flow-programlife.md) lesson
  11 says the restart policy counts from zero when a step passes, so the same blind spot exists one level down. The
  only guard is to print the handled count in `ls` (P3).
- **Alternating tickets (not shown).** Ticket 7 bad, ticket 8 done, ticket 7 bad never reaches 3. The streak is blind
  here. A ratio would catch it (lesson 10).

## Proposals for our language

Every spelling is a placeholder. Agreement and conflict are named by file.

**P1. A closed list of bad ends.** `stalled`, or `stopped` with a reason in `limit`, `over`, `timeout` (not a person's
ask), `down`, `error`, `drift`. Not bad: `done` with or without a handled count, and any `-> stopped` the author wrote.
Agrees with [flow-provenance.md](flow-provenance.md) lesson 10 and [flow-enduser.md](flow-enduser.md) P5 (the end
line counts what was handled). **Conflicts mildly** with [flow-enduser.md](flow-enduser.md) P5's example `stalled:
waiting on @scout, 2 days`, because [flow-patterns.md](flow-patterns.md) proposal 4 says `stalled` happens only when
no step, timer or person is pending. A flow waiting on a person is not stalled, it will `timeout`. One of the two
files needs fixing, and I follow patterns. About 40 lines.

**P2. A streak on the schedule, not in the line.** `fabsh save ship --off-after 3` (placeholder). The platform default
applies when the option is missing. The option lives on the schedule wrapper (`Program.schedule`, shaped like
`Program.supervise`), never in flow data. A smaller number is free; a larger one or `never` needs a person's grant.
Agrees with [flow-hostgrant.md](flow-hostgrant.md) and [flow-caprouting.md](flow-caprouting.md) (grant at start, only
narrows), and with [flow-agents.md](flow-agents.md) P2 (caps are named answers): this is a fourth cap, across runs.
**Conflicts mildly** with index lesson 16 ("no limit by default; a missing bound is refused"), which is about caps
inside a run. A saved flow with no limit would be the one place a failure repeats with nobody there.

**P3. `ls` and every start show off, handled counts and held starts.** `fabsh ls` sorts off flows first:
`ship  OFF since Tue 11:00  3 bad ends: red limit x3  runs 3 5 7  held 2`. A flow that is on shows
`on  streak 1 of 3  handled: restart 4 in 7 runs`. Every later person's start prints one line: `note: ship is off
(3 bad ends). This run is yours and does not count.` Agrees with [flow-enduser.md](flow-enduser.md) P5 (honest end
line) and [flow-diagplace.md](flow-diagplace.md) (a stored record names a pointer, not a typed column). About 70 lines.

**P4. The off notice is a diagnostic with a `record` place.** `@kalfa/diagnostics` already has code, severity, message,
place, hint. Code `flow/off` (placeholder), severity `warning` at N-1 and `error` at off, place the schedule's stream
plus the run ids, hint the one line to turn it on. Agrees with [flow-diagplace.md](flow-diagplace.md) proposal 9 (a
`record` place kind later) and C62. It is the first thing that needs that kind, so this proposal asks diagplace's
open item to be built.

**P5. The notice goes through the person door, keyed.** To the owner of the grant the flow runs under (open: nothing
I read defines "owner of a saved flow"), then to nobody else unless the schedule names a `--notify`. A resend after a
restart uses the same key. At most 3 notices per off. Agrees with [flow-hitl.md](flow-hitl.md) P4 (bounded reminders)
and P5 (escalation lives in the asked party, not in routes). Cost in the table above.

**P6. Held starts are cursor positions; `on` names what to do.** `fabsh on ship --replay latest` (placeholder), or
`all`, or `skip`. Default `latest` per key, as Kubernetes starts only the latest missed schedule. Agrees with
[flow-delivery.md](flow-delivery.md) (cursor, nothing lost) and [flow-gates.md](flow-gates.md) (a late answer is
dropped, so replaying old pushes wastes money). Open: what "per key" means for a flow with no family key.

**P7. An off flow answers `down` with reason `off` when another flow starts it as a step.** A refused start is an
answer, never a hang ([flow-branchfail.md](flow-branchfail.md): a failed member is its answer;
[flow-programlife.md](flow-programlife.md): `down` is per name). Reuse `down`, no new reserved word (C10 already
worries about page 1). The parent's end is `stopped: down ship (off)`. **That end does not count against the parent.**
It copies systemd's rule that a refused start does not count, and it stops one broken leaf from switching off a tree.
Conflicts with nothing; adds one clause to programlife's `down` meaning, 80%.

**P8. A permanent kind goes off at the first end.** `flow/record-drift` and a `denied` or `misconfigured` failure
([flow-enduser.md](flow-enduser.md) P6, failure kinds) switch the flow off at once, as Make does for its three error
kinds. A `busy` or `unreachable` failure is already retried by the step's restart policy, which is a `Schedule` and can
back off (Kubernetes 10 seconds to 5 minutes; Make 1 minute to 24 hours); the streak sees only what is left when the
policy runs out, as in row 10. Agrees with [flow-cutstep.md](flow-cutstep.md) lesson 11 (a
drift is deterministic; restarting only loops). **Depends on** P6 of enduser, which is itself unmeasured.

**P9. Test it on history before choosing a number.** No flow has run yet, so there are no recorded flow ends. Use a
stand-in: the real pass and fail ends of this repo's GitHub Actions runs (`gh run list`), mapped to `done` and bad end,
plus two written storms (a red main; a reviewer down for an hour). Fold the rule over them for N from 2 to 6, streak
and ratio. Count false offs (healthy flows switched off), missed offs (a storm that never trips) and the dollars a
switch would have saved. About 120 lines and 4 hours, already in the table's test row, no paid model. It cannot say
what agent flows will do; it says whether the rule is sane.

## Where this meets earlier files

Agreements are named in each proposal. The rest, in one place.

- **Conflicts:** P1 against [flow-enduser.md](flow-enduser.md) P5 and [flow-patterns.md](flow-patterns.md) proposal 4
  (what `stalled` means). P2 against index lesson 16 ("no limit by default"). Index C38 and decision 48 get a lean.
- **Touches, no change:** [flow-budgets.md](flow-budgets.md) (a dollar cap across runs is the same job in money, left
  open); [flow-versioning.md](flow-versioning.md) (a new flow-data hash does not switch a flow back on, only `on`
  does, so the streak stays a plain fold); [flow-programlife.md](flow-programlife.md) (P7 adds a clause to `down`).
- **Settled rulings touched:** none. No `if`, `while` or `for` is added, and nothing goes into a route.

## Decisions for the owner

1. **Should a saved flow switch itself off after repeated bad ends, by a platform default the owner can tighten?** Yes,
   65% (replaces decision 48's 50%). Why: the tools for non-programmers all do, a missing limit means three agent runs
   spend money against a red main with nobody told, and the off state can be loud. Against: Kubernetes, the model we
   copy most, does not, and a flow that matters can be off over a weekend. The notice and the held starts are what
   make yes safe; without them I say no.
2. **Count a streak of bad ends, not a ratio, to start?** Yes, 60%. Why: one sentence, one number. It misses an
   alternating flow. Settle with the replay (P9).
3. **A person's own run neither counts nor resets the streak?** Yes, 75%. Why: Temporal and Airflow do this, systemd's
   opposite locks people out.
4. **After `on`, one bad end switches it off again (probation 1)?** Yes, 55%. Why: three more bad runs cost money.
   Against: one hour of outage re-switches it after the real fix (row 10).
5. **Who is "the owner" of a saved flow?** No lean. The grantor, or the author, or a list on the schedule. Nothing I
   read in this run defines it.

## What this cannot tell us

- **No study of auto-off.** I found no paper that measures whether turning work off after failures helps or hides
  more. Every claim here is from vendor and project documentation. The failure story for hiding (keep-alive scripts,
  the same `is_paused` flag) is from a user project and from source code, not from a measured outcome.
- **The numbers are not ours.** 3, 14 days, 95% over 20 runs, 5 in 10 seconds come from systems with different run
  rates and different costs per run. Our runs may spend dollars and are triggered by people at human speed. Nothing
  here says what N fits.
- **Kubernetes leaves it open and does not say why.** I read the CronJob page for any automatic suspend and found
  none. The reason, if there is one, is not in the docs I read.
- **Who is told is documented well for three vendors only.** Zapier, Make and Power Automate say it. GitHub, Airflow
  and Temporal do not say, in the pages I read, who is told when they pause.
- **Docs change.** Make's pages say they were updated on 7 December, 12 October and 16 October 2026, Power Automate's limits page on
  2026-11-10, Kubernetes's CronJob page on 2026-10-31. I read them on 2026-12-08 and ran no tool.
- **Nothing here is built.** `Program.schedule` is designed, not built. The line counts and the trace are paper.

## Sources I could not read, or read only in part

Read as raw page text (fetched with `curl`, HTML stripped, no summarizing step), in full or the parts cited: OTP's
Supervisor Behaviour and supervisor pages; systemd's `systemd.unit`, `systemd.service`, `systemctl` and
`systemd-system.conf` pages; Kubernetes's Pod lifecycle, Job and CronJob pages; GitHub's "Disabling and enabling a
workflow", events and Dependabot "updates stopped" pages; Zapier's "Zap is not running" and "troubleshoot errors"
pages; Make's error handling overview, scenario settings, exponential backoff and email preferences pages; Power
Automate's limits page; Airflow's configuration reference, Dags page and `dagrun.py` as rendered in the 3.0.2 docs;
Temporal's Schedule page; Akka's Fault Tolerance page; resilience4j's CircuitBreaker page; the Azure pattern page and
the circuit breaker article.

Seen only through a search summary, so unconfirmed: GitHub's warning email before the 60 day off, and the Actions-tab
banner text (a user project and a forum thread quote them; GitHub's own pages do not). The search summaries also
disagreed with the Zapier pages on which plans get a grace period; I used the Zapier pages. The page fetcher that
summarizes returned only errors for Make, so nothing here came through it.

Not read: the book Release It! (the origin of the breaker pattern; I know it only through the two pages above),
Hystrix, Zapier's page for newer Zaps, Power Automate's pages on suspension notices beyond the one table, Kubernetes
container restart rules, the Airflow and Temporal UIs, the Temporal source for how a pause-on-failure pause is stored,
and any alerting product (PagerDuty, Prometheus). Make's pages do not say why an instant trigger goes off at the first
error, and I did not look further.
