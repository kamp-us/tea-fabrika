---
summary: Which words 14 schedulers and run systems use for a scheduled run starting, being skipped or missed, ending, pausing, running now, canceling, the next due time and the runs in progress; a tally of our nine draft names (started, skipped, finished, pause, resume, now, cancel, due, going) against them, and the event words fabsh already uses
---

# Scheduler words: what the industry calls our nine names

Question: a schedule is one long-running process that starts a fresh child process (a "run") at each due time. We
want boring public names. For each of our nine draft names, is it the word most schedulers use, and if not, what is?

Draft: events `started`, `skipped` (with a reason), `finished` (with how it ended). Inputs `pause`, `resume`, `now`,
`cancel`. Outputs `due`, `going`.

Read on 2026-12-17 from primary sources only: source code, API definitions and the owners' own docs. "Unconfirmed"
means I found no primary page that says it. A count is "systems that use the word for that concept, out of 14".
Line numbers are from the copy I fetched (the default branch on that day), so they may drift later.

## Sources

Keys used in the citations below. All read on 2026-12-17 from each project's default branch.

- Kubernetes: `k8s-ctl` = `kubernetes/kubernetes` `pkg/controller/cronjob/cronjob_controllerv2.go`; `k8s-print` = same repo
  `pkg/printers/internalversion/printers.go`; `k8s-types` = `kubernetes/api` `batch/v1/types.go`; `kubectl-job` =
  `kubernetes/kubectl` `pkg/cmd/create/create_job.go`.
- Temporal: `tmp-sched`, `tmp-enum`, `tmp-wf`, `tmp-svc` = `temporalio/api` `temporal/api/{schedule/v1/message,enums/v1/schedule,
  enums/v1/workflow,workflowservice/v1/service}.proto`; `tmp-ts` = `temporalio/sdk-typescript`
  `packages/client/src/schedule-{client,types}.ts`; `tmp-doc` = https://docs.temporal.io/schedule and
  https://docs.temporal.io/cli/schedule.
- Quartz (`quartz-scheduler/quartz`, `quartz/src/main/java/org/quartz/`): `qz-job` = `JobListener.java`, `qz-trig` =
  `Trigger.java` and `TriggerListener.java`, `qz-sched` = `Scheduler.java`, `qz-sl` = `SchedulerListener.java`, `qz-ij` =
  `InterruptableJob.java`.
- APScheduler (`agronholm/apscheduler`, branch 3.x): `aps/` = `src/apscheduler/` (`events.py`, `job.py`, `schedulers/base.py`,
  `executors/base.py`).
- Airflow (`apache/airflow`): `af-state` = `airflow-core/src/airflow/utils/state.py`; `af-dag` = `.../models/dag.py`;
  `af-cli` = `.../cli/cli_config.py`; `af-api` = `.../api_fastapi/core_api/routes/public/dag_run.py`.
- GitHub Actions: `gha-hook` = https://docs.github.com/en/webhooks/webhook-events-and-payloads; `gha-runs` =
  https://docs.github.com/en/rest/actions/workflow-runs; `gha-wf` = https://docs.github.com/en/rest/actions/workflows;
  `gha-check` = https://docs.github.com/en/rest/checks/runs; `gha-conc` =
  https://docs.github.com/en/actions/using-jobs/using-concurrency.
- systemd (`systemd/systemd`): `sd-job` = `src/core/job.c`, `sd-svc` = `src/core/service.c`, `sd-list` =
  `src/systemctl/systemctl-list-units.c`, `sd-man` = `man/systemctl.xml` and `man/systemd.timer.xml`.
- Oban (`oban-bg/oban`): `oban-tel` = `lib/oban/telemetry.ex`, `oban-job` = `lib/oban/job.ex`, `oban` = `lib/oban.ex`.
- Hangfire (`HangfireIO/Hangfire`): `hf/` = `src/Hangfire.Core/`. sidekiq-cron: `sk-cron` = `sidekiq-cron/sidekiq-cron`
  `lib/sidekiq/cron/job.rb`; `sk` = `sidekiq/sidekiq` `lib/sidekiq/api.rb`.
- Cloudflare (`cloudflare/cloudflare-docs`, `src/content/docs/`): `cf-wf` = `workflows/build/workers-api.mdx`; `cf-cron` =
  `workers/configuration/cron-triggers.mdx`.
- GitLab (`gitlab-org/gitlab`): `gl-api` = `doc/api/pipeline_schedules.md`; `gl-status` =
  `app/models/concerns/ci/has_status.rb`; `gl-sched` = `app/models/ci/pipeline_schedule.rb`.
- Erlang (`erlang/otp`): `otp-sup` = `lib/stdlib/src/supervisor.erl`; `otp-proc` =
  https://www.erlang.org/doc/system/ref_man_processes.html.
- Effect 4.2.1, installed copy: `effect` = `node_modules/effect/src` (`Exit.ts`, `Cause.ts`, `Cron.ts`, `cluster/ClusterCron.ts`).
- This repo: `fabsh` = `.kalfa/guidelines/programs/fabsh.md`.

## 1. A scheduled run was started

- Kubernetes CronJob: event reason `SuccessfulCreate`, "Created job %v" (`k8s-ctl:672`); failure is `FailedCreate` (`:663`).
- Temporal: `ScheduleActionResult` with `schedule_time`, `actual_time`, `start_workflow_result`; the count is
  `action_count` (`tmp-sched:243-251, 317`). The word is "action".
- Quartz: `triggerFired` (`qz-trig`), `jobToBeExecuted` (`qz-job:68`).
- APScheduler: `EVENT_JOB_SUBMITTED` (`aps/events.py:42`); log "Running job" (`executors/base.py:129`).
- Airflow: `DagRunState.QUEUED`, then `RUNNING` (`af-state:94-95`).
- GitHub Actions: `workflow_run` action `requested`, then `in_progress` (`gha-hook`).
- systemd: "Starting %s..." and "Started %s." (`sd-job:595, 655`).
- Oban: telemetry `[:oban, :job, :start]` (`oban-tel:24`).
- Hangfire: `EnqueuedState`, then `ProcessingState` (`hf/States`).
- sidekiq-cron: `enqueue!`, field `last_enqueue_time` (`sk-cron:132, 21`).
- Cloudflare Workflows: instance status `queued`, then `running` (`cf-wf:1360-1362`). Cron Triggers call a `scheduled()` handler
  (`cf-cron:40`).
- GitLab: pipeline statuses `created`, `pending`, `running` (`gl-status:9-17`).
- Erlang supervisor: progress report `{started, Child}` (`otp-sup:2328-2330`).
- Effect: `ClusterCron` has an entity rpc named `run` and one named `start` (`effect/cluster/ClusterCron.ts`; `start` only
  begins the chain of due times).

## 2. A due time was skipped because the last run was still going

- Kubernetes: event `JobAlreadyActive`, "Not starting job because prior execution is running and concurrency policy is
  Forbid" (`k8s-ctl:607`). The field comment says `Forbid` is "skipping next run" (`k8s-types:865`).
- Temporal: counter `overlap_skipped`, "Number of skipped actions due to overlap" (`tmp-sched:322-323`); policy
  `SCHEDULE_OVERLAP_POLICY_SKIP` is the default (`tmp-enum:16-19`). Other policies: `BUFFER_ONE`, `BUFFER_ALL`,
  `CANCEL_OTHER`, `TERMINATE_OTHER`, `ALLOW_ALL`.
- APScheduler: `EVENT_JOB_MAX_INSTANCES` (`aps/events.py:43`); log "Execution of job ... skipped: maximum number of running
  instances reached" (`aps/schedulers/base.py:1198-1202`).
- Quartz: no skip. The trigger goes to `TriggerState.BLOCKED` (`qz-trig:62`) when the job has `@DisallowConcurrentExecution`.
  A listener can veto: `vetoJobExecution`, `jobExecutionVetoed` (`qz-trig`, `qz-job:80`).
- systemd: no event. A timer whose service is active leaves it running and starts nothing (`sd-man`, systemd.timer.xml:50).
- Airflow: `max_active_runs` holds extra runs in `queued` (`af-dag:405`, `af-state:94`). No skip word.
- GitHub Actions: the `concurrency` key cancels the old pending run (`gha-conc`). No skip word.
- Same word, other meaning: Airflow task `skipped` (`af-state:39`), GitHub conclusion `skipped` (`gha-check`), GitLab status
  `skipped` (`gl-status:9-23`). Each means "did not run because of a condition", not overlap.
- Not found: Oban, Hangfire, sidekiq-cron, Cloudflare, GitLab schedules, Erlang, Effect have no overlap skip event
  (unconfirmed for Hangfire's concurrency attribute, which I did not read).

## 3. A due time was missed (machine down, scheduler down or schedule paused)

- Kubernetes: event `MissSchedule`, "Missed scheduled time to start a job" (`k8s-ctl:575`), decided by
  `startingDeadlineSeconds` (`k8s-types:859`). `TooManyMissedTimes` is not in the current v2 controller file (a grep finds
  nothing); it belonged to the older controller (unconfirmed which version removed it).
- Temporal: counter `missed_catchup_window` (`tmp-sched:319-320`), field `catchup_window` (`tmp-sched:220`). Paused: "the Spec
  has no effect" (`tmp-doc`), with no counter.
- Quartz: `triggerMisfired` (`qz-trig`), misfire instructions such as `MISFIRE_INSTRUCTION_SMART_POLICY` (`qz-trig:111`).
- APScheduler: `EVENT_JOB_MISSED` (`aps/events.py:41`); log "Run time of job ... was missed by" (`executors/base.py:126`).
- systemd: no event. `Persistent=` runs a catch-up start "if it would have been triggered at least once" while down
  (`sd-man`, systemd.timer.xml:384-392).
- Airflow: DAG argument `catchup` (`task-sdk/.../dag.py:407`).
- Effect: `skipIfOlderThan`, default one day, skips a stale due time (`ClusterCron.ts:127-133, 177`).
- GitHub Actions, Hangfire, Oban, sidekiq-cron, Cloudflare, GitLab, Erlang: no missed-run word found (unconfirmed).

## 4. A run ended, and how

- Kubernetes: Job conditions `Complete`, `Failed`, `Suspended`, `FailureTarget`, `SuccessCriteriaMet` (`k8s-types:722-731`);
  event `SawCompletedJob`, "Saw completed job: %s, condition: %v" (`k8s-ctl:479`).
- Temporal workflow close statuses: `COMPLETED`, `FAILED`, `CANCELED`, `TERMINATED`, `CONTINUED_AS_NEW`, `TIMED_OUT`
  (`tmp-wf:75-81`).
- Quartz: `jobWasExecuted` (`qz-job:90`), `triggerComplete` (`qz-trig`), trigger state `COMPLETE` (`qz-trig:62`).
- APScheduler: `EVENT_JOB_EXECUTED`, `EVENT_JOB_ERROR` (`aps/events.py:39-40`).
- Airflow: run states `success`, `failed` (`af-state:96-97`); task states add `skipped`, `upstream_failed`, `up_for_retry`.
- GitHub Actions: `workflow_run` action `completed`; conclusion `success`, `failure`, `cancelled`, `skipped`, `timed_out`,
  `neutral`, `action_required`, `stale` (`gha-hook`, `gha-check`).
- systemd: "Finished %s." only for a one-shot service that started cleanly (`sd-svc:6450-6453`); otherwise "Started",
  "Failed to start", "Timed out starting" (`sd-job:655-657`). `Result=` values: `success`, `resources`, `protocol`,
  `timeout`, `exit-code`, `signal`, `core-dump`, `watchdog`, `start-limit-hit`, `oom-kill`, `exec-condition`
  (`sd-svc:6667-6678`).
- Oban: `[:oban, :job, :stop]` and `[:oban, :job, :exception]`; metadata `state` is `:success`, `:failure`, `:cancelled`,
  `:discard` or `:snoozed` (`oban-tel:24-26, 47`).
- Hangfire states `Succeeded`, `Failed`, `Deleted`, `Processing`, `Scheduled`, `Enqueued`, `Awaiting` (`hf/States`).
- sidekiq-cron: no end word; Sidekiq itself has retry and dead sets (`sk`, `RetrySet`, `DeadSet`). Not a per-run state.
- Cloudflare instance statuses `errored`, `terminated`, `complete` (`cf-wf:1363-1366`).
- GitLab: `success`, `failed`, `canceled`, `skipped` are `COMPLETED_STATUSES` (`gl-status:26`).
- Erlang: exit reasons `normal`, `shutdown`, `{shutdown,Term}`, `killed` (`otp-sup:215-219`, `otp-proc`); supervisor report
  `child_terminated` (`otp-sup:1432`).
- Effect: `Exit` is `Success` or `Failure` (`Exit.ts:61, 122, 159`); a cause is `Fail`, `Die` or `Interrupt` (`Cause.ts:151`).

## 5. Pause a schedule, resume it

- Kubernetes: `spec.suspend`, "does not apply to already started executions" (`k8s-types:870-872`); printer column `Suspend`
  (`k8s-print:173`). No `resume` word; you set the flag false.
- Temporal: `SchedulePatch.pause` and `unpause` (`tmp-sched:311-312`); SDK `pause()`, `unpause()` (`tmp-ts:111, 118`); CLI
  `temporal schedule toggle --pause/--unpause` (`tmp-doc`). Field `paused` (`tmp-sched:265`), plus `pause_on_failure` (`:225`).
- Quartz: `pauseJob`, `pauseTrigger`, `pauseAll`, `resumeJob`, `resumeTrigger`, `resumeAll` (`qz-sched:593-748`); events
  `jobPaused`, `jobResumed`, `triggerPaused`, `triggerResumed` (`qz-sl`); state `PAUSED`.
- APScheduler: `pause_job`, `resume_job` (`aps/schedulers/base.py:611, 622`); `pause`, `resume` for the whole scheduler
  (`:248, 263`); events `EVENT_SCHEDULER_PAUSED`, `EVENT_SCHEDULER_RESUMED` (`aps/events.py:29-30`).
- Airflow: CLI `pause` ("Pause DAG(s)") and `unpause` ("Resume paused DAG(s)") (`af-cli:1371-1383`); column `is_paused`
  (`af-dag:340`); `DagSchedulingState` `active`, `draining`, `paused` (`af-state:100-105`).
- GitHub Actions: "Disable a workflow" and "Enable a workflow", `PUT .../workflows/{id}/disable|enable` (`gha-wf`).
- systemd: no pause. You `stop` and `start` the timer, or `disable` and `enable` it (`sd-man`, systemctl.xml).
- Oban: `pause_queue`, `resume_queue`, `pause_all_queues`, `resume_all_queues` (`oban:1105, 1180`).
- Hangfire: no pause on recurring jobs in the core manager (`hf/IRecurringJobManager.cs:27-39`; unconfirmed elsewhere).
- sidekiq-cron: `enable!`, `disable!`, status `"enabled"` or `"disabled"` (`sk-cron:352-371`); Sidekiq core `Queue#paused?`
  always returns false (`sk`, around line 315).
- Cloudflare Workflows: instance `pause()`, `resume()`; status `paused` (`cf-wf:1113-1117, 1363`).
- GitLab: schedule field `active` (`gl-api:235`, `gl-sched:58-59`); no pause verb.
- Erlang, Effect: no pause on a schedule.

## 6. Start a run right now, off schedule

- Kubernetes: `kubectl create job NAME --from=cronjob/NAME` (`kubectl-job:52-53, 91`). No verb on the CronJob.
- Temporal: `trigger_immediately` (`tmp-sched:302`); SDK `trigger()` (`tmp-ts:98`); CLI `temporal schedule trigger`, "Trigger a
  Schedule to run immediately" (`tmp-doc`). Also `backfill`.
- Quartz: `triggerJob` (`qz-sched:574, 584`).
- APScheduler: no verb found (unconfirmed; `modify_job` can change `next_run_time`, `aps/schedulers/base.py:567`).
- Airflow: CLI `trigger` (`af-cli:1393`); REST handler `trigger_dag_run` (`af-api:804`).
- GitHub Actions: `workflow_dispatch`, "manually triggered"; "Create a workflow dispatch event" (`gha-hook`, `gha-wf`).
- systemd: `systemctl start <service>` (`sd-man`, systemctl.xml:416).
- Oban: no verb; you insert a job (`oban`, `insert`). The `Oban.Job` has `scheduled_at` (`oban-job`).
- Hangfire: `Trigger`, `TriggerJob` (`hf/RecurringJobManager.cs:169-174`).
- sidekiq-cron: `enqueue!`, web button "Enqueue Now" (`sk-cron:132`, `locales/en.yml:16`).
- Cloudflare: Workflows `create()` for an instance; Cron Triggers have none beyond a local test call (`workers/runtime-apis/handlers/scheduled.mdx:29`).
- GitLab: "Run a pipeline schedule immediately", `POST .../pipeline_schedules/:id/play` (`gl-api:457-466`).
- Erlang, Effect: none.

## 7. Cancel the run in progress, keep the schedule

- Kubernetes: no verb; you delete the child Job. `Replace` policy "cancels currently running job" (`k8s-types:866`).
- Temporal: not on the schedule. `RequestCancelWorkflowExecution` and `TerminateWorkflowExecution` act on the run
  (`tmp-svc:451, 535`); pause "does not pause or change Workflow Executions it already started" (`tmp-doc`).
- Quartz: `interrupt(JobKey)`, `interrupt(String fireInstanceId)` (`qz-sched:931, 955`); the job implements `InterruptableJob`
  (`qz-ij`).
- APScheduler: none found (unconfirmed).
- Airflow: none named cancel. A run's state is patched (`PATCH .../dagRuns/{id}`, `af-api:212`); the allowed values I did not
  confirm.
- GitHub Actions: "Cancel a workflow run" `POST .../runs/{id}/cancel`, and `force-cancel` (`gha-runs`).
- systemd: `systemctl stop`, `kill` on the service (`sd-man`, systemctl.xml:444, 613).
- Oban: `cancel_job`, `cancel_all_jobs` (`oban:1493, 1557`).
- Hangfire: delete the job, state `Deleted` (`hf/States/DeletedState.cs:64`).
- sidekiq-cron, Sidekiq: no cancel for a running job found (unconfirmed).
- Cloudflare: instance `terminate()`, status `terminated` (`cf-wf:1121, 1365`).
- GitLab: `POST /projects/:id/pipelines/:pipeline_id/cancel` (pipelines API, `doc/api/pipelines.md:710`); status `canceled`.
- Erlang: `supervisor:terminate_child/2` (`otp-sup:745`); exit reason `killed` (`otp-proc`).
- Effect: interrupt a fiber; `Exit.interrupt` (`Exit.ts:345`), cause `Interrupt` (`Cause.ts:406`).

## 8. Next due time and last time

- Kubernetes: no next field. `status.lastScheduleTime`, `status.lastSuccessfulTime` (`k8s-types:919-923`); kubectl column
  `Last Schedule` (`k8s-print:175`).
- Temporal: `future_action_times` "Next ten scheduled action times", `recent_actions` "Most recent ten" (`tmp-sched:341-344`);
  SDK `nextActionTimes`, `recentActions` (`tmp-ts` types:356-361).
- Quartz: `getNextFireTime`, `getPreviousFireTime` (`qz-trig:217, 223`).
- APScheduler: `Job.next_run_time` (`aps/job.py:36`); no last field.
- Airflow: `next_dagrun`, `next_dagrun_data_interval_start|end`, `next_dagrun_create_after` (`af-dag:416-426`); CLI
  `next-execution` (`af-cli:1361`).
- GitHub Actions: no next or last field for a schedule (unconfirmed).
- systemd: `list-timers` columns `NEXT LEFT LAST PASSED UNIT ACTIVATES` (`sd-man`, systemctl.xml:189; `sd-list:656`).
- Oban: none for cron (unconfirmed).
- Hangfire: `NextExecution`, `LastExecution`, `LastJobId`, `LastJobState` (`hf/Storage/RecurringJobDto.cs:28-31`).
- sidekiq-cron: `last_enqueue_time` (`sk-cron:21`); no next field found.
- Cloudflare: none (unconfirmed).
- GitLab: `next_run_at`, `last_pipeline` (`gl-api:54, 110-114`).
- Effect: `Cron.next`, `Cron.prev` (`Cron.ts:869, 898`).
- No system I read has a field or column named `due`. The word appears only in prose ("due to").

## 9. Runs in progress

- Kubernetes: `status.active`, "A list of pointers to currently running jobs" (`k8s-types:915`); column `Active`.
- Temporal: `running_workflows` (`tmp-sched:338`); SDK `runningActions` (`tmp-ts` types:385).
- Quartz: `getCurrentlyExecutingJobs` (`qz-sched:369`).
- APScheduler: executor counts instances against `max_instances`; no public list field found (unconfirmed).
- Airflow: run state `running` (`af-state:95`).
- GitHub Actions: status `in_progress` (`gha-hook`).
- systemd: unit state "active (running)"; I did not confirm a property name on a primary page.
- Oban: job state `executing` (`oban-job:38`).
- Hangfire: `ProcessingState` (`hf/States`).
- Cloudflare: instance status `running` (`cf-wf:1362`).
- GitLab: `running` and the group `ACTIVE_STATUSES` (`gl-status:25`).
- Erlang, Effect, sidekiq-cron: none found.

## What fabsh already says

Event words in `.kalfa/guidelines/programs/fabsh.md`, with the program that emits each:

- `build` emits `pushed { head }`, `stuck { why }` (`fabsh:54`). `ci` emits `passed`, `failed`, `canceled { account }` (`:55`).
- `review` emits `approved`, `changes`, `stuck` (`:56`). `deliver` emits `landed`, `failed`, `replaced`, `withdrawn` (`:57`).
- A script ends with `done` or `stopped { why }` (`:250`). A step that is gone for good emits `ended` with Program's exit
  reason (`:268`). `released` says a name is free (`:197`); the page does not say who emits it.
- Inputs: `fix`, `check`, `ready`; words `stop`, `kill`, `summon`, `ps`.
- House style: one lowercase word, past tense or a state of a thing (`pushed`, `passed`, `landed`, `stuck`), and
  `canceled` with one L. `started`, `skipped`, `paused`, `resumed` fit that. `finished` fits, but sits close to `done` and
  `ended`. Inputs are bare verbs (`fix`, `check`, `stop`).

## Tally

Counts are systems out of 14 (Kubernetes, Temporal, Quartz, APScheduler, Airflow, GitHub Actions, systemd, Oban, Hangfire,
sidekiq-cron, Cloudflare, GitLab, Erlang, Effect) that use that word, or its direct form, for the concept.

- `started` (run began): 3. systemd `Started`, Oban `:start`, Erlang `{started, Child}`; Temporal has `start_workflow_result`.
  No majority. Runner-up: `enqueued` (Hangfire, sidekiq-cron) and `created` (Kubernetes, GitLab), 2 each. `running` is the
  common state name (6), not an event. Verdict: keep.
- `skipped` (overlap): 3. Temporal `overlap_skipped`, Kubernetes "skipping next run", APScheduler "skipped". Every other
  system uses a different word, each once (`JobAlreadyActive`, `MAX_INSTANCES`, `BLOCKED`). Verdict: keep. The industry word
  for a due time lost to downtime or pause is `missed` (4: Kubernetes, Temporal, APScheduler, Quartz `misfired`), so a
  `reason` field on `skipped` mixes two words the industry keeps apart.
- `finished`: 1 strict (systemd, one-shot services only). `completed` or `complete`: 6 (GitHub `completed`, Kubernetes
  `Complete`, Temporal `COMPLETED`, Cloudflare `complete`, Quartz `triggerComplete`, GitLab `COMPLETED_STATUSES`). Caution:
  in Kubernetes, Temporal and Cloudflare it means success only; GitHub's `completed` plus a `conclusion` field is the same
  shape as ours. Runner-up: `executed` (Quartz, APScheduler), 2. Verdict: change to `completed`, medium-low confidence.
- How it ended: `success` 8, `failed` or `failure` 8 or 9, `canceled` (either spelling) 4 (GitHub, GitLab, Temporal, Oban),
  `timed out` 4 (GitHub `timed_out`, Temporal `TIMED_OUT`, systemd `timeout`, Oban `TimeoutError`).
- `pause`: 6 (Temporal, Quartz, APScheduler, Airflow, Oban, Cloudflare); `paused` as a state or event in 5. Runner-up:
  `disable` (GitHub, sidekiq-cron), 2; `suspend` (Kubernetes), 1. Verdict: keep.
- `resume`: 4 (Quartz, APScheduler, Oban, Cloudflare). Runner-up: `unpause` (Temporal, Airflow), 2. Verdict: keep.
- `now`: 0 as a verb. `trigger`: 4 (Temporal, Quartz, Airflow, Hangfire), plus GitHub's `workflow_dispatch` described as
  "triggered". "Now" appears only inside a longer name: Temporal `trigger_immediately`, GitLab "immediately", sidekiq-cron
  "Enqueue Now". Singles: `play` (GitLab), `start` (systemd), `enqueue!` (sidekiq-cron). Verdict: change to `trigger`.
- `cancel`: 5 (GitHub, GitLab, Oban, Temporal on the run, Kubernetes `Replace` doc only). Runner-up: `terminate` (Cloudflare,
  Temporal, Erlang), 3; `interrupt` (Quartz, Effect), 2. In most systems the verb acts on the run, not on the schedule.
  Verdict: keep.
- `due`: 0. `next`: 8 (Temporal, Quartz, APScheduler, Airflow, systemd, Hangfire, GitLab, Effect). Companion `last`: 6
  (Kubernetes, systemd, Hangfire, sidekiq-cron, GitLab, plus Quartz `previous`). Verdict: change to `next`, high confidence.
- `going`: 0. `running`: 4 for a field or list of current runs (Temporal, Airflow, GitLab, Cloudflare). `executing`: 2
  (Quartz, Oban). `active`: 2 (Kubernetes `status.active`, GitLab group). Verdict: change to `running`. Avoid `active`:
  GitLab uses it for "schedule is on", Kubernetes for a list of references.

## What this cannot tell us

- I counted 14 systems by their API words, not by how often people use them. Quartz and Kubernetes outweigh Hangfire in
  habit, and the tally does not weigh that.
- A count is a count of names I could confirm. Where a system has the idea but I found no primary page, it is not counted
  (marked unconfirmed above), so some counts are low. This hits APScheduler (run now, cancel), GitHub (next due), Cloudflare
  and Oban (next due) hardest.
- GitHub's conclusion values come from the Checks API page; the workflow-run page lists only the combined filter values.
- systemd's "Finished" line is for one-shot services only; a long-running service logs "Started".
- Most systems model the schedule and the run as two objects with separate verbs. Ours is one process with a child run, so
  a verb that is on the run elsewhere (`cancel`) becomes an input on the schedule. No source says what name that wants.
- Line numbers are from the default branches as fetched on 2026-12-17 and will drift.
