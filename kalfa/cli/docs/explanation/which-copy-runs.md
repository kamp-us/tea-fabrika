# Which copy runs

A repo installs `@kalfa/cli` at some version. A person may also have a different `kalfa` on their `PATH`. The two can
disagree about what a subcommand is, what a report looks like or how a package is found.

So the global command does not run the repo. It reads the nearest package's dependencies, finds the `@kalfa/cli` that
package resolves, and starts that copy as `node <its bin>` in the repo's root, with the same arguments, streams and exit
code. The repo runs the version it pins, and a person's global copy is only a way to reach it.

## Why by real path

A workspace link and the folder it points to are one copy. If the check compared names or versions, a repo that links the
package from its own folders would hand off to itself. Comparing real paths ends that, and a flag, `--skip-infer`, ends
the rest: the hand-off sets it, so the second copy never hands off again.

## Each folder runs its own

The nearest `package.json` to the run folder decides. A repo's root may pin a released copy while a package inside it pins
the copy linked from the repo's own folders. Each folder runs the one its own package names, so a check in CI that must
run the branch's code can use the linked copy, and a person at the root runs the released one.

## What it costs

A hand-off starts a second process, so a run costs one more start. The other copy shares the first's process group, so a
signal sent to the group reaches both. And a repo with no installed copy runs the global one, which may be newer or older
than the repo expects.
