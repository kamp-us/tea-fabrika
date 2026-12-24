# Agents

Starting a coding harness and talking to it: a session, the prompts sent to it, what it does in each turn and how the
turn ends. The words are the Agent Client Protocol's own, except that the program we start is a harness. Who an agent
is and whom it acts for is Identity's; how its process runs is Program's.

## Language

**Harness**:
The maker's own coding program that we start and talk to, such as Claude Code or Codex. It runs its own loop, unchanged.
_Avoid_: agent (Identity's word for who acts), provider, adapter, backend, client

**Session**:
One conversation with one **harness** in one folder, with a history the harness keeps between **turns** and can
reopen after a restart. A summoned agent's private session belongs to one starter, room, agent, role and job.
A name alone never selects a session.
_Avoid_: run, thread, conversation, chat

**Session home**:
The container and volume that one private **session** works in. It belongs to one job for good, and stays until that job's
work is published.
_Avoid_: worker, account, place, sandbox

**Chat check**:
The look at each start that a container is the reviewed chat image and holds that image's own files. Only a container that
passed it gives a start of Claude Code.
_Avoid_: start test (the container's), health check, verification

**Prompt**:
The text sent to a session to start a turn.
_Avoid_: message (Program's), brief, ask, instruction

**Turn**:
What a harness does with one prompt, from the prompt to its one end. One turn runs in a session at a time, and a
prompt sent meanwhile waits its turn in order.
_Avoid_: run, step (Program's), request, job

**Turn id**:
The id the sender gives a turn. The same id is the same turn, so a prompt sent again joins the turn or gets its end,
and never starts a second one.
_Avoid_: key, request id, idempotency key

**Attempt**:
One try to start one turn, with an id of its own. The Mac asks the project under that id, and at most one attempt of a
turn starts it. An attempt that was never used started nothing.
_Avoid_: retry, request id, ticket

**Life**:
One run of the worker service on a Mac, from its first turn request until it ends. The newest life is the one whose
worker was made last, whichever began last. Only that one starts turns and reports them. An older one may still save
how its own turn went.
_Avoid_: generation, epoch, process (Program's), session

**Malformed**:
The end of a turn whose reply does not fit what was asked for. The harness did answer, so the turn is over.
_Avoid_: invalid, failed turn, bad answer

**Unknown turn**:
A **turn** the **harness** cannot confirm as running or ended. In the design, the caller sees the uncertainty
and waits for evidence or a person's choice without using a retry.
_Avoid_: failed turn, `stuck` (what a step reports after a confirmed interruption)

**Replacement turn**:
In the design, a new **turn** in place of one or more **unknown turns** for the same work, explicitly approved
by the **starter** of the **flow** requesting it or a person that starter chose for the flow. Existing
permissions still apply, and the agent's recovery setting determines which **session** and folder the new turn uses.
_Avoid_: automatic retry, restart, move

**Update**:
One thing a harness said or did during a turn, as it happened: a piece of its message, a tool call, a plan.
_Avoid_: event, chunk, message, notification

**Stop reason**:
Why a turn ended: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal` or `cancelled`.
_Avoid_: exit reason (Program's), status, finish reason, outcome

**Answer**:
The value a turn was asked to end with, read by a schema the sender gave. It is nothing when what the harness gave does
not fit the schema.
_Avoid_: result, output (Program's), response, form

**Usage**:
The tokens a turn used and what the session has cost so far, as the harness reports them. Not reported is never the
same as zero.
_Avoid_: cost, spend, billing, metrics

**Cancel**:
Ending one turn. A turn that runs ends with the stop reason `cancelled`. A turn that still waits is refused and never
starts. The session stays.
_Avoid_: stop, abort, kill, interrupt

**Permission request**:
A harness asking, in the middle of a turn, whether it may make one tool call. Every session says how these are
answered: allow, reject, or ask the sender. It is a courtesy and never a wall, because the box is the only fence.
_Avoid_: ask, approval, permission (Permissions'), confirmation

**Request id**:
The id the sender uses to answer one **permission request** in a **session**.
_Avoid_: turn id, tool call id, wire id

**Config option**:
A setting a harness offers on a session, with the values it takes. Model and effort are two.
_Avoid_: mode, setting (Configuration's), flag, parameter

**Model**:
The model a session runs on, by the harness's own value. Both the word that was typed and the value it resolved to are
kept.
_Avoid_: engine, version

**Effort**:
How hard the model is asked to think, by the harness's own value.
_Avoid_: thinking level, reasoning effort, thought level

**Lent tool**:
A tool a session's harness may call, given to the session when it opens. A tool (Program) is outside work a program's
step uses; a lent tool is one the harness uses.
_Avoid_: capability, plugin, a bare "tool"; `Tool` (the retired app's `mcp` today's name)

### A summoned agent

**Summon**:
Starting an agent for a human under a name: the agent joins the project (Identity) and its process starts (Program),
in one line. Only a human summons, unless a permission opens it to agents.
_Avoid_: spawn, launch, create, start

**Stop**:
Asking the exact process to shut down. Once it ends for good, the agent leaves the project and frees the name.
_Avoid_: dismiss, cancel

**Kill**:
Ending the exact process immediately. Once it ends for good, the agent leaves the project and frees the name.
_Avoid_: dismiss, cancel

**Agent state**:
What a summoned agent is doing: `opening`, `idle`, `turn`, `asking` (a permission request waits for an answer) or
`closed`.
_Avoid_: status, phase, mode

**Closed**:
A summoned agent whose harness would not open, or ended. It keeps its name and its session and can be opened again;
only **stop** or **kill** ends the summoned agent.
_Avoid_: down (today's name; "down" is only Program's monitor message), dead, crashed, offline, stopped

**Subagent**:
An agent another agent summoned: its child (Program), linked to it, named under it and acting for the same human. A
harness's own built-in helpers are not these.
_Avoid_: helper, worker, child session
