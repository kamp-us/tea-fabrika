# Proposed syntax for final events

A bang marks the end of a script. This experiment tries naming each final event and its fields on the `outputs` line. The exact declaration spelling is still a proposal.

The full [reader](read_ticket.fab) exposes `found { brief }` and `missing { why }`. The full [land script](land.fab) declares six endings. It listens to the reader's `found` and `missing` just as the inline script listens to Tracker.

Run from the checkout root with Node 26.13.0 and installed dependencies.

```sh
node kalfa/program/prototype/flow-run/calls/endings/check.ts
pnpm exec tsc --ignoreConfig --noEmit --strict --target ES2024 --module NodeNext --moduleResolution NodeNext --allowImportingTsExtensions --skipLibCheck --types node kalfa/program/prototype/flow-run/calls/endings/check.ts
```

Both forms of land compile with the same six event types, 16 arrows, caps and question. All ten places that end land have fields that match their output case, including the four cap fallbacks. Five of those places use the same `failed!` ending. The projection check keeps only the declared fields and refuses a missing field. Passing the reader's `missing` to the builder cannot work because it carries no brief.

The checker refuses an undeclared ending, a declared ending with no final route, a missing source field and incompatible types across branches. The examples also reject misspelled bangs, including on a cap fallback. Ordinary events can still be emitted before the script ends. They use a bare event name or the existing field mapping syntax. An ordinary emit cannot satisfy a promised ending and this trial refuses using the same name with and without a bang. `done` and `stopped` are names like any other.

## What the trial uses

The adapter reads the proposed output cases and turns each event site into a uniquely named ordinary emit for the existing parser and checker. Each final site gets a mapping for its declared fields. The old checker checks arguments, incoming events, sends, caps, questions and those field mappings. The adapter then combines the fields of sites that use the same ending and checks their types. Once checked, each edge retains its actual name and whether it ends the script.

The adapter's public event map contains declared finals and ordinary events. There are no implicit `done` or `stopped` events. Its `visible.finals` map is experiment data for inspecting the typed final cases. The experiment does not propose a fifth public Program map.

This trial checks declarations and projects supplied sample values. It uses the old compiler's fixture types, which are limited to named kinds and their declared parent types. It does not validate real payload schemas, run actors, save an event, deliver it, or end a running script. Tracker and GitHub are project fixtures. The call and ordinary step now share the lookup for the runner's exit event.

## Can the checker use ordinary outputs for one read?

[The comparison](./check.ts) replaces the named call inside the reader with an ordinary child called
`read_once`. Its provider declares `found { brief }` and `missing { why }` as its possible endings.
This is a fixture for the checker. The project supplies no reply lists in this version. The reader keeps
the same public declaration. All 16 arrows and the question in landing stay the same.

If the caller drops both its `missing` arrow and its `missing` output, the independent declaration still
catches the omission. Inferring the set from the caller alone accepts that mistake. Taking every Tracker
event instead forces a line for `closed`. Adding `unavailable` to the operation itself makes an old reader
fail its check, as it should.

Both forms can also handle [a permanent exit](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7837069057)
with `@request: ended -> interrupted!` and `interrupted { reason }`. The runner provides the exit reason.
The prototype treats it as a distinct field type. This route is optional.

The comparison checks the shape of one call. The provider still has to associate `read` with those endings.
A runner still has to match the answer to the right request. An ordinary event from a running builder can
happen many times. The experiment gives no reason to end that builder on its first push.

## Recovering a saved ending

Run the recovery trial with Node 26.13.0 from the checkout root. The script also works from other directories.

```sh
node kalfa/program/prototype/flow-run/calls/endings/recovery.mjs
```

The trial uses the reader and land files above. It adds an explicit `stopped { }` output and an
`@lookup: ended -> stopped!` route to land in memory. The caller chooses to stop on this route so the
trial can see what happens when a terminal exit reaches it. There is no default stopped output.

The sender stores the first terminal event and a pending delivery in one SQLite transaction. It has no knowledge
of the caller's routes. A notice wakes the sender by child identity. The saved event determines what it delivers,
even if the notice reports a different event. The receiver has a separate SQLite database. It looks up the child's
local name and uses the compiled caller route. It records acceptance and the requested action together, keyed by
the delivery ID, and the sender records the acknowledgement separately.

The trial saves `found!`, closes both databases, and tries to save a terminal defect. It also saves a permanent
shutdown first and tries to save `found!` after reopening. Both conflicting saves are refused. It varies notice
order, repeats notices, reopens before and after delivery, and resends after acceptance but before acknowledgement.
It also closes the sender with an uncommitted ending and delivery. Reopening shows that both writes rolled back.

All 33 cases passed, with 98 paired database reopenings, 32 refused conflicting saves and 104 duplicate deliveries
ignored. The receiver recorded requests for 16 builder writes and 17 stops. The databases are created in a new system temporary
directory whose path the script prints.

The trial assumes stable child and delivery identities and a receiver that commits acceptance and the requested
action together. It uses serial transactions. No real child or builder is running, no transport is exercised, and
the recorded actions are never executed. Closing and reopening SQLite shows transaction rollback and persistence.
Actual process failures, concurrent writers, and execution of an action after acceptance still need testing.
