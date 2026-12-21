# Agents is a harness session, and a summoned agent is glue

`@kalfa/agents` covers one thing: starting a coding harness and talking to it through the Agent Client Protocol, as a
session of prompts, turns and updates, in that protocol's own words. No package owns "the agent". A summoned agent is
three settled pieces joined in the entry point `@kalfa/agents/program`: Identity's join, a process Program starts
under the name `<human>/<agent>`, and private sessions that process opens for work. We chose this because a harness session is useful
to any repo as it is, while a summoned agent needs Program and Identity, which a core may not import (1715), and
because a second list of agents beside Program's registry would drift from it.

## Considered Options

- A package that owns summon, dismiss, names and mailboxes: rejected, because its core would import Program and
  Identity, and no other repo could use it alone.
- No package, with all of it in the app: rejected, because the logic above the wire (opening a session again and
  sending the cut-off prompt again, checking model and effort against what the harness offers, the typed answer, usage
  that can say "not reported", answering permission requests) would be written again by every app.
- A package for an agent that dials in on its own as well: rejected. Such an agent is one more client (0029), with a
  key of kind `agent`, and needs no session from us.

## Consequences

- Only the program entry point offers summon. It joins and calls `startChild`. The request and receipt keep the
  join tied to that one start across retries, even when another agent has since taken the name.
- Stop asks for shutdown. Kill interrupts immediately. Each waits for that exact process to end for good before
  recording its leave. A crash restart keeps the start id and journal and gets a fresh pid.
- Summoning opens no harness. A private session belongs to one starter, room, agent, role and job. The owning host
  checks those five parts on every access and keeps private history off the shared ledger.
- A turn is a deferred tool of the agent's program: the step hands the prompt off and ends, and the turn's end comes
  back as a message. Updates go to the session's own ledger stream and are never steps of the process.
- The harness reaches the program only through opened inputs: inputs the program names when the session opens, lent
  as tools. Showing a program's inputs as tools is Program's (`@kalfa/program/mcp`), not this package's.
- The core holds no cap on spend, tool calls or time, and a session must say how permission requests are answered,
  with no default.
- The protocol is still changing. The interface ends a turn with one item whatever the wire does, so a move to the
  protocol's next version stays inside the package.
