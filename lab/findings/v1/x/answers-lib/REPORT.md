# answers-lib: answers kept as state, as a library

**Keep it beside the kernel's saved reply, not instead of it, and only in its second form ([`Late.ts`](./Late.ts)). One
line in the program and one in the host give an old message id a true answer, or a named "lost", in every row but one:
another meaning with no migration written. The form that the earlier probe pointed to, a plain state for each answer
([`Answers.ts`](./Answers.ts)), should be dropped: 700 kept answers of 3,000 characters are enough to stop every
later version that migrates them, or that renames the input. If the kernel itself may change, the `version` way of
[`../reply-ways/`](../reply-ways/REPORT.md) does most of this in 37 lines, and with less to pay.**

83 tests: 81 pass, and 2 are wishes marked `it.fails`.

```ts
return yield * Late.keep(Desk, { claim, note }); // in the program, around the handlers
const desk = Late.door(process); // in the host, and then desk.send(...) as before
```

`keep` keeps each answer under its message id. `door.send` sends through the kernel, which takes the message in,
refuses another content under the same id, and waits. Then it reads the state. What the state holds wins.

|                          | First form, `Answers.ts`              | Second form, `Late.ts`                                             |
| ------------------------ | ------------------------------------- | ------------------------------------------------------------------ |
| What is kept             | the reply, in a family for each input | the saved reply or failure, the input and a version                |
| When an old shape is met | at open: it is moved, or refuses      | when somebody asks for that answer                                 |
| Lines of code            | 104                                   | 137                                                                |
| Kernel lines             | 0 beyond the message id of `join2`    | about 11, only to keep declared failures ([patch](./kernel.patch)) |

The library reads its state with `process.saved`, which the kernel has. A plain `process.send` still gives the kernel's
reply: I did not change that.

## The ten rows

"Kernel" is `join2`, run here. `named` and `version` are copied from the `reply-ways` report, which ran them on other
kernel copies. "Lost" is the library's `AnswerLost`, with `ran` as `yes`, `no` or `maybe`. "With" and "without" mean a
migration.

| The later version has             | Kernel              | `named`          | `version`, with  | First form, without | First form, with | Second form, without | Second form, with |
| --------------------------------- | ------------------- | ---------------- | ---------------- | ------------------- | ---------------- | -------------------- | ----------------- |
| a new required field              | `outdated`          | named, `replied` | the new shape    | not opened          | the new shape    | lost, `yes`          | the new shape     |
| a field taken out                 | cut                 | cut              | cut              | not opened          | cut              | lost, `yes`          | cut               |
| a changed type                    | `outdated`          | named, `replied` | the new shape    | not opened          | the new shape    | lost, `yes`          | the new shape     |
| a changed declared failure        | `outdated`          | named, `failed`  | the new failure  | lost, `maybe`       | lost, `maybe`    | lost, `no`           | the new failure   |
| a default for the new field       | filled              | filled           | filled           | filled              | filled           | filled               | filled            |
| the same type, another meaning    | **wrong, silently** | **wrong**        | right            | **wrong**           | right            | **wrong**            | right             |
| no reply any more                 | `outdated`          | named, `replied` | named, `replied` | not opened          | nothing, it ran  | nothing, it ran      | nothing, it ran   |
| a reply where there was none      | `undefined`         | named, `replied` | named, `replied` | not opened          | the author's     | lost, `yes`          | the author's      |
| no change, a reply with a date    | a date              | a date           | a date           | a date              | a date           | a date               | a date            |
| taken over while the caller waits | `outdated`          | named, `replied` | named, `replied` | `TakenOver`         | `TakenOver`      | `TakenOver`          | `TakenOver`       |

`outdated` comes as `StepRefused`, whose words are "nothing of it is kept". That is false in four of its five rows.
After `TakenOver` the caller sends the same id to the newer copy and gets its answer. The work is done once.

## The attacks

| Attack                                          | First form                                                | Second form                                         |
| ----------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| A declared failure of the first run             | not kept, the kernel's word stands                        | kept, with the kernel patch                         |
| Died, replayed well by a person, also reopened  | the answer (the kernel says `died`)                       | the answer                                          |
| Died, and the replay fails as declared          | `died`: not the last word, but nothing was kept           | the declared failure                                |
| 700 answers of 3,000 characters and a migration | **cannot be opened**, also after a new name for the input | opens, and answers in the new shape                 |
| Back to the first version after a migration     | refused                                                   | opens. Answers of the later version are lost, `yes` |
| The shape shipped first, its migration later    | cannot happen, the open refuses                           | the answers in between are lost, `yes`              |
| The same, for another meaning                   | not run                                                   | **a false answer** (a wish, `it.fails`)             |
| A copy and a preview                            | both know old ids, and a new id stays in its own copy     | a copy knows old ids. The preview was not run       |
| A step that was undone                          | the first answer, as the kernel does                      | the same                                            |
| The library added to a record that has answers  | old ids are lost, `yes`                                   | not run, the same code                              |
| Only the last few kept                          | works. A cleared id is lost, `yes`                        | works, for failures too                             |
| Died, replayed well, then cleared               | **`died`, which is false** (a wish, `it.fails`)           | not run, I expect the same                          |

- **The smallest break of the first form.** An open writes all migrations and renames as one entry, and an entry holds
  about 2 MB in the lab's setup. 10,000 answers of about 40 characters fit. 700 of 3,000 do not, and the later version
  is refused for good. Any large state family has this limit, not only this library.
- **Undo.** The family is marked as not reversible. "It was claimed" is true of the past, and the claim may be gone.
- **Clearing.** A family cannot be listed, so a ring of the last ids sits beside it. It costs two more small writes.

## The cost

One run, one box with 4 cores, nothing else of mine running ([`times.json`](./times.json)). Answers are about 40
characters.

|                                        | No library | First form | Second form | First form, last 1,000 |
| -------------------------------------- | ---------- | ---------- | ----------- | ---------------------- |
| A step, 100 kept                       | 2.1 ms     | 2.1 ms     | 1.6 ms      | 1.6 ms                 |
| A step, 10,000 kept                    | 1.2 ms     | 1.4 ms     | 1.4 ms      | 1.9 ms                 |
| A reopen, 10,000 sent                  | 5 ms       | 122 ms     | 140 ms      | 32 ms                  |
| A reopen with a migration of the reply | 6 ms       | 176 ms     | 121 ms      | 39 ms                  |
| The ledger file                        | 3.8 MB     | 7.3 MB     | 7.7 MB      | 11.4 MB                |
| The newest id sent again               | 186 ms     | 197 ms     | 185 ms      | 208 ms                 |

- The step stays flat. The differences between columns at 100 kept are noise.
- The reply is in the record twice, so the largest reply is half as large: about 1,000,000 characters against 2,000,000
  ([`largest.json`](./largest.json), first form only).
- Sending the newest id again takes near 0.2 s with or without the library, and the oldest 3 ms. The kernel reads its
  inbox from the start to find the id. That is a cost of `join2`, not of this work.

**The kernel's own suite** gives 152 pass, 3 fail and 2 skip on the patched kernel, and the same three failures on
`join2` without the patch. The run of the final patch was in two halves.

## Replace, beside or drop

**Beside.** It cannot replace the saved reply. The door still needs the kernel to wait for the step, to refuse another
content, and to say `died`, `refused` or `too big`, for which the state holds nothing. I am quite sure of this.

**Whether to take it at all** depends on one thing. The second form has two gains over `version`: a message that was
replayed well is told the truth, and old answers can be cleared. It pays with a double record, half the largest reply
and a slower open. For a program whose dead messages are replayed, I would take it. For the others I would take
`named` in the kernel, and `version` when an old reply is needed in a new shape. I am fairly sure, since I compared
with their report and did not run them on this kernel.

## My guesses

- Right: no kernel line for the first form, the shape rows, `TakenOver`, the undo mark, the ring, the verdict "beside".
- **Wrong:** under 80 lines. It is 104 and 137.
- **Wrong in size:** I feared that 10,000 answers would not migrate. Small ones do. The limit is bytes, not count.
- Half: a declared failure cannot be kept without a kernel change. True, but the change is about 11 lines.
- Half: clearing brings the kernel's false words back. Only `died` comes back. A kernel "ok" with no kept answer is told
  as lost, `yes`, by a rule I added after the guess.
- Right: a reopen under 200 ms. It is still about 25 times slower than without the library.
- A bug of mine that the rows found: `Schema.Struct({})` lets any object through, so an input that answers nothing any
  more handed out the raw old reply. "No reply" is kept as `null` now.

## What this cannot tell us

- One small program, callers on the process itself. A caller over a wire needs the door in the host. One program that
  asks another uses the kernel's `send` and passes the door by. I ran neither.
- No crash was forced between the kernel's answer and the read of the state. I expect a store error and a good retry.
- `Late.ts` finds the program's migrations in a map in memory, so the door and the program must be in one process.
- A kernel without the patch should refuse a record that holds a kept failure, so going back past the patch is closed.
  I read that in the code and did not run it.
- A field taken out as a secret stays in the second form's saved answers until they are cleared.
- The times are one run each. The step times are good to about half a millisecond, no better.

## How to run

From `lab/`: `npx vitest run findings/v1/x/answers-lib --maxWorkers=2`, about a minute, most of it `cost.test.ts`. The
kernel's suite: `KERNEL=findings/v1/x/answers-lib/kernel sh findings/v1/x/join2/suite.sh out.json candidates/joined`.
