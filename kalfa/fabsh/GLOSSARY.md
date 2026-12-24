# fabsh

kalfa's shell and its language: what a person or an agent types at a prompt or writes in a script, and how those lines
become a flow's steps and edges. What a program, a process, an event and a flow are is Program's, the tree and its
rooms are kalfa OS's, and an agent's harness is Agents'.

## Language

**fabsh**:
kalfa's shell, and also its language, as bash is both. A file in the language ends in `.fab`.
_Avoid_: the CLI, the terminal, fab

**Prompt**:
Where one person types lines. Each open prompt is one fabsh process, and closing it ends that process and nothing else.
The line being typed is kept where it is typed, reaches fabsh only when it is finished, and is gone when the prompt
closes.
_Avoid_: terminal, console, pane; a prompt in Agents' sense, which is the text sent to a session

**Line**:
What a person submits at a **Prompt**, or one row of a **Script**. At a prompt each submitted line is one input.
_Avoid_: command, statement, instruction

**Proposal**:
A private offer that shows an exact change or action, its consequences and who may accept it. Only that person's
separate acceptance authorizes the checked offer.
_Avoid_: approval, answer, draft

**Draft**:
The editable file text in a **Proposal**. The laptop keeps each entered correction without changing the file, even if
a check fails or the **Prompt** closes.
_Avoid_: unsent line, saved file, script version

**Script**:
A file of lines, ending in `.fab`. It is data, and the program `flow` runs it. A started script keeps the text it
started with until it ends. Starting a script gives a flow.
_Avoid_: program (a script is data), macro, playbook; run as a noun for a started script, which is a flow

**Script version**:
The identity of a **script**'s text and the resolved versions of the programs and nested scripts it starts. It stays
the same across file replacements when the text and all resolved versions stay the same.
_Avoid_: file revision, script text hash

**Profile**:
A person's own script, `profile.fab` in their home. Logging in starts the person's flow, and the profile fills it one
line at a time. A line that fails is reported and skipped, so a broken profile never stops a login.
_Avoid_: rc file, dotfile, settings

**Step**:
A line that starts a process, such as `review --by $by as reviewer`, or connects to an already running **actor**.
An unnamed start can also be passed as a value, with its checked program and arguments available to its caller.
The caller decides when to start a process from that value. Each start gives a fresh process.
A flow owns the processes it starts, and they end when the flow is gone for good. A connected actor keeps its own
lifetime. Step also means the started or connected process as used by the flow.
_Avoid_: job, task, stage, node; a step in Program's sense, which is handling one message

**Step literal**:
The spelling of a **step** as a value: `(land --ticket 7)`. The parentheses enclose one unnamed start, with its
arguments and any local actor bindings. fabsh checks it without starting a process.
_Avoid_: quoted step, command string, closure, command substitution

**Edge**:
A **line** linking an **event** to an **input**, such as `@ci: passed -> @reviewer.check`, with an optional
field mapping, **cap** and route once the cap runs out.
It catches up on matching events saved from the moment the project saves the line, while acting on earlier events takes
an explicit request. A removed edge never returns.
_Avoid_: pipe, wire, rule, handler

**Open line**:
A **line** of a **script** that names a **role** nobody has filled yet: its **program** is not known until a job starts.
A script that calls this one can fill the role with a step of its own. Then the line is open no more.
_Avoid_: unbound edge, dangling route

**Cap**:
How many times an edge may fire, written `max 3`, which counts for the whole flow. Every automatic loop has one.
A used-up cap stays used up, even after an answer. Only `per` refills it. `per @reviewer: changes` names the
event that does. `then ->` says where the event goes once the cap is used up.
_Avoid_: limit, retry count, budget, quota

**Worst case**:
The most automatic rounds a flow can take before the next question or ending, printed in one line when the flow
starts. It is `unknown` unless whatever refills a cap must itself stop or ask, and while the script has an **open line**.
_Avoid_: budget, estimate, cost

**Budget**:
The dollars a flow may spend before a person is asked whether it goes on. It is shown when the flow starts and checked
between turns. It asks and never stops a flow by itself.
_Avoid_: cap, limit, worst case, quota

**Ending**:
A final event of a flow, declared with its fields on the **`outputs` line** and written with a bang on the right of
an arrow, such as `-> found!` or `-> missing!`. The event name is the author's choice, and `done!` and `stopped!`
are conventions. In fabsh `!` means final. In Erlang it means send.
_Avoid_: exit, finish, fail; `released`, which is about a name and is no ending

**Why**:
Free text explaining a result or a question, such as the `why` in a declared `missing { why }` **ending**.
_Avoid_: reason (one value from a fixed list, as in Program's exit reason and Agents' stop reason), message, error

**Question**:
What a **flow** asks a person or a permitted agent to answer through a public **input**, such as what to fix
after review. In a **script**, `-> ? -> @step.input` names the step input that sets the fields the answer needs,
even after `then`. Its id stays the same after a restart, and each event that asks makes a new one. A **restart offer** is one too: its line `@tracker restart` answers the question, and is an ordinary
message when none waits.
_Avoid_: hole (the retired word, which also meant a notice, a refusal and an ended step), ask, prompt, request

**Notice**:
An event that no **edge** in the **room's flow** took, shown as a plain line in the room. It asks nothing and blocks
no one.
_Avoid_: hole, alert, warning, system message; a question, which waits for an answer

**Refusal**:
The no to one line, with its reason, shown only to whoever sent the line. The room shows nothing for it.
_Avoid_: hole, error, rejection; denied (Permissions' word for a failed check); a `refused` event, which no flow emits

**`ended`**:
The runner's event when a **step** is gone for good because it ran out of restarts or someone stopped or killed it,
carrying Program's exit reason as `ended { reason }`. If the step has no saved answer and no **edge** takes the
event, a calling script ends too. A room shows a **notice** and stays open. If a final answer was already saved,
`ended` only reports the exit for debugging.
_Avoid_: hole, died, crashed; down (Program's down message is what a watcher gets when one pid ends); ending, which is
how a flow says it is over

**Actor**:
Anything that has a **name** and so can be reached with `@`: a person, an agent or a named process. A process with no
name is not an actor, and neither is a program or a room.
_Avoid_: member, which is who joined a room (Rooms); subject, which holds a relation (Permissions); target, recipient

**Name**:
A label people type for an **actor** in a **flow** or at the top. A **room** scopes no actor names. A **step** may
leave out `as`, starting an unnamed **process** that `@` cannot reach. A name means a step of the flow first, then the
asker's own agent, then a name at the top. A direct send, an **edge** or an argument looks up the name once, when the
**line** is read, and keeps the process's **id**.
_Avoid_: address, handle, alias; id, which is what a process is (Program)

**Released**:
The event every name has for the moment its process is gone for good. A local name is then free to take again, while
a project name stays reserved for its project and `root` stays reserved for the root program. The event is separate
from any ending, and a name is never reused silently.
_Avoid_: freed, expired, closed; `release`, which is no typed line

**Typed input**:
A line that starts with `@name` and sends that process one input, such as `@builder fix --notes "rename the flag"`.
It has no trailing `as <name>`, and there are no bare input words.
_Avoid_: command, slash command, tell

**`#` line**:
A line that starts with `#` and makes a **post** (Rooms' word) in the room. A quiet comment starts with `//`.
_Avoid_: comment, chat line, say, a message to the room

**Mention**:
An `@name` inside a `#` line, and the input `mention` that it sends. A process hears it only if its declared inputs
take `mention`.
_Avoid_: tag, notify, highlight

**`from` line**:
A **line** that brings direct program or script names into scope from an explicit room. In a script,
`from . use edit, verify, push` chooses the script's own room, and `from ./work use build_change` chooses its child
room. `from /packs/fabrika use land` chooses a room from the root. An import starts nothing and grants no access.
_Avoid_: bare use, include, source

**`use` line**:
A **line** in a **script** that declares an **actor requirement** for a **role** the script uses directly,
as in `use @github`. In a **prompt** or `exec` this line is refused.
_Avoid_: import, include, require, source

**Role**:
The part an **actor** plays for a **step**, such as `changes` for the listener that reports reviews.
_Avoid_: process name, backend, permission

**Actor requirement**:
What a **program** or **script** needs from an **actor** in a **role**, including versioned operations, typed fields,
answers, continuing **events** and any **freshness** limit. Each program exposes its own requirements and
any unmet requirements from nested **steps** before work starts.
_Avoid_: actor name, permission, argument

**Binding**:
The choice of **actor** for a **role** in one **step** and its descendants, supplied by the caller
(`with { changes: @sandbox }`) or by the project (`@changes`). A project binding follows the chosen **name**
until first use.
_Avoid_: alias, permission, key binding

**Use**:
One path's **actor requirement** and the **binding** chosen for it. `deps` lists one per path, from the inspected
program down to the step that declared it.
_Avoid_: dependency, need (a TypeScript program's `needs` is one source of uses), import

**Outstanding use**:
A **use** no **binding** inside the program chooses, so its caller or the project must supply it.
_Avoid_: unbound need, missing dependency, open requirement

**Freshness**:
How recently a **watch** confirmed its answer. A successful check counts even if the answer stayed the same.
_Avoid_: listener health, catch-up interval, timeout

**Duration**:
A typed length of time in a fabsh **line**. `5min` and `300sec` are the same duration.
_Avoid_: duration text, timestamp, deadline

**`args` line**:
The **line** where a **script** names every arg it takes, with its type inferred from uses (`args --ticket`)
or taken from a program's declared arg (`args --ticket pickup.ticket`). An omitted arg takes a declared default,
such as `--reviewMaxAge = @config.reviewMaxAge` which reads the project's setting once and saves its value and
source (Configuration); an explicit arg skips the default read.
_Avoid_: params, flags, options

**`outputs` line**:
The **Line** in a **Script** that declares every **ending** and the fields promised for that ending. The one final
event emitted when the flow finishes carries the declared fields for that answer, such as `done { commit }`
with the merged commit (Source control).
_Avoid_: results, return value, an event to wait for

**fabsh word**:
`ps`, `summon`, `pause`, `resume`, `stop`, `kill`, `disconnect` and `exit` are the eight words no **program** can take
as its name. Each sends an **input** to something that always exists and leaves nothing in the **room's flow**.
`disconnect` is the one that changes that flow.
_Avoid_: builtin, command, keyword

**Process control**:
A **fabsh word** that acts on a named **process**, as in `pause @t7`, `resume @t7`, `stop @t7` or `kill @t7`.
`pause @nightly` holds new work in the **schedule** and its **children**, while the **typed input** `@nightly pause`
holds only future starts.
_Avoid_: typed input, step

**Disconnect**:
To remove a connection, an **edge** a person typed at a **prompt**, so it sends nothing more.
_Avoid_: stop, delete, unlink, unsubscribe

**Summon**:
Starting a process and handing it to the root program, so it outlives the flow that summoned it. `stop` or `kill`
ends it for good.
_Avoid_: spawn, launch, start (what a step does); dismiss, the dropped word for ending a summoned process

**Loudness**:
How much one line concerns one reader, worked out for each reader: a hum (a flow's step), a say (talk and typed lines),
a tell (told to you alone) or a call (a **Question** that waits on you). The line's text is the same for everyone.
_Avoid_: priority, severity, level, notification

**Waiting row**:
The row above the **Prompt** that holds a **Question** while it waits on you, with the **Line** that answers it and who
else may answer.
_Avoid_: toast, banner, notification, pinned message

**Faint guess**:
The rest of a **Line** that fabsh shows after the cursor, taken from your own earlier lines first and then from the
room's. It is never sent unless you take it.
_Avoid_: autocomplete, suggestion, ghost text, hint

**Room's flow**:
The one **flow** everyone in a **room** builds together, starting with the first permitted **step** or **edge**.
Its **id** and saved work survive a **restart**, and **process controls** cannot target it in the first run.
_Avoid_: channel bot, room script, room program

**Pause**:
A hold on new work in a **process** and all its descendants. Each **process** has one shared pause of its own,
even if several people pause it.
_Avoid_: stop, cancel

**Resume**:
Clearing a **process**'s own **pause**. The same **process** continues once neither it nor any ancestor has a
pause of its own.
_Avoid_: restart, unpause

**Stop**:
Ending named work for good. For a named **flow**, `stop @t7 --yes` confirms ending one exact run and its
**steps**. The confirmation never carries over to a new holder of the name.
_Avoid_: pause, cancel (what a person does to a **waiting request**)

**Kill**:
Ending the exact named process immediately and for good. The runner still shuts down its owned children.
_Avoid_: dismiss, cancel, pause

**Mode**:
Whether an agent's own **lines** and proposed **edges** need its person's approval, set per agent and **room**.
Ask, the default, requires approval and the planned auto mode skips it.
_Avoid_: permission level, trust level, autonomy

**Delegation**:
A person's instruction to an agent to answer one kind of **question** on their behalf in one **room**.
It covers one run by default or stands until withdrawn, without changing the agent's **mode** or **permissions**.
_Avoid_: auto mode, permission, blanket approval

**Session**:
A **harness** session with one **sender**, for one **agent** and one asker in one **room**. In a later run on
the same open change, the same asker may start fresh or continue that session in its original folder with the
agent in the same role.
_Avoid_: thread, context, memory
