# Build inbox: the starting behavior

People ask for builds. A runner outside the program does them and answers later, or never. People triage what
comes back. One program. Reached only through [`../port.ts`](../port.ts).

A build is a name, such as `"web-41"`. A person is a name, given in the payload. The runner is not part of the
program: it is whoever sends `result`. The program cannot call the runner. The runner learns what to build from the
`asked` announcement or the `waiting` question. Time is a whole number that the caller gives (`until`, `now`). The
program has no clock.

A build is in one state: `waiting` (asked, no result), `ready` (a result is in, nobody took it), `taken`, `closed`.

**Inputs** (`send`)

| Input    | Payload                                         | `ok`                 | `failed`, the first that applies                                                                                                                                                             |
| -------- | ----------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ask`    | `{ build: string, who: string }`                | `{ build }`          | `Known` with `{ state }` when that name was asked before, in any state                                                                                                                       |
| `result` | `{ build: string, outcome: "passed" \| "failed" }` | `{ build, outcome }` | `Unknown` with `{ build }` when it was never asked. `Closed` when it is closed. `Settled` with `{ outcome }` when it has the other outcome already                                           |
| `take`   | `{ build: string, who: string }`                | `{ build, who }`     | `Unknown` with `{ build }`. `Closed`. `Waiting` when it has no result. `Taken` with `{ by: string }` when someone else took it                                                               |
| `snooze` | `{ build: string, who: string, until: number }` | `{ build, until }`   | `Unknown` with `{ build }`. `Closed`. `Waiting`. `NotYours` with `{ by: string }` when someone else took it. `BadTime` with `{ until }` when `until` is not a whole number of 0 or more |
| `close`  | `{ build: string, who: string }`                | `{ build }`          | `Unknown` with `{ build }`. `NotYours` with `{ by: string }` when someone else took it                                                                                                       |

- A failure with no fields listed has no `data`.
- The same `result` again under a new message id, with the same outcome, is `ok` again and changes nothing. The
  runner may answer twice.
- Taking a build you already took is `ok` again and changes nothing. So is closing a closed build, whoever sends it, and a snooze
  with the `until` the build already has.
- Anyone may snooze or close a `ready` build. A `waiting` build can be closed by anyone: this is how a build that
  the runner never answers leaves the list. A result that comes after the close is `Closed`.
- A snooze with a new `until` replaces the old one. A snooze does not change the state. A close clears it.
- A failed input changes nothing and announces nothing.

**Questions** (`read`)

| Name      | Argument       | `ok`                                                                                                         |
| --------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| `build`   | `{ build }`    | `{ build, who, state, outcome, by, until }`, or `null` when it was never asked                               |
| `inbox`   | `{ now }`      | the `ready` builds that are not snoozed at `now`, as `[{ build, outcome }]`, by build name                   |
| `mine`    | `{ who, now }` | the `taken` builds that person took that are not snoozed at `now`, as `[{ build, outcome }]`, by build name  |
| `waiting` | none           | the names of the `waiting` builds, by name                                                                   |

- In `build`: `who` is the person who asked. `outcome` is `null` until a result is in. `by` is the person who took
  it, or `null`. `until` is the last snooze, or `null`. A closed build keeps `who`, `outcome` and `by` as they were.
- A build is snoozed at `now` when it has an `until` greater than `now`. Names sort by code unit, as `Array.sort()`.

**Announcements** (`events`): `asked` with `{ build, who }` once for each new build. `finished` with
`{ build, outcome }` once for each build that got a result. `taken` with `{ build, who }` once for each take that
changed the holder. `snoozed` with `{ build, until }` once for each snooze that changed `until`. `closed` with
`{ build, by }` once for each build that was closed, where `by` is the person who closed it.

**Always**

- The same message id sent again gives the first reply and nothing new happens, also after `reopen`.
- Everything survives `reopen`: builds, results, takes, snoozes, and the list of announcements.
- A result may come at any time after the ask, also after one or more `reopen`. A build with no result stays
  `waiting` for good, and nothing in the program gives up on it.
- The runner answers the same build twice under two message ids: one `finished`, both `ok`.
- Two people take the same `ready` build: one gets `ok`, the other `Taken`, whatever the order.
- A result and a close for the same `waiting` build, in either order: the build ends `closed`. With the result
  first there is one `finished`. With the close first the result is `Closed` and there is no `finished`.
