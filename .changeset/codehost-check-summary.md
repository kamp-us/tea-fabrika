---
"@kalfa/codehost": minor
---

A check can carry a text. `CheckPost` takes an optional `summary`, a `Check.CheckSummary` of 1 to 60,000 bytes of UTF-8, and a
read gives a check's `summary` whole, whoever wrote it. A post without one leaves none. A `Check` that was read is no longer
a `CheckPost` by its type, since its summary may be longer: post its `name` and `state`.

On GitHub no name in the text notifies anybody, and a text over GitHub's own limit is refused before anything is sent.
`Subject.read` gives a commit's checks without their summaries, so a long one never makes a watch's answer too large.
