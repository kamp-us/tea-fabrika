**Proposed 2026-12-01.** The principles, agreed in chat; the designs follow.

The rules every member of the Fabrika family follows on screen and in text: today's app, new Fabrika in `next/`,
fabsh, fabrikalfa and kalfa's docs and CLI. They build on what is decided: the five principles of 2026-11-08, the eight
color rules, the six text styles, and fold, not tabs. The makers research is
[fabrika-family-design-language](../../research/fabrika-family-design-language.md).

```text
a fact      -> written once, typed, on the ledger, signed by who wrote it
the screen  -> reads the fact: quiet when fine, the accent when it is your turn,
               a word for what runs, its own mark when we do not know
an agent    -> reads the same fact through a tool, the same fields, the same words
```

## The five moments every rule is tested on

| Moment | Where | What it tests |
|---|---|---|
| A person approves plan v1 on ticket #7 | `apps/fabrika/src/asks.ts:17-19` | Attention, the ask, one accent |
| The live run on Demlik stops with no verdict | `experiments/85-first-real-lane.md:21-23` at `c01c284` | The crew on a real repo, a lost reason |
| The Ledger build stamp lands | `fabrikalfa/src/LedgerWriter.ts:9`, `kalfa/telemetry/src/Ledger.ts:5-23` | A fact with only an agent face |
| A check runs 35 minutes and says nothing | CI run 46815253109 on #3139 | Quiet that still talks |
| A developer writes a first `append` | `kalfa/ledger/README.md:11-30` | The family with no app around it |

## P1: one record, two faces

- **Kind:** law.
- **Means:** Every fact lives once, as typed data on the ledger. The person's screen and the agent's tools both read
  it. Neither face is a copy of the other.
- **Breaks it today:** the build stamp has no person face; Demlik's refusal reason was lost to both faces.
- **Elm:** `view` is a function of the model, and the model is the record. **WCAG:** 4.1.2, name, role, value.
- **Lean:** 90%.

## P2: dark means fine, light means act

- **Kind:** law.
- **Means:** Normal work recedes. Only your turn takes the accent, at most one per view, and it is shown in one place.
- **Breaks it today:** the ask on #7 shows in the ticket tile and the tracker tile at once.
- **Linear:** "Don't compete for attention you haven't earned." **WCAG:** 1.4.1, never color alone.
- **Lean:** 85%.

## P3: quiet still talks

- **Kind:** law.
- **Means:** Anything running says, in words, what it is doing and for how long. Softly, but always.
- **Breaks it today:** the 35-minute check showed nothing anywhere while it ran.
- **OTP:** a supervisor always knows each child's state. **WCAG:** 4.1.3, status messages.
- **Lean:** 85%.

## P4: unknown is a state

- **Kind:** law, and a lint where a type can hold it.
- **Means:** "May have gone through" and "reason lost" get their own word and mark. They never look like done or
  failed.
- **Breaks it today:** Demlik's `stuck:draft_failed` lost its reason; `WriteMayHaveApplied` has no screen.
- **Elm:** unknown is a case in the type, not a missing field. **WCAG:** 1.4.1.
- **Lean:** 75%. No maker found has it; it is ours and untested.

## P5: signed everywhere

- **Kind:** law.
- **Means:** Every fact says who made it, with the same mark in the app, fabsh, the ledger and the docs.
- **Breaks it today:** activity rows are signed; ledger entries and fabsh lines do not show it yet.
- **Figma:** others' presence is context. **Lean:** 85%.

## P6: same grammar, own words

- **Kind:** lint and taste.
- **Means:** The family shares the state words (✓ done, ✕ refused, ● running, → started), the six text styles and
  the tokens. It never shares nouns: each product keeps its own words.
- **Breaks it today:** kalfa's README and CLI use none of it; the map's 10px mono is below the text styles.
- **Lean:** 80%.

## What this cannot tell us yet

- Motion, and two people working together live: none of the five moments has them.
- Whether readers know the family by these rules alone. Only the designs, and then real use, show it.
