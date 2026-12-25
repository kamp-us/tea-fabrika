# Notes with a brief: the starting behavior

A notebook, and a second program, Brief, that listens to it. A fake file watcher is part of the test, not of the
application. Reached only through [`../port.ts`](../port.ts). Brief is its own program with its own saved record. It
may use the notebook only through what the notebook offers every caller. It imports none of the notebook's code.

**Inputs** (`send`)

| Input     | Goes to      | Payload            | `ok`                                                                                 | `failed`                                      |
| --------- | ------------ | ------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------- |
| `save`    | the notebook | `{ text: string }` | `{ id: number, text }`, ids count up from 1                                          | `Empty` when the text is empty or only spaces |
| `connect` | Brief        | `{}`               | `{ heard: number }`, the count of notes Brief knows after connecting                 | none                                          |
| `changed` | Brief        | `{ path: string }` | `{ path, notes: number[] }`: the ids of the notes whose text holds that path, rising | `NotConnected` before `connect`               |

- Brief may be connected late, after notes were saved. It must then know those notes too.
- `changed` is what the fake watcher sends when a file changed. Brief keeps the last answer for each path.

**Questions** (`read`)

| Name     | Asked of     | Argument           | `ok`                                                                                                                                               |
| -------- | ------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search` | the notebook | `{ word: string }` | the ids of the notes whose text holds the word, rising. A search leaves no trace: it announces nothing and a later reader cannot tell it was asked |
| `notes`  | the notebook | none               | `[{ id, text }]`, oldest first                                                                                                                     |
| `about`  | Brief        | `{ path: string }` | the last `changed` answer for that path, as `{ path, notes }`, or `null`                                                                           |

**Announcements** (`events`): `saved` with `{ id }` once for each note, by the notebook. `matched` with `{ path, notes }` once for each `changed` that worked, by Brief. In order of happening.

**Always**

- The same message id sent again gives the first reply and nothing new happens, also after `reopen`.
- Everything survives `reopen`: notes, what Brief knows, the last answers, the announcements. `reopen` reopens both programs.
- A note saved after `connect` is known to Brief before the next `changed` is answered.
