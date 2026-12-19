# Where the project chooses a ticket provider

Run the examples from the repository root with Node.js 26.

```sh
node kalfa/program/prototype/flow-run/calls/ordinary/provider-check.mjs
node kalfa/program/prototype/flow-run/calls/ordinary/import-check.mjs
node kalfa/program/prototype/flow-run/calls/ordinary/sync-check.mjs
```

The [ticket decision](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030) gives the project
one history on its Ledger. [Import is explicit](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863537479).
These experiments leave the exact provider and program declarations open.

## Use a concrete script

```text
from /packs/fabrika use listener, github_tracker

summon listener --repo kamp-us/tea-fabrika as github
summon github_tracker --repo kamp-us/tea-fabrika as tracker
```

[github_tracker.fab](github_tracker.fab) starts the GitHub adapter as its own step. It handles one direction,
sending saved updates to a provider. The listener still handles pushes and CI. A project that uses a different
ticket provider can choose another sync script while keeping the same listener. This option repeats the three
arrows if two providers want exactly the same policy.

## Pass one step to the same script

```text
from /packs/fabrika use listener, tracker, github_issues

summon listener --repo kamp-us/tea-fabrika as github
summon tracker --provider "github_issues --repo kamp-us/tea-fabrika" as tracker
```

The [start file decision](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)
describes a quoted step for a schedule. [tracker-with-provider.fab](tracker-with-provider.fab) tries an additional
use. It starts the supplied step with `$provider as issues`. That line is a proposal. The unmodified prototype
reports an unknown program.

[The comparison](provider-check.mjs) takes the contents of the quotes as input. A small fixture parses a step
from a known list and fills its name and flags into the script **before** checking the whole flow. This is
limited to simple flags and names in this fixture. There is no runtime dispatch, general replacement of source
text from a caller, or execution of the start file. The prototype checks the resulting ordinary script. A real
checker would need to bind the step in the caller's scope, preserve that binding and check every allowed route.

- The concrete and supplied GitHub steps use identical program names and edges.
- The sample Linear step takes `--team` and fits the same three edges. Its behavior is a stand-in.
- A clock lacks the expected input. An adapter that returns the reason for a failure without the matching
  update fails the check. The wrong provider flags fail too.
- A field of type process accepts both `@github` and `@clock`. It still starts the same named `sync_issue`
  program. A generic process field cannot establish support for the required operations. The current prototype
  also rejects wiring a project service directly as if it were a local step.
- The experiment checks the shape of the arrows. It cannot establish that an adapter applies the correct update
  or even that it ever reports a result.

## An existing issue and an interrupted import

[The import trial](import-check.mjs) uses a project SQLite database and an already checked sample issue.
Two reads of an empty Ledger leave it empty. When an unrelated project ticket already has number 7, the trial
assigns number 8 to the import of GitHub issue 7. A restart before commit leaves no partial ticket, link or receipt.
After commit a lost reply, a second request and a renamed repository all find the same ticket. An unauthorized
retry is refused. Reusing the same request for another issue fails.

The numbers illustrate one allocation policy. The trial assumes an identity stable within its provider and
simulates permission. It does not prove what identities an actual provider preserves, handle migration between
providers, or design criteria import.

## A partial update

[The sync trial](sync-check.mjs) keeps ticket records and the simulated provider in two separate SQLite databases.
The issue was closed too early while the screenshot was missing. The trial interrupts recovery after the reopen
and again after writing the explanation. Where it can identify a prior effect, the final history has one reopen
and one explanation. An unsafe repeated post creates a second comment. With the history hidden, the result stays
unknown. Reading a current state alone cannot show who wrote it.

The same trial accepts the screenshot before a late notification, reopens the ticket again and replays the old
receipt. The new opening survives. It also checks an unrelated title edit, a second conflicting close and a
different issue at the same number. Provider change numbers and readable effects are simulated. No live provider
was contacted. An edit between the last read and the write remains an open case.

## A route the compiler accepts

The [nested builder](build.fab) reports `stuck` on a missing ticket. [Its caller](land_with_builder.fab)
can then send a fix. The comparison follows these compiled arrows through to the researcher's input. The
[direct reader in landing](land.fab) instead ends with `missing!` before sending a brief. This is a negative
example for [the paid turn check](https://github.com/kamp-us/tea-fabrika/issues/3763) and
[builder substitution](https://github.com/kamp-us/tea-fabrika/issues/3745). A route alone cannot prove a paid
turn will be accepted. The trial did not start any workers or spend money.
