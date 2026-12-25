# reply-ways: ways out for a saved reply that today's code cannot read

**Take the named failure, and let `look` say what it would hit. The named failure (`named.patch`, 17 lines) is the only
one of the three ways that keeps the kernel's own suite whole, costs nothing at open, and never hands a caller a value
its types deny. Refusing at open costs 0.4 seconds more on 10,000 saved replies, blocks a rollback, and breaks a kernel
test. "As saved", taken as written, breaks two kernel tests with no change of version at all. A version kept with each
reply and a migration (`version.patch`, 37 lines) is the best of all for the caller. It is worth adding later, on top,
when an author needs an old reply in the new shape.**

## The numbers

Each way is a patch on a copy of the lab's kernel. `saved-fit` and `look` are two variants I added. `saved-fit` gives
the reply as saved only when today's schema does not fit. `look` is `named`, and `Process.look` also reads every saved
reply and names the ones that do not fit. The program still opens.

| Way         | Lines (added, removed) | Kernel's suite (157 tests, 2 always skip) | Open, 1,000 replies | 10,000     | 30,000   |
| ----------- | ---------------------- | ----------------------------------------- | ------------------- | ---------- | -------- |
| today       | 0, 0                   | 155 pass                                  | 4 ms                | 10 ms      | 5 ms     |
| `refuse`    | 30, 2                  | 154 pass, **1 fails**                     | 43 ms               | **412 ms** | 1,205 ms |
| `saved`     | 2, 2                   | 153 pass, **2 fail**                      | 4 ms                | 10 ms      | 4 ms     |
| `saved-fit` | 6, 3                   | 155 pass                                  | 4 ms                | 10 ms      | 4 ms     |
| `named`     | 17, 3                  | 155 pass                                  | 4 ms                | 9 ms       | 5 ms     |
| `version`   | 37, 10                 | 155 pass                                  | 5 ms                | 10 ms      | 5 ms     |
| `look`      | 49, 6                  | 154 pass, 1 fails (it pins the old shape) | 3 ms                | 10 ms      | 4 ms     |

The times are medians of 7 opens on a local SQLite file, small replies, one machine ([`bench.txt`](./bench.txt)). An
open today starts from a snapshot, so it does not grow with the record. `refuse` reads the whole record at every open:
about 40 microseconds for each saved reply, in a straight line. In `look` that cost is paid only by who asks: 402 ms
at 10,000. On a store across a network a full read would cost more. I did not measure that.

**The three kernel tests that fail.**

- `refuse`: `stranger/loans.test.ts`, "an upgrade renames a state and adds a field". The later version gives no reply
  to `lend` any more. That is a fair upgrade, and the way stops it over replies nobody asked for.
- `saved`: two tests of `test/together.test.ts`. One program asks another and hands the reply on as its command's
  success. The reply is plain JSON now and not a `Note`, so it cannot be
  encoded (I ran that line alone: `Expected Note at [0]`), and the answer never comes.
- `look`: `breaks/construction.test.ts`, "A LOOK". It compares the whole answer of `look`, which has one more field.

## What the caller of the old message is told

From [`seen.json`](./seen.json), the same after a repeat and after a reopen. The old reply is
`{ room: "a", hour: 9, who: "ada" }`, the old failure `Taken { by: "ada" }`. "Named" stands for `ReplyUnreadable`.
`look` answers a caller as `named` does.

| The later version has             | today               | `refuse`   | `saved`       | `saved-fit`   | `named`             | `version`, with a migration |
| --------------------------------- | ------------------- | ---------- | ------------- | ------------- | ------------------- | --------------------------- |
| a new required field              | defect              | not opened | the old shape | the old shape | named, `replied`    | the new shape, `held: -1`   |
| a field taken out                 | cut to the new form | not opened | the old shape | the old shape | cut to the new form | cut, by the migration       |
| a changed type                    | defect              | not opened | the old shape | the old shape | named, `replied`    | `hour: "9:00"`              |
| a changed declared failure        | defect              | not opened | the old shape | the old shape | named, `failed`     | the new failure, `since: 0` |
| a default for the new field       | filled with 0       | filled     | the old shape | filled        | filled              | filled                      |
| the same type, another meaning    | **wrong, silently** | **wrong**  | **wrong**     | **wrong**     | **wrong**           | right                       |
| no reply any more                 | defect              | not opened | the old reply | the old reply | named, `replied`    | named, `replied`            |
| a reply where there was none      | `undefined`         | not opened | `undefined`   | `undefined`   | named, `replied`    | named, `replied`            |
| no change, a reply with a date    | a date              | a date     | **a string**  | a date        | a date              | a date                      |
| taken over while the caller waits | defect              | **defect** | the new shape | the new shape | named, `replied`    | named, `replied`            |

The last row needs no old record. An old copy runs, a newer version opens the same folder and takes over, and a caller
still on the old copy gets the reply that the newer one wrote. No look at open can see it, so `refuse` does not close
the hole it was made for.

The smallest piece of code:

```ts
export class ReplyUnreadable extends Schema.TaggedError<ReplyUnreadable>(...)("ReplyUnreadable", {
  outcome: Schema.Literals(["replied", "failed"]), // its step was kept, or nothing of it was
  saved: Schema.optionalKey(Schema.Json),
  why: Schema.String
}) {}
```

## Each way, for and against

**Refuse at open.** The author hears of it first, by name, with a mend. The mend works for every shape:
`Schema.Union([<the schema now>, <the schema before>])`. But the author then carries every old shape in the contract, and
every caller must handle both. It also blocks a rollback: once the later version has answered one message, the first
version cannot open the record. My message gives the same advice for each case, which is wrong for "no reply any more".

**As saved.** The literal form is wrong, because the first answer goes through the same function as a repeated one.
`saved-fit` mends that in 4 more lines and keeps the suite whole. It is the closest to "gives the first reply". But a
caller typed for `hour: string` gets `9`, with nothing said. The fault then shows up somewhere else.

**The named failure.** The caller learns the one thing it needs: the message ran, and how it ended. The type is in
`Trouble`, so every `send` shows it. It does not mend a cut field, a default or another meaning. `outdated` in
`w-contract/outdated.patch` (7 lines, already in the joined kernel) is the same idea, but it uses `StepRefused`, whose
words are "the step was refused" and "nothing of it is kept". For a reply that is false, and a caller who believes it
sends again under a new id. If the joined kernel is taken up, this class should replace `outdated`.

**The version and the migration.** It reuses the state's own `migrate`, so half of its lines are types and wiring. It
is the only way that sees another meaning, and two migrations in a row work. Where no migration is written it falls
back to the named failure, so it holds all of `named`. Three costs:

- The author must invent what the old reply did not say (`held: -1`).
- **The smallest break I found:** ship the new shape without a migration, then write the migration later. Replies saved
  in between are well but carry no version, so they count as the oldest shape and become unreadable. A state cannot
  fall into this, since its open refuses the first step. The scan in `look`, run before the first ship, would show it.
- An older kernel cannot read a record that holds a version. A program that writes no migration saves none.

**Is there something better than all of them?** For the caller, `version`. For the author, the scan in `look`: the same
list that `refuse` gives, asked for before a ship and not paid at every open. They fit together: the named failure is
the floor, `look` warns, a migration mends. I built `named` with `look`, and `version`, but not all three in one kernel.

## What a choice of `named` touches outside the kernel

I ran the 20 tests of `../../study/shape/` on three of the ways. On `named` 16 pass and 4 fail, on `version` 13 and 7,
on `refuse` 8 and 12. Nearly all of these pin the `SchemaError`, the cut field or the open that says nothing. One is a
surprise. Candidate 2's host in that study looks for a known `_tag` anywhere inside an error. It finds the saved
`Taken` inside `ReplyUnreadable` and hands the caller a plain `Taken` in the old shape. The rival's host gives the new
name. So a host that digs in errors can hide the new failure.

## My guesses

- Right: `saved` is 2 lines and breaks the suite, by the date and the class. Right: `refuse` leaks on a takeover.
- Half: `refuse` is slow (400 ms more, I said over 200) and grows in a straight line. **Wrong** that a changed type can
  never be opened again: the union mends it.
- Half: `named` keeps 155 and costs nothing at open, but is 17 lines, not under 10.
- Half: `version` costs nothing at open and is right on every shape, but is 37 lines, not 25.
- Right on the choice, but I had not thought of the scan in `look` before I built `refuse`.

## How sure

Sure of the table and the lines: 97 tests, and `npx tsc --noEmit -p findings/v1` is clean with the six kernels built.
Sure that `refuse` costs a full read, less sure of the milliseconds elsewhere. Quite sure of `named` over the other two
of the three. Less sure how soon `version` is worth its 37 lines: that depends on how often a caller sends an old id
again after an upgrade, and I have no number for that.

## What this cannot tell us

- One small program, called on the kernel itself. How `ReplyUnreadable` crosses a wire is not built: over RPC it must
  be in each input's error, and the wiring of candidate 2 and the rival does not add it.
- `named`, `version` and both forms of as saved can hand a caller a field that a later version took out on purpose. If it
  was taken out as a secret, that is a leak. `saved` could be left out of the failure. I did not weigh the two.
- `named.patch` does not go onto the joined kernel as it is: 2 of its 3 parts fail, since `outdated` is in the same lines.
  It would have to replace `outdated` by hand. I did not do that.
- The scan reads replies one kind at a time and names only the first misfit of each. A second kind shows after the
  first is mended. A default or another meaning is never named.
- `outcomes` is loosely typed: a migration that gives a wrong shape is found when a reply is read, not by the compiler.
- Each kernel's suite ran once, some while other suites ran.

## How to run

From `lab/`: `npx vitest run findings/v1/x/reply-ways --maxWorkers=2`. It builds `kernels/` from the patches if that
folder is missing. `sh findings/v1/x/reply-ways/build.sh` builds it again (git leaves it out).
`node findings/v1/x/reply-ways/bench.ts 10000` measures the open. The kernel's own suite on one way:
`KERNEL=findings/v1/x/reply-ways/kernels/named sh findings/v1/x/join/join.sh out.json candidates/joined`.
