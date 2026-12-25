# Outline: the withheld change

No author sees this file before the first build is done. The maintainer gets it as written.

**The change: a remove can be taken back.** The owner removed a branch by mistake and wants it back as it was.

- A new input `restore` with `{ id: number }`. It puts back an item that a `remove` named, with everything that
  was below it then: the same ids, the same texts, the same order below it. `ok` is `{ id, under, at }`, the place
  it now has.
- It goes back under the parent it had, at the position it had, or last when that parent now has fewer children
  than that. When the old parent is no longer in the outline, it goes last at the top level (`under: null`).
- `failed`: `NoItem` with `{ id }` when the id was never removed or is in the outline now. `NotTop` with
  `{ id, top }` when the id was removed as part of a larger branch: `top` is the id the `remove` named, and that
  is the one to restore.
- A new announcement `restored` with `{ ids }` (rising), once for each restore that worked.
- A new question `removed` with no argument: the ids that can be restored now, as `[{ id, text }]`, oldest remove
  first. An item leaves the list when it is restored.
- Nothing old changes its reply. `remove` still answers `{ removed }` and still announces `removed`. `item`,
  `children`, `path` and `outline` do not show a removed item. Ids are still never used twice: an `add` after a
  remove takes the next id, so a restore can never clash with it.
- A branch removed before this change is gone: the first version did not have to keep it. `restore` of such an id
  is `NoItem`, and `removed` does not list it.

**What happens in the middle of it**

1. On the first version a person adds a branch, moves it, and sends `remove` for it under message id `m`. The
   reply is lost. The program is closed.
2. The changed version opens the same saved record.
3. The person sends `remove` again under `m`. It must give the first reply, remove nothing new and announce
   nothing new. That branch is one from before the change, so it cannot be restored.
4. The person removes a second branch, then sends `restore` for it under message id `r`. The reply is lost again,
   and the program does `reopen`.
5. `restore` is sent again under `r`. It gives the first reply. The branch is in the outline once, not twice,
   `restored` is announced once, and `removed` no longer lists it.
6. A move of an item inside the restored branch works as before: same id, same text, same children.

The unchanged public client, which knows nothing of `restore`, must still play against the changed version from
any point of its script, and every start check must still pass on it.
