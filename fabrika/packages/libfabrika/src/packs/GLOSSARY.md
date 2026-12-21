# Packs

Words from the retiring Packs implementation in libfabrika. The current **Pack**, **Fabrika pack** and
**Program name** are defined in the [kalfa OS glossary](../../../../../kalfa/fabos/GLOSSARY.md) under the
[adopted first-run design](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635).

The words below record the older design in
[3430](../../../../../.kalfa/decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md).
Listing, pinning, locking and caching remote packs await the later loader.

## Language

### Listing a pack in the older design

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
