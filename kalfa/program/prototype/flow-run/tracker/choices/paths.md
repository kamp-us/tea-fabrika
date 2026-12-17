# Can each answer get back to the right question?

This is a throwaway check. Run `node check-paths.mjs` or `node check-ticket.mjs` here after installing dependencies.

## Three scripts

[release.fab](./release.fab) calls [settle.fab](./settle.fab). That calls [land.fab](./land.fab).
The outer flow can ask the builder for a repair or put a note in a journal. Both inputs take the same text field.
The journal declaration is a stand-in. There is no pack to install.

```text
from . use release
release --ticket 7 --builder @forge --reviewer @scout as footer
@footer repair --notes "Use /support."
```

Two automatic fixes go through. At the third review, the builder needs a person's answer.
The [first experiment](./nested.md) found that deleting one line hid the only way to answer.
The [new trace](./check-paths.txt) tries a harder case. Keep the public name and the same field type,
but send the answer to the journal. The old checker accepts the file. The note reaches the journal input
and the builder's question stays open. Following the inputs through all three scripts catches this case.
Renaming the public input to `repair` works when it still reaches the builder.

The [check](./check-paths.mjs) uses the prototype's parser and handlers and passes the messages by hand.
It assumes the offered inputs for the two examples. The review cap offers the fix it held back. For the
[meteor](./meteor.fab) the example supplies the fact that the camera pair takes a pick. The script does
not infer that fact from the name or fields. How to declare it is open. This cannot verify membership,
permission or whether a person will answer.

## A GitHub view can lose information

The [second trace](./check-ticket.txt) uses [simulated reads and writes](./check-ticket.mjs). It starts with
a known ticket and an agent with no assignable GitHub account. Reading back the empty field twice leaves
the agent assigned in Tracker. An actual change needs a checked edit.

Three questions go to three different tickets. The budget question stays in fabsh. After a merge closes the issue
with a screenshot still missing, a fresh read leads to one reopen and explanation. Reading the open issue again
causes neither. Once the screenshot is accepted and the ticket closes, a delayed wake sees the current state.
A cancellation, a duplicate or an unknown reason needs separate handling.

The model uses an explicit list of which question to share where. It supplies no language syntax. It assumes
each write succeeded and was visible to the next read. It cannot settle two concurrent writes, recover a lost
receipt or tell who made an unverified edit. The demo contacted no provider.
