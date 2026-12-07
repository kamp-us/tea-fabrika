# The thin host

`kalfa` is a host. It knows how to find a subcommand, run it and print what it reports. It knows no subcommand by name.

A package that wants one gives a value, built by `Subcommand.make`, from an entry it names in its own `package.json`.
`kalfa` reads those names from the manifests of the nearest package's direct dependencies, and runs no code to do it.
So adding a subcommand to a repo is adding a dependency, and removing one is removing it.

## Why so little

- **One place knows what a subcommand is.** A package that gives one imports `@kalfa/cli/Subcommand` and nothing else of
  this package. When the shape changes, one package changes, and a subcommand built from another copy of this package is
  still recognized by `isSubcommand`.
- **A subcommand cannot run without its Layer.** `make` gives the Layer to the command, so a missing service is a compile
  error at the package that forgot it, not a crash in someone's terminal.
- **Reports have one shape.** A handler reports through `Diagnostics`, and the host writes the line and counts the
  errors. A person, a script and an agent read the same line, and the exit code says whether any report was an error.
- **Nothing runs to look.** Finding a subcommand reads files, so a dependency with no `kalfa.cli` field costs a
  file read and nothing else.

## What it costs

The host is not a plugin framework: a package cannot add flags to another package's command, or run before it. A
subcommand that needs more than Node's platform and `Diagnostics` has to say so in its Layer.

In 0.x, a caret range stops at the next minor, so a breaking change to `Subcommand` is a new minor version, and it leaves
the range an older plugin peers on.
