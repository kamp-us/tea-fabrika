# Composition test: results

Written by `node prototype/compose/run.ts`. Do not edit by hand.

## The matrix

Each row is one route idea. Each column is a way to decide whether a value fits an input. The truth column is what
happened when small values were sent through the line: `ok`, `refine` (some values fail a pattern or range, and the
receiver's decoder catches them on arrival), `shape` (the receiver refuses some value), or `meaning` (taken, and
means something else; stated by hand).

| Case | Idea | Truth | S1 names | S2 nominal | S3 structural | S4 + mapping | S5 + meanings |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1** | **One author, one package** | | | | | | |
| 1a | pushed to test: same names | plain: ok | ok | ok | ok | ok | ok |
| 1b | test's failed to fix: head is optional in failed | plain: shape | crash | caught | caught | caught | caught |
| **2** | **Friends who share a package (`@friends/vocab`), on two versions of it** | | | | | | |
| 2a | pushed to review: both use vocab's Commit | plain: ok | ok | ok | ok | ok | ok |
| 2b | Feedback v2 into a v1 reader (an extra field) | plain: ok | ok | ok | ok | ok | ok |
| 2c | Feedback v1 into a v2 reader (severity missing) | plain: shape | crash | crash | caught | caught | caught |
| 2d | same shape from a friend without the package | plain: ok | ok | false no | ok | ok | ok |
| 2e | 2c, with severity filled in by a nested record | plain: shape; mapped: ok | crash | crash | blocked | ok | ok |
| **3** | **Three friends, no shared package, two languages** | | | | | | |
| 3a | A's build to B's review: head vs commit | plain: shape; mapped: ok | blocked | blocked | blocked | ok | ok |
| 3b | C's ci (Python) red to A's fix | plain: shape; mapped: ok | blocked | blocked | blocked | ok | ok |
| 3c | B's structured comments to A's plain notes | plain: shape; mapped: ok | blocked | blocked | blocked | ok | ok |
| 3d | A's head to C's sha, which C checks with a pattern | plain: shape; mapped: refine | blocked | blocked | blocked | ok, warned | ok, warned |
| 3e | two reviewers (B) and ci (C) joined, then merge (A) | plain: shape; mapped: refine | blocked | blocked | blocked | false no | ok, warned |
| 3f | B's level into A's urgency: the enums differ | mapped: shape | — | — | — | caught | caught |
| 3g | C's red to A's person step (ask) | plain: shape; mapped: ok | blocked | blocked | blocked | ok | ok |
| **4** | **Same name and kind, another meaning (false fits)** | | | | | | |
| 4a | A's head (a commit) into B's deploy head (a branch) | plain: meaning | silent | silent | silent | silent | caught |
| 4b | A's dollars into C's cents | plain: meaning | silent | silent | silent | silent | caught |
| 4c | a mapping takes each comment's file, not its text | mapped: meaning | — | — | — | silent | silent |
| 4d | a mapping swaps two money fields | mapped: meaning | — | — | — | warned | warned |
| **5** | **A program changes after the line was saved** | | | | | | |
| 5a | 3a after review 2.0 renames commit to sha | mapped: shape | — | — | — | caught | caught |
| 5b | 3c after review 2.0 and build 2.0 (fix needs a round) | mapped: shape | — | — | — | caught | caught |
| 5c | 3d after ci 2.0 (changes the line does not read) | mapped: refine | — | — | — | ok, warned | ok, warned |
| 5d | 3g after ci 2.0 (failed is now a string; the line reads log) | mapped: ok | — | — | — | ok | ok |
| 5e | 3b after build 2.0 (fix needs a round) | mapped: shape | — | — | — | caught | caught |
| **6** | **A Python program known only by its JSON Schema** | | | | | | |
| 6a | A's whole answer into C's closed input (extra=forbid) | plain: shape; mapped: ok | crash | blocked | blocked | ok | ok |
| **7** | **Answers every step has (error, timeout, limit)** | | | | | | |
| 7a | a step's error goes to a person | plain: shape; mapped: ok | blocked | blocked | blocked | ok | ok |
| 7b | a timeout's duration mapped into a commit | mapped: meaning | — | — | — | silent | caught |
| **9** | **A script is a program another friend uses** | | | | | | |
| 9a | A's script answers a commit; C sends it to deploy's branch | mapped: meaning | — | — | — | silent | caught |
| 9b | A's script answers a commit; C sends it to review | mapped: ok | — | — | — | ok | ok |

What a cell means:

- `ok`: accepted, and it works. `ok, warned`: accepted with a warning that the receiver checks a pattern or range on arrival.
- `caught`: refused, and it would have failed. `blocked`: refused rightly, and this strategy has no way to write the working version (it needs a program in between).
- `false no`: refused, and it would have worked.
- `late`: accepted with no word, and some values fail on arrival. `crash`: accepted, and the receiver refuses some value.
- `silent`: accepted, and the value means something else. The worst: nothing ever fails. `warned`: the same, with a warning that points at it.
- `—`: this strategy cannot write the line at all.

### Totals

| Strategy | ok | ok, warned | caught | warned | blocked | false no | late | crash | silent | — |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | 4 | 0 | 0 | 0 | 7 | 0 | 0 | 4 | 2 | 11 |
| S2 | 3 | 0 | 1 | 0 | 8 | 1 | 0 | 2 | 2 | 11 |
| S3 | 4 | 0 | 2 | 0 | 9 | 0 | 0 | 0 | 2 | 11 |
| S4 | 13 | 2 | 6 | 1 | 0 | 1 | 0 | 0 | 5 | 0 |
| S5 | 13 | 3 | 10 | 1 | 0 | 0 | 0 | 0 | 1 | 0 |

Ground truth sent 139 small values. For TypeScript receivers, Effect's own decoder and the checker's reading of
the JSON Schema disagreed on 0 of them.

## What S5 says, case by case

Errors and the warnings about fit; the warning for an answer no route takes is left out here.

**1a** pushed to test: same names: clean.

**1b** test's failed to fix: head is optional in failed

```text
error flow/route-shape at column 13: t.failed does not fit b.fix: the input needs head, and the value may leave it out
  test as t { failed -> b.fix } ; build --ticket 7 as b
              ^^^^^^^^^^^^^^^
  hint: head may be missing in t.failed, and nothing in a line can fill a missing value: ask its author to make it required, or put a program between them that does
```

**2a** pushed to review: both use vocab's Commit: clean.

**2b** Feedback v2 into a v1 reader (an extra field): clean.

**2c** Feedback v1 into a v2 reader (severity missing)

```text
error flow/route-shape at column 13: l.found does not fit t.sort: the input needs feedback.severity, and the value has no feedback.severity
  lint as l { found -> t.sort } ; triage as t
              ^^^^^^^^^^^^^^^
  hint: map it: `t.sort { feedback: ??? }`; nothing in l.found fits a ???
```

**2d** same shape from a friend without the package: clean.

**2e** 2c, with severity filled in by a nested record: clean.

**3a** A's build to B's review: head vs commit: clean.

**3b** C's ci (Python) red to A's fix: clean.

**3c** B's structured comments to A's plain notes: clean.

**3d** A's head to C's sha, which C checks with a pattern

```text
warning flow/route-refine at column 25: b.pushed -> c.run: the input checks sha against /^[0-9a-f]{40}$/ on arrival; the value does not promise it
  build --ticket 7 as b { pushed -> c.run { sha: head } } ; ci as c
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: c checks it when the message arrives; a value that fails stops the route with an error that names this route
```

**3e** two reviewers (B) and ci (C) joined, then merge (A)

```text
warning flow/route-refine at column 25: b.pushed -> c.run: the input checks sha against /^[0-9a-f]{40}$/ on arrival; the value does not promise it
  build --ticket 7 as b { pushed -> r1.check { commit: head } & r2.check { commit: head } & c.run { sha: head } } ; review --by @scout as r1 ; review --by @kit as r2 ; ci as c ; { r1.approved & r2.approved & c.green -> m.go { head: c.sha } } ; merge as m
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: c checks it when the message arrives; a value that fails stops the route with an error that names this route
```

**3f** B's level into A's urgency: the enums differ

```text
error flow/route-shape at column 27: r.changes does not fit b.fix: urgency may be "minor" or "major" or "blocking", which the input does not take
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text, urgency: level } } ; build --ticket 7 as b
                            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `b.fix { urgency: ??? }`; urgency takes "low" or "high", or leave it out
```

**3g** C's red to A's person step (ask): clean.

**4a** A's head (a commit) into B's deploy head (a branch)

```text
error flow/route-meaning at column 25: b.pushed does not fit d.ship: head is a git.commit, and the input needs a git.branch
  build --ticket 7 as b { pushed -> d.ship } ; deploy as d
                          ^^^^^^^^^^^^^^^^
  hint: nothing in b.pushed means what d.ship needs; put a program between them that converts it
```

**4b** A's dollars into C's cents

```text
error flow/route-meaning at column 25: b.pushed does not fit m.spend: spent is a money.usd, and the input needs a money.cents
  build --ticket 7 as b { pushed -> m.spend } ; budget as m
                          ^^^^^^^^^^^^^^^^^
  hint: nothing in b.pushed means what m.spend needs; put a program between them that converts it
```

**4c** a mapping takes each comment's file, not its text: clean.

**4d** a mapping swaps two money fields

```text
warning flow/mapping-swap at column 39: `spent` takes `cap`, and the value has its own `spent`
  budget as m { over -> a.warn { spent: cap, cap: spent } } ; alert as a
                                        ^^^
  hint: if that is meant, keep it; if not, write `spent` alone
warning flow/mapping-swap at column 49: `cap` takes `spent`, and the value has its own `cap`
  budget as m { over -> a.warn { spent: cap, cap: spent } } ; alert as a
                                                  ^^^^^
  hint: if that is meant, keep it; if not, write `cap` alone
```

**5a** 3a after review 2.0 renames commit to sha

```text
error flow/route-shape at column 25: b.pushed does not fit r.check: the input needs sha, and the value has no sha
  build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @scout as r
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `r.check { sha: head }`
```

**5b** 3c after review 2.0 and build 2.0 (fix needs a round)

```text
error flow/mapping-path at column 52: r.changes has no field `commit`.
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; build --ticket 7 as b
                                                     ^^^^^^
  hint: its fields: `sha`, `comments`, `level`
error flow/route-shape at column 27: r.changes does not fit b.fix: the input needs round, and the value has no round
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; build --ticket 7 as b
                            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `b.fix { round: ??? }`; nothing in r.changes fits a ???
```

**5c** 3d after ci 2.0 (changes the line does not read)

```text
warning flow/route-refine at column 25: b.pushed -> c.run: the input checks sha against /^[0-9a-f]{40}$/ on arrival; the value does not promise it
  build --ticket 7 as b { pushed -> c.run { sha: head } } ; ci as c
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: c checks it when the message arrives; a value that fails stops the route with an error that names this route
```

**5d** 3g after ci 2.0 (failed is now a string; the line reads log): clean.

**5e** 3b after build 2.0 (fix needs a round)

```text
error flow/route-shape at column 11: c.red does not fit b.fix: the input needs round, and the value has no round
  ci as c { red -> b.fix { head: sha, notes: [log] } } ; build --ticket 7 as b
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `b.fix { round: ??? }`; nothing in c.red fits a ???
```

**6a** A's whole answer into C's closed input (extra=forbid): clean.

**7a** a step's error goes to a person: clean.

**7b** a timeout's duration mapped into a commit

```text
error flow/route-meaning at column 24: a.timeout does not fit b.fix: head is a duration, and the input needs a git.commit
  ask --who @lead as a { timeout -> b.fix { head: after, notes: ["no answer"] } } ; build --ticket 7 as b
                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: nothing in a.timeout means what b.fix needs; put a program between them that converts it
```

**9a** A's script answers a commit; C sends it to deploy's branch

```text
error flow/route-meaning at column 24: s.done does not fit d.ship: head is a git.commit, and the input needs a git.branch
  ship --ticket 7 as s { done -> d.ship { head: commit } } ; deploy as d
                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: nothing in s.done means what d.ship needs; put a program between them that converts it
```

**9b** A's script answers a commit; C sends it to review: clean.

## The same lines under S1 and S3

**3b under S1** (blocked)

```text
error flow/route-shape at column 11: c.red does not fit b.fix: has no head; has no notes
  ci as c { red -> b.fix } ; build --ticket 7 as b
            ^^^^^^^^^^^^
  hint: S1 cannot map fields: put a program between them that converts the value
```

**3b under S3** (blocked)

```text
error flow/route-shape at column 11: c.red does not fit b.fix: the input needs head, and the value has no head; the input needs notes, and the value has no notes
  ci as c { red -> b.fix } ; build --ticket 7 as b
            ^^^^^^^^^^^^
  hint: S3 cannot map fields: put a program between them that converts the value
```

**1b under S1** (crash): clean.

**1b under S3** (caught)

```text
error flow/route-shape at column 13: t.failed does not fit b.fix: the input needs head, and the value may leave it out
  test as t { failed -> b.fix } ; build --ticket 7 as b
              ^^^^^^^^^^^^^^^
  hint: head may be missing in t.failed, and nothing in a line can fill a missing value: ask its author to make it required, or put a program between them that does
```

**6a under S1** (crash): clean.

**6a under S3** (blocked)

```text
error flow/route-shape at column 25: b.pushed does not fit m.charge: the input takes no other fields, and the value has head
  build --ticket 7 as b { pushed -> m.charge } ; meter as m
                          ^^^^^^^^^^^^^^^^^^
  hint: S3 cannot map fields: put a program between them that converts the value
```

**2c under S1** (crash): clean.

**2c under S3** (caught)

```text
error flow/route-shape at column 13: l.found does not fit t.sort: the input needs feedback.severity, and the value has no feedback.severity
  lint as l { found -> t.sort } ; triage as t
              ^^^^^^^^^^^^^^^
  hint: S3 cannot map fields: put a program between them that converts the value
```

## Evolution: what changed in version 2, and what the saved lines said

| Program | Where | What changed | The masters' rule | Source |
| --- | --- | --- | --- | --- |
| build 1.0.0 -> 2.0.0 | input fix | `round` added (required) | breaks every line that uses it | Avro: a reader field with no default; DDIA: not backward compatible |
| build 1.0.0 -> 2.0.0 | input fix | `files` added (optional) | keeps lines working | Avro: a reader field with a default |
| review 1.0.0 -> 2.0.0 | input check | `commit` renamed to `sha` (same type, same meaning) | breaks lines that read it | Avro: a rename needs an alias; Protobuf JSON: field names are the wire |
| review 1.0.0 -> 2.0.0 | answer approved | `commit` renamed to `sha` (same type, same meaning) | breaks lines that read it | Avro: a rename needs an alias; Protobuf JSON: field names are the wire |
| review 1.0.0 -> 2.0.0 | answer approved | `note` added (optional) | keeps lines working | Avro and Protobuf: a reader ignores a field it does not know |
| review 1.0.0 -> 2.0.0 | answer changes | `commit` renamed to `sha` (same type, same meaning) | breaks lines that read it | Avro: a rename needs an alias; Protobuf JSON: field names are the wire |
| review 1.0.0 -> 2.0.0 | answer changes | `level` takes more values: "nit" | "minor" | "major" | "blocking" | breaks lines that read it | Avro: a writer enum symbol the reader lacks is an error unless the reader has a default |
| review 1.0.0 -> 2.0.0 | answer blocked | new answer | breaks every line that uses it | Avro: a writer union branch the reader lacks is an error; here, an answer no route takes |
| ci 1.0.0 -> 2.0.0 | answer red | `duration` added (required) | keeps lines working | Avro and Protobuf: a reader ignores a field it does not know |
| ci 1.0.0 -> 2.0.0 | answer red | `failed` changed from integer 0.. to string | breaks lines that read it | Avro and Protobuf: a type change is not compatible |

Each line was clean under version 1 (S5). Re-checked against version 2, with a rename found by the diff added to
the message:

**5a** 3a after review 2.0 renames commit to sha: caught

```text
error flow/route-shape at column 25: b.pushed does not fit r.check: the input needs sha, and the value has no sha
  build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @scout as r
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: review 2.0.0 renamed check.commit to check.sha; map it: `r.check { sha: head }`
error flow/unrouted-answer at column 86: no route takes r.blocked; when it comes, the run stops there
  build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @scout as r
                                                                                       ^
```

**5b** 3c after review 2.0 and build 2.0 (fix needs a round): caught

```text
error flow/mapping-path at column 52: r.changes has no field `commit`.
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; build --ticket 7 as b
                                                     ^^^^^^
  hint: review 2.0.0 renamed changes.commit to changes.sha; its fields: `sha`, `comments`, `level`
error flow/route-shape at column 27: r.changes does not fit b.fix: the input needs round, and the value has no round
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; build --ticket 7 as b
                            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `b.fix { round: ??? }`; nothing in r.changes fits a ???
error flow/unrouted-answer at column 23: no route takes r.blocked; when it comes, the run stops there
  review --by @scout as r { changes -> b.fix { head: commit, notes: comments[].text } } ; build --ticket 7 as b
                        ^
```

**5c** 3d after ci 2.0 (changes the line does not read): ok, warned

```text
warning flow/route-refine at column 25: b.pushed -> c.run: the input checks sha against /^[0-9a-f]{40}$/ on arrival; the value does not promise it
  build --ticket 7 as b { pushed -> c.run { sha: head } } ; ci as c
                          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: c checks it when the message arrives; a value that fails stops the route with an error that names this route
```

**5d** 3g after ci 2.0 (failed is now a string; the line reads log): ok

```text
```

**5e** 3b after build 2.0 (fix needs a round): caught

```text
error flow/route-shape at column 11: c.red does not fit b.fix: the input needs round, and the value has no round
  ci as c { red -> b.fix { head: sha, notes: [log] } } ; build --ticket 7 as b
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: map it: `b.fix { round: ??? }`; nothing in c.red fits a ???
```

## Declarations the checker cannot read, or must refuse

C's `flaky` (Python): its JSON Schema uses `patternProperties`, a pydantic `oneOf` with a discriminator, and an answer named `error`.

```text
program/unreadable: flaky's input report: runs is the keyword `patternProperties`
program/reserved-answer: flaky names an answer `error`, which every step already answers; pick another name
input report reads as: { runs: (unreadable: the keyword `patternProperties`), kind: unit | e2e }
```

B's `deploy`, with the branch as an Effect brand (`Schema.brand("Branch")`) instead of a `format`:

```text
with format: ship takes { head: string git.branch }
with brand:  ship takes { head: string }   (JSON Schema keeps no brand, so case 4a would be silent again)
```

Installing B's `review` and the vocab `review` side by side:

```text
install/name-taken: `review` is friend B (npm @b/review)'s; install friend B (npm @b/review, vocab 2)'s under another name, such as `review-B`
```

## Which cases are answers: three rules

Truth: the progress cases are the ones each program starts in. `listed` reads the declaration's `answers`; `start`
treats the start case as progress, and needs a `start`; `every` calls every case an answer.

| Rule | Programs right | Progress cases taken for answers |
| --- | --- | --- |
| listed | 9 of 9 | none |
| start | 5 of 9 | ci.running, budget.counting, meter.counting, alert.sending |
| every | 0 of 9 | build.writing, merge.waiting, ask.waiting, review.reviewing, deploy.deploying, ci.running, budget.counting, meter.counting, alert.sending |

## A script is a program

Friend A's `ship.fab`:

```text
// ship: build a ticket until ci is green, then answer with the commit
build --ticket $ticket as b { pushed -> c.run { sha: head } } ;
ci as c { green -> done { commit: sha }, red max 3 -> b.fix { head: sha, notes: [log] } }
```

Its declaration, made from the line (S5), which friend C installs like any program:

```text
args:    { ticket: integer (no other fields) }
answers done: { commit: string git.commit /^[0-9a-f]{40}$/ }
answers stopped: {}
answers error: { message: string }
answers timeout: { after: string duration }
answers limit: { route: string, count: integer }
warning flow/route-refine at column 31: b.pushed -> c.run: the input checks sha against /^[0-9a-f]{40}$/ on arrival; the value does not promise it
  build --ticket $ticket as b { pushed -> c.run { sha: head } } ;
                                ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  hint: c checks it when the message arrives; a value that fails stops the route with an error that names this route
```

Script mistakes:

**one `$name`, two types**

```text
error flow/var-kind at column 59: `$ticket` is integer at column 16 and string here; one name, one type
  build --ticket $ticket as b { stuck -> a.question { text: $ticket } } ; ask --who @lead as a
                                                            ^^^^^^^
```

**two routes end the run with different values**

```text
error flow/end-shape at column 99: this route ends the run with { sha: string git.commit /^[0-9a-f]{40}$/ }, and another ends it with { reason: string }; `done` has one shape
  build --ticket $ticket as b { pushed -> c.run { sha: head }, stuck -> done } ; ci as c { green -> done }
                                                                                                    ^^^^
  hint: map both to one shape: `done { ... }`
```

**a script used with the wrong kind of arg**

```text
error flow/arg-kind at column 15: `--ticket` of ship takes integer; `seven` is not one
  ship --ticket seven as s { done -> done }
                ^^^^^
```

## Flow data for 3e (S5)

`uses` pins each program's version, so a changed program sends the saved line back to the checker. The join's key is
found by meaning: the one field in each arm that is a `git.commit`.

```json
{
  "start": "b",
  "uses": {
    "build": "1.0.0",
    "review": "1.0.0",
    "ci": "1.0.0",
    "merge": "1.0.0"
  },
  "steps": {
    "b": {
      "run": "build@1.0.0",
      "args": {
        "ticket": 7
      },
      "on": {
        "pushed": [
          {
            "to": "r1.check",
            "map": {
              "commit": {
                "path": [
                  "head"
                ]
              }
            }
          },
          {
            "to": "r2.check",
            "map": {
              "commit": {
                "path": [
                  "head"
                ]
              }
            }
          },
          {
            "to": "c.run",
            "map": {
              "sha": {
                "path": [
                  "head"
                ]
              }
            }
          }
        ]
      }
    },
    "r1": {
      "run": "review@1.0.0",
      "args": {
        "by": "@scout"
      },
      "on": {}
    },
    "r2": {
      "run": "review@1.0.0",
      "args": {
        "by": "@kit"
      },
      "on": {}
    },
    "c": {
      "run": "ci@1.0.0",
      "args": {},
      "on": {}
    },
    "m": {
      "run": "merge@1.0.0",
      "args": {},
      "on": {}
    }
  },
  "joins": [
    {
      "when": [
        "r1.approved",
        "r2.approved",
        "c.green"
      ],
      "key": "r1.commit = r2.commit = c.sha",
      "to": [
        {
          "to": "m.go",
          "map": {
            "head": {
              "path": [
                "c",
                "sha"
              ]
            }
          }
        }
      ]
    }
  ]
}
```
