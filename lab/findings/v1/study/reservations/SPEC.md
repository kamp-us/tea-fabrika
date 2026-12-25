# Room reservations: the starting behavior

Two people want rooms by the hour. One program. Reached only through [`../port.ts`](../port.ts).

A slot is a room and an hour, such as room `"oak"` at hour `9`. A person is a name, given in the payload.

**Inputs** (`send`)

| Input    | Payload                                       | `ok`                  | `failed`                                                                                                                            |
| -------- | --------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `claim`  | `{ room: string, hour: number, who: string }` | `{ room, hour, who }` | `Taken` with `{ by: string }` when someone else holds it. `Closed` with `{ hour }` when the hour is not a whole number from 8 to 17 |
| `cancel` | `{ room: string, hour: number, who: string }` | `{ room, hour }`      | `NotHeld` when nobody holds it. `NotYours` with `{ by: string }` when someone else holds it                                         |

- Claiming a slot you already hold is `ok` again and changes nothing.
- A failed input changes nothing and announces nothing.

**Questions** (`read`)

| Name     | Argument         | `ok`                                                         |
| -------- | ---------------- | ------------------------------------------------------------ |
| `holder` | `{ room, hour }` | the name, or `null`                                          |
| `mine`   | `{ who }`        | that person's slots as `[{ room, hour }]`, by room then hour |
| `free`   | `{ room }`       | the free hours of that room from 8 to 17, rising             |

**Announcements** (`events`): `claimed` with `{ room, hour, who }` once for each new hold, `freed` with `{ room, hour }` once for each cancel that worked.

**Always**

- The same message id sent again gives the first reply and nothing new happens, also after `reopen`.
- Everything survives `reopen`: holds, and the list of announcements.
- Two people who claim the last free hour of a room: one gets `ok`, the other `Taken`, whatever the order.
