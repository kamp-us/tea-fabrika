# The contract's guard

## The answer first

Take two small guards together, and not the fingerprint.

1. **A replay that no longer reads is a declared refusal, never a defect** (guard c). It is a 7 line change to the
   kernel's `replyOf` (`outdated.patch`: 2 lines changed, 5 added). The caller gets `StepRefused` with the reason
   `outdated`, a failure the kernel already has, so there is no new word. It costs nothing at open. Sure: high. It
   ran in a patched copy of the kernel (`patched.sh`, 12 tests pass, candidate 2's own suite among them).
2. **At open, decode every saved line with today's schemas and refuse by name** (guard a), unless the author says
   the old answers of that input may be dropped. It is 45 lines in `guard.ts` (`misfitsOf`, `misfits`, `check`).
   Decoding 10,000 saved payloads and answers took 19 ms. Sure: medium. It runs beside the open here, not inside it.

Why both. Guard (a) tells the author at the open, before any caller meets the fault. Guard (c) is the floor: with
the author's word given, or with (a) switched off, a caller still gets a failure it can match.

Why not the fingerprint (guard b, 20 lines, 0.4 ms). It refuses three moves where every saved line still fits (an
optional field, an added failure, a wider answer), and it refuses every downgrade. It says "the schema text moved",
which is not the question. The question is "can today's code read what is on record", and decoding the record
answers exactly that.

Upstream has no schema comparison that answers "every old value still decodes". I found `Schema.toJsonSchemaDocument`
and `Schema.toCodecJson` (used for the fingerprint), and nothing that compares two schemas. Decoding the saved
values is cheaper to own than a comparison would be, and it is exact for the record at hand.

Names: refuse a doubled name when the program is made (`mergeOnce`, 12 lines), and use upstream's
`RpcGroup.prefix` when an author wants a library twice. Both tested. Sure: high.

## The table of moves

Each row is a test in `guard.test.ts` (13 moves, snapshot in `__snapshots__/`). The record holds `add a` (m1),
`add b` (m2) and `undo` (m3) written under the old contract. "Replay" is the old caller sending m1 to m3 again.

| Move                                        | My guess before     | Today (no guard)                | (a) at open              | (b) fingerprint | (c) replay         |
| ------------------------------------------- | ------------------- | ------------------------------- | ------------------------ | --------------- | ------------------ |
| control                                     | safe                | opens, 3 answers                | opens                    | same            | 3 answers          |
| input gets an optional field                | safe                | opens, 3 answers                | opens                    | **moved**       | 3 answers          |
| input gets a required field                 | needs a word        | opens, m1 m2 DEFECT             | refused: `add (payload)` | moved           | m1 m2 still DEFECT |
| answer gets a required field                | needs a word        | opens, m1 m2 DEFECT             | refused: `add (answer)`  | moved           | m1 m2 `outdated`   |
| answer gets a field with a default          | safe                | opens, 3 answers (w-replace b2) | not rerun here           | not run         | not run            |
| a failure is added                          | safe                | opens, 3 answers                | opens                    | **moved**       | 3 answers          |
| a failure is removed, one on record         | needs a word        | opens, m2 DEFECT                | refused: `add (failure)` | moved           | m2 `outdated`      |
| answer gets a fourth word                   | safe for the record | opens, 3 answers                | opens                    | **moved**       | 3 answers          |
| an input is removed                         | needs a word        | opens, m3 DEFECT                | refused: `undo (input)`  | moved           | m3 still DEFECT    |
| a read is removed                           | safe                | opens                           | opens                    | same            | 3 answers          |
| a read is added                             | safe                | opens                           | opens                    | same            | 3 answers          |
| answer changes its type (M2)                | needs a word        | opens, m1 m2 DEFECT             | refused: `add (answer)`  | moved           | m1 m2 `outdated`   |
| downgrade: record has an extra answer field | (not guessed)       | opens, 3 answers                | opens                    | **moved**       | 3 answers          |
| downgrade: record has a word old code lacks | (not guessed)       | opens, m3 DEFECT                | refused: `undo (answer)` | moved           | m3 `outdated`      |
| two libraries give `undo` (M1)              | refused             | merged in silence               | n/a                      | n/a             | n/a, see Names     |

What the table says:

- **My guesses held** for every row I guessed. Guard (a) refuses exactly the rows where a replay dies today, and no
  other.
- **Guard (c) has a hole.** A payload move and a removed input still end in a defect. There the old caller's own
  line no longer fits the input, and the kernel dies in `accept`, before it looks at the record. That is a second
  place to mend, and I did not mend it. With (a)'s word given for such an input, the replay is still a defect.
- **A downgrade is judged by the values, which is right.** Old code reads past a field it does not know. It cannot
  read a word it does not have, and (a) says so by name.
- **The fourth word is safe for the record and not for an old caller.** No guard on the record can see a caller
  that was built against a narrower answer. That needs a version on the wire, which I did not try.

### What the author writes

- Guard (a): nothing when the move is safe. Otherwise one of two things. A decoding default in the schema
  (upstream's `withDecodingDefaultKey`), which makes old answers fit, and w-replace's (b2) shows it works. Or the
  word: `check(dir, contract, ["add"])`, "the old answers of `add` are dropped". With guard (c) under it, a replay
  of a dropped answer is `outdated`.
- I did not build a version and a migration of old answers, as a state has. The decoding default covers the case I
  could test. A real migration (a number that becomes text) would need one, and it is not here.

### What the caller sees

- No guard: `Die` with a `SchemaError` inside. Nothing to match on.
- Guard (a): the open is refused with `ContractMoved: 2 saved lines no longer fit: add (answer). Give a default, or
  drop the old answers of these inputs by name.` In this lab that is a text from `check`, not the kernel's typed
  refusal.
- Guard (c): `Fail` with `StepRefused { reason: "outdated" }`, the same on every repeat, and the process goes on
  (`patched.test.ts`: a new message after it answers, and the old one says `outdated` again).

### Cost at open

Measured in `guard.test.ts`, written to `cost.txt`: a real record of 300 answers, read from the file and decoded,
3.3 ms. Decoding 10,000 payloads and answers in memory, 19 ms. The fingerprint, 0.4 ms. Guard (c), nothing.

## Events and outputs (`events.test.ts`)

- **An event gets a required field, with one on record.** My guess held: the open is fine, and the old event comes
  out of the kernel's stream as `Unreadable { tag, event }`, not as a defect. The kernel already guards events the
  way guard (c) guards answers. So events need nothing new. An open-time check like (a) could list them too, and I
  did not add that.
- **An output is removed.** The read fails, nothing is on record, the process goes on. Safe for the record. An old
  caller gets a failure.
- **A read is added or removed.** Safe (rows above). Reads leave nothing on record.

## Names, and two Undo histories on one page

- **Control (M1):** `Undo.inputs.merge(Undo.inputs)` gives `undo, redo` with no error.
- **`mergeOnce`** throws when the program is made: `two inputs are named undo: give one library a prefix`. Its type
  is loose (`RpcGroup<any>`), so in `twoUndo.ts` I call it for the check and upstream's `merge` for the type. A
  typed one inside `Program.make` would be the 5 lines the attacker said. I did not write it there.
- **Two Undo libraries** (`twoUndo.ts`, 57 lines; `twoUndo.test.ts`). The inputs are
  `UndoContract.inputs.prefix("left.")` and `.prefix("right.")`: upstream, typed, no owned code. Outputs and
  handlers are plain records, so they need the one owned helper, `prefixed` (4 lines, typed with a template key).
  The author's page:

  ```ts
  inputs: inputs.merge(UndoContract.inputs.prefix("left."), UndoContract.inputs.prefix("right.")),
  outputs: { ...prefixed("left.", UndoContract.outputs), ...prefixed("right.", UndoContract.outputs) },
  // and in the code
  const leftEdits = (yield* Undo.make("left-edits")).over([left], { restores: [] });
  inputs: { put, ...prefixed("left.", leftEdits.inputs), ...prefixed("right.", rightEdits.inputs) },
  ```

  The caller: `read("right.nextUndo")`, then `ask("right.undo", { edit })`. The test shows each side undoes its own
  edits across a kill, and that the right side's edit sent to `left.redo` answers `changed` and changes nothing.

## Pass counts

- `npx vitest run findings/v1/w-contract/ findings/v1/w-replace/ findings/v1/test/candidate2.test.ts`: 68 passed,
  1 skipped (the patched test, which runs only in the patched copy). My folder alone: 19 passed, 1 skipped.
- `sh findings/v1/w-contract/patched.sh`: 12 passed (my patched test and candidate 2's 11).
- `npx tsc --noEmit -p findings/v1`: clean.
- Under the patch, three snapshots of `w-replace/contract.test.ts` change from a defect to the refusal ((b), (c2),
  (d2)). That is the point of the patch, and it is why `patched.sh` leaves that file out.

## What this cannot tell us

- **Guard (a) is not inside the kernel's open.** It is a function that reads the file before the open. I did not
  measure reading 10,000 rows from the file, only decoding them. I did not test it with a second copy writing, or
  with a snapshot that has dropped old rows. It pairs the nth message of the inbox with the step of cursor n. That
  held for inputs alone. A record with answers of commands, retries or refused lines between them was not tried.
- **Guard (c) leaves `accept` a defect** for a payload that no longer fits and for a removed input. Not mended.
- **No migration of old answers** was built, and no version on an input. The word `dropped` loses old answers.
  Whether an author may lose them is a call for the owner.
- **`StepRefused` with a reason text** is the smallest word. A caller matches on a string. A tag of its own
  (`Outdated`) would read better and costs a new failure in every caller's type. `guard.ts` has a caller-side
  sketch of that (`declared`), tested in the table.
- **An old caller against a wider answer** (the fourth word) is outside every guard here.
- **The two-Undo page** has one test. Folds, families and a retired side were not tried with a prefix. Whether two
  histories should share one `edit` id space was not asked.
- **Events:** one move tested. A renamed or removed event was not.
- The time box was 25 minutes. I did not clone upstream Effect. The installed 4.2.2 source was enough.
