# First programs

Three small programs that a person runs, connects and changes in an installed project, on one Mac.

- `notes` keeps short notes.
- `brief` puts a changed path beside the notes about it.
- `watch` looks for changed files. **It does not start yet:** it asks its project for the changed files of a folder, and no
  project supplies that.

## Set it up

You need Node 26.13.0 and the repository's pnpm version. In a clean checkout, build a `kalfa` that holds the programs:

```sh
pnpm install --frozen-lockfile
cd fabrikalfa/app
node ../../kalfa/os/src/build-mini.ts ~/first-kalfa --entry src/command.ts --config ../../.kalfa/etc/config.fab.ts --pack ../../.kalfa/packs/fabrika --pack ../../.kalfa/packs/first
cd ../..
```

Then make a throwaway project. This takes a few seconds, writes in the new folder alone and signs nobody in:

```sh
sh .kalfa/packs/first/set-up.sh ~/first-kalfa ~/first-project
```

It prints three lines. Type each in a Terminal tab of its own, in that order, and wait for `ready` before the next:

```sh
~/first-project/1-project
~/first-project/2-me
~/first-project/3-room
```

`2-me` also says that setup is not finished and names `trust`. That is for approvals with a passkey. These programs need none.

## Keep some notes

Type these in the room, one at a time:

```text
notes as mine
@mine save --text "Buy oat milk"
@mine save --text "README.md needs a setup part"
@mine find --text setup
@mine archive --id 1
@mine find --text ""
```

`find` with no text lists every active note.

**See that they stay.** Press Ctrl-D in the room, then type `stop` in the other two tabs. Type the same three lines as before,
and in the room `@mine find --text ""`. The note about the README is there, and the archived one is not.

## Connect `brief`

```text
brief as today
@mine: found -> @today.heard { text: text, notes: notes }
@mine find --text ""
@today changed --path README.md --change one
@today changed --path src/main.ts --change one
@today changed --path README.md --change one
```

`brief` knows the notes of the last full list, so the third line has to come before the fourth. The first path has a note, the
second has none, and the third line about a path says that nothing is new. For now a person types the path and a name for the
change.

## Change a program

A change needs a new build. Give the changed program a new name and keep the old one: a job whose program version is missing
from the build takes no messages until that version is back.

`notes2` is `notes` after such a change. It can take over the notes of an older job:

```text
notes2 as better
@mine: found -> @better.take { notes: notes }
@mine find --text ""
@better find --text ""
```

When `brief` listens to the old notes, connect the new job, then take the old connection out. Otherwise a late answer of the
old job puts its shorter list back for a while. The line needs its fields too:

```text
@better: found -> @today.heard { text: text, notes: notes }
disconnect @mine: found -> @today.heard { text: text, notes: notes }
```
