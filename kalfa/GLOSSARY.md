# Shared names

The few words every kalfa context uses with one meaning.

## Language

**Stream**:
An ordered sequence of values; a context may name one and keep it, as the ledger does.
_Avoid_: feed, flow, sequence

**Platform**:
The kind of runtime a program runs on, such as Node, a browser or a Durable Object.
_Avoid_: environment, place, host, target

**Replica**:
One copy of a ledger, kept where it is used: on a device, in a browser tab or in the cloud.
_Avoid_: place, copy, mirror, node

**Tag**:
What kind of value something is: one name out of a fixed set, carried on the value itself, so a
reader can match on it or pick values by it.
_Avoid_: type, kind (as the field), discriminator

**Published package**:
A kalfa package without `private: true` in its manifest. pkg.pr.new and `pnpm publish` skip private packages, so they
find it by that alone. Changesets skips them too; this repo's Changesets config says so explicitly.
_Avoid_: public package, released package, listed package

**Release note**:
A file in `.changeset/` that names one or more published packages, the bump each gets (`patch`, `minor`, `major`) and
the text its changelog entry gets. Changesets reads it; `changeset version` turns it into versions and deletes it.
_Avoid_: changeset (Changesets' own word, and Mercurial's for a commit), change file, change intent

**Version pull request**:
The pull request that runs `changeset version`: it raises each published package with release notes to its next
version, writes the changelogs and deletes the notes it used. Its merge is what the publish job ships.
_Avoid_: release pull request, release PR, version bump

**Test release**:
One pull request's build of every published package on pkg.pr.new, installable by URL and never on npm.
_Avoid_: snapshot, preview, canary, pre-release
