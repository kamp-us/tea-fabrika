# Can two flows share Tracker and keep their own answers?

Yes in these throwaway experiments. Start with [the real child process runtime experiment](runtime/README.md).
It follows [the ruling that a named call starts a child actor](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7834488143).

The rest of this page describes the earlier compiler and SQLite fixtures. Those fixtures ran named calls without a child process.
[Open the offline demo](demo/index.html) from a checkout. It works as a single file.

- Click **Swap the lines**. Watch **Works for both**. The checker gets the same answer in either order.
- Choose **Who gets each reply?** to follow ticket 7, one step at a time.
- The [separate tester](demo/lab.html) has the event log, replay and missing tickets. The [recorded run](trace.txt) includes the SQLite check.

## The script under test

```fab
use @tracker

args --ticket
outputs brief

@tracker read --ticket $ticket as lookup

@lookup: found   -> done!
@lookup: missing -> stopped!
```

The earlier [read_ticket.fab](read_ticket.fab) fixture names one request with `as lookup`. The fixture ran this script without a child process. A caller uses `from . use read_ticket` and starts it as `request`. The reader sends the saved brief in its existing `done` event. The caller can then write `@request: done -> @builder.write`. There is no public input for sending `found` or reporting a push.

Compare the [guide example](original.fab), [one file with the call inside it](land-inline.fab), [land using the reader](land.fab) and [a second caller](inspect.fab). The inline and extracted forms of land expose the same arguments, inputs, events, outputs, questions and required project names. The sample splits building into writing and pushing to keep the wiring in the script. This split is only an example.

## Can the checker find the argument type before Tracker starts?

The [earlier rule](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) borrows a type explicitly, as in `args --ticket build.ticket`. The experiment also tries `args --ticket`. The author still names every argument. The checker reads public declarations, without handlers or a running Tracker. It collects the types required wherever the script passes `$ticket`. It tries each distinct type with the same check used for an explicit argument. Exactly one must fit every use.

[The order experiment](order.ts) swaps the two step lines in the full landing file. It checks all 16 pairs from four example types in both orders and tries both explicit spellings. The examples include a pull request (PR) to test a wider type. These are test declarations.

| Reader accepts | Publisher accepts | Inferred in either order |
| -------------- | ----------------- | ------------------------ |
| Ticket         | Ticket or PR      | Ticket                   |
| Ticket or PR   | Ticket            | Ticket                   |
| Ticket         | PR                | Refuse the script        |
| Ticket or PR   | Ticket or PR      | Ticket or PR             |

The last row matters. A script may still want to accept tickets only. The uses cannot reveal that intent. An explicit type can keep that promise when a destination widens. For an unused argument the checker also needs an explicit type. A misspelled or undeclared argument fails either way.

## Which `@forge` does a name refer to?

Try naming the inline call `as forge`. Its reply is still written `@forge: found`. A literal
`write --by @forge as builder` now fails even if a top-level agent has that name. A reference finds its binding once
before the checker compares kinds. The call can only name a reply event, and the checker does not look past it
for a same-named agent. A local default is checked the same way, even if the caller overrides it.

A caller may still pass the top-level agent as `--builder @forge`. The script uses `write --by $builder as builder`.
That argument has already been checked in the caller's scope, so the call cannot capture it. The
[names check](names.ts) exercises the full inline file with the same spelling in both line orders. It uses an explicit
test table of top-level kinds and changes the top-level `forge` from an agent to a person. The error for a local
`@forge` remains the same. A known local call is rejected as an argument even without a top-level table.
The compiler keeps the text of resolved arguments. Real process identities, agent schemas and nested caller scopes
remain outside this check.

## Which version reaches the builder?

1. Land asks for ticket 7. Tracker saves revision 1 for that request.
2. The ticket changes. Inspect asks for ticket 7 and gets revision 2 first.
3. The test closes and reopens SQLite. Land gets revision 1 once. Reading the latest brief for ticket 7 would have returned revision 2.
4. A mismatched caller, wrong sender, wrong ticket, repeat, stopped caller and revoked permission each fail to deliver extra work. A missing ticket stops the new run before it sends a brief to the builder.

The project root in the example reuses Tracker, starts its configured line when stopped and refuses a missing line. A new process taking the same name gets a different identity. An old reply cannot answer a request to that new process.

## Could the named call be a child actor?

Before the child actor ruling, this compiler comparison represented `@tracker read --ticket $ticket as lookup` as a local child for one call, with all callers still sharing Tracker. [The actor comparison](actor.ts) swaps the named request for an ordinary fixture step with zero public inputs and the same `found` and `missing` events. It preserves the public interface, questions and all 16 edges.

The [reader comparison](reader.ts) shows the limit of that fixture. The actual script `read_ticket.fab` exposes `done { brief }` and `stopped`. Its caller must change two arrows. Bare `found { brief: brief }` and `missing { why: why }` are ordinary emits. They leave the script's `done` and `stopped` events declared, so a caller that handles only `found` and `missing` still fails with two missing lines. The parser refuses `found!`.

A child can also have an `ended` route. The trial shows that `found` can start the builder, then `ended` can wrongly stop land. One possible fix is to choose and record one final outcome per call, then route it once. After a restart, a recorded outcome must still win even if the exit notice arrives first. Stopping the child cannot undo a recorded close. See the [Tracker discussion](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7798860193).

A child would reuse ordinary step wiring, but it adds one process and a lifetime to manage for every call. The trial compiles a fixture and simulates choosing the first outcome in memory. It does not start a child, save an outcome or test a restart.

## Repeat the checks

The [final event checker experiment](endings/README.md) tries declared named endings using the full reader and landing scripts.

With the workspace installed and Node 26, run these commands from `kalfa/program/prototype/flow-run`.

```sh
../../../../node_modules/.bin/tsc -p calls/tsconfig.json
node calls/check.ts
node calls/order.ts
node calls/names.ts
node calls/actor.ts
node calls/reader.ts
node calls/endings/check.ts
node calls/races.mjs
```

## What this cannot tell us

The named call now has the child actor meaning described in [Progress 17](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7834488143). [Progress 16](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7833095477) settles type inference for an argument named on the script's `args` line. [The declaration fixture](fixtures.ts) supplies the relation between a request and its possible replies. How to express that relation in the [four program maps](https://github.com/kamp-us/tea-fabrika/blob/8ce6b8d49cd0193b01e1120fa8a8e4a6930c0de4/.kalfa/decisions/3654-a-programs-declaration-is-four-maps-from-a-name-to-a-plain-schema.md) remains open.

The checker knows a shared field declaration and a declared case of a wider type. It can refuse two equivalent declarations created separately. It does not prove arbitrary schema compatibility or check the contents of every value. The example needs a fresh check of the callers when a declaration changes.

The walkthrough illustrates the recorded results with sample data. The separate tester restores in-memory data. [The SQLite example](races.mjs) uses a temporary database and [follows the compiled routes](route.ts) up to the first send or stop. Caller identities, permissions, replies and process starts are fixtures. This cannot establish crash safety of the real ledger, provider delivery, or a complete landing run.
