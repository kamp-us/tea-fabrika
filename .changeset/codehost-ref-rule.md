---
"@kalfa/codehost": minor
---

`RefRule` is a host's rule for one target branch, as data: the checks that must pass, and the reviews a change needs by the paths it touches. `RefRule.missing(facts)` answers what a commit still lacks, and only the empty list is a yes. A change to a path on the caller's CI list needs a rule that asks for a listed person's review of it.

A `HostAccount` gets an optional `kind`, `"person"` or `"bot"`: what the host says the account is. It is absent when the host did not say, and an account stored without one reads as before. No adapter fills it yet.
