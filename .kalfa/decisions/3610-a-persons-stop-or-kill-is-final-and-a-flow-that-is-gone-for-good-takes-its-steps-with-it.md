# A person's `stop` or `kill` is final, and a flow that is gone for good takes its steps with it

3592 left as a take that `stop` or `kill` on a summoned process ends it and the root starts it again, so only `dismiss`
meant gone for good, and no record said when a flow's steps end. We decided that `stop` and `kill` are final for every
process, a step or a summoned one, and that a flow's steps end when the flow is gone for good and never on a restart. We
chose final because a restart keeps the state (3609), so it brings back the same stuck process.

## Considered Options

- `stop` or `kill` on a summoned process ends it and the root starts it again (3592's take): dropped, for the reason
  above.
- `dismiss` as its own word for gone for good (3592, 3595): dropped. `stop` and `kill` now mean that, so fabsh knows
  six words.

## Consequences

- A flow is gone for good on `done!`, `stopped!`, `stop` and `kill`. Its steps end then: each is asked first and then
  killed, last started first.
- A restart leaves the steps alone. The restarted flow has the same id and state (3609) and still needs them.
- A crash still restarts a process, with its id and state.
- fabsh's six words are `ps`, `summon`, `stop`, `kill`, `help` and `exit`.
- The cost of ending the steps: a builder in the middle of a push is cut off after a short wait, and a step can never
  outlive its flow. What should live on is started with `summon`, so the root owns it.
- The cost of final: `summon` loses its named undo, and stopping an agent loses its saved state. [What does an agent
  need to do one step of the run?](https://github.com/kamp-us/tea-fabrika/issues/3515) may want more.
- Not decided: how long each step gets to finish, and how that fits inside the flow's own shutdown time.
- The steps end when the flow's name ends for good, never on a restart, so a link between processes cannot do it
  (https://github.com/kamp-us/tea-fabrika/issues/3600#issuecomment-7694156267).
- Checked on the makers' own pages: an OTP supervisor that is going to end first ends its children in reversed start
  order, and it tells a child to shut down, waits, and kills it only when the time runs out. An OTP transient child is
  restarted only when it ends abnormally. An interactive bash that a hangup makes exit sends the hangup on to all its
  jobs. Left out, because the pages say otherwise: that a child ended through its supervisor stays down (the page says
  the supervisor can restart it later), and that every shell that exits hangs up its jobs (bash does so on a hangup, or
  when an option is set).
- Nothing here is built or run. The hosted runner cannot start, hear or end a flow's steps yet
  ([3343](https://github.com/kamp-us/tea-fabrika/issues/3343),
  [3344](https://github.com/kamp-us/tea-fabrika/issues/3344),
  [3345](https://github.com/kamp-us/tea-fabrika/issues/3345)), so this is untested there.

The full answer, with one run that uses every ruling, is in [What does a process keep when it is started again under its
name, and what happens to a flow's steps when it
ends?](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684).
