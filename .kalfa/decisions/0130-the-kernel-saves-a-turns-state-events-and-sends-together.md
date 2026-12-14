# The kernel saves a turn's state, its events and its sends together

A turn is one process handling one message. An outside review of the flow design showed a gap: a send can leave a turn
that never finishes, and then a flow has acted on an event that its step has no record of. Today a tool's work runs
first and its answer is saved after, and a defect saves nothing (`runUse` in `kalfa/program/src/internal/tool.ts`). We
decided that the kernel, the part no program can swap out, saves a turn's new state, its events and its sends together,
and then sends from the saved list.

## Consequences

- The cost is one saved record per turn, and a loop that delivers from it.
- The in-memory prototype's planned deaths do not reach this gap, so no run shows it yet.

The full answer, with the trace of every run, is in [Does land.fab run as designed when a real flow program runs it in
memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060).
