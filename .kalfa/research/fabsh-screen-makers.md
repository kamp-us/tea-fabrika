---
summary: How 21 makers (chat bots, shells, process lists, run views, apps with a pointer, standards, and three trades outside software) handle eight parts of a shared room where people and agents start, watch and steer work; where they agree, where they split, one section per maker with checked quotes, and what we could not find.
---

# How the makers solve the shared room

Question: how do the makers solve one shared room where several people and several agents start work, watch it run, and step in? The room has eight parts: (1) a running log of events, (2) a question that stops the work until one person answers, (3) a "no" that only the person who typed a line sees, (4) a plain notice that blocks nobody, (5) a part of the work that ended or crashed, (6) a list of running processes with a name, a lasting id, a per-life id and a state, (7) a sign that a person or an agent is typing or working, (8) a line that two actors are behind at once (a person and their agent).

Read this before you write principles for the screen. It feeds step 2 of the design study. The first part says what the makers agree on, per part, before any opinion. The second part is one section per maker. The last parts list what we did not find and what this cannot tell us.

Method: one agent read first-party pages on 2026-12-14 (official docs, man pages, standards, design guidelines, government and manufacturer papers). It saved each page as text and checked every quote below against that text. Some sites build their pages with scripts, so for those the text came from the maker's own data files: Discord's docs from Discord's public docs repository (https://github.com/discord/discord-api-docs), Apple's guidelines from the JSON that Apple's site loads. No secondary write-up is used for a claim. Search results found some URLs, but only a page that was fetched and read counts.

Words: "ephemeral" means a message shown to one person only (Discord, Slack), but Linear uses it for something else (see Linear). "Per-life id" is an id that changes each time a thing starts again, so an old run and a new run never get mixed up. "Actor" is a person or an agent. "Alert" is a thing that interrupts. "Status" is a thing that informs and does not interrupt.

Scope note: the brief asked for 12 to 15 makers and also named more than 15. All named makers were read, some paired (`ps` with `top`, the two sound and light desks), so the file has 21 sections. Each section is short.

**Headline:** the makers agree on shape more than on detail. Most keep three kinds of message apart: one that stops work, one that tells you something, and one that is only for you. The ones that run long work keep a name, a lasting id and a per-life id apart, and the ones that skip the per-life id show the bug it causes. They split on one big thing: whether the log is the truth (Temporal) or only a view of something else (almost everyone).

## What the makers agree on, per part

### 1. A running log of events

Agree:
- **The log is ordered and you read the end of it.** The W3C says a log is a place "where new information is added in meaningful order" and "only to the end of the log, not at arbitrary points" (ARIA `log`). Temporal's event history is "An append-only log of Events". GitHub's run log, `systemctl status` (journal lines under the unit), and chat channels work the same way.
- **The log is searchable and has a typed entry.** GitHub lets you search a job's log. Temporal gives every entry a type (`ActivityTaskFailed`, `ActivityTaskTimedOut`) and offers four views of the same history: Timeline, All, Compact, JSON.
- **A log has a size limit and a way to start a new one.** Temporal ends a run past 51,200 events and offers Continue-As-New. Slack stops a stream after 10 minutes. Discord's reply token lasts 15 minutes.

Split:
- **Truth or view.** Temporal rebuilds state from the log. Discord, Slack and GitHub keep state elsewhere and show a log of it.
- **Can an entry change?** Slack and Discord let a bot edit a posted message (`chat.update`, edit followup). Temporal never edits an entry. A new entry is added.
- **One log or many.** GitHub and Buildkite keep one log per job. Chat keeps one per room. Temporal keeps one per run.

### 2. A question that stops the work until one person answers

Agree:
- **Blocked is a named state that everyone can see.** GitLab: "The pipeline shows a status of blocked." Linear has a session state `awaitingInput`. Buildkite pauses the build and shows a dialog.
- **A named set of people may answer, and one answer is enough.** GitHub: "Only one of the required reviewers needs to approve the job for it to proceed." Buildkite has `allowed_teams`.
- **The answer can carry data.** Buildkite block steps take form `fields` and pass the answers on as build meta-data. Linear's `select` signal offers options. Discord components and Slack Block Kit carry buttons and menus.
- **Waiting has a clock.** Buildkite: "After a build reaches its maximum lifetime, Buildkite Pipelines rejects attempts to unblock its block steps." Discord's token lasts 15 minutes. Slack's `response_url` works 5 times in 30 minutes. WCAG 2.2.1 says a time limit must be turned off, adjusted, or extended with a warning of at least 20 seconds.
- **A shell gives the oldest version.** A background job that reads the terminal is stopped, and the user later brings it forward (`fg`).

Split:
- **How much stops.** Buildkite's block step stops everything after it. Buildkite's input step "doesn't create any dependencies". GitLab splits manual jobs into optional and blocking. Linear blocks only the session. Bash blocks only the one job.
- **Who may answer.** Buildkite and GitHub limit it to teams or reviewers. GitHub can bar the person who started the run (see part 8). Discord and Slack docs do not say who may press a component button (see Not found).
- **No or yes.** GitHub has Approve and Reject; reject fails the whole run. Linear has no reject. A reply in free text just dismisses the question.

### 3. A "no" that only the person who typed the line sees

Agree:
- **Private is a flag on the message, set when it is sent.** Discord: `EPHEMERAL` means "this message is only visible to the user who invoked the Interaction". Slack: "visible only to a single user in a conversation".
- **Private suits small replies.** Slack names them: "command acknowledgments, inline errors, confirmations".
- **A private message cannot be made public later.** Slack: "A message's type cannot be changed from ephemeral to in_channel."
- **Private messages are not kept.** Slack: "they disappear when that user reloads or leaves the channel".

Split:
- **Default.** Slack makes a `response_url` reply private unless you set `response_type` to `in_channel`. Discord needs the flag.
- **Who the "no" targets.** Chat tools make the refusal private. GitHub's refusal (Reject) is public and fails the run. Sound and light desks keep a private view (headphone cue, Blind) and never send it to the room.

### 4. A plain notice that blocks nobody

Agree:
- **A tier exists below the alert, and it must not take focus.** ARIA `status`: "advisory information for the user but is not important enough to justify an alert". It must not "receive focus as a result of change in status". WCAG 4.1.3 asks for status messages that reach assistive tools "without receiving focus". The FAA says advisory alerts "do not require immediate flightcrew awareness".
- **A notice can be silent.** Discord's `SUPPRESS_NOTIFICATIONS` flag: "this message will not trigger push and desktop notifications". GitHub's `::notice` writes a note in the log and annotates a file. Apple: show foreground news in a way that is "discoverable but not distracting".
- **Do not repeat yourself.** Apple: "Avoid sending multiple notifications for the same thing".

Split:
- **Where the notice lives.** Linear keeps it in an Inbox until read or snoozed. Apple's short look disappears fast and warns "Avoid using a short look as the only way to communicate important information". Toast's kitchen screen colors a ticket header by age and flashes it.
- **Does the person ever need to look?** The FAA says advisory information belongs "where the flightcrew is expected to periodically scan". Chat tools push a badge.

### 5. A part of the work that ended or crashed

Agree:
- **Ended well and crashed are different states, with a reason.** Erlang: "When a process terminates, it always terminates with an exit reason." systemd has a special `failed` state: "a crash, exiting with an error code or timing out". Temporal writes different events for completed, failed, timed out and canceled. GitHub lists `success`, `failure`, `cancelled`, `timed_out` and `skipped` among run outcomes. Slack requires a custom step to finish with `functions.completeSuccess` or `functions.completeError`.
- **The cause is kept.** systemd: "the cause will be logged for later reference". tmux keeps `pane_dead_status` and `pane_dead_signal`.
- **Somebody gets told.** Erlang sends a `down` signal to monitors. Bash tells you before the next prompt. Linear's session goes to `error`.

Split:
- **Does the dead thing stay on screen?** tmux closes the window unless `remain-on-exit` is set. systemd keeps the failed unit until `reset-failed`. Erlang's list drops the process.
- **Who is told.** Erlang tells only the processes that linked or monitored. systemd and GitHub show it to anyone who looks.
- **Restart.** systemd and Temporal retry on their own and say so. Erlang leaves restart to a supervisor you write.

### 6. A list of running processes with a name, a lasting id, a per-life id and a state

Agree:
- **Three layers of identity, not one.** systemd has a unit name, a `Main PID`, and an `$INVOCATION_ID` ("a randomized, unique 128-bit ID identifying each runtime cycle of the unit"). Temporal has a `Workflow Id` (name, lasting) and a `Run Id` ("unique system-generated"). tmux has names plus ids "unchanged for the life of the session, window or pane". Bash has a job number plus a PID. GitHub has a run `id`, a `run_number` and a `run_attempt`.
- **A bare process id is not safe.** Erlang: "a Pid of a terminated process may be reused as a Pid for a new process after a while."
- **A human name beats an id when you refer to a thing.** Bash lets you write `%ce` for a job "whose command name begins with 'ce'". Erlang's observer shows the registered name first.
- **State is a short, fixed list.** `ps`: R, S, D, T, Z and others. systemd: six words. Linear: six (`pending`, `active`, `error`, `awaitingInput`, `complete`, `stale`). Erlang: six (`exiting`, `garbage_collecting`, `waiting`, `running`, `runnable`, `suspended`). GitHub: 14 values across status and conclusion.
- **State is shown by more than color.** systemd uses color and shape: "inactive" is a white circle, "active" a green dot, "failed" a red cross. WCAG 1.4.1 says color must not be the only way.

Split:
- **Who picks the lasting name.** Temporal and Erlang let a person choose it. Bash, tmux and GitHub's `run_number` hand out counters.
- **Does a per-life id exist at all?** systemd, Temporal, tmux and GitHub have one. Bash, `ps` and Erlang do not, and the Erlang manual admits the id comes back.
- **Can the per-life id change under you?** Temporal: "The current Run Id is mutable and can change during a Workflow Retry." Do not use it as the key.

### 7. A sign that a person or an agent is typing or working

Agree:
- **It expires by itself.** Discord: a typing indicator "expires after 10 seconds". Slack's agent status "is thinking..." has "A two minute timeout" that "will cause the status to be removed if no message has been sent". Apple: "All progress indicators are transient".
- **It is not part of the record.** Linear's ephemeral activities "will be replaced when the next activity arrives". Figma's cursor message is "temporary".
- **An unknown wait gets a plain sign.** Apple's indeterminate indicator, Discord's `LOADING` flag, and Slack's `chat.startStream` all say that the work is on and the end is unknown. Where the end can be told, Apple says "use a determinate progress indicator" when possible.

Split:
- **Human and agent get different channels.** Slack has a `user_typing` event for people and `assistant.threads.setStatus` for agents. Discord has a typing route that both use.
- **Is it an event?** Discord fires a gateway event `Typing Start`. Linear does not make a log entry of an ephemeral activity.
- **Who sees it.** Slack sends `user_typing` "to all members of a channel". Figma shows cursors to everyone in the file.

### 8. A line that two actors are behind at once

Agree (thin, only Linear speaks to it head on):
- **The person stays the owner and the agent is a second name.** Linear: "The assignee remains responsible for the work, while the agent contributes on their behalf."
- **Acting as the app and acting as the user are different tokens.** Linear: with `actor=app`, "actions performed with the received OAuth token will come from the app itself". Slack: "Your app uses a bot token to perform actions as itself."
- **The person's views keep the delegated work.** Linear: delegated issues "still appear" in My issues.

Split:
- **Display.** Linear lets an app post "createAsUser" with a custom name and icon. Slack and Discord show the bot as itself.
- **Self-review.** GitHub can bar the initiator from approving: "users who initiate a deployment cannot approve the deployment job". That is a rule about two roles on one run, a cousin of this part.

## One section per maker

### Discord

Pages: https://discord.com/developers/docs/interactions/receiving-and-responding, https://discord.com/developers/docs/resources/message, https://discord.com/developers/docs/resources/channel, https://discord.com/developers/docs/events/gateway-events, https://discord.com/developers/docs/components/overview.

What it does:
- Parts 2 and 3: an interaction is the message a bot gets when a person uses a command or presses a component, and it carries "identifying information about the component that was used". The bot "must send an initial response within 3 seconds", and the token "valid for 15 minutes". Message flag `EPHEMERAL`: "this message is only visible to the user who invoked the Interaction".
- Part 7: a deferred answer (type 5) is "ACK an interaction and edit a response later, the user sees a loading state". Message flag `LOADING`: "this message is an Interaction Response and the bot is "thinking"". Typing: "Post a typing indicator for the specified channel, which expires after 10 seconds", and it fires a Typing Start event on the gateway.
- Part 4: `SUPPRESS_NOTIFICATIONS`: "this message will not trigger push and desktop notifications". The page adds that it will "only cause a notification badge".
- Parts 2 and 4 together: the components page says messages must carry the `IS_COMPONENTS_V2` flag, and that it "disables traditional content and embeds". A message that holds a question is built from parts, not from text.

What does not carry over:
- A bot has to answer in 3 seconds or lose the token. A room that runs long work needs the deferred answer by design, not as an add-on.
- Ephemeral here means private and temporary. Linear uses the same word for "replaced next". Use two words.
- The page does not say how long an ephemeral message lasts, or whether another person can press a button on it (see Not found).

### Slack

Pages: https://docs.slack.dev/messaging/sending-and-scheduling-messages/, https://docs.slack.dev/interactivity/handling-user-interaction, https://docs.slack.dev/block-kit/, https://docs.slack.dev/workflows/workflow-steps, https://docs.slack.dev/reference/methods/assistant.threads.setStatus, https://docs.slack.dev/reference/events/user_typing.

What it does:
- Part 3: ephemeral messages "are visible only to a single user in a conversation, and they disappear when that user reloads or leaves the channel". On `response_url`: "By default, a message published via response_url will be sent as an ephemeral message". Visibility is fixed: "Once a message is issued, it retains its visibility quality for life."
- Part 2: every interaction needs an "Acknowledgment response" within 3 seconds, or "the Slack user who interacted with the app will see an error message". Later replies go through `response_url`, up to "5 times within 30 minutes".
- Part 7: "Status of the specified bot user, e.g., 'is thinking...'." with a two minute timeout. The page also says `agents.sessions.setStatus` replaces this method. For people: "The user_typing event is sent to all members of a channel when a user is typing a message in that channel."
- Part 1 and 7 for agents: three methods (`chat.startStream`, `appendStream`, `stopStream`) give a stream that "times out 10 minutes after it starts". Block Kit's agent sessions list status indicators "processing", "active", "suspended" and "closed", and "Stop buttons: Allow users to interrupt agent work".
- Part 5: workflow steps "must finish by calling either the functions.completeSuccess method or the functions.completeError method".

What does not carry over:
- A private message that disappears on reload is a poor home for a refusal you may want to read again. NN/g says to keep what the person typed (see NN/g).
- Slack's states for an agent session (four words) differ from Linear's six. There is no standard set.

### GNU Bash (job control)

Pages: https://www.gnu.org/software/bash/manual/html_node/Job-Control-Basics.html, https://www.gnu.org/software/bash/manual/html_node/Job-Control-Builtins.html, https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html.

What it does:
- Part 6: "The shell associates a job with each pipeline. It keeps a table of currently executing jobs, which the jobs command will display." Starting a background job prints `[1] 25647`: job number 1, process id 25647. A person points at a job with `%n`, a prefix of the name, or a substring.
- Part 2, in its oldest form: "The system sends a SIGTTIN (SIGTTOU) signal to background processes which attempt to read from (write to when tostop is in effect) the terminal, which, unless caught, suspends the process." A background job that needs an answer is stopped, and the person brings it forward with `fg` or lets it go with `bg`.
- Part 5: `set -b` makes the shell report "the status of terminated background jobs ... immediately, rather than before printing the next primary prompt".
- Part 6 state: `jobs -r` shows running jobs and `jobs -s` stopped ones. `jobs -n` shows only jobs "that have changed status since the user was last notified".

What does not carry over:
- A job number belongs to one shell session. It is not a lasting id.
- Only the foreground job can read the terminal. A room with many people and agents has no single foreground.
- The notice of a finished job comes at the next prompt. A shared room has no one prompt.

### `ps` and `top`

Pages: https://man7.org/linux/man-pages/man1/ps.1.html, https://man7.org/linux/man-pages/man1/top.1.html.

What they do:
- Part 6: `ps` "displays information about a selection of the active processes" and "If you want a repetitive update of the selection and the displayed information, use top instead." The default columns are process id, terminal, CPU time and command name. `lstart` shows when the process started, which tells two processes with one pid apart.
- Part 6 state: one-letter codes, among them "R running or runnable", "S interruptible sleep (waiting for an event to complete)", "T stopped by job control signal", "Z defunct ("zombie") process, terminated but not reaped by its parent". Extra characters add detail: "+ is in the foreground process group".
- Part 5: the zombie is a crash or end that no one has collected, and it stays in the list until the parent acts.
- `top` makes a list that refreshes, with a summary area, a column header and a task area, and an input and message line between.

What does not carry over:
- One letter per state is dense and made for experts. It fails a first-time reader.
- Both show a snapshot or a refresh. Neither shows who asked for the process.

### tmux

Page: https://man.openbsd.org/tmux.1.

What it does:
- Part 6: "Sessions, window and panes are each numbered with a unique ID; session IDs are prefixed with a '$', windows with a '@', and panes with a '%'. These are unique and are unchanged for the life of the session, window or pane in the tmux server." Names are separate.
- Part 4 and 7: `monitor-activity` ("Windows with activity are highlighted in the status line"), `monitor-bell`, and `monitor-silence`, a notice that fires when a window has gone quiet. `activity-action` chooses which windows may interrupt.
- Part 5: "A pane with this flag set is not destroyed when the program running in it exits." (`remain-on-exit`, with `failed` to keep only non-zero exits). `pane_dead_status` and `pane_dead_signal` record the end.
- Part 6 in a shared setting: "all sessions are managed by a single server", and a session is shown by a client. A client can be read-only: "only keys bound to the detach-client or switch-client commands have any effect".

What does not carry over:
- The manual does not describe a sign for who is typing.
- Alerts are per window, not per person.

### `systemctl status` (systemd)

Pages: https://www.freedesktop.org/software/systemd/man/latest/systemctl.html, https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html.

What it does:
- Part 6, the closest match to the brief: a unit name, a `Main PID`, a state line `Active: active (running) since ...`, and `$INVOCATION_ID`: "A new ID is assigned each time the unit changes from an inactive state into an activating or active state, and may be used to identify this specific runtime cycle, in particular in data stored offline, such as the journal."
- Part 6 state: `inactive`, `failed`, `activating`, `deactivating`, `maintenance`. "The dot ("●") uses color on supported terminals to summarize the unit state at a glance. Along with its color, its shape varies according to its state".
- Part 5: "A special "failed" state is entered when the service failed in some way, such as a crash, exiting with an error code or timing out." `reset-failed` clears it. `is-failed` is a yes or no test.
- Part 1: the last journal lines sit under the unit.
- The page is honest about scope: status shows "the current invocation of the unit (if it is running) or the most recent invocation". Earlier invocations come from `journalctl`.

What does not carry over:
- Units are declared files, not things a person starts by typing a line.
- One status screen is for one reader. There is no part for a second reader to answer a question.

### Erlang (observer and process list)

Pages: https://www.erlang.org/doc/apps/observer/observer_ug.html, https://www.erlang.org/doc/system/data_types.html, https://www.erlang.org/doc/system/ref_man_processes.html, https://www.erlang.org/doc/apps/erts/erlang.html.

What it does:
- Part 6: the Processes tab lists "Pid", "Description - Registered name, process label or initial function", reductions, memory and "MsgQ - The length of the message queue for the process". Name first, id for the machine.
- Part 6 state: `process_info` status is one of `exiting`, `garbage_collecting`, `waiting` (for a message), `running`, `runnable`, `suspended`.
- The id lesson: "Pids are unique among processes that are alive on connected nodes. However, a Pid of a terminated process may be reused as a Pid for a new process after a while."
- Part 5: a process "terminates with an exit reason", and a monitor receives a `down` signal "sent by a monitored process or port that terminates". Normal means the reason is the atom `normal`.
- Part 2: processes wait on messages, so "waiting" is a normal, healthy state and shows as a state in the list.

What does not carry over:
- Observer is for developers and shows reductions and heaps. A room's reader wants to know who is waiting on whom.
- The id reuse is the cleanest warning in this file: a list keyed by pid alone shows a new process under an old one's history.

### GitHub Actions

Pages: https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/reviewing-deployments, https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments, https://docs.github.com/en/actions/monitoring-and-troubleshooting-workflows/using-workflow-run-logs, https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands, https://docs.github.com/en/rest/actions/workflow-runs.

What it does:
- Part 2: "You can approve or reject jobs awaiting review." The reviewer can "leave a comment". To approve, "click Approve and deploy." "To reject the job, click Reject. If a job is rejected, the workflow will fail." The environment can be set so you "will not be able to approve a deployment from a workflow run you initiated".
- Part 2 limits: "You can list up to six users or teams as reviewers." "Only one of the required reviewers needs to approve the job for it to proceed." A wait timer can delay a job from 1 minute to 30 days and is a delay, not a deadline to answer.
- Part 1: "You can view, search, and download the logs for each job in a workflow run." Search covers only expanded steps.
- Part 4: `::notice`, `::warning` and `::error` write a message to the log and create an annotation. The first two do not stop anything.
- Part 6: a run has an `id`, a `run_number` and a `run_attempt`. The status filter lists `queued`, `in_progress`, `waiting`, `pending`, `requested`, `completed`, plus conclusions such as `cancelled`, `timed_out`, `action_required`. "Only GitHub Actions can set a status of waiting, pending, or requested."

What does not carry over:
- The approver sees a button on a run page. There is no way for the approver to ask a question back.
- A rejected job fails the whole run. A room may want a "no" that is just an answer.

### Buildkite

Pages: https://buildkite.com/docs/pipelines/configure/step-types/block-step, https://buildkite.com/docs/pipelines/configure/step-types/input-step.

What it does:
- Part 2: "A block step is used to pause the execution of a build and wait on a team member to unblock it using the web or the API." It can carry a `prompt`, `fields`, and `allowed_teams`. Answers are "available to subsequent steps in the pipeline in the build meta-data".
- Part 2 split, the best model of stopping all work versus some: a block step creates dependencies before and after it. "An input step is functionally identical to a block step, however an input step doesn't create any dependencies". An input step "block[s] your build from completing, but do not automatically block other steps from running unless they specifically depend upon it."
- Part 2 state: `blocked_state` sets whether the build shows as `passed`, `failed` or `running` while blocked, and the GitHub check conclusion becomes `action_required`.
- The clock: "After a build reaches its maximum lifetime, Buildkite Pipelines rejects attempts to unblock its block steps. Overdue builds are processed in the background, so a build can still appear blocked after unblocking is no longer allowed." The screen can lie for a while.

What does not carry over:
- There is no way to decline. You unblock or you leave it.
- The page warns "Don't store sensitive data in input steps", because answers become plain meta-data. A room's answers need the same care.

### GitLab (manual jobs)

Pages: https://docs.gitlab.com/ci/jobs/job_control/, https://docs.gitlab.com/ci/jobs/job_rules/.

What it does:
- Part 2: "You can require that a job doesn't run unless a user starts it. This type of job is called a manual job." Manual jobs "can be either optional or blocking".
- Optional: "The status does not contribute to the overall pipeline status. A pipeline can succeed even if all of its manual jobs fail."
- Blocking: "The pipeline stops at the stage where the job is defined. To let the pipeline continue running, run the manual job." "The pipeline shows a status of blocked." A merge request "can't be merged with a blocked pipeline".
- "Run a manual job" requires "permission to merge to the assigned branch". You may "specify variables when running manual jobs".

What does not carry over:
- A manual job is a start button, not a question the work asks. The work has not begun when it waits.
- Manual jobs "display as skipped when the pipeline starts", which can hide the pending choice. A notice in the room should not hide this way.

### Temporal (web UI)

Pages: https://docs.temporal.io/workflow-execution/event, https://docs.temporal.io/workflow-execution/workflowid-runid, https://docs.temporal.io/sending-messages, https://docs.temporal.io/encyclopedia/workflow-message-passing, https://docs.temporal.io/web-ui.

What it does:
- Part 1: "The Temporal Service tracks the progress of each Workflow Execution by appending information about Events ... to the Event History". "An append-only log of Events for your application." "Event History is durably persisted by the Temporal Service, so your application state survives crashes or failures." The web UI shows it as Timeline, All, Compact ("A logical grouping of Activities, Signals and Timers") and JSON.
- Part 6: "Each Workflow Execution is associated with a user-defined Workflow ID" and "each run will have a unique system-generated Run ID." At most one open execution has a given Workflow Id.
- Part 2 and 8: "Signals are asynchronous write requests. They cause changes in the running Workflow, but you cannot await any response or error." An Update "is synchronous". A person's answer to a waiting workflow is a Signal.
- Part 5: separate events for failure, timeout and cancel, and "Activity Task retry" is scheduled for a retryable failure.
- A workflow that has "five consecutive task failures or timeouts" is flagged, and the flag clears when a task succeeds.

What does not carry over:
- The UI is for operators who debug. It does not ask a person a question in the flow.
- A signal returns nothing, so a room that wants to show that an answer arrived must add that.

### Linear

Pages: https://linear.app/developers/agent-interaction, https://linear.app/developers/agent-signals, https://linear.app/docs/assigning-issues, https://linear.app/developers/oauth-actor-authorization, https://linear.app/docs/inbox.

What it does:
- Part 6 state: "Agent sessions can have one of 6 states: pending, active, error, awaitingInput, complete, stale." "Linear tracks session lifecycle automatically based on the last emitted activity." A new session needs an activity "within 10 seconds to avoid the session being marked as unresponsive".
- Part 1: an agent speaks by emitting five kinds of activity: `thought`, `elicitation`, `action`, `response`, `error`. `elicitation` "Requests clarification or confirmation from the user."
- Part 2: the `select` signal offers options, and "Users aren't required to pick an option". A reply in free text dismisses the question. The `auth` signal shows a link until a newer activity arrives.
- Part 7: "Ephemeral activities are displayed temporarily, and will be replaced when the next activity arrives from the agent." Only thoughts and actions may be ephemeral.
- Part 5: the `stop` signal "instructs the agent to halt work immediately" and the agent must then send a final `response` or `error`.
- Part 8: "Delegate an issue to an agent while keeping a human teammate as the assignee. The assignee remains responsible for the work, while the agent contributes on their behalf." Also `actor=app` and `createAsUser`.
- Part 4: the Inbox is "your notification center". A priority tab separates "notifications that need your attention from other updates".

What does not carry over:
- Linear's session is one agent for one issue. A room has many agents and many people on one stream.
- Its "ephemeral" is not private. It means "will be replaced". Do not borrow the word.
- Not read: the product changelog (see Not found).

### Figma

Pages: https://help.figma.com/hc/en-us/articles/1500004362321-Guide-to-FigJam, https://www.figma.com/blog/how-figmas-multiplayer-technology-works/.

What it does:
- Part 7: "Press / and start typing to display a temporary message in your multiplayer cursor in a file".
- Part 4 and 2: Spotlight: "all collaborators viewing a file are notified you've requested they follow you." The others "have a few seconds to ignore your request before being shown your view of the file." A short, ignorable pull.
- Part 1 scope: the blog says the multiplayer system syncs only the document. "We also sync changes to a lot of other data (comments, users, teams, projects, etc.) but that is stored in Postgres, not our multiplayer system". Presence and the document log are different channels.
- Part 8 in effect: "A conflict happens when two clients change the same property on the same object, in which case the document will just end up with the last value". Two actors on one line need a rule for who wins.

What does not carry over:
- Presence in Figma shows where a person looks, not what a person asks. It has no question that blocks.
- The help articles for presence on the file toolbar did not load as readable text (see Not found).

### Apple Human Interface Guidelines

Pages: https://developer.apple.com/design/human-interface-guidelines/alerts, https://developer.apple.com/design/human-interface-guidelines/notifications, https://developer.apple.com/design/human-interface-guidelines/progress-indicators.

What it does:
- Parts 2 and 4: "Use alerts sparingly. Alerts give people important information, but they interrupt the current task to do so." "Avoid using an alert merely to provide information." An alert has "a title, optional informative text, and up to three buttons". A title should "describe what happened, the context in which it happened, and why". Avoid "Error".
- Part 3: "Avoid displaying alerts for common, undoable actions". Only an uncommon destructive action "that they can't undo" needs one.
- Part 4: "Use an alert ... to display an error message" is the notifications page's rule that errors are not notifications. "Avoid including sensitive, personal, or confidential information in a notification."
- Part 7: "All progress indicators are transient". The page prefers determinate where it can, and a spinner (activity indicator) for "a background operation".
- A badge is "a small, filled oval containing a number" that goes away once the unread items are handled.

What does not carry over:
- Apple's alert is modal. A shared room cannot freeze the screen for one person's question.
- One person, one device. Nothing here covers two readers of one alert.

### Nielsen Norman Group (NN/g)

Pages: https://www.nngroup.com/articles/visibility-system-status/, https://www.nngroup.com/articles/error-message-guidelines/, https://www.nngroup.com/articles/ten-usability-heuristics/.

What it says:
- Part 7 and the whole screen: "Ideally, systems should always keep users informed about what is going on, through appropriate feedback within reasonable time."
- On command lines, the nearest to a shell screen: "In contrast to direct-manipulation UIs, command-line interfaces do not display the current state of the system, nor do they give immediate feedback."
- Feedback "reduce[s] uncertainty", and stops a person "tapping the same button multiple times because they weren't sure if the first time worked".
- Parts 3 and 5: error messages should be "highly visible, provide constructive communication, and respect user effort". "Offer constructive advice." "Preserve the user's input." "never use exclusively color or animation to indicate errors."
- "Avoid technical jargon" and "Concisely and precisely describe the issue".

What does not carry over:
- These are rules of thumb tested on single-person web and app tasks. They say nothing about two readers, and nothing about agents.

### WCAG 2.2

Pages: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html, https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html, https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html, https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html, https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html, https://www.w3.org/WAI/WCAG22/Understanding/interruptions.html, https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html.

What it says (the "Understanding" pages explain the criteria and are not the criteria text itself):
- 1.4.1 Use of Color (A): "Color is not used as the only visual means of conveying information, indicating an action, prompting a response, or distinguishing a visual element."
- 1.4.3 Contrast (Minimum) (AA): "The visual presentation of text and images of text has a contrast ratio of at least 4.5:1", with 3:1 for large text.
- 2.1.1 Keyboard (A): "All functionality of the content is operable through a keyboard interface without requiring specific timings for individual keystrokes".
- 2.2.1 Timing Adjustable (A): a limit must be turned off, adjusted, or extended; extend means "the user is warned before time expires and given at least 20 seconds to extend the time limit with a simple action". There is a real-time exception.
- 2.2.2 Pause, Stop, Hide (A): "For moving, blinking, scrolling, or auto-updating information", the user can pause, stop or hide it.
- 2.2.4 Interruptions (AAA): "Interruptions can be postponed or suppressed by the user, except interruptions involving an emergency." Emergencies include "data loss, loss of connection".
- 4.1.3 Status Messages (AA): the aim is to tell people about changes "in a way that doesn't unnecessarily interrupt their work". A status message gives "the success or results of an action, on the waiting state of an application, on the progress of a process, or on the existence of errors".

What does not carry over:
- These are floors for pages. They do not say how many things may update at once. A busy room hits 2.2.2 and 2.2.4 constantly.
- Level AAA (2.2.4) is not required by most laws, so a team has to choose it.

### ARIA roles `log`, `status`, `alert` (W3C)

Page: https://www.w3.org/TR/wai-aria-1.2/.

What it says:
- `log`: "A type of live region where new information is added in meaningful order and old information may disappear." Examples "include chat logs, messaging history, game log, or an error log". It has an "implicit aria-live value of polite".
- `status`: "advisory information for the user but is not important enough to justify an alert, often but not necessarily presented as a status bar". Authors "SHOULD ensure an element with role status does not receive focus as a result of change in status." Implicit `polite`.
- `alert`: "important, and usually time-sensitive, information". "Alerts are assertive live regions, which means they cause immediate notification for assistive technology users." Authors "SHOULD NOT require users to close an alert". If focus must move, "the author SHOULD use alertdialog instead of alert".
- `alertdialog` is the one that takes an answer: "Unlike alert, alertdialog can receive a response from the user."

So the W3C already has three levels for parts 1, 4 and 2, in that order: `log` for the stream, `status` for the notice, `alert` for the interrupt, `alertdialog` for the question.

What does not carry over:
- These are page roles. They say how a screen reader hears a change. They do not say who the message is for.
- "Old information may disappear" is true of a chat log. A record that must last needs a record, not a live region.

### Cockpit warnings (FAA and NASA)

Pages: https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC_25.1322-1.pdf (flightcrew alerting, an FAA advisory circular), https://ntrs.nasa.gov/citations/19890016609 (a NASA report on glass cockpits), https://ntrs.nasa.gov/citations/19910001626 (a paper on one maker's flight deck design).

What it teaches:
- Part 4 and 2, levels: "All flight deck alerts must be prioritized into warning, caution, and advisory". Colors: red for "warning-alert indications", amber or yellow for "caution-alert indications", and "Any color except red or green for advisory alert indications".
- Warning and caution "must provide timely attention-getting cues ... through at least two different senses". Advisory "are normally provided through a single sense".
- Order: "Prioritize alerts so that the most urgent alert is presented first". Only one voice alert at a time, and a more urgent one "must be interrupted" in.
- A person may hold back an alert ("alert inhibits"), but "Inhibiting an alert is not the same as clearing or suppressing an alert that is already displayed." Where a person turns one off by hand, there "should be a clear and unmistakable indication" of it. Inhibits suit "a number of consequential alerts may be combined into a single" one.
- The quiet idea: the NASA report says one design "would remain silent or blank when in normal configuration, and would display information only when abnormal conditions existed", called "quiet, dark cockpit" The flight deck paper says "all annunciators on the overhead panel will be extinguished" and this "immediately confirms to the crew that the panels are correctly configured and that no abnormalities are present."
- "Dark cockpit" does not appear in the FAA circular (see Not found).

What does not carry over:
- A cockpit has two trained pilots, set roles and a checklist. A room has strangers who come and go.
- The silence is safe because machines do the routine work and a fault is rare. If an agent runs a hundred steps and any can fail, a dark screen may be a lie.
- The red, amber and no-red-or-green-for-advisory scheme is tuned to aircraft. Part of WCAG 1.4.1 still applies: color alone is not enough.

### A restaurant kitchen's tickets (Toast kitchen screens)

Pages: https://doc.toasttab.com/doc/platformguide/platformKDSOverview.html, https://doc.toasttab.com/doc/platformguide/adminKitchenDiningRoomReference.html, https://doc.toasttab.com/doc/platformguide/adminRedisplayingTickets.html.

The brief named the ticket rail. No maker publishes the steel rail itself, so this reads the screen that replaced it. The rail is inferred from this, not read.

What it teaches:
- Part 7 and 4: tickets get "Different ticket heading colors based on the age of the ticket", and "A flash animation to indicate a ticket is new or was changed". "Warning Colors" "Defaults to Disabled" and give up to four levels with minute thresholds. "Flash Changes" flash until someone selects the ticket: "To acknowledge the ticket and stop the flashing, you select the ticket."
- Part 6: two kinds of screen, a prep station that shows its own items and an expediter that shows the whole order. "When all items are marked as fulfilled at the prep station, the ticket turns green on the expediter KDS device". A ticket also shows "ALSO AT:" the other stations working on it.
- Part 5: "Recall brings back the ticket you most recently fulfilled on that KDS device." "Unfulfill brings back a specific ticket." A recalled ticket carries a label RECALLED. If an item changes after the kitchen finished the ticket, "the KDS device unfulfills the item and marks the ticket as recalled."
- Sounds go with a new ticket, a change, and a void.

What does not carry over:
- A kitchen has one clock (how long the food has waited) and one owner per station. A room has many clocks.
- Flashing until acknowledged is loud. WCAG 2.2.2 and 2.2.4 push against motion that a person cannot stop.

### Sound and light desks (Allen & Heath GLD, ETC Eos)

Pages: https://www.allen-heath.com/content/uploads/2023/06/GLD-Chrome-User-Guide-AP9989_2.pdf, https://www.etcconnect.com/uploadedFiles/Main_Site/Documents/Public/Video_Tutorial/Eos_Family_L1_Essentials_v3.3.pdf.

What they teach:
- Part 3, a private view that never reaches the room: on the GLD, PAFL "Sends the channel PFL (pre-fade listen) or AFL (after-fade listen) signal to the GLD headphones and monitoring system." The operator listens alone. The ME-1 personal mixer lets performers "control their own monitor mix without using up GLD mix buses."
- Part 3 and 2: on the Eos lighting desk, "Blind allows us to look at what is recorded without affecting what is currently in Live." "When in Blind, you can edit any data ... and changes will not automatically be output to your rig." A color change marks the mode: "Note the background color and command line color change!"
- The catch in Blind: "Edits done in Blind happen Live if the Sub is on." A private edit can still reach the room by another route.
- Part 8, a thin fit: Eos settings are System ("shared on all consoles and users on the network"), User ("specific to a user") and Device ("specific to a device or piece of hardware").
- Part 4 and 7: the GLD default for talkback is "Momentary", a sign that a live voice link is meant to be short and held on purpose. (The page gives only the setting name, so the reading is ours.)

What does not carry over:
- Both desks are run by trained people who rehearse. A room's users are not.
- On a desk the private path is a hardware route. In software a private line is a rule, which can be wrong.
- A desk has no word for a refused command. A wrong move is heard or seen at once.

## Where the makers split, in short

- **Truth in the log or not.** Only Temporal makes the event log the source of state. The rest show a log of state kept elsewhere.
- **Stop all, or stop some.** Buildkite (block step vs input step), GitLab (optional vs blocking), Linear (session only) and bash (one job) each draw the line differently.
- **A "no".** GitHub fails the run on Reject. Chat tools keep a private refusal. Buildkite has no way to decline.
- **Private and temporary.** Slack says it vanishes on reload. Linear uses "ephemeral" for "replaced next". Discord is silent on lifetime.
- **The per-life id.** systemd, Temporal, tmux and GitHub have it. Bash, `ps` and Erlang lack it, and Erlang says its ids come back.
- **Who is shown typing.** Slack broadcasts people typing and sets agent status by a different call. Discord uses one route.
- **Color and silence.** The FAA fixes red, amber and a third color for advisories. WCAG 1.4.1 says color alone is not enough. systemd adds shape.
- **Do not interrupt vs act now.** The FAA wants warnings that use "at least two different senses". WCAG 2.2.4 and Apple want interruptions kept rare and postponable.

## Not found

Each item below was looked for on a first-party page and not found there, so it is not stated as fact above.

- **Discord:** who may press a component button on a message that another person triggered, and how long an ephemeral message stays. The pages fetched are silent. The Discord docs also have no page on how typing looks to the other person; only the route and the event.
- **Slack:** whether the `user_typing` event is open to current apps. The page gives the event shape and no scope or app-type limit. A named human reviewer for an agent's step is not in the pages fetched.
- **GitLab:** the exact wording for a pipeline that passed with warnings on an allowed failure. The pipeline and job pages fetched do not give it.
- **GitHub:** a deadline on an approval that waits. The pages fetched give a wait timer (a delay) and do not give a rule that fails a run after a set number of days of waiting.
- **Figma:** a plain statement of who is in the file shown as avatars and cursors. A search summary said so, but no page we fetched printed it, so it is left out. The help articles for observation and cursor chat returned "page not found" at the addresses we guessed. The only presence text we read is on the FigJam guide.
- **Linear:** the changelog was not read, so no claim about what the activity feed or status looked like in the past or how it changed. We read only the docs and the developer pages.
- **Apple:** a page about "status" as its own component. We read alerts, notifications and progress indicators only.
- **FAA circular:** the words "dark cockpit". The circular does not use them. The term is from the NASA report and the flight deck design paper. The circular does set the levels, colors and inhibits.
- **Restaurant kitchen:** no first-party page on the physical ticket rail, so what is said about it above is inferred from the kitchen screen manuals.
- **Typing in an agent room:** no maker documents a typing sign for two actors at once (a person and their agent on one line).
- **Who may see a log line:** none of the run views (GitHub, Buildkite, GitLab, Temporal) says how to hide one line of a shared log from one reader. They hide a whole log, or a secret by masking (GitHub `add-mask`, not read in full).

## What this cannot tell us

- **Whether any of it works for this room.** The makers solve their own problem: one person at one screen, or a small team on a run page. None of them has a room where many people and many agents start and steer work together on one stream. Where we say "agree", we mean they agree on their cases.
- **How it feels.** These are docs and manuals. They say what is built, not how well it works. We watched no one use any of it.
- **Whether the docs match the product.** A doc can be out of date, and some Figma and Slack pages are old. Slack's own page says one status method has been replaced.
- **How much of a rule is a law and how much is taste.** WCAG and the FAA circular are rules. Apple's and NN/g's pages are advice. We did not weigh them against each other.
- **The three outside trades are hints.** A cockpit, a kitchen and a sound desk are run by trained people in a fixed role. The kitchen screen is a stand-in for the rail. None of them has a software agent in it.
- **Anything after 2026-12-14.** Pages change. The dates of our reads are the only dates we know.
- **Quotes were checked against saved text, not seen in a browser.** For Discord and Apple the text came from the maker's data files, not the rendered page.
