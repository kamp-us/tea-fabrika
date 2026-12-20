# Two runs of land share one listener

For the first build, the review watch in `land` needs one service contract with two ways to
declare the maximum age of an observation. Give a fixed `Duration` or refer directly to a
`Duration` argument of the program that declares the watch. The checker can read either
form before loading the handler. The names of the flags, fields and TypeScript helpers here
are examples.

```fab
land --ticket 7 --builder @forge --reviewer @scout --reviewMaxAge 5min as t7
land --ticket 8 --builder @oak --reviewer @reed --reviewMaxAge 30sec as t8
```

The [start file](fab/.kalfa/etc/start.fab) says the listener can refresh a single watch
as often as every 10 seconds. Its regular catch-up covers the project every five minutes.
Editing the file leaves an already running listener alone. Check the interval that the
selected listener actually supports.

| Active minimum for targeted checks | Ticket 7 asks for 5min           | Ticket 8 asks for 30sec                         |
| ---------------------------------- | -------------------------------- | ----------------------------------------------- |
| 10sec                              | Watch PR 41 with a limit of 5min | Watch PR 42 with a limit of 30sec               |
| 60sec                              | Watch PR 41 with a limit of 5min | Stop before loading the handler or opening a PR |

## Run it

Use Node 26.13.0 and the pinned pnpm from the repository root.

```sh
pnpm install --frozen-lockfile
d=kalfa/program/prototype/flow-run/calls/ordinary/scope/native/per-run-watch
pnpm exec tsc -p "$d"
node "$d/build.ts"
node "$d/demo.ts"
node --test "$d/example.cases.ts"
```

For a standalone copy of this folder, run `npm install`, `npm run demo` and `npm test` in
the copy. The [build](build.ts) writes the declarations and sample listener records to
[`fixtures/`](fixtures/).

## Read the declaration

The [fixed example](Fixed.ts) supplies the value once.

```ts
export const CurrentPullRequest = ReviewWatch.forRole("changes", {
  maxAge: Duration.minutes(5),
});
```

The [per-run example](ChangeRequest.ts) declares the argument first.

```ts
export const ChangeRequest = Program.make("changerequest", {
  args: { reviewMaxAge: Schema.Duration },
  inputs: {},
  events: ReviewWatch.events,
  outputs: {},
});

export const CurrentPullRequest = ReviewWatch.forRole("changes", {
  maxAge: ChangeRequest.args.reviewMaxAge,
});
```

[Program.make](program.ts) gives each declared argument its own schema, even when two
fields have the same type. [ReviewWatch](ReviewWatch.ts) accepts either source. TypeScript
rejects a text argument, a bare schema and a callback. The [publisher](publish.ts) rejects
another program's argument even if the type and name agree.

Compare [the fixed data](fixtures/fixed.json) with [the reference](fixtures/changerequest.json).
The first carries the duration. The second carries the field name. The [checker](preflight.ts)
resolves that name using this run's arguments and compares the result with the active
minimum. The example requires a value for the argument. What happens when a caller omits it
remains open.

## Follow a run

[land](fab/land.fab) and [try_once](fab/try_once.fab) share [build](fab/build.fab).
The [driver](calls.ts) reads [the example calls](fab/prompts.txt) and models forwarding
the argument through the builder and publisher to the change request. It recognizes
whole minutes and seconds for this one option.

The [runner](run.ts) checks the loaded declaration against the result of preflight.
It binds the saved PR number and checked duration in a fresh Effect Layer for each run.
The [handler](ChangeRequestLive.ts) asks that service to watch reviews without supplying
a PR number or age. The [tests](example.cases.ts) open PR 42 before PR 41 and check
that each request keeps its own age. They also check that a 60-second minimum blocks
the 30-second call before any handler load or simulated PR creation. The fixed example
goes through publication and preflight only.

One test swaps the selected listener for a local one without changing the declaration
or the call. A 30-second limit works at a 30-second minimum. Add one nanosecond to the
minimum and the call stops before a PR opens. Changing the input, event or protocol
version, or returning only one answer, also stops the call.

## What this leaves open

On [#3764](https://github.com/kamp-us/tea-fabrika/issues/3764), see the decisions on
[inspectable freshness](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877734287),
[typed durations](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877814910),
[targeted checks](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877843683)
and [the listener's active minimum](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7877870559).
Age runs from the last successful check of that watch. Once the limit is reached, an
action depending on the observation must wait for fresh evidence.

This example stops at one outgoing watch request in memory. The listener records are
fixtures. The example does not discover a live process, interpret the scripts, implement
the general TypeScript declaration API, start agents, contact GitHub, deliver or save mail,
schedule timers or verify freshness and recovery.
