---
"@kalfa/records": minor
---

`kalfa records check` is gone, with its map and runbook checks, their four codes (`records/map-too-long`,
`records/missing-heading`, `records/unlinked-runbook`, `records/dangling-link`) and the `./Finding` entry point; lychee
checks a repo's Markdown links now. `check` is no verb anymore, so a kind may be named `check`. Nothing in the package
starts a process to list records.
