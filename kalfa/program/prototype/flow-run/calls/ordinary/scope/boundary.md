# Which descendants see a supplied actor?

A sketch for the [running dependencies discussion](https://github.com/kamp-us/tea-fabrika/issues/3764).
These are excerpts. The test operates on trees and does not parse a new word.

```fab
local_listener as sandbox
watch_request --request 41 with { changes: @sandbox } as trial
watch_request --request 42 as normal
```

Somewhere inside each copy of `watch_request`, a script says `use @changes`.
The first copy uses the exact actor named `sandbox` by its caller. The
second uses the project's `changes`. The consumer may have several
intervening callers. Their own local names remain private.

This would change [the project lookup rule](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642).
Under that rule the declaration requires a line in the project start file.
Here only a use that reaches the project requires that line. For comparison,
the [ordinary script](observe.fab) in the same directory starts its own
listener. It has no free use of `changes` and would reject the override.

## Run the comparison

From this directory with Node 26.13.0, run

```sh
node --test boundary.test.mjs
```

The [model](boundary.test.mjs) compares two readings of the same trees.

1. Start at the consumer. Report a use up the tree until the nearest explicit
   binding on a call claims it. Keep the path of each use so that different
   copies of the same script can bind differently. Resolve what remains at
   the project.
2. Start at the project. Give each call its own copy of the bindings it
   inherited and apply only that call's overrides. Look up each use there.

The two readings agree for all 256 combinations of bindings and unrelated
local names on four nested calls with a sibling at each level. Other cases
try duplicate, missing, unused and entirely shadowed bindings, a local step
and use of the same name in one scope, and restart with a healthy replacement.
A rejected or lost binding never falls through to the live project service.
Changing a name can affect a new start. A saved start keeps the original id.

## Limits

Only the name selection is modeled. The supplied actor is an existing local
id in these tests. Readiness, permissions and compatibility are flags. The
test does not establish that the real actor is ready, authorized or compatible.
The checker still needs the actual declarations, field mappings, lifetime and
combined graph. A binding cannot grant access, confer ownership or make a
simulated result evidence for a real write. Nothing here decides the behavior
of detached processes, the effect of changing a script during a run or the
syntax. No product code changed.
