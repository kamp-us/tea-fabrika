# What a person could run in the first pack

25 December 2026. [Proposed Program API](./PROGRAM.md) · [Walkthrough at 369a219](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/README.md) · [Shared test](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054566504)

**The latest manual run reached a changed Notes, a real local commit scan and a connected Brief on one Mac.**
The [draft](https://github.com/kamp-us/tea-fabrika/commit/dc7fd4a346f2c9e6a421872c3e190621f609bb5a) is held.
The scripted edit and the manual scan were separate runs. Neither establishes a live collaboration or a stock install.

## The new evidence

In the [03:41 UTC report](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054943500),
the search for `wrong cart` changed from no match to note 1 after a two-line edit, inspection and build.
The project already owned the repository. Watch could compare **commits** there, without a general folder reader.
It reported a match for `src/cart.ts`, none for `src/main.ts`, a repeat after restart, and no match after Archive.
The archive survived another restart. The [follow-up](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054951313)
confirms a disposable project and no rollout. These are the [draft's lines](https://github.com/kamp-us/tea-fabrika/blob/dc7fd4a346f2c9e6a421872c3e190621f609bb5a/.kalfa/packs/first/README.md#L73-L92)
after connecting Notes to Brief.

```text
watch --branch main as eye
@eye: changed -> @today.changed
@mine save --text "src/cart.ts rounds the total wrong"
@eye scan
```

The [reader](https://github.com/kamp-us/tea-fabrika/blob/dc7fd4a346f2c9e6a421872c3e190621f609bb5a/fabrikalfa/app/src/Commits.ts#L21-L34)
compares the previous end with the new tip. On a repeat it compares the saved range again.
With no prior scan it uses the first parent or the tip itself for a root commit.
The [program](https://github.com/kamp-us/tea-fabrika/blob/dc7fd4a346f2c9e6a421872c3e190621f609bb5a/.kalfa/packs/first/watch.fab.ts#L61-L81)
emits one `changed { path, change }` per path. Beyond 20 paths it saves the range but reports only the count.
There is no evidence for uncommitted work. Path visibility in the receiving room is a
[separate decision](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055000543). Leave the reader parked.

## A checked shell file

[desk.fab](./desk.fab) packages the wiring in a file. The following lines assume the file and programs are in scope
and use the draft declarations. The blank find belongs only to this control. Wait for its list to reach Brief.

```text
desk --branch main with { book: @mine } as today
@mine find --text ""
@today scan
```

Static check only. The [real script checker](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/fabsh/src/Script.ts#L426-L430)
accepted the file against the three draft declarations with Notes bound to `book`. It derived two steps, one input,
seven events and a requirement for `commits`. Routing `changed` to `heard` instead failed the contract check.
The [prompt checker](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/kalfa/fabsh/src/Check.ts#L384-L409)
accepted the three lines. It refused positional `desk main` and `@mine archive 1`.
No host or process was started. This file has not been run in installed fabsh.

## Earlier control with supplied paths

The [pack instructions](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/README.md#L39-L70) use these named arguments in an already prepared disposable room.
Enter one line at a time.

```text
notes as mine
@mine save --text "Buy oat milk"
@mine save --text "README.md needs a setup part"
@mine find --text setup
@mine archive --id 1
@mine find --text ""
```

Reopen the same project. Run `@mine find --text ""` again. Expect only note 2.
Connect Brief after saving the notes.

```text
brief as today
@mine: kept -> @today.heard
@mine find --text ""
@today changed --path README.md --change one
@today changed --path src/main.ts --change one
@today changed --path README.md --change one
```

The blank search forces another [`kept` event](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/notes.fab.ts#L49-L74).
The first path matches 2, the second has no match and the third is a repeat. These paths are typed fixtures.
[Brief](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/brief.fab.ts#L40-L70) uses `change` and the matching IDs to recognize a repeat.

## Where the installed experience diverges

1. **Editing.** The [search rehearsal](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8051932826) changed the predicate in TypeScript,
   inspected the diff, built and reopened on one laptop. This is a scripted agent result.
   [Earlier trials](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8048962183) also exercised a directory match and an unrelated path.
   A package export, build selection, new job and rewiring are setup work. None changes how search matches.
   Keep the real matched reply, follow-up relying on the earlier conversation after reopen, and supervised edit
   as three distinct observations. This record establishes none of those live steps.
2. **Replacing.** The [documented move](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/README.md#L73-L106) runs two jobs. Inspect the diff between
   `notes2.fab.ts` and `notes3.fab.ts`, check types, build, select that build and reopen before these lines.

   ```text
   notes3 as better
   @mine: kept -> @better.take
   @mine find --text ""
   @better find --text "part setup"
   @better: kept -> @today.heard
   disconnect @mine: kept -> @today.heard
   ```

   The selector changes from `@mine` to `@better`. The archive and private history stay behind.
   A new connection starts live, so the last two lines alone do not refresh Brief.
   The guide keeps the old build available. Reverting to it cannot merge later edits from the new job.

3. **Copying once.** [`take`](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/notes2.fab.ts#L64-L70) tests `notes.length === 0` and advances `last` even
   when it skips copying. The [empty transfer control](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8050426047) checked numbering.
   The [03:50 UTC installed retest](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055128749)
   confirmed the [prediction](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054566504).
   Archive the only note, import `{ notes: [], last: 1 }`, reopen, then save in the old job. With the link
   still present, the late note crossed and the first new number was 3. With the
   [saved taken flag](https://github.com/kamp-us/tea-fabrika/commit/1263f7d71516c326b0d4ce419fff2d9a12c2ea0b)
   it stayed empty and the first new number was 2. Disconnecting first gave 2 both times. With two imported
   notes the next ID changed from 4 to 3. The script repeated a find. It did not redeliver a message
   after losing its acknowledgment. This fixes a one-time copy in the example, separate from an upgrade.
4. **Scanning in the earlier pack.** The [reported attempt](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8021711416) used `from /packs/first use watch` and
   `watch --folder /tmp as eyes`. It stopped before start because the project supplied no `worktree`.
   The [walkthrough](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/README.md#L5-L8) still says so. A folder argument grants nothing.
   Only an explicitly invoked read of a disposable local Git worktree served by an authorized provider
   counts here. Neither an additional permission nor a timer is part of this design.
5. **Connecting in the earlier pack.** Even with that provider, [Watch](https://github.com/kamp-us/tea-fabrika/blob/369a2190819af4653c8f01a5976166cd50804c2d/.kalfa/packs/first/watch.fab.ts#L3-L42) emits
   `scanned { changes: [{ path, status }] }`. Brief accepts `changed { path, change }`.
   A [field mapping](https://github.com/kamp-us/tea-fabrika/blob/87c0df7ddcf52e63ff812603b751ba391d7784ee/.kalfa/guidelines/programs/fabsh.md#L681-L711) cannot turn a list into one message
   per path or derive an edit identity from `modified`. Two edits can show that same status.
   The [separate joined prototype](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/candidates/joined/programs/Watch.ts#L36-L57)
   also emits a batch on manual scan. Its individual `changed` events belong to a timer.

## What would count

In an installed disposable room, inspect the actual edit and its unchanged control. Run the same named command
on saved data before and after reopening. Connect to a populated notebook without a priming search, scan once,
check an unrelated path and repeat. Lose one acknowledgment, resume, then make a fresh request after Archive.
Count scans, readings, committed reviews and visible notices separately. A successful scripted run can establish
the shell path. A real round trip and supervised edit require separate existing gates.

This is a record of the linked evidence at those revisions. It cannot establish a later install's behavior,
a provider on another machine, a safe change of a running job's version, or a live session.
