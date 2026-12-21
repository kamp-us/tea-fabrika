---
"@kalfa/program": minor
---

Hosts can register a checked declaration and implementation under a qualified name using
`Program.bind(entry, { name })`. Program authors can use Effect's `Schema`, `Service` and `gen`
through `Program`. The `Program.Setup` type describes the callbacks for a declaration.
