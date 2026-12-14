# A plain root program owns every process that no flow owns

A flow owns its steps and restarts them. A process that should outlive a flow, a person's own flow and each room's flow
need an owner too. We decided that there is a process at the top: a plain root program that owns and restarts. It is not
a flow. `summon` starts a process and hands it to the root, so it outlives the flow that summoned it. Logging in starts
a person's flow as a child of the root, and each room's flow is a child of the root. Every process has an owner: a flow,
or the root. We chose a plain program because an OTP supervisor is the same: it owns and restarts, and wires nothing.

## Considered Options

- A flow at the top: not taken. A flow hears its steps, so a top flow would collect a notice (0139) for every event of
  every long-lived process, with no room to print them.

## Consequences

- It is the root program the map already chose for the first run
  (https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024).
- `summon` is quiet when the same program already holds the name, like `mkdir -p`, so a profile read at every login does
  not fail on day two. A different program under that name is refused.
- 0141 dropped `dismiss`, so `summon` has no undo of its own: `stop` or `kill` ends a summoned process for good.
- Decided by 0141, replacing the take that the root starts a stopped process again: `stop` and `kill` are final for a
  summoned process too, and only a crash is restarted.
- Not verified: that the runner can record the root as a parent. Today a process the app started has no parent on record
  (`kalfa/program/src/internal/registry.ts`).
- Supervision on the Cloudflare runner is missing: `kalfa/program/src/cloudflare/RunnerObject.ts` refuses a supervised
  program, so a hosted first run needs it built first.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
