# An answer that does not fit what is declared

**On both APIs the schema of an input's answer is a check, and the schema of a question's answer is only a type.
An input's answer with an extra field is cut to its schema, and one of the wrong type is refused by name. A
question's answer gets out as the code made it: an extra field leaks, and so does a wrong type.** My guess was
right on each point. Run from `lab/`: `npx vitest run findings/v1/study/reads/`. What each API said is in
[`seen.json`](./seen.json), written by the run.

Why I looked: in the matched study one maintainer changed the schema of an old question to leave out a new stored
field, and left the code alone. The field came out to the caller, and 85 of 162 checks failed
([`../inbox/replay/NOTE.md`](../inbox/replay/NOTE.md)). That was on candidate 2. The same would happen on the
rival.

| What the code answers        | An input, both APIs                             | A question, both APIs        |
| ---------------------------- | ----------------------------------------------- | ---------------------------- |
| What it declares (control)   | given                                           | given                        |
| One field more than declared | the field is cut, also when the message repeats | **the field gets out**       |
| A field of the wrong type    | refused as `Unanswerable`, nothing kept         | **the wrong value gets out** |
| The program after that       | goes on, the next input is well                 | goes on                      |

The program is one input and one question that both declare `{ a: number }` ([`programs.ts`](./programs.ts)). The
extra field needs no cast to compile: a wider value fits a narrower type. The wrong type needs a cast, which stands
for code that was not compiled against the contract.

**Why it is so.** The kernel saves an input's answer by its schema, so the check comes with the saving. Nothing
saves a question's answer, so nothing reads it through its schema. On the rival the host calls the machine's own
`read`, a plain function.

## The mend, built and timed

[`kalfa.ts`](./kalfa.ts) is a copy of the `read-fail` worker's wiring with 13 more lines: a question's answer and
its failure go through their declared schemas and back. [`mended.test.ts`](./mended.test.ts), 3 tests, green on the
first run. The control is the same program on the wiring without the mend.

| What the code answers         | Without the mend     | With the mend                     |
| ----------------------------- | -------------------- | --------------------------------- |
| One field more than declared  | the field gets out   | the field is cut                  |
| A field of the wrong type     | the value gets out   | a defect: the door says `Refused` |
| Its declared failure          | comes through        | comes through, still its class    |
| A failure it does not declare | not run on this side | a defect: the door says `Refused` |
| After a reopen                | the same             | the same                          |

```ts
).pipe(
  Effect.flatMap((answer) => checked(rpc.successSchema, answer)),
  Effect.catch((failure) => Effect.flatMap(checked(rpc.errorSchema, failure), Effect.fail)),
),
```

**The cost is real for a large answer.** One question that answers a list of small records, 30 rounds each, on
this box ([`times.json`](./times.json), written by the run):

| Rows in the answer | Without the mend | With the mend |
| ------------------ | ---------------- | ------------- |
| 100                | about 0.2 ms     | 0.35 ms       |
| 10,000             | about 0.1 ms     | 3.45 ms       |

Without the mend the time does not grow with the answer: the list is handed over as it is. With it the whole
answer is read twice, so it grows with the size. An input pays the same for its answer today, once, when the kernel
saves it.

**Against my guess.** Under 8 lines: wrong, it is 13 (5 in the pipe, 8 for the helper). A wrong type and an
undeclared failure become defects and the declared failure comes through: right. More than twice as slow at 10,000
rows: right, and by far.

**The smallest counterexample:** one extra field in one question's answer.

**What this cannot tell us.** One tiny program through my own door ([`../door/`](../door/REPORT.md)). Whether a
cut or a refusal is the right answer for a question is the engineering chief's call. The times are one box and 30
rounds, with the first numbers noisy. A check that encodes once and does not decode back would cost about half. Not
built. The rival's side of the mend was not built.
