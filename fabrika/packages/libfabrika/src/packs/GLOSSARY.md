# Packs

How Fabrika bundles programs: a project lists the packs it wants, pins each one and locks what it took, the way Cargo
and Go handle dependencies. Packs are Fabrika's word, never kalfa's: kalfa gives pieces that work alone and know how to
work together, and Fabrika bundles them into packs. Decision
[0114](../../../../../.kalfa/decisions/0114-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md) holds the why.

Each word is **designed**, decided with no code yet, unless the entry says **built**.

## Language

### The pack

**Pack**:
A named bundle that a project lists as a dependency. It holds programs today and may hold more later. Every program is
in a pack, and a pack owns one setting group that all its programs read.
_Avoid_: plugin, extension, package (npm's), app (Configuration's), extension pack, module

**Core pack**:
The pack named `fabrika`, which ships with Fabrika the way a standard library ships with a language. **Built**: the
programs in `fabrika/` today are all in it.
_Avoid_: core (libfabrika is never the core), built-ins, standard pack, fabrika pack

**Pack name**:
The first half of a program's name, as in `fabrika/counter`: the pack, then the program. **Built.**
_Avoid_: namespace, scope, prefix, org

**Pack manifest**:
The `pack.toml` file in a pack's folder. It names the pack, lists its programs, and may name the one module that holds
its settings.
_Avoid_: package.json, pack config, descriptor

### Listing a pack

**Pack table**:
One `[pack.<name>]` table in the repo configuration or the user configuration. A pack loads only when a pack table
lists it, and when both files list the same pack, the repo configuration's pin wins.
_Avoid_: registry, pack entry, install, enable

**Path pack**:
A pack listed by a folder path, written with a leading dot. The path is read from the folder of the file that lists it,
and it may lead anywhere on the machine. The repo's own commit pins it, so it has no pin and no lock line.
_Avoid_: local pack, own pack, dev pack

**Remote pack**:
A pack listed by the remote repository it lives in. It needs a pin, and the lock file records what was taken.
_Avoid_: outside pack, published pack, third-party pack

**Pin**:
The tag, branch or commit a remote pack's table asks for, written `ref`.
_Avoid_: ref (Source control's full name such as `refs/heads/main`), version, constraint, minimum version
(Configuration's)

**Lock file**:
The committed `fabrika.lock` beside the repo configuration: for each remote pack, the commit taken and the hash of its
built code, checked when the pack loads. Two people on one project run the same pack code.
_Avoid_: lockfile entry, snapshot, manifest

**Pack cache**:
The home folder's copy of downloaded pack code, keyed by commit, which can be deleted and fetched again. Projects pinned
to one commit share one copy.
_Avoid_: packs folder (a `packs/` folder holds only pack source a person wrote), store, vendor

### Words from other contexts

**App**:
Configuration's word. Fabrika is the one app; a pack is never an app.
_Avoid_: pack app, pack namespace

**Setting group**:
Configuration's word. A pack owns one, written under its pack table, and a program sees only its own pack's group.
_Avoid_: pack settings table, per-program settings

**Program**:
Program's word. A pack holds programs; Program never knows a pack exists.
_Avoid_: pack program, loose program
