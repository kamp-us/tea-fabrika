# A project supplies a pack as a room of programs

The project chooses its [packs](../../kalfa/os/GLOSSARY.md). Kalfa mounts each one as a room.
We chose [direct room entries](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635)
because the same entries can supply the names a person sees and the programs the host checks and loads.

## Decision

- The [project host](../../fabrikalfa/app/src/Packs.ts) imports the reviewed
  [Fabrika pack](../packs/fabrika/index.ts) at build time. The project's commit pins the source and
  its workspace lockfile pins dependencies.
- A room supplies its direct programs. A child room has its own names and follows ordinary room access.
  The project owns settings. A pack publishes programs only.
- A [later loader](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7898420878)
  can supply the same checked entries for downloaded code. Keep the
  [dependency rules](../../fabrika/packages/libfabrika/src/packs/GLOSSARY.md) for that loader.
  List a remote pack with a source and a pin named `ref`. When both the user and the project list
  the same pack, the project's pin wins. Commit `fabrika.lock` beside the repo configuration with the
  resolved commit and built code hash for each remote pack. Check both at load. Cache downloads by
  commit in `~/.fabrika/cache/packs/`. A path source starts with a dot and resolves relative to the
  listing file. It has no pin or lock line.

## Considered Options

- A flat `<pack>/<program>` name loses the distinction between `/packs/fabrika/plan` and
  `/packs/fabrika/work/plan`.
- A manifest or an export list gives the room a second list of names to keep in step.
- A settings group per pack gives the package control of choices that belong to the project.
- Loading every package found on disk could install code the project never chose.

## Consequences

A caller chooses the room explicitly. A move to another room can break that import.
Listing and importing start nothing and grant no access. Two programs with one local name can run
under different qualified names. A script can be inspected before all its dependencies are available.

The first build covers the reviewed project source. It does not fetch, verify or publish remote code.
