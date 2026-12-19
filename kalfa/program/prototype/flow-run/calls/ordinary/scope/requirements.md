# What disappears when only the actor name travels?

Run `node --test requirements.test.mjs` in this directory with Node 26.13.0.
The [six comparisons](requirements.test.mjs) use the earlier [watch fixture](observe.fab).
They leave the prototype compiler untouched.

Two copies of the same script take the same request argument. One uses
`@changes.watch` and the other uses `@changes.watch_reviews`. Each compiles
against its own listener. The two public declarations are identical, even
when both list `changes` as a dependency. Substituting the first listener
for the second breaks the second script. A separate case holds the operation
name fixed and changes one field from a commit to a branch. That difference
also disappears.

The experiment carries the parsed uses and neighboring declarations through
wrappers, serializes them to JSON, reads them back and checks each use against
the supplied declaration. A provider offering both operations passes the
combined check. Either operation alone fails in either traversal order. For
example, the diagnostic for a provider with only `watch` reaches
`land/build/reviews/observe`. Supplying the trial leaves the ordinary
sibling's requirement open. Missing information fails in the model. A known
empty set of requirements passes.

## What this cannot tell us

The model manually marks which actor in the example is supplied. It reuses
the complete local graph as evidence. It provides no minimal portable
representation or independent proof that an arbitrary declaration faithfully
describes a handler. The [earlier schema export](../../portable/README.md#what-survived-json)
explains why the JSON step here only tests simple named fixture types.
The synthetic check for a continuing actor uses an explicit assumption about
the example. A successful shape check alone still accepts a single final
observation. No live service, parser change or paid work was involved.

[Program](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2/kalfa/program/src/Program.ts#L118-L139)
already carries a service requirement through a stream function.
[Sending to a name](https://github.com/kamp-us/tea-fabrika/blob/61e199ba2/kalfa/program/src/Process.ts#L288-L296)
requires the process service. That type alone cannot identify the actor
the handler will choose. A portable declaration of required actors needs
a runtime check if a handler can reach a different actor dynamically.
