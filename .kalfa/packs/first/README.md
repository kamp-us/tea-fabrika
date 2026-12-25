# First programs

Three small programs that a person runs, connects and changes in an installed project, on one Mac.

- `notes` keeps short notes.
- `brief` puts a changed path beside the notes about it.
- `watch` tells which files the newest commits changed, only when you ask.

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

The project listens on this Mac alone, so it opens again on any network and no other computer reaches it.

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
@mine: kept -> @today.heard
@mine save --text "docs/plan.md is old"
@today changed --path docs/plan.md --change one
@today changed --path src/main.ts --change one
@today changed --path docs/plan.md --change one
```

`notes` tells whoever listens which notes are active, after each line that it takes. That is `kept`, and it leaves no line in the
room. A connection starts with the next one, so `brief` knows your notes once you save, find or archive something.

The first path has a note, the second has none, and the third line about a path says that nothing is new. Here you typed the path and
a name for the change yourself. `watch` takes them from your commits.

## Let `watch` read your commits

`watch` reads the project's own repository and no other folder. It gives names of files, never what is in them, and everybody in the room
sees those names. Make a folder that belongs to that repository, so each commit there is in the project at once:

```sh
git --git-dir="$HOME/first-project/project/.kalfa-mini/.kalfa/repository.git" worktree add --orphan -b main ~/first-files
```

This needs Git 2.42 or newer. Commit a file `src/cart.ts` in that folder. Then, in the room:

```text
watch --branch main as eye
@eye: changed -> @today.changed
@mine save --text "src/cart.ts rounds the total wrong"
@eye scan
```

The first scan says where it starts. Change the file, commit, and type `@eye scan` again: `brief` puts your note beside the path. The same
scan once more says that nothing is new. Work that you did not commit is not told, and one scan tells at most 20 files.

## Change a program

Leave the project running while you write. Give the changed program a new name and keep the old one: a job whose program version
is missing from the build takes no messages until that version is back. Begin with a copy of `notes2.fab.ts`, which is `notes`
with one more input, `take`, for the notes of an older job.

1. Save the change as `notes3.fab.ts` in this folder, with `Program.make("notes3", ...)`, and add it to `exports` in
   `package.json`.
2. Look at what changed: `git diff --no-index notes2.fab.ts notes3.fab.ts`. Check the types with `pnpm exec tsc --noEmit -p .`.
3. Build as above, into a new folder such as `~/first-kalfa-2`.
4. Press Ctrl-D in the room and type `stop` in the other two tabs. Point the project at the new build, and start the three tabs
   again:

   ```sh
   ln -sfn ~/first-kalfa-2 ~/first-project/kalfa
   ```

Then start the changed program beside the old one and move the active notes over. Archived notes stay with the old job.
The new job goes on with the old one's numbers, so no number comes twice in it:

```text
notes3 as better
@mine: kept -> @better.take
@mine find --text ""
@better find --text ""
```

When `brief` listens to the old notes, connect the new job, then take the old connection out:

```text
@better: kept -> @today.heard
disconnect @mine: kept -> @today.heard
```

To go back, stop all three, point the link at the first build and start again. The old job still has its notes.
