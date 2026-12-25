# events-forms: a public announcement in a form the record does not have

**The fault is one line on the way out, and the mend is 4 changed lines: hand the value on whole, beside its name, as
`{ _tag: "told", event: value }`. On that copy all eight kinds come out of `events` as they went in, also from old
records, and the kernel's own suite still says 155 pass, 2 skip. Every other way in and out already gives the eight
kinds back, across a reopen, with one limit: outside work takes fields alone, so text or a list as its payload fails.**

Two things I did not look for. A connection's types promise an input the event's name, and the connection never sends
it. And a union of text and a bigint turns the text `"5"` into `5n` in every saved thing, which is upstream's JSON
form and not the kernel.

## The smallest counterexample

It compiles on the lab's kernel, with no cast (`events.test.ts`):

```ts
events: { opened: { _tag: Schema.String }, closed: {} }
// a step says: Door.emit("opened", { _tag: "closed" })
// a listener hears: { _tag: "closed" }, the same as a real `closed`
```

The cause, in `Process.events`: `{ _tag: nameOf(tag), ...(read.value as object) }`. The spread lays the event's own
`_tag` over the name, and cuts text and lists into numbered fields. The record on disk is right. The two casts on that
line (`as object`, `as Program.Event<P>`) keep the compiler quiet. For a tagged struct the event's type is even `never`.

**Of the six faults in the `said` report, three are the kernel's**: text, a list, an own `_tag`. An option, a bigint
and a `NaN` come out of `events` whole. They were lost by the door that called `JSON.stringify` on them. The mend does
not help such a door: it must send the form on record. The types already refuse text and a list, so without a cast
only the own `_tag` can be reached.

## The table: does the value come back as it went in?

Checked at once, and again from a new copy after a kill (`table.test.ts`). The lab's kernel as it is:

| Way                           | Fields, date, option, bigint, `NaN` | Plain text              | A list                  | Its own `_tag` |
| ----------------------------- | ----------------------------------- | ----------------------- | ----------------------- | -------------- |
| **An event, from `events`**   | same                                | **cut into fields**     | **cut into fields**     | **name lost**  |
| An input's payload            | same                                | same                    | same                    | same           |
| An input's reply              | same                                | same                    | same                    | same           |
| A declared failure            | same                                | same                    | same                    | same           |
| A view's answer               | same                                | same                    | same                    | same           |
| A view's argument             | same                                | same                    | same                    | same           |
| A saved state                 | same                                | same                    | same                    | same           |
| The program's arguments       | same                                | same                    | same                    | same           |
| Outside work: its payload     | same                                | **error, does not run** | **error, does not run** | same           |
| Outside work: answer, failure | same                                | same                    | same                    | same           |

- **On the mended kernel** the first row is "same" for all eight. No other cell changes.
- **On the kernel that refuses** those three cells are an error at `Program.make`. No other cell changes.
- Text or a list needs a cast as an event, an input, the arguments or the payload of outside work. As the payload
  of outside work it ends in "Cannot read properties of undefined", which does not say what is wrong.
- A view is weak evidence: its answer and argument go through no schema, so "same" there means "not looked at".
- The outside work's payload is read from the record by the second copy, and its answer is made after the kill.

Four more kinds, the same on the lab's kernel and on the mended one. Bytes and an `undefined` field come back. These do not:

| Kind                                     | What comes back                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `-0`                                     | `0`. A first caller gets `-0`, and the same id sent after a reopen gets `0`                                               |
| The text `"5"` where a bigint may be too | `5n`, in all 8 ways that are saved. Text beside a date, or beside a `NaN`, also turns into the member that is named first |

## The two mends

|                                    | A place of its own (`kernel/`, `mend.patch`)  | Refuse at `Program.make` (`kernel-refuse/`)        |
| ---------------------------------- | --------------------------------------------- | -------------------------------------------------- |
| Lines added, removed               | 4, 4 in three files                           | 6, 1 in one file                                   |
| The kernel's suite                 | 155 pass, 2 skip                              | 155 pass, 2 skip                                   |
| Who must change                    | Each reader of `events`: `e.n` is `e.event.n` | Each program with such an event                    |
| Lab tests that change their answer | 3, in 3 files                                 | 3, in 1 file                                       |
| A tagged struct as an event        | works                                         | does not compile                                   |
| An old record with an own `_tag`   | read well, nothing to migrate                 | **can still take another event's name**, see below |

**The wider runs.** I ran the rest of `findings/v1` on both copies, about 4,580 tests each. On the mended one three
tests change, one each in `w-contract/`, `w-rpc/` and `x/door-rpc/`: each reads an event's field straight from
`events`. On the refusing one three change, all in `x/said/forms.test.ts`, which declares the three bad kinds on purpose. The
same 8 tests in `late/` fail on the lab's kernel as it is, and `late/RESULTS.md` names them. `test/cost.test.ts`, which
compares times, failed once on the mended copy while two suites ran at once, and passed when run alone. Many folders in
`x/` bring a kernel copy of their own, so those runs say nothing about the mend.

**I would choose the first**, against my guess. The refusal looks at the declaration and the lie is in the reader. When
the field is taken out to satisfy it and the event has no other field, the old record is still heard as `closed`,
because an empty struct lets every saved field through. The record, the watchers of a step and `Unreadable` already
keep the value in a place of its own, so this makes `events` agree with them. `_tag` stays the name, so matching by
name works as before. The price is that every reader changes, and a reader without types gets `undefined`, not an error.

One of the 4 lines is in `Connection.ts`. **There the types lie the other way**: an input that asks for
`{ _tag: "told", n }` compiles, since the event's type has a `_tag`, but the connection sends the bare value. Every
event is then refused as a `misfit` on the receiver's record, with no error at the sender. With the mend such an input
does not compile (`types.ts`).

## The smallest rule that would have caught this

**"What was said is what is heard, whole": one test in the kernel's own suite that sends the eight kinds through every
way in and out and compares.** The `events` row alone catches all three. It belongs in the kernel's suite, since the
study's programs, the judge and the types all looked past it. Cost: about 300 lines of test and kit here, 0.5 seconds a
kind, nothing at run time. I am sure it catches this fault, since it did.

It does not stop a new way from being added without a row. And it would not find the `"5"` that becomes `5n`, unless
someone thinks of that kind. A second rule would: when a value is saved, read it back and compare. I timed that and did
not build it (`measure.ts`, two runs on a busy machine): a small event goes from about 3 to 6 microseconds, a state of
1,000 rows from 1 to 2 milliseconds to about 3.3. I would not put it on every save. In a test it is free.

## My guesses

Right: the cause, the split three and three, that only an own `_tag` can be reached with no cast, that the ways out hand values
on whole, and the 155.

Wrong:

- **The mend I would choose.** I wrote "refuse". The old record that still lies changed my mind.
- **"20 or more uses" to change** under the other mend: three tests in the lab.
- **"Every other way gives all eight back"**: not the payload of outside work.
- My first table called the own `_tag` "same", because I compared only the value and forgot the name. The same slip as
  the kernel's, in the test for it.

## How sure

Sure of the cause, the table and the suite. Sure that both mends work on what I ran. About 4 to 1 that a place of its own is
the better mend: a product with many listeners already written could fairly choose the refusal.

## What this cannot tell us

- One agent, one run, one machine, on SQLite. No paid call: 0 dollars.
- Twelve kinds of value, picked by hand. No generated values, no classes, no recursive schemas.
- The mend was not joined with the patches in `../join/`, `../join2/` or `../said/`. `../said/`'s new call reads events with the
  same faulty line, so it would need the same mend.
- An event that is itself named `Unreadable` still looks like the kernel's own mark by its `_tag`. Not tried.
- The types of the mended kernel still refuse text and a list as an event. They could now be let in. Not built.
- The rival was not looked at.

## Run it

From `lab/`: `npx vitest run findings/v1/x/events-forms --maxWorkers=2` (38 tests, 20 seconds) and
`npx tsc --noEmit -p findings/v1`. The kernel's suite on the mended copy:
`sh findings/v1/x/events-forms/suite.sh out.json candidates/joined`. On the other copy, put
`KERNEL=findings/v1/x/events-forms/kernel-refuse` in front.
