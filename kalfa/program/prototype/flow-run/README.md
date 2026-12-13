# Prototype: does `land.fab` run as designed?

Throwaway. This branch is never merged. It is the prototype for
https://github.com/kamp-us/tea-fabrika/issues/3573.

**The question:** two answers on the map describe flow and fabsh, and both end by saying nothing has run. This folder
runs the 21-line `land.fab` in memory, on the shipped `@kalfa/program`, with a real `flow` program and fake `build`,
`ci`, `review` and `merge` that play a scripted run. It asks three things: does `emit` work at run time, does a flow
hear each event of its steps once and in order, and does a restart in the middle send nothing twice.

## Run

From `kalfa/program`:

```sh
node prototype/flow-run/run.ts            # every run, each with its trace, then every check in one list
node prototype/flow-run/run.ts restart    # one run: happy, red-twice, refill, red-four, hole, conflict, twice,
                                          # restart, again, typo, both, room
nice -n 15 ../../node_modules/.bin/tsc -p prototype/flow-run
```

A check line reads `HELD` or `BROKE`. A `GAP` line is something the run shows that the design does not want.

## Files

- `land.fab`: the script, as the flow answer has it. `both.fab`: two edges on one event.
- `parse.ts`: text to a script, and a script with its args to flow data.
- `data.ts`: the flow data, `handle` (one event in, the new state and what to do out, no Effect), the checker, and the
  worst case counted two ways.
- `declare.ts`: a declaration with events, and `emit`.
- `flow.ts`: the `flow` program. The same program is a script's flow and the room's flow.
- `fakes.ts`: the four fake programs and the plan they follow.
- `run.ts`: `exec`, the scripted runs and their checks.

## Stand-ins, because the package does not have the real thing

- **Hearing events.** A step is told its listener's name in a hidden arg, and `emit` sends the event there with
  `Process.send`. The package has no way for a parent to hear a child's events.
- **`started`.** The flow sends each step a first message, because an init is not a step and cannot use a tool.
- **Ending.** A flow that ends `done` or `stopped` ends its steps and then only drops what it hears. A step cannot end
  its own process.
