# Each package owns its own parts

On 2026-11-28 the owner decided that each package owns its own config, scripts, dependencies, tests and rule files, and that no change keeps or creates one large central file where a package should own its part. The same holds inside a package: each module owns its own laws and test support, so a test or test-support file shared by several modules is split per module once it grows past a few hundred lines (the owner's word on 2026-11-28, for the ledger's laws in PR 2472). We chose this because the monorepo plan exists to give each package its own parts, and a central file carries the old shape forward: on 2026-11-28 a change ported the root lint config to one 7,109-line `oxlint.config.ts`, with behavior identical to the file it replaced, and review passed it because it checked behavior, not shape. The owner rejected it.

- **What a package owns:** its lint config, its layer and boundary rules, its test config, its scripts and its dependencies, in its own folder, found by convention, never listed in a root file.
- **One exception:** the root `boundary-rules.json` lists every package's boundary rules. code-graph reads one rules file and merges none, and a wrapper to merge several is custom code no tool needs (ticket https://github.com/kamp-us/tea-fabrika/issues/3661).
- **What may be shared:** small modules of shared settings or shared bans that a package imports, grouped by concern, holding settings and never a list of packages or paths. For example, a shared test base of about 30 lines that each package's own test config imports.
- **Review:** the reviewer checks a diff against this decision as well as against its plan. A diff that keeps or grows a central file where a package should own its part goes back, even when its behavior is identical.
- **Plans:** cutting or deferring part of a plan that gives a package its own parts is the owner's call, never a lane's.

## Consequences

- A kalfa change splits its own package's rows out of the root lint config and `layer-rules.json` before it lands (`boundary-rules.json` stays one root file: ticket 3661), onto the per-package mechanism, once that mechanism is on main (issues 2544 and 2501).
- Until a lint rule enforces it (issue 2559), this decision is held by review alone.
- A move that splits a central file across its owners is larger than a port of it, and lands in more pull requests.
