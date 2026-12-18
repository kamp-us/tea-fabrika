---
summary: What Erlang/OTP, Elixir and Erlang schedule libraries, Discord, the installed Effect 4.2.1 and Cloudflare do about "what starts at boot", "a person stopped it, a redeploy must not bring it back" and "start a new process on a schedule", for a start file of `summon` lines.
---

# Start file: what Erlang, Discord, Effect and Cloudflare already do

Question: a start file holds lines like `summon tracker as tracker`. The root program reads it at deploy time and starts each line as a long-running process (an actor with a name and an id). A person can stop one, and a redeploy must not bring it back. Later, a line can start a new process on a schedule. What do the makers we borrow from do for each part?

Read on 2026-12-17. Sources are official docs and source code, each cited. A line marked "my reading" is mine, not the source's claim. A line marked "unconfirmed" means I looked on the primary page and did not find it. This note leaves out Unix, systemd, cron, Kubernetes and Temporal; a second note covers them.

## What this builds on

- From [`fabsh-prior-systems.md`](./fabsh-prior-systems.md): the kernel owns the table of running processes (line 89), system services are ordinary programs the kernel starts (line 142), and a 2024 actor kernel copied Erlang's `spawn`, `send` and `receive` and was deleted unused (line 121). This note goes one level down, to what OTP does at boot and at stop.
- From [`scheduled-job-home.md`](./scheduled-job-home.md) (its lines 66 to 112): Erlang's `erlang:start_timer` and `send_after` are one-shot, Quantum's `overlap` defaults to true, a Cloudflare Cron Trigger has no documented catch-up, and an alarm is one per object. I did not re-read those four facts. I re-read the Quantum, Cron Trigger and alarm pages below because the new questions need more than that note holds.
- From issue 3375's resolution (https://github.com/kamp-us/tea-fabrika/issues/3375#issuecomment-7444437742): a schedule is `Program.schedule`, shaped like `Program.supervise`, with an Effect `Schedule` as the rhythm. Overlap and missed starts are the wrapper's options, left to the build ticket.

## 1. Erlang/OTP: what starts at boot, and what stop does

### Boot script and release file

- The runtime starts from a boot script, "instructions on which code to load and which processes and applications to start" (https://www.erlang.org/doc/system/system_principles.html).
- A `.rel` file is "one single Erlang term, called a release specification": `{release, {RelName,Vsn}, {erts, EVsn}, [Apps]}`, each app as `{App, Vsn}` or `{App, Vsn, Type}` and so on (https://www.erlang.org/doc/apps/sasl/rel.html).
- `systools:make_script` reads the `.rel`, then each `App.app`, and sorts apps "according to the dependencies between the applications" (https://www.erlang.org/doc/apps/sasl/systools.html).
- The `.rel` start types, with `permanent` as the default (https://www.erlang.org/doc/apps/sasl/rel.html):
  - `permanent | transient | temporary`: "loaded and started in the corresponding way".
  - `load`: "only loaded".
  - `none`: "not loaded and not started, although the code for its modules is loaded".
- The docs do not say how the type reaches the script. The source does: for each app, `none` and `load` get no start line, any other type gets `{apply, {application, start_boot, [App, Type]}}` (https://github.com/erlang/otp/blob/OTP-27.2/lib/sasl/src/systools_make.erl#L1285-L1294). `application:start_boot/2` itself is hidden from the docs (`-doc false`) and hands the type to the application controller (https://github.com/erlang/otp/blob/OTP-27.2/lib/kernel/src/application.erl).
- So the start file of OTP is a build input. The set of apps to start is fixed when the boot script is made, not when the node starts. (My reading.)

### What the three running types do

- `application:start/1` alone defaults to `temporary`; the `.rel` defaults to `permanent` (https://www.erlang.org/doc/apps/kernel/application.html, rel page above).
- `permanent`: if it ends, all other apps and the whole node end. `transient`: a normal end is only reported, an abnormal end takes the node down. `temporary`: an end is only reported (application page).

### `application:stop/1`

- It "stops Application", runs `prep_stop/1`, shuts the top supervisor down, tears the tree down in reverse start order, then calls `stop/1`. "When stopped, the application is still loaded" (application page; https://www.erlang.org/doc/system/applications.html).
- In the source, the controller unlinks the application master, stops it, and deletes the app from its in-memory `running` and `started` lists (https://github.com/erlang/otp/blob/OTP-27.2/lib/kernel/src/application_controller.erl#L837-L846 and #L1427-L1431). So a hand stop of a `permanent` app does not take the node down, and nothing is written to disk.
- Is it started again when the node restarts? Yes, by the boot script, because the script was built from the `.rel` and says nothing of the stop. The docs never state this outright (unconfirmed as a sentence); it follows from the two facts above. (My reading.)
- Is there an OTP way to remember "a person stopped this"? I found none. The nearest pieces are not it:
  - `application:set_env` with `persistent: true` "sticks after the application is loaded and also on application reload", which is in the controller's memory, not on disk (application page).
  - The release handler keeps one "permanent" release, "used if the system is restarted", in the `RELEASES` file (https://www.erlang.org/doc/apps/sasl/release_handler.html). That records which release boots, not which apps a person stopped.
- A design that wants "stopped by a person stays stopped" must keep that fact itself, outside the boot input.

### Supervisor: child specs and restart values

- A child spec has a mandatory `id`; `restart` is `permanent` (always restarted), `transient` (only after an abnormal exit) or `temporary` (never restarted). The default is `permanent` (https://www.erlang.org/doc/apps/stdlib/supervisor.html; https://www.erlang.org/doc/system/sup_princ.html).
- Over the restart intensity (`intensity` 1, `period` 5 by default), the supervisor ends all its children and then itself, with reason `shutdown` (same pages).
- `terminate_child/2`: ends the process, and "unless it is a temporary child, the child specification is kept by the supervisor". A temporary child's spec goes with the process (supervisor page). The source agrees: `del_child` clears the pid and keeps the spec, except for `temporary`, whose spec is removed (https://github.com/erlang/otp/blob/OTP-27.2/lib/stdlib/src/supervisor.erl#L1690-L1702).
- A kept spec with no pid is not restarted by the supervisor. Only `restart_child/2` starts it; it needs the spec to exist and the child not to be running (supervisor page; source L1025-L1045).
- `delete_child/2`: removes the spec, and only when the child is not running; otherwise `{error, running}` or `{error, restarting}` (supervisor page; source L1050-L1058).
- `terminate_child` against `delete_child`, in one line: terminate keeps the "it should exist, it is off" fact; delete forgets the child. That "off but declared" state is the closest OTP has to "a person stopped it".

### When the supervisor itself restarts

- The design-principles page says it: "if a supervisor dies and is recreated, then all child processes that were dynamically added to the supervisor are lost", and "the effects of deleting a static child process are lost if the supervisor itself restarts" (https://www.erlang.org/doc/system/sup_princ.html).
- Read for a stopped child: `init/1` runs again and returns the static specs, so a child a person stopped with `terminate_child` is started again with its siblings. The stop did not survive. The reason is that the supervisor's state is its memory, and `init/1` is the only input it trusts.
- `init/1` "is not to have any side effects" because it also runs during a code upgrade (supervisor page).

### Release upgrade: do changed `init/1` specs reach running children?

- No. "The changes do not affect existing child processes"; "New child specifications are automatically added, but not deleted"; "Child processes are not automatically started or terminated, this must be done using `apply` instructions" (https://www.erlang.org/doc/system/appup_cookbook.html, section "Changing a Supervisor").
- The appup instruction is `{update, Module, supervisor}`. A new child is started with `supervisor:restart_child`; a removed one needs `terminate_child` then `delete_child`, in that order. The `id` of a spec cannot change (cookbook page).
- Source, `code_change/3` in supervisor (https://github.com/erlang/otp/blob/OTP-27.2/lib/stdlib/src/supervisor.erl#L1194-L1245):
  - It calls `Module:init(Args)` again and runs `update_childspec`.
  - A spec with a known `id` is replaced by the new one but keeps the old `pid`. Old ids missing from the new list are kept.
  - So a stopped child (spec kept, `pid = undefined`) whose id is still in `init/1` gets the new spec and still has no pid: it stays stopped through an upgrade. A child that is new in `init/1` is added with no process until something starts it. (My reading of the source; the cookbook says the same for the second case.)
- This is the nearest OTP match to our redeploy: a hot upgrade keeps "stopped" and a cold restart loses it.

## 2. Erlang/OTP and its libraries: schedules

### What OTP gives

- `timer:apply_interval`: runs "repeatedly at intervals of Time, irrespective of whether a previously spawned process has finished or not" (overlap allowed). `apply_repeatedly` waits for the last run to finish, and "will try to catch up as soon as possible" (https://www.erlang.org/doc/apps/stdlib/timer.html).
- Each run is "a freshly-spawned process". Interval timers are linked to the process they act on; one-shot timers are linked to nothing and live until they fire or are cancelled (timer page).
- The same page says `erlang:send_after/3` and `start_timer/3` are "more efficient". Those are one-shot (`scheduled-job-home.md`, not re-read).
- OTP has no cron. A calendar rhythm (daily at 03:00) is a library's job.

### erlcron (https://github.com/erlware/erlcron, README and `src/ecrn_agent.erl`)

- One `ecrn_agent` gen_server per job. It sleeps until the next due time, capped at 30 minutes per sleep, and recomputes the next time from scratch at each wake so a clock or daylight-saving change does not drift it.
- `erlcron:cron(Spec, Fun)` returns a `JobRef`; `erlcron:cancel(JobRef)` stops it. The job body runs in its own process, spawned with `proc_lib:spawn`. So a job runs as a fresh anonymous process, and the `JobRef` names the job, not the run.
- Overlap: nothing in the README stops two runs at once. An `on_job_start` hook can return `ignore` to skip a run. Missed runs: the README says nothing on catch-up, and the agent only computes "the next time from now" (unconfirmed beyond that).

### Quantum, Elixir (https://quantum.hexdocs.pm/configuration.html; source https://github.com/quantum-elixir/quantum-core, v3.5.3)

- Job options: `schedule`, `task`, `state` (`:active` or `:inactive`), `overlap` ("set to false to prevent next job from being executed if previous job is still running, default: true"), `timezone` (default UTC), `run_strategy` for a cluster.
- A job has a `name`, an atom or a reference, and `overlap: false` uses it as the key in a `TaskRegistry` (`lib/quantum/job.ex`, `executor.ex#L41-L70`).
- A run is a task started by `Task.Supervisor.async_nolink` (`executor.ex#L94`). It is its own process, with no link back to the scheduler.
- Rhythm: a clock ticks every second (`clock_broadcaster.ex`, `:timer.send_interval(1000, :tick)`); a job fires when its next time equals the tick.
- Missed runs: "Persistent storage can be used to track jobs and last execution times over restarts." With a storage adapter, the clock starts from the stored `last_execution_date` and replays each second since then as an event marked `catch_up: true` (`clock_broadcaster.ex#L32-L100`). With no adapter (the default no-op returns `:unknown`) it starts at now, so missed runs are lost. Whether a replayed second runs the job: the execution broadcaster matches on the time only, so it appears to (my reading).
- "If a storage is present, the jobs from the configuration will not be loaded to prevent conflicts." Once jobs are stored, the config is no longer the truth. That is the same trap as our start file against a stored "stopped" fact.

### Oban, Elixir (https://oban.hexdocs.pm/Oban.Cron.html; source https://github.com/oban-bg/oban, v2.24.3; guide `guides/learning/periodic_jobs.md`)

- Each run is a database row, a job. The cron plugin does not run work; it inserts a job when the expression matches the current minute, and a queue worker runs it later (`lib/oban/cron.ex#L233-L345`).
- Only the leader node inserts: "Jobs are always inserted by the leader node in a cluster, which prevents duplicate jobs regardless of cluster size, restarts, or crashes" (guide). The plugin tests `Peer.leader?` on each wake.
- Missed runs: it wakes at each minute boundary (`Process.send_after(self(), :evaluate, interval_to_next_minute())`) and checks "now" only. A minute that passed while nothing ran is not inserted. No catch-up in the code; the guide is silent (my reading).
- Overlap: allowed. "If a job scheduled to run every minute takes two minutes to complete, you'll have two instances running concurrently" (guide).
- Naming a run: the job gets `meta` with `cron: true`, `cron_expr`, `cron_name` and `cron_tz`. The run's identity is the job row's id. I found no unique-key option in this file, so dedupe rests on the leader rule alone.
- Resolution is one minute. The crontab is static, "loaded statically, at boot time"; changing it at runtime is a paid-tier feature (docs).

### What this adds up to for OTP-style schedules

- Three libraries, three answers to "run starts while the last one lives": allow (OTP interval, Quantum default, Oban), skip by flag (Quantum `overlap: false`, erlcron hook).
- Only a store makes catch-up possible, and then it replays; the rest forget missed runs.
- Process identity: the job is named (`JobRef`, job `name`), and each run is an anonymous short process or a row. None of them gives a run a name a person can talk to, which is what an actor with a name and an id would need. (My reading.)

## 3. Discord

### What adding a bot starts

- Adding a bot starts nothing on Discord's side. The bot is "a separate type of user dedicated to automation", authenticated with its own token, which "can connect to the Real Time Gateway" (https://github.com/discord/discord-api-docs/blob/main/developers/topics/oauth2.mdx, "Bot Users").
- Its own process opens the Gateway: Hello, heartbeat, Identify, Ready, then resume after a drop (https://github.com/discord/discord-api-docs/blob/main/developers/events/gateway.mdx). If the process is down, the bot is offline and nothing is queued for it that the docs promise (unconfirmed for events missed while offline).
- Bot auth is "a special server-less and callback-less OAuth2 flow". The URL carries `scope=bot` and a `permissions` integer for the bot. The bot is added "to a guild in which they have proper permissions" (oauth2.mdx; the docs do not name the permission).
- A bot cannot accept an invite, and bots "are added to guilds through the OAuth2 API" (oauth2.mdx).
- Interactions can come two ways, and "these two methods are mutually exclusive": the Gateway event `INTERACTION_CREATE`, or an outgoing HTTP webhook to an Interactions Endpoint URL, which "does not require a connected client" (https://github.com/discord/discord-api-docs/blob/main/developers/interactions/receiving-and-responding.mdx).

### Who acts, and who is recorded

- The bot acts as its own bot user. The permissions it holds come from a role that carries `tags.bot_id` ("the id of the bot this role belongs to") and `managed: true` ("managed by an integration") (https://github.com/discord/discord-api-docs/blob/main/developers/topics/permissions.mdx, Role Object). Nothing in the docs makes the bot act as the person who added it.
- Audit log: there is an entry type `BOT_ADD` (28), "Bot user was added to server"; an entry has `user_id`, "User or app that made the changes", and `target_id` (https://github.com/discord/discord-api-docs/blob/main/developers/resources/audit-log.mdx). Reading the log needs `VIEW_AUDIT_LOG`. The page does not say the `user_id` of a `BOT_ADD` is the adder (unconfirmed; my reading is that it is).
- What happens to the bot when the adder leaves or loses power: the docs I read say nothing (unconfirmed). The permission model suggests nothing changes, since the bot's power sits on its own role, not on the adder (my reading).

### Slash commands: who is in the call

- An interaction carries `application_id`, `member` ("Guild member data for the invoking user, including permissions") or `user` in a DM, and `app_permissions` ("permissions the app has in the source location") (https://github.com/discord/discord-api-docs/blob/main/developers/interactions/receiving-and-responding.mdx). So a command run carries two powers: the person's and the app's. A bot acting alone carries only itself.
- For user-installed apps, `authorizing_integration_owners` holds the authorizing user's id under key `"1"`, so the docs can "tell the difference between the authorizing user and the user that triggered an interaction" (same page).

### Is there a schedule in Discord's API?

- Only guild scheduled events: a calendar entry with `scheduled_start_time`, `status` (SCHEDULED, ACTIVE, COMPLETED, CANCELED), an optional `recurrence_rule`, and `creator_id` (https://github.com/discord/discord-api-docs/blob/main/developers/resources/guild-scheduled-event.mdx). A status change reaches a connected bot as a Gateway event. Nothing runs by itself.
- So a bot that wants "every night" runs its own timer in its own process. I found no scheduling API in the docs I read. (A negative; the docs index is large.)

### What this adds up to

- Discord keeps three things apart: who installed it (a record), what it may do (its own role), and what runs (the bot's own process). The install is a fact in a log, not a thing that runs.
- For us: "the person who summoned it" is an audit fact, and "what it may do" belongs to the process. The Interactions Endpoint URL shows a path with no long-lived connection, which is the Durable Object shape.

## 4. Effect 4.2.1, the installed version

- `pnpm-lock.yaml` has `effect@4.2.1` (lock line 4621, snapshot 7852). There is no `@effect/cluster` and no `@effect/workflow` package: in version 4 they sit inside `effect` as `effect/cluster` and `effect/workflow`, `@stability unstable` (`node_modules/effect/src/cluster/index.ts`, `src/workflow/index.ts`).
- Installed source: `node_modules/effect/src/` (repo root `node_modules`, a pnpm link to `.pnpm/effect@4.2.1`). Same version on GitHub: https://github.com/Effect-TS/effect/tree/effect%404.2.1/packages/effect/src. The published files carry extra doc comments, so line numbers below are the installed ones; `ClusterCron.ts`, `DurableClock.ts` and `ClusterWorkflowEngine.ts` match the tag byte for byte, `Schedule.ts` and `Cron.ts` match in code but not in line numbers.

### `Schedule` and `Cron`

- `Schedule.cron(expr, tz?, { onDstOverlap? })` at `Schedule.ts:830`. It outputs the gap to the next time, and the step is a pure function of `now`: `next = Cron.next(cron, now)`, and if that equals `now` it takes the one after (`Schedule.ts:880-898`). So it holds no "last fired" state of its own.
- `Cron.parse(expr, tz?, opts)` returns a `Result` (`Cron.ts:614`); 5 or 6 fields, seconds default to 0, tz is a `TimeZone` or a name. `Cron.match(cron, date)` (`:791`), `Cron.next(cron, now?)` (`:869`), `Cron.prev` (`:898`) and `Cron.sequence(cron, now?)` (`:1214`), an endless iterator of dates.
- `onDstOverlap` is `"earlier"` (default), `"later"` or `"both"` for repeated local times; a skipped local time "resolves to the instant after the gap" (`Cron.ts:20-80`).
- Stepping by hand, with the real names: `Schedule.toStep(schedule)` (`Schedule.ts:358`) returns an effect that yields `(now: number, input) => Pull<[Output, Duration]>`. The caller passes `now` in epoch millis. So a process that slept can ask: step with `now = lastFired` and read the delay to the next time. `Schedule.toStepWithMetadata` (`:392`) and `toStepWithSleep` (`:445`) read `Clock` and sleep, so they are not the tools for a saved time. `Schedule.fromStep` (`:262`) builds one.
- Missed times, in practice (my reading): `toStep` gives one next time per call, so list what was missed by walking `Cron.sequence(cron, lastFired)` while the date is at or before `now`, or by calling `toStep` again with each result. The `Schedule` itself decides nothing about missed times. That choice is ours.

### `ClusterCron` (`src/cluster/ClusterCron.ts`)

- `ClusterCron.make({ name, cron, execute, shardGroup?, calculateNextRunFromPrevious?, skipIfOlderThan? })` at `:91`. A layer needing `Sharding`.
- Naming a run: one entity type `ClusterCron/<name>` (`:138`). By default each run is its own entity addressed by its scheduled time, `DateTime.formatIso(dateTime)` (`:155`). With `calculateNextRunFromPrevious` every run goes to one entity id, `"executor"` (`:151-154`, `:233`), and the message key is the scheduled time (`:253-255`).
- Missed runs: `skipIfOlderThan`, default `"1 day"` (`:125`, `:133`). A run whose scheduled time is older than now minus that is dropped, not run (`:177-179`).
- Overlap: by default the next run is scheduled from the time the last one ended (`nextRun(now)`, `:212`), so runs of one job are not stacked. With `calculateNextRunFromPrevious: true`, "every run is processed by a single entity per cron job, so runs never overlap and are caught up in order" (module doc `:10-13`; `:111`).
- What it saves: the next run, as a persisted message with a delivery time (`DeliverAt`, `:256-258`; `Persisted`, `:142`). The scheduled time is exposed to the work as `CurrentScheduledTime` (`:50`).
- Failure: "A run that fails or dies is logged and not retried, and the next run is scheduled as usual" (`:83-85`).
- It needs a cluster (`Sharding`, message storage). Whether that runs on a Durable Object here: unconfirmed; I did not look for a Durable Object runner in `effect/cluster`.

### `DurableClock` and `DurableDeferred` (`src/workflow/`)

- `DurableClock.sleep({ name, duration, inMemoryThreshold? })` (`DurableClock.ts:93`). Zero returns at once. At or under the threshold (default 60 seconds, `:80-83`) it is an in-memory activity. Longer, it calls `engine.scheduleClock` and then awaits a durable deferred named `DurableClock/<name>` (`:130-137`).
- It takes a duration, not a point in time. In the cluster engine the wake-up point is "computed once, so a retried save keeps the original wake-up" (`ClusterWorkflowEngine.ts:1027-1031`). A "sleep until 03:00" is `Duration` from now to 03:00. (My reading; no `sleepUntil` in 4.2.1.)
- The name is the caller's. `DurableDeferred.make(name)` is "a stable name" plus schemas; a token holds workflow name, execution id and deferred name, so other code can complete it (`DurableDeferred.ts:1-12`, `:503`). A Workflow's `executionId` is a hash of its name and its `idempotencyKey(payload)` (`Workflow.ts:343`), so the same payload is the same run.
- Both are `@stability unstable`.

## 5. Cloudflare

### Durable Object alarms (https://developers.cloudflare.com/durable-objects/api/alarms/)

- "Each Durable Object is able to schedule a single alarm at a time by calling `setAlarm()`." A second call "will override the existing alarm". `getAlarm()` reads it, `deleteAlarm()` clears it.
- "Alarms have guaranteed at-least-once execution and are retried automatically when the `alarm()` handler throws", with exponential backoff "starting at a 2 second delay ... up to 6 retries". After 6, the alarm is not run again "until the next time you call `setAlarm`". Only one `alarm()` runs at a time per object. The page tells you to catch errors and set the next alarm yourself.
- The page's own recipe for many events: store them, set the alarm to the earliest, and have `alarm()` "process due events, then reschedule itself for the next one".
- Alarms are storage operations ("follow the same rules as other storage operations") and wake an inactive object: "the first incoming request or event (like an alarm) will execute the constructor()" (https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/). They "do not repeat automatically" (https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/).
- Time already past: unconfirmed. The page does not say what an alarm set in the past, or one that came due while nothing ran, does. Do not rely on a late alarm being exact.
- Survives a deploy: unconfirmed as a sentence. The lifecycle page says a deploy does not stop the object from taking the new version at its own time (code-update strategy), and the alarm lives in storage. My reading is that it survives. Nothing I read says so outright.
- The `alarm()` constructor warning matters for us: a constructor that calls `setAlarm` on wake can overwrite the alarm already set; check `getAlarm()` first.

### Workers Cron Triggers (https://developers.cloudflare.com/workers/configuration/cron-triggers/)

- It maps a cron expression to a Worker's `scheduled(controller, env, ctx)` handler. It is not on an object. "Cron Triggers execute on UTC time."
- Five fields, so the smallest step is one minute. Weekday numbers go 1 = Sunday.
- Set in config, not by code ("not programmatic"). A change "may take several minutes (up to 15 minutes) to propagate", and "scheduled invocations can be missed until propagation completes".
- Missed runs while a deploy or an outage: the page promises no catch-up. There is a per-account limit on how many exist (alarms page).
- A Workflow can be started on a schedule directly: `schedules` on the Workflow, "up to 100 cron expressions per account". Each match makes a new instance, with the cron and `scheduledTime` on `event.schedule` (https://developers.cloudflare.com/workflows/build/trigger-workflows/).

### Workflows `step.sleepUntil` (https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/)

- `step.sleepUntil(name, dateOrEpochMillis)` pauses until a point in time. It "throws an error if its deadline is already in the past when the sleep starts"; once a sleep has started, waking after the deadline does not throw.
- Results of steps are saved, so a Workflow that hibernated reruns `run()` and gets saved results. Units of `step.sleep` go to "year".

### Which lets a process wake at the next due time with no always-on timer

- Durable Object alarm: yes. One alarm per object, set to the earliest due time among everything the object hosts, and the object sleeps between. This is what the page recommends, and what `kalfa/program` already does (section 6).
- Workflows `step.sleepUntil`: yes for one named wait, but a nightly rhythm is a loop of sleeps in one long Workflow instance, or a `schedules` entry that creates a new instance per firing. The 100-per-account cap and the deploy-time config apply.
- Cron Trigger: not per process. It is one rhythm per Worker, minute grain, UTC, set at deploy. It can start the root program, and the root program can then check which lines are due. It cannot give each process its own wake.

## 6. In this repo

- No `Program.schedule` exists. `grep` over `kalfa/program/src` for `schedule`, `Cron`, `alarm`, `sleep` finds only: `Schedule` used as the restart policy of `Program.supervise` (`Program.ts:346-365`), and the Cloudflare runner's alarm.
- The glossary says the same: a schedule is "designed, not built yet: there is no `Program.schedule` today" (`kalfa/program/GLOSSARY.md:102-108`).
- Timers exist. `Process.startTimer(at | length)` sets a timer on the process's own state and answers a ref; `Process.cancelTimer(ref)` ends one (`kalfa/program/src/Process.ts:309-317`). The point is "fixed once, when the call is saved, so a step run again gets the same ref and point". A process "sets only its own" timer (`GLOSSARY.md:330-333`).
- A `Timeout` message carries the ref and the time it was set for, never the time it fired (`src/internal/timers.ts:11`). "It never comes early. After the process was not running it comes late, once" (`GLOSSARY.md:335-338`). So a saved timer already means "a missed time fires once, late". This is the repo's own answer to missed runs for a single timer.
- The Cloudflare runner (`src/cloudflare/internal/runner.ts:1-14`, `:492-532`): a Durable Object with "one alarm", set at each wake to the earliest of every hosted process's earliest timer, now plus `recheck`, now when more work is waiting, and now plus `retry` after a Ledger failure; with no hosted process, no alarm. A wake first sets the alarm `retry` ahead, "so a wake cut anywhere is found again". The alarm port is `{ set, get, clear }` (`src/cloudflare/internal/hosted.ts:56-60`).
- Row state: one row per hosted process, `hosted/<name>` keys in the object's storage (`hosted.ts`). That is where a "stopped by a person" fact could sit next to the process rows. (My reading.)
- Node.js: I did not look for a Node runner's timer path (unconfirmed).
- Issue 3375's resolution: `Program.schedule` wraps one program like `Program.supervise`; the rhythm is an Effect `Schedule`; overlap and missed starts are the wrapper's options; "run" alone is not a word here. It leaves open how a schedule behaves when the Cloudflare runner sleeps between wakes.

## What the four makers say, side by side

- What starts at boot:
  - OTP: a build input (`.rel`, then a boot script); the list is fixed before the node starts.
  - Discord: nothing. The process connects when it runs.
  - Cloudflare: a deploy does not start processes; an alarm or a request wakes an object.
- "A person stopped it" surviving a restart:
  - OTP: not in the base system. A supervisor keeps "off but declared" in its memory only, and `init/1` wipes it on a supervisor restart. A hot upgrade keeps it.
  - Quantum: with a store, the store is the truth and the config is ignored.
- A schedule's state: pure rhythm plus one saved time (Effect `Schedule.toStep` with a saved `now`; Quantum `last_execution_date`; ClusterCron's persisted next message).
- Missed runs: ClusterCron drops those older than `skipIfOlderThan` (1 day); Quantum replays with a store; Oban and Cron Triggers skip.
- A run's identity: ClusterCron names it by scheduled time; Oban by job row; Quantum and erlcron by an anonymous process under a named job.

## What this cannot tell us

- Whether a stopped OTP application restarts at node restart is read from the boot script and controller source, not a sentence in the docs.
- Not read: how the audit log's `user_id` is filled for `BOT_ADD`, what happens to a bot when its adder leaves, and events a bot misses while offline.
- Cloudflare: what an alarm set in the past does, what happens to an alarm that came due during an outage, and whether an alarm survives a deploy are not stated on the pages I read.
- Cloudflare Cron Trigger missed-run behavior is "not documented", not "documented as none".
- Effect: I read `ClusterCron` and `DurableClock` but did not run them. I did not check which storage and runner `ClusterCron` needs on a Durable Object or on Node.js.
- Quantum's catch-up is read from the clock and broadcaster source, not run. erlcron's missed-run and overlap behavior is from the README and one source file.
- Oban was read at v2.24.3 on `main`; older versions may differ. I did not read Oban Pro.
- Not covered by design: Unix, systemd, cron, Kubernetes and Temporal.
