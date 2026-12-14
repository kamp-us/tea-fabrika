# The kernel saves a step's states, its events and its sends together

A step is one process handling one message, and what a step writes to its states is already kept together when it ends
well (Program's glossary). An outside review of the flow design showed a gap beside that: a send can leave a step that
never finishes, and then a flow has acted on an event that the sending process has no record of. Today a tool's work
runs first and its answer is saved after, and a defect saves nothing (`runUse` in `kalfa/program/src/internal/tool.ts`).
We decided that the kernel, the part no program can swap out, saves a step's new states, its events and its sends
together, and then sends from the saved list.

## Consequences

- The cost is one saved record per step, and a loop that delivers from it.
- The in-memory prototype's planned deaths do not reach this gap, so no run shows it yet.
- The ticket's answer says turn for Program's step, to keep it apart from a flow's step, which is a process a flow
  started. Program's glossary lists turn under Avoid, so this record says step.

The full answer, with the trace of every run, is in [Does land.fab run as designed when a real flow program runs it in
memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060).
