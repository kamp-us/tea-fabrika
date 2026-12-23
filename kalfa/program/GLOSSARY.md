# Program

What a program is, how it runs as processes, and what happens when one fails. Only words a program's author sees are here; how tea runs a program underneath is tea's.

## Language

**Program**:
A named piece of work. `Program.make` makes a callable **program** or its **declaration**. The host binds
a **declaration** and its **implementation** to get the callable **program**.
_Avoid_: Machine; actor, which is anything `@` reaches (fabsh)

**Declaration**:
The named schemas, direct actions and service requirements a caller can inspect before starting a program.
_Avoid_: Manifest, implementation

**Implementation**:
The callbacks that supply a declaration's init, input handlers, timeout handler and output projection.
_Avoid_: Declaration, process

**Direct action**:
Work a program's startup or an input can do itself.
_Avoid_: Permission, guaranteed result

**Service requirement**:
An operation and the types a host must provide through Effect.
_Avoid_: Grant, live binding

**Offer**:
An operation a program declares it can serve to a role's users, with its version and types.
_Avoid_: Capability, export, implementation, grant

**Shortest interval**:
How often a **process** checks at most for one operation it serves. The **offer** names the argument that sets it, and the
value is the one the process was started with. A step may ask for an answer of this age or older, never a fresher one.
_Avoid_: poll limit, rate limit

**Program version**:
The full hash of one **program**'s source, resolved dependencies and build settings. The host build supplies it
beside the declaration and implementation. Deployment revisions and bundle hashes are separate.
A job keeps the versions of its own steps until its **flow** ends. If a version is missing, the job
waits. A borrowed service keeps its own version. The project runner can switch a shared service between
**messages** if the new code can read its saved **state**, timers and unread inputs. The **process**
keeps its id and **journal**. Editing a start line alone leaves it on the same version.
_Avoid_: Deploy commit, bundle hash

**Process**:
One running copy of a program, started with its args, with its own states. One program can have
many processes.
_Avoid_: Instance, run

**Args**:
The values a process is started with, declared with one schema or a named schema map. They stay fixed
for the process's whole life.
_Avoid_: Flags, config, options, params

**Init**:
What runs once when a process starts, before its first message. It can set states. If it fails, the
process does not start. A program can have none.
_Avoid_: Setup, constructor

**State**:
One named thing a process remembers between messages, declared once with its schema and its first
value. Each process has its own value, private to that process.
_Avoid_: Model, store

**Input**:
A kind of message a program accepts. A callable program can set its input with `Program.inputs`. A
declaration names each input and its body schema. A message waits in the inbox stream until a step takes it.
_Avoid_: Event stream, mailbox (the inbox stream's job)

**MCP tool**:
An ordinary input offered to a harness under its name, or the operation that reads the latest output.
_Avoid_: Opened input, agent command, Tool (a program's own outside work)

**Not listable** (`NotListable`):
A tool cannot be described to a harness before a session opens.
_Avoid_: Permission denial, refused call

**Message**:
One value that comes from the input stream.
_Avoid_: Msg, event, command, letter

**Output**:
What a process shows from its states. A callable program can set it with `Program.outputs`. A declaration
names each output and its schema, and the implementation supplies one projection.
_Avoid_: View, render, result

**Event**:
Something that happened, which a program emits with `emit` for whoever listens. Each one is kept, in order.
Events go outward: a process's states are saved by the runner, never rebuilt from its events.
_Avoid_: Output (what is true now), message (one value from the input stream), signal, notification; event sourcing

**Room words**:
What a program says in the room about one of its events: a step's result, a notice, a question or an answer. `say` puts
them on the event, and a host reads them with `wordsFrom`. An event can also be **quiet**, which leaves no row.
_Avoid_: Publication, output, row text

**Wait words**:
What a program says it waits for, a list of one-line texts that each follow "Waiting for". `sayWait` puts them on one of
its outputs, and a host reads them with `waitsFrom` for its job list. An empty list waits for nothing.
_Avoid_: Room words (those are about an event, and leave a row), status, blocker

**Error**:
A typed failure of a step. What the step wrote is dropped, the failure is reported, and the process
keeps going.
_Avoid_: Exception

**Answers once**:
A declared program whose events are all final, at least one of them. It can ask a provider with `Program.ask`,
and a refusal ends it. Any other **error** leaves it open.
_Avoid_: one-shot, single-use

**Defect**:
A failure no type expects, a step that interrupts itself among them. It stops the process. A typed error beside a defect is a defect too.
_Avoid_: Crash, panic

**Step**:
Handling one message. What it writes to states is kept together when it ends well, and dropped when
it fails. A confirmed step never runs twice.
_Avoid_: Tick, update, reduce, turn

**Confirmed step**:
A step whose end the journal holds: its writes and any request to finish, or its typed error. A confirmed step never runs
again. A step cut off, or one that ended on a defect, is not confirmed, and the next life runs it
again.
_Avoid_: Committed, acked, done, settled

**Restart**:
A supervised **process** starting again after a **defect** with a new **pid**. It keeps its **id**,
**args**, **journal**, name and healthy children. It runs the interrupted **step** first.
_Avoid_: Retry, respawn, reboot

**Held**:
What a **process** with a kept registration is once its automatic **restarts** have run out: no live **pid**, no new
messages, and all of its own work kept. A **system restart** or a **manual restart** gives it one more life, and a stop
ends it. `ps` calls it `exhausted`.
_Avoid_: Paused (a person's own wait), dead, ended

**System restart**:
One more life the host gives a room's **held** flow by itself, on a saved deadline, with no person. The host gives a few
in a row while the flow gets nothing done, and then leaves it for a repair.
_Avoid_: Manual restart (a person approves that one), retry

**Manual restart**:
One more attempt a person approves with a **passkey** for one **process** and its failed **pid**. The project offers it
for the **root program** or a shared project service after automatic **restarts** run out, never after a deliberate
`stop` or `kill`.
_Avoid_: Fresh start, reset

**Restart offer**:
What the project shows for one **process** and its failed **pid** once automatic **restarts** ran out. It is worked out
from the process's facts each time and never saved, so an approval or a stop takes it away by itself.
_Avoid_: Prompt, alert, request (a request is a **send**), pending restart

**Restart approval**:
The saved decision for one **restart offer**: who approved it, the proof, the time and the one new **pid**. There is
one for each offer, whoever asks and however often.
_Avoid_: Grant (a grant is a permission), token, ticket

**Delivery id**:
The id of the message a step handles. A runner hands in the inbox entry's id; a plain stream's message gets a new one
when it arrives. A step that runs again reads the same id. It is unique among one process's messages, not across
processes.
_Avoid_: Message id, event id, request id, key (a tool's), delivery number (tea's)

**Delivery**:
A message handed to a process with its delivery id and metadata, as a runner reads it from an inbox.
_Avoid_: Envelope, letter, record, Delivery (the context that lands changes)

**Metadata**:
What came with a message beside its body, in slots that other packages own, such as who sent it. The program carries it
to the step and reads none of it. A plain stream's message has none. On the Ledger, it is the inbox entry's metadata,
whole.
_Avoid_: Headers, envelope, context, notes

**Restart policy**:
The `Schedule` given where the **program** is supervised, setting how often and how soon its **process**
restarts automatically. The count resets only when the failed **step** succeeds or returns a typed **error**.
The local project host and a registered Cloudflare host save a finite list of waits in milliseconds.
Each wait allows one restart. Reopening the runner keeps the remaining waits and any deadline already set.
The Cloudflare policy says whether exhaustion ends the process, holds a service or retains a room.
_Avoid_: Retry policy, backoff

**Supervisor**:
What `Program.supervise` makes of a program and a restart policy: it runs like its program, and it starts the
program's process again after a defect, as the policy says. It takes no more combinators. OTP's word, with one
difference: a kalfa supervisor watches one program, not a list of children.
_Avoid_: Supervised program, managed program, guarded program, watchdog

**Schedule**:
The rhythm a process is started on, as one plain program named `schedule`. It stays running, sleeps until each due
time, starts a fresh **child** then and watches it. The program it starts does not know it is scheduled. Its inputs are
`pause`, `resume`, `trigger` and `cancel`. It names each child from its due time, such as `nightly/12-18`: a name for
reading that nobody types. Not a timer: a timer is one message at a set time, which a schedule is built on. Designed,
not built yet.
_Avoid_: Cron job, trigger (as a noun for the schedule; as the name of its input it is right), alarm, timer;
`Program.schedule` (a wrapper that was never built), scheduled job, `ScheduledJob` (the retired app's names)

**Skipped**:
A due time of a **schedule** that passed while the last **child** was still running. No child starts for it.
_Avoid_: dropped, overlapped, missed (a due time lost while the computer slept or the schedule was paused)

**Missed**:
A due time of a **schedule** that was lost because the computer slept or the schedule was paused.
_Avoid_: late, lost, skipped (a due time that passed while the last child was still running)

**Restart log**:
The service that records each restart, each stop and each takeover of a supervised process. It does not decide them;
the restart policy does, and a takeover is never restarted. It records the restart number, the defect's class, the
wait and the time; never the defect's message. In code it is still the `Supervisor` service, and on the Ledger its
records are on `supervisor/<process name>`; both are to be renamed, the stream to `restarts/<process name>`.
_Avoid_: Supervisor (today's name of the service, and `supervisor/<process name>` of its stream), manager

**Recovery**:
After a crash, a process getting back its saved states and running again only the steps that had
not finished. Nothing is replayed from the start.
_Avoid_: Replay, rebuild, restore

**Journal**:
Where a process's steps are saved, so a confirmed step never runs twice. Every process has one,
and the app always picks its backend: memory, which is lost when the app stops, or a ledger, which
is kept. Nothing is picked by default.
_Avoid_: Journal driver, journal store, log

**Journal stream**:
The Ledger stream that holds one process's journal, `journal/<process name>`. The kind comes first,
so every process's journal is found under `journal/`, and a name with `/` in it lands on no other
process's stream.
_Avoid_: Log, history, event stream

**Tool**:
One named piece of outside work a step can use, such as posting a comment or starting a build,
declared once with what it takes, what it answers and how it can fail. Its answer is saved, so a
step that runs again gets the saved answer instead of doing the work again, and it hands the work a
key, so the outside side can tell a repeat. A tool used outside a step is a defect.
_Avoid_: Activity, work, side effect, call

**Tool use**:
One time a step yields a tool. A step's uses are numbered from 1 in the order they start, and a step
that runs again numbers them the same way.
_Avoid_: Call, invocation, activity

**Answer**:
What one tool use ended with, its success or a typed error the tool lists, saved in the journal so a
step that runs again gets it back. A defect is no answer.
_Avoid_: Result, response, reply, outcome

**Key** (a tool's):
The id a **tool use** hands its outside work, built from the **step**'s **delivery id** and the use's number,
so it stays the same each time that use runs. A key is unique only within one **process**, so the installed runner pairs
the key with the caller's **id** for one **send**. The inbox entry has its own **delivery id**.
_Avoid_: Idempotency key, request id, token (a deferred tool's), delivery id

**Deferred tool**:
A tool whose answer comes later, as a message to the program, such as a build's verdict. Until the
answer arrives, the hand-off is sent again on each wake. A hand-off failure the tool lists as an
error is the answer; any other failure is tried again. The work may be done anywhere, on another computer too.
_Avoid_: Ask, owed tool, callback; task, `Task`, `Tasks`, `Executor` (the retired app's names for one call and its
record)

**Token** (a deferred tool's):
What a deferred tool gives its doer to send back with one use's answer. It stays the same across
resends and proves nothing about the sender.
_Avoid_: Key, delivery id, permission, credential

**Open**:
One opening of a process's journal, counted on the journal itself: 1, 2, and so on, each with a
random id. The newest open owns the journal. A restart on the same open is no new open.
_Avoid_: Session, lease, epoch

**Taken over**:
How a process ends when the same process is opened again somewhere else. The newest open owns the
journal, counted by opens and never by clock; the older copy's next save is refused with
`TakenOver`, and its pid ends with the exit reason `taken_over`, without a restart, a down message
or an exit signal.
_Avoid_: Kicked, evicted

**Process name**:
A label chosen at start, with one or more parts joined by `/`, such as `tracker:1` or `ada/scout`.
It stays with the process through restarts. A local flow releases its name after its last owned step ends.
_Avoid_: Address, handle, key; registered name (OTP's: an OTP name is registered later, and lost when its pid dies)

**Pid**:
The id of one life of a process, from its start to its exit. A restart under the same process name
is a new pid.
_Avoid_: Process id, instance id, run id; `ProcessId`, life, process generation (the retired app's names)

**Id**:
The UUID assigned before init at a fresh start, kept across restarts and never used again. A pid is
one life under it, and a fresh start under an old process name is a new id.
_Avoid_: Process id (heard as a pid), lifetime; process name, which is a label

**Exit reason**:
Why a process ended: `normal`, `shutdown`, `killed`, `defect` or `taken_over`. A process that finishes its own
last step successfully without being asked to stop ends with `normal`. A defect's reason
names the error's class, never its message. A monitor or a link on a name with no live process is
answered with `noproc`, an answer and never a way a process ended. A takeover keeps the pid, so
`taken_over` reaches no link and no monitor.
_Avoid_: Exit code, status, cause; `crashed` and `kill` (the retired app's names for `defect` and `killed`)

**Exit signal**:
What one process sends to end another: `shutdown` asks it to stop, `kill` stops it at once.
_Avoid_: Stop request, cancel

**Exit admission**:
The Ledger rule that checks an **exit signal** against the live target and the app's permission check inside the append.
A control's admission receipt records where the signal landed. Only the runner records how the process ended.
_Avoid_: Sending guard, inbox admission

**Follow**:
One **process** observes another by **id** without starting or owning it. The follower sees only
the activity, public **output** and ordered **events** it may read, including those of a **flow**'s steps and
nested **flows**.
_Avoid_: Monitor (reports when one pid ends), feed (a process's own queue)

**First work**:
The first work input a **process** keeps in its journal, even when it refuses the input. A
process can be idle after taking work.
_Avoid_: Receipt, startup, current activity

**Monitor**:
One process's watch on another's pid. When that pid ends, the watcher gets one message with the
exit reason. An exact watch on an old pid returns `noproc` in a down message. On the registered Cloudflare runner the
monitor belongs to the watching pid. It survives sleep and ends when that pid ends. In memory
and on a local Ledger it belongs to the watcher's id and lasts across the watcher's restarts.
_Avoid_: Watch, subscription, listener

**Down message**:
The message a watcher gets once when a pid it monitors ends, with the monitor's ref, the process
name, the pid and the exit reason; or at once, with `noproc` and no pid, when the name had no live
process. A program gets it by listing `Process.Down` among its inputs.
When a registered supervisor records a defect, `owed` says whether it granted that pid a restart.
An absent `owed` leaves the decision unknown.
Under a host's guard, the step that handles it acts for the person its process was working for when it made the
monitor. An **exit message** from a **link** follows the same rule.
OTP's `'DOWN'` message, and the only meaning "down" has.
_Avoid_: Exit notice, death message

**Ref**:
The id a monitor or a timer start answers with. A down message carries a monitor's, so a watcher
can tell its monitors apart and stop one; a timeout carries a timer's, and a cancel names it.
_Avoid_: Monitor id, timer id, timer ref, handle, token

**Link**:
A tie between two processes: when one ends for a reason other than `normal`, the other ends too,
unless it traps exits. A program traps exits by listing the exit message among its inputs; `kill`
cannot be trapped. A link ties two pids: it is gone when either ends, so a restarted process has
none.
_Avoid_: Bind, pair

**Exit message**:
What a process that traps exits reads when a linked pid ends or a signal reaches it,
`Process.Exit`, tagged `exit`, with the pid it came from and the exit reason. The pid is left out
when the app sent the signal.
_Avoid_: EXIT, EXIT tuple, exit event, death notice

**Trap exits**:
To list the exit message among a program's inputs, so a link's end or a `shutdown` signal is a
message it reads, not its end. `kill` is never trapped.
_Avoid_: Trap flag, catch, handle exits

**Flow**:
Steps and edges, as data, and the process of the program `flow` that runs them: it starts each step, hears each
event of its steps, in order, and sends an input where an edge says so. A typed line, a fabsh script and a plan an
agent hands over all become the same data. Step and edge here are fabsh's words: a flow's step is a process it
started, not a step in this glossary's sense.
_Avoid_: Pipeline, workflow, graph, state machine, pipe; run as a noun (the verb stays: a script runs)

**Child**:
A **process** another process or the app started. Ownership follows the parent's **id** across
**restarts**, so reusing its name gives no claim on its children. A **flow** ends its own children
in reverse start order. A service it borrows stays with its own parent.
_Avoid_: Subprocess, worker

**Starter**:
The one whose input caused a process's fresh start. With no input behind an act, a process acts as
its starter. A **child**'s parent is the process that started it, so the two differ: a process handed
to another parent keeps its starter.
_Avoid_: Owner, creator, summoner; parent, which is a process

**Child spec**:
What a start takes: the process name, the program, its args when it has them, and its shutdown
time.
_Avoid_: Options, config, start params

**Shutdown time**:
How long ending a child waits for it to finish before it is killed. Five seconds unless its child
spec says.
_Avoid_: Grace period, timeout, deadline

**Awaiting restart**:
A supervised **process** with no live **pid** while its **restart policy** decides after a **defect**.
A **send** waits for that answer. A yes makes a **restart owed**. A no leaves the
**root program** or a shared project service waiting for a **manual restart**.
_Avoid_: Down (today's name, and the `down` field of the `exited` fact; "down" is only the monitor's message), dying,
crashed

**Restart owed**:
A supervised process between lives: its last life ended on a defect and its restart policy has not
run out. Its name has no live pid. A message sent to its name is kept, and the restarted process
reads it.
_Avoid_: Pending restart, backoff

**Send**:
Handing one **message** to one **process**, in order from the same caller, as in OTP's `send`. The installed runner
keeps the target **id** from the first lookup even if the **process name** changes hands.
A send refused for lack of permission stays refused, so using newly granted access takes a fresh send.
_Avoid_: Tell (Agents' today's name), post, cast, mail; `ProgramMail`, letter (the retired app's names)

**Send id**:
The local id the issuing **process** pairs with its own stable **id** to identify one **send**
across **restarts**. A fresh line gets a fresh send id, and two processes acting for the same **sender** can
each use `42`.
_Avoid_: Key (a tool's), delivery id (the recipient's), pid (one life of a process), sender id

**Receipt**:
Confirmation only that the inbox accepted a **send**. On the installed runner an exact authenticated retry gets the first
receipt even after the target ends. A retry that changes the **sender**, target **id** or **message** gets no
receipt and sends no work. Looking up the receipt from a replacement device never resends the message.
_Avoid_: Delivery confirmation, reply, refusal, result

**Call**:
A send that waits for the answer, up to a time limit. A step never blocks, so the answer, matched by its reply link,
comes back as a later message. OTP's `call`. Designed, not built yet.
_Avoid_: Ask (Agents' today's name), request, RPC

**No process** (`NoProcess`):
What a fresh send fails with when its name has no live process and no restart is owed: the name never
started, has not started yet, ended, or ran out of restarts.
_Avoid_: Not found, dead letter, `noproc` (a monitor's exit reason)

**Waiting request**:
A request the sending **computer** saves privately for the asker to see and cancel until dispatch.
A launch reserves no **name** until the start is recorded. In the design, a waiting **typed input** keeps the
target **id** and any **question** it answers.
_Avoid_: Draft, retry, waiting press

**Waiting summon**:
A new `summon` held as a **waiting request** without a **receipt** while the **root program** needs a
**manual restart**. On recovery the caller sends it automatically as the original **sender**, whose
permissions the receiving **computer** checks again at admission.
_Avoid_: Pending send, retry, waiting press

**Registry**:
The list of live processes, each name with its id, pid, computer and program. On the Ledger every
computer reads the same facts streams. Older hosted entries can lack an id.
_Avoid_: Directory, process table, lookup; `ProcessManager` (the retired app's name)

**Computer**:
Anything that runs processes and keeps their journals, such as one browser tab, one Mac or one server. A computer can
have computers inside. The app names its computers; a program never reads one. Each `started` fact says its computer.
_Avoid_: Node, host, machine, location; place (today's name in the code, `Process.Place`, until it is renamed),
or place for a process's part of a journal (say its journal)

**Process fact**:
One entry about one pid on its facts stream. A `started` entry records readiness (id, pid, process
name, program name, parent, place and journal key). Other facts include `exited` when it ends (its pid, exit
reason, and whether its name is awaiting restart); `owed` when the policy said yes; and
`ended` when the name ended with no live pid after it. Time and sender come from the entry, never
from a field.
_Avoid_: Lifecycle event, history entry, record (the restart log's)

**Facts stream**:
The Ledger stream that holds one name's facts, `processes/<process name>`. It also holds the local
registration before launch, the first answer for a refused or failed start and `released` at the
permanent end. Only a `started` fact makes a pid live.
_Avoid_: Registry stream, process stream, history

**Journal key**:
What a process's journal is opened under: its process name, `#` and its start's id, the same across
a supervised child's restarts and new each time the name is started. A raw run's is its program's
name.
_Avoid_: Journal id, journal name, stream (the Ledger's)

**Timer**:
A process's ask to get one message at a set time. It is saved with the process's state and lives as
long as that state. A process sets only its own. What the process publishes when the timer fires
counts as asked for by whoever asked for the timer.
_Avoid_: Alarm, wake-up, deadline, schedule

**Timeout**:
The message a timer sends when its time comes, with the timer's ref and the time it was set for. It
never comes early. After the process was not running it comes late, once.
_Avoid_: Tick, alarm

**Due**:
A timer is due once the app's clock has reached its time. A due timer fires as the process's next
step, or at the next start when the process was not running.
_Avoid_: Expired, elapsed, ripe

**View**:
One of several ways to draw a process's outputs and send its inputs back, each written independently under the
same permissions, with an optional default supplied by the program. Another program where the view is drawn
holds what one person has yet to send, such as a line being typed.
_Avoid_: Window, widget, component, pane (Window's), tile; page (the Ledger's), `Page` (today's name for what one
viewer knows of a view)

**Press**:
One of the program's inputs, sent from a view and appended to the process's inbox under an id the
view made.
_Avoid_: Action, command, event, click

**Waiting press**:
A press that no `shown` or `refused` entry has answered yet. Only the view that sent it shows it waiting.
_Avoid_: Pending, in flight, optimistic

**Shown entry**:
One output of a process on its output stream, listing the delivery ids it answers.
_Avoid_: Render, frame, update, snapshot

**Output stream**:
The Ledger stream `outputs/<process name>`, where the Cloudflare runner appends a process's `shown`
and `refused` entries, one per step, each under the id `end:<delivery id>`, and a view reads them.
_Avoid_: Outbox, feed, render stream, channel

**Refused entry**:
A step that failed with a typed error, on the same output stream, naming the press and the error's
tag.
_Avoid_: Error entry, rejection, failure

**Refusal**:
A refused entry for one of a view's own presses, as the view that sent it shows it.
_Avoid_: Error message, notice

**Inbox admission**:
The Ledger admission that checks each inbox append against the inputs of the program its process
runs.
_Avoid_: Gateway, validator, door, guard

**Key row**:
The keys a view suggests for one of its inputs that carry no data: the first bindings (Keys') a window loads.
_Avoid_: Shortcut, binding (Keys'), hotkey

**Inbox stream**:
The Ledger stream that holds the messages sent to one process name, `inbox/<process name>`. The installed
runner admits an addressed message only for the exact **id** while it is live or owed a restart. A process reads
its own messages in order. It skips mail for another id and anything before its first ready entry.
_Avoid_: Mailbox (OTP's is in memory and dies with its pid; this one is kept, per name), queue, topic; inbox alone for
a process's feed; `Mailbox`, inbox (the retired app's names)

**Feed**:
Inside one process, the one-message queue its lives take from in turn: its input, pulled only when a
life asks, and a nudge when a timer may be due.
_Avoid_: Inbox (the Ledger stream), mailbox, buffer

**Live-name admission**:
Program's rule in the Ledger, `InboxLedger.LiveNameAdmission`, that keeps an inbox entry only while its name
is live or owed a restart, checked inside the append, so a send to a process that ended keeps
nothing. It reads only the name's facts, never the entry's body.
_Avoid_: Inbox admission (the view's check of the body), inbox guard, send check

**Recheck**:
How long a **process**'s inbox reader waits without a wake before checking its inbox again, as in the Ledger.
Unless the app says otherwise, `ProcessLedger.layer` waits ten seconds and the Cloudflare **runner** sleeps
up to five minutes before checking all its inboxes.
_Avoid_: Poll interval, heartbeat, timeout, re-read length

**Reply link**:
On an entry a step writes, the process that wrote it and the delivery id of the step, in Program's
slot, so a reply can be matched to what it answers.
_Avoid_: Parent, reply-to, in-reply-to, correlation id

**Writer's clock**:
On an entry a step writes, the time on the writer's own clock when it wrote it, in Program's slot,
beside the Ledger's own time.
_Avoid_: SentAt, timestamp, created at

**Quota**:
The most writes and storage a program's processes may use on the Ledger. A write past it is refused by an admission
(Ledger), so it is refused inside the append and never kept.
_Avoid_: Budget, allowance, cap; `Quotas` and `Exceeded` (the retired app's names)

**Recovery reserve**:
Room kept back for recovery's own writes, apart from a program's quota, so a program that has used up its quota can
still be recovered.
_Avoid_: Recovery budget, headroom; `RecoveryReserveExhausted` (the retired app's name for running out of it)

**Runner**:
The part of kalfa that runs one **computer**'s **processes** on its **platform**. The Node.js runner runs a project or personal computer. The Cloudflare runner runs a hosted computer.
_Avoid_: Worker (the platform's word for the script), host, server

**Wake**:
One short run of the Cloudflare **runner** on a start request (even a repeated one), a call from the
Ledger's **Waker** or an alarm. The runner handles the work due and sets or clears its alarm.
_Avoid_: Tick, poll, invocation, request
