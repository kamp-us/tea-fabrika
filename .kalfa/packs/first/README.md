# First programs

Small programs a person can run, connect and change in an installed project. `notes` keeps short notes. `notes2` is the
same program after a change, and it can take over the notes of an older job.

Build a `kalfa` that holds them, from `fabrikalfa/app`:

```sh
node ../../kalfa/os/src/build-mini.ts <output> --entry src/command.ts --config ../../.kalfa/etc/config.fab.ts --pack ../../.kalfa/packs/fabrika --pack ../../.kalfa/packs/first
```

Then [set up a project](../../../kalfa/os/README.md#prepare-the-members) and open a room with
`kalfa program fabsh --room /public/work`:

```text
from /packs/first use notes
notes as mine
@mine save --text "Buy oat milk"
@mine save --text "README.md needs a setup part"
@mine find --text setup
@mine archive --id 1
@mine find --text ""
```

`find` with no text lists every active note. To move them to the changed program:

```text
from /packs/first use notes2
notes2 as better
@mine: found -> @better.take { notes: notes }
@mine find --text ""
@better find --text ""
```

A change needs a new build. Give the changed program a new name and keep the old one in the pack: a job whose program
version is missing from the build takes no messages until that version is back.

`brief` puts a changed path beside the notes about it. It hears the notes through a connection:

```text
from /packs/first use brief
brief as today
@mine: found -> @today.heard { text: text, notes: notes }
@mine find --text ""
@today changed --path README.md --change one
```

A person types the path and a name for the change for now. The same change told twice is a repeat. Another change to the
same path is told again.

When `brief` listens to the old notes and you move to the changed ones, connect the new job, then take the old connection
out. Otherwise a late answer of the old job puts its shorter list back for a while. The line needs its fields too:

```text
@better: found -> @today.heard { text: text, notes: notes }
disconnect @mine: found -> @today.heard { text: text, notes: notes }
```

`watch` does not start yet. It asks its project for the changed files of one folder, and no project supplies that.
