---
"@kalfa/program": minor
---

An offer in `provides` can say how often the program checks at most: `minimum: { argument: "every" }` names one of the
program's own duration arguments. `Program.inspect` shows it with the offer. A name that is not a duration argument refuses
the declaration.
