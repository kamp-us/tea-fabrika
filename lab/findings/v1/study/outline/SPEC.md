# Outline: the starting behavior

One outline that several people edit. Items in a tree. One program. Reached only through [`../port.ts`](../port.ts).

An item has an id, a text and a place. The program hands out ids: they count up from 1 and are never used twice,
also after a remove and after `reopen`. A place is a parent (`under`: an item's id, or `null` for the top level)
and a position among that parent's children (`at`, counted from 0). An item that is moved is still the same item:
same id, same text, same children in the same order.

**Inputs** (`send`)

| Input    | Payload                                             | `ok`                      | `failed`                                                                                                                                                                                                                                                                   |
| -------- | --------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add`    | `{ text: string, under: number \| null }`           | `{ id, text, under, at }` | `Empty` when the text is empty or only spaces. `NoItem` with `{ id }` when `under` names no item                                                                                                                                                                           |
| `move`   | `{ id: number, under: number \| null, at: number }` | `{ id, under, at }`       | `NoItem` with `{ id }` when `id` names no item, or else when `under` names none (the id that is missing). `Cycle` with `{ id, under }` when `under` is the item itself or an item below it. `NoPlace` with `{ at, most }` when `at` is not a whole number from 0 to `most` |
| `indent` | `{ id: number }`                                    | `{ id, under, at }`       | `NoItem` with `{ id }`. `NoSiblingAbove` with `{ id }` when the item is the first child of its parent                                                                                                                                                                      |
| `remove` | `{ id: number }`                                    | `{ removed: number[] }`   | `NoItem` with `{ id }`                                                                                                                                                                                                                                                     |

- `add` puts the new item last among the children of `under`. The text is kept as given.
- `move` takes the item out of its place, with everything below it, and puts it among the children of `under` so
  that it ends at position `at`. `most` is the number of children of `under`, not counting the moved item itself.
  With top-level items `1, 2, 3` in that order, `move { id: 1, under: null, at: 2 }` gives `2, 3, 1`, and
  `at: 3` fails with `NoPlace { at: 3, most: 2 }`.
- A `move` to the place the item already has is `ok` again, changes nothing and announces nothing.
- `indent` makes the item the last child of the sibling just above it. Its own children come with it.
- `remove` removes the item and everything below it. `removed` holds all their ids, rising.
- The failures of one input are checked in the order the table gives them. A failed input changes nothing and
  announces nothing.

**Questions** (`read`)

| Name       | Argument                    | `ok`                                                                                                                 |
| ---------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `item`     | `{ id: number }`            | `{ id, text, under, at }`, or `null` when no such item                                                               |
| `children` | `{ under: number \| null }` | that parent's children as `[{ id, text }]`, in order. `[]` when it has none or names no item                         |
| `path`     | `{ id: number }`            | the ids from the top level down to the item, the item last, or `null` when no such item                              |
| `outline`  | none                        | every item as `[{ id, text, depth }]` in reading order: a parent, then all below it, then its next sibling. Top is 0 |

No question fails.

**Announcements** (`events`): `added` with `{ id, under, at }` once for each add. `moved` with `{ id, under, at }`
once for each `move` or `indent` that changed a place, for the named item only, never for the items below it.
`removed` with `{ ids }` (rising) once for each remove that worked. In order of happening.

**Always**

- The same message id sent again gives the first reply and nothing new happens, also after `reopen`. This holds
  when the world has moved on: an `add` sent again after its item was removed still answers with the first id and
  adds nothing.
- Everything survives `reopen`: items, their places and order, the next id, and the list of announcements.
- After any `move` or `indent` that worked, `item` gives the same `id` and `text` as before, `children` of the
  item is unchanged, and no other item changed its parent.
- The positions of a parent's children are always `0, 1, 2, ...` with no gap, as `item` reports them.
- The tree never holds a loop: when `move { id: a, under: b, at: 0 }` and `move { id: b, under: a, at: 0 }` are
  both sent for two top-level items with no children, the first to arrive gets `ok` and the other `Cycle`,
  whatever the order.
