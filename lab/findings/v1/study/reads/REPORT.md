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

**What it costs to mend.** Not built. The wiring holds each question's schema already (candidate 2's `Rpc`, the
rival's `R.output`), so one encode of the answer by that schema would cut the extra field and refuse the wrong
type, the same as for an input. It would also make every question pay one encode.

**The smallest counterexample:** one extra field in one question's answer.

**What this cannot tell us.** One tiny program through my own door ([`../door/`](../door/REPORT.md)). Whether a
cut or a refusal is the right answer for a question is not tested. The cost of the encode on a large answer was not
measured.
