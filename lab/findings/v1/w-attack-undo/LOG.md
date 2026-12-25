# Attack on the undo library: the log

Each hypothesis was written from reading `lab/findings/edits/lib/Scoped.ts`, before its test ran. The outcome is added after.

1. **`asks: "block"` and the plain `undo`.** `decide` checks `act.asked`; the plain `undo` does not. Guess: the button says `Blocked asked` and the plain command takes the edit back anyway.
2. **`keep: 0`.** The limit is `slice(-keep)`, and `slice(-0)` is the whole list. Guess: `keep: 0` keeps everything.
3. **`keep` and redo.** Redo puts an act back with `[...done, act]` and no slice. Guess: the history holds more than `keep`.
4. **`keep` and the undone list.** Nothing limits `undone`. Guess: with edits to places that are apart, undone grows past `keep` with no end.
5. **`fields` and `marks`.** A step that changes only fields that do not go back returns early and never renews the marks. The mark is of the whole value. Guess: the next undo says `away` and lets the whole history go, though the library saw every step.
6. **The mark is short.** It is a length and a 32 bit hash (times 33). `"ab"` and `"bA"` have the same mark. Guess: a write the library did not see, from `ab` to `bA`, is not noticed, and undo writes over it.
7. **Events.** Undo applies patches and says only `undone`. Guess: an edit that said an event is taken back and no event says so.
8. **Two libraries over one state.** Each sees the other's undo as a plain edit. Guess: B's undo takes back A's undo, and A's redo list is left wrong or given up.
9. **The same redo twice.** Guess: holds, the second says `changed`.
10. **An input that writes the history.** `log` is handed out by the library. Guess: an input can set it, and the library trusts what it finds.
11. **An edit and an undo in one step.** A step that wrote the log is skipped by the watcher. Guess: an input that edits and then calls `undo` in the same step leaves its edit out of the history.

## Outcomes

1 broke. 2 broke. 3 broke. 4 broke. 5 broke. 6 held: the mark was fooled as guessed, and the kernel's patch check refused
the undo as `moved`, which I had not guessed. 7 broke. 8 broke, worse than guessed: undo becomes a switch between two
values. 9 held. 10 broke; my first forged act had a wrong patch shape and stopped the whole process with a schema
failure, the second (right shape) was trusted. 11 broke: the undo says `away` and empties the history.

Decided alone, for lack of time: the patch and kernel attacks of the brief (rename, retire, migrate, reorder, `TooBig`,
a kill mid undo) did not run. REPORT.md lists them.

## A second round, after the first push

12. **A patch that applies cleanly to the wrong place.** The kernel's change to a list is by place (`/0/done`). A command over the title with `restores: [items]` may take back an older edit to the list when nothing later is on the same path. Guess: tick item 1 at place 0 (`/0/done`), turn the list over so that item 2, which is also ticked, is at place 0 (the change is `/0/id`, `/0/text`, `/1/id`, `/1/text`, all apart from `/0/done`), then undo by the title's command: item 2 is unticked and item 1 stays ticked. Silent.
13. **A state is renamed under a held edit.** The act and the marks hold the old name. Guess: the button still shows `Ready`, and the undo is refused by the kernel, so the button is stuck: shown ready, answered `blocked`.

Outcomes of the second round. 12 held: refused as `moved`. 13 broke, and not as guessed: the button is `Empty`, not stuck.
The history holds both edits and no command can reach them.
