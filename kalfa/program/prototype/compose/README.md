# Prototype: when may one person's answer go to another person's input?

Throwaway. This branch is never merged.

**The question.** A fabsh line routes one program's answer to another program's input. When the two programs were
written by different people, with no package in common and maybe in different languages, how does the checker decide
the route is right, and how does the line fix it when it is not?

**The answer.** S5 below: check the shape the way JSON Schema and TypeScript do (structural subtyping), let the line
map fields by hand (`-> b.fix { head: sha, notes: [log] }`), and read each field's `format` as its meaning
(`git.commit`, `money.usd`), so that a commit never goes where a branch is needed. Patterns and ranges are checked when
the message arrives, not refused up front. Each program publishes one JSON document; nobody imports anybody's code.

- **Why:** of the 28 route ideas below, S5 got 26 right, warned on 1, and missed 1. Today's check (S1) got 4 right,
  could not write 7, and let 6 through that crash or mean the wrong thing. S5 is the only one that is both writable
  across authors and safe on meaning.
- **Cost:** one mapping syntax in the line (records, paths, `[]`, lists); a `format` word on the fields that need a
  meaning; a published declaration per program; a re-check when a program's version changes.
- **How sure:** about 80%. Sure on structure plus mapping (every case agrees, and the masters agree). Less sure that
  people will write `format` words: S5 is only as good as the meanings authors declare, and a missing one quietly
  falls back to S3.

## Run

From `kalfa/program`:

```sh
node prototype/compose/run.ts                  # writes results.md: the matrix, every diagnostic, evolution, scripts
node prototype/compose/agent.ts brief          # what a test agent gets: prompt.md, the program cards, 8 tasks
node prototype/compose/agent.ts score prototype/compose/agent-runs/sonnet-round-1.txt   # checks an agent's answers
nice -n 15 ../../node_modules/.bin/tsc -p prototype
```

## The five strategies

| | Rule | Learned from |
| --- | --- | --- |
| S1 | Field names, shallow: each field the input needs is there with the same rough kind. Today's fabsh check. | |
| S2 | Nominal where named: a named type fits only the same name, trusted without a look inside. | Go's assignability; Protobuf message names |
| S3 | Structural, deep: width and depth subtyping, optional, enums, union cases, closed records. | TAPL ch. 15; TypeScript; JSON Schema |
| S4 | S3, plus a mapping in the line. | jq; record construction |
| S5 | S4, plus meanings: a leaf's `format` must match when both sides state one. | JSON Schema `format`; Avro logical types; units of measure |

## The friends

- **Friend A** (TypeScript): `build`, `merge`, `ask`, `test`. Calls a commit `head`, counts money in dollars.
- **Friend B** (TypeScript): `review`, `deploy`. Calls a commit `commit`, keeps comments as structured items, and calls a
  branch `head`, as GitHub's API does.
- **Friend C** (Python, JSON only, [`friends/c.json`](./friends/c.json)): `ci`, `budget`, `meter`, `alert`, `flaky`.
  Calls a commit `sha` and checks it with a pattern, counts money in cents, forbids extra fields on `meter`.
- **`@friends/vocab`** ([`friends/vocab.ts`](./friends/vocab.ts)): a shared package, version 1 for A and version 2 for B.

Each program publishes a declaration ([`published.ts`](./published.ts)): name, author, version, and JSON Schema for
its args, each input and each answer case. Effect programs make it with `Schema.toJsonSchemaDocument`; the checker
reads only JSON ([`ty.ts`](./ty.ts)), so a Python program is checked the same way.

## Results

The full matrix and every diagnostic are in [`results.md`](./results.md). Totals over 28 route ideas:

| | ok | ok, warned | caught | warned | blocked | false no | crash | silent | cannot write |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 names | 4 | 0 | 0 | 0 | 7 | 0 | 4 | 2 | 11 |
| S2 nominal | 3 | 0 | 1 | 0 | 8 | 1 | 2 | 2 | 11 |
| S3 structural | 4 | 0 | 2 | 0 | 9 | 0 | 0 | 2 | 11 |
| S4 + mapping | 13 | 2 | 6 | 1 | 0 | 1 | 0 | 5 | 0 |
| S5 + meanings | 13 | 3 | 10 | 1 | 0 | 0 | 0 | 1 | 0 |

`blocked`: refused rightly, and there is no way to write the working route without a program in between. `crash`: let
through, and the receiver refuses some value. `silent`: let through, and the value means something else.

Ground truth is found by running, not by reading types: [`sample.ts`](./sample.ts) sends small values the sender's
declaration allows through the line's mapping to the receiver. For TypeScript receivers, Effect's own decoder and the
checker's reading of the JSON Schema agreed on all 139 values.

## What we found

1. **No shared package is needed.** The published JSON is the contract. Friend C never wrote TypeScript, and every
   route to and from C checks the same way.
2. **Names differ across authors, so a line must map.** `head`, `commit` and `sha` are one thing. Without a mapping,
   S1 to S3 cannot write 7 to 9 of the 28 ideas at all; with one, S4 and S5 can write all of them.
3. **Same name, same shape, another meaning is the dangerous case.** A's commit `head` fits B's branch `head`; A's
   dollars fit C's cents. Structure is silent on both (4a, 4b), and a mapping makes more of them (7b, 9a). A meaning
   word catches each one, and it needs no package, only a shared word, the way `date-time` and `uri` already work in
   JSON Schema.
4. **Nominal types fail both ways.** S2 refused the same shape from a friend without the package (2d) and trusted a
   name across two versions of the package, which crashed (2c, 2e). A name is not a version: Avro checks the name and
   the structure, for this reason.
5. **Patterns and ranges are checked on arrival.** C checks `sha` with a pattern; A promises no pattern. S5 warns and
   lets the receiver's decoder check it, with the route named in the error (hybrid type checking with blame). Patterns
   are not compared across languages, since Python's and JavaScript's regex dialects differ.
6. **Joins across authors need a key per arm, and meaning finds it.** The AND join keeps answers by push. S4 looks for
   `head` and finds none (`false no`); S5 finds the one `git.commit` in each arm: `r1.commit = r2.commit = c.sha`.
7. **A changed program sends its saved lines back to the checker.** The flow data pins each program's version
   (`uses`). Version 2's changes were sorted by Avro's and Protobuf's rules; re-checking found every breaking change a
   saved line reads (5a, 5b, 5e), passed the ones it does not read (5c, 5d), and named the rename:
   `review 2.0.0 renamed changes.commit to changes.sha`.
8. **The declaration must list which cases are answers.** A listed `answers` was right for 9 of 9 programs. "The start
   case is progress" was wrong for the 4 Python programs, which have no start; "every case is an answer" was wrong for
   all 9. An Effect program can still infer the list from its State's default.
9. **Effect brands do not survive JSON Schema.** With `Schema.brand("Branch")` instead of a `format`, B's deploy reads as
   a plain string and case 4a goes silent again. Meanings must be `format`.
10. **A script is a program, and keeps meanings.** A's `ship.fab` gets a declaration made from its line: args from its
    `$names`, `done` from its one `done { ... }` shape. C uses it like any program, and the commit's meaning travels
    through it, so 9a is caught.
11. **One mistake stays silent: picking the wrong field of the same type.** `notes: comments[].file` instead of
    `comments[].text` fits, and `notes` states no meaning (4c). My own hint made this exact mistake: its search picked
    `comments[].file` between two equal choices. The hint now picks only when a name, a meaning or a single fit decides,
    and lists the choices otherwise.
12. **Two smaller catches.** A swap like `{ spent: cap, cap: spent }` gets a warning (4d). A closed Python input
    (`extra="forbid"`) refuses an answer's extra fields, which S1 lets through (6a).

## An agent from one prompt (scenario 8)

Two fresh agents got [`prompt.md`](./prompt.md) (29 lines), the program cards and 8 tasks in plain words, and nothing
else: no tools, no repo. Their answers and a reference are in [`agent-runs/`](./agent-runs/).

| | First try | After one round with the checker's message |
| --- | --- | --- |
| Haiku | 7 of 8 | not needed: its one miss was a fair refusal |
| Sonnet | 6 of 8, then 7 once my wrong rule was fixed | 8 of 8 |

- **Both refused the unsafe task for the right reason.** T4 asked to deploy what build pushed; both said a commit is
  not a branch and a program must convert it. The meaning rule in the prompt worked as written.
- **Both used every new piece unprompted and right:** mappings, `comments[].text` (never `.file`), the three-way join
  with `c.sha`, `max 3`, and a script with `$ticket` and `done { commit: sha }`.
- **The test found a wrong rule of mine.** "`done` has one shape" refused Sonnet's plain line with two different ends.
  The rule is for scripts, whose `done` is an answer; it now applies to scripts only.
- **The test found a missing piece of grammar.** Sonnet wrote `ci as c { }` for a step with no routes. The checker
  said `expected an answer name; found }` at the column, and Sonnet fixed it from that alone. The grammar now accepts
  `{ }`, since it says nothing wrong.
- **The test found an unclear task, and a missing warning.** Haiku refused T5 ("when budget is over, warn") because
  nothing on the line sends `budget` anything, so `over` can never come. That is fair. A warning for an input no route
  feeds would say so, but a declaration cannot tell yet whether a program does work without any input (build does).
- **Cost:** about $0.25, from the token counts (43k Haiku; 49k Sonnet over two rounds) at list prices.

## What the line gained

All of it plain JSON and jq habits, so an agent already knows it:

```text
red -> b.fix { head: sha, notes: [log] }                     rename, and wrap in a list
changes -> b.fix { head: commit, notes: comments[].text }    each item's field
found -> t.sort { feedback: { commit: feedback.commit, notes: feedback.notes, severity: "minor" } }   a record
pushed -> m.charge { spent }                                 short for { spent: spent }
{ r1.approved & c.green -> m.go { head: c.sha } }            in a join, a path starts with the step
green -> done { commit: sha }                                what a script answers
```

## Sources

- Pierce, *Types and Programming Languages* (2002): ch. 15 (subtyping), §19.3 (nominal and structural).
- Malayeri and Aldrich, "Integrating Nominal and Structural Subtyping", ECOOP 2008.
- Flanagan, "Hybrid Type Checking", POPL 2006; Wadler and Findler, "Well-Typed Programs Can't Be Blamed", ESOP 2009.
- Kennedy, "Dimension Types", ESOP 1994 (units of measure).
- Habib, Shinnar, Hirzel and Pradel, "Finding Data Compatibility Bugs with JSON Subschema Checking", ISSTA 2021.
- Apache Avro specification, "Schema Resolution" and "Logical Types"; Protocol Buffers guide, "Updating A Message Type".
- Kleppmann, *Designing Data-Intensive Applications* (2017), ch. 4, "Encoding and Evolution".
- Jackson, *Software Abstractions* (2006): the small scope hypothesis.
- JSON Schema 2020-12, Validation, §7 "format".

## What this cannot tell us

- **Whether a person learns it in 15 minutes.** No person was tested. The rules text an agent got is
  [`prompt.md`](./prompt.md), 29 lines. Two agents, one run each, 8 tasks: a sample.
- **Whether authors will write meanings.** Every friend here declared `format` where it mattered, because I wrote them.
  A real author who skips it gets S3, silently. Who keeps the word list (`git.commit`, `money.usd`) is open.
- **Python's real decoder.** C's ground truth uses this prototype's validator on C's JSON Schema, not pydantic.
- **Conversions.** Dollars to cents needs a program between the two; whether that is too heavy for one multiplication
  is open. The mapping has no arithmetic and no string templates on purpose.
- **The rest of the type world.** No recursive types, no generics, no `|` pipe; `oneOf` without a discriminator,
  `patternProperties` and `not` are refused as unreadable.
- **Scale.** 28 ideas, 13 programs, 3 friends. A sample, not a proof.
