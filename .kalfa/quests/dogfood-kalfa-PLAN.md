# Plan: the repo's own scripts run through `kalfa` (ticket 3397)

Today's tooling: the `kalfa/` packages and the repo root, not `next/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/3397. Words: `kalfa/cli/GLOSSARY.md` (subcommand, root name),
`kalfa/records/GLOSSARY.md`, `kalfa/quality/GLOSSARY.md`, and Diagnostics' words in `kalfa/diagnostics/README.md`.

`pnpm lint:records` and `pnpm lint:runbooks` stop calling Records' own `bin.ts` and run `kalfa records check` and
`kalfa records check runbook`. Records' `./cli` exports a `subcommand` made with `@kalfa/cli/Subcommand`, and it
reports each finding as a diagnostic, so `kalfa` prints it and picks the same exit code as today. Records' own edge
(`bin.ts`, `Teardown.ts` and their tests) goes, since `kalfa`'s edge does the same job. `lint:boundaries` cannot
switch in this pull request: Code quality cannot import `@kalfa/cli` without a package cycle (below). It gets a
follow-up ticket.

## Calls under 80%, read these first

1. **The root now names three workspace packages, so they join turbo's global hash (70%).** `kalfa` finds
   subcommands only in the root `package.json`'s direct dependencies, so the root must list `@kalfa/cli` and
   `@kalfa/records`. Turbo hashes the source of every internal package the root depends on into every task's hash
   (`.kalfa/research/rtfm-monorepo-audit.md`, "The global hash includes the root `package.json` and the source of
   every internal package the root depends on"; `turbo run --dry=json` shows the field as
   `globalCacheInputs.hashOfInternalDependencies`, empty today). Monorepo M3 (commit 71f65fde8) took every internal
   package off the root for this reason, and decision 2523 wants "a root change is rare". Measured on main: in the
   last 30 days, 68 of 2,097 commits touched `kalfa/cli`, `kalfa/records`, `kalfa/diagnostics`, `kalfa/quality` or
   `next/packages/vitest` (the closure, if turbo follows dev dependencies), about 3%. The lean: accept it, because
   the ticket's point is that the repo uses the front door, and `kalfa` reading the root manifest is settled
   (`kalfa/cli/README.md`, "How it finds a subcommand"). **The build's first step measures it, with a stop rule:**
   see slice 1, step 1. If a change to `kalfa/records` alone makes `turbo ls --affected` list every package, the
   build stops and the lead asks the owner (open question 1).
2. **Code quality's subcommand waits on breaking a cycle (75%).** `@kalfa/cli` and `@kalfa/diagnostics` each list
   `@kalfa/quality` as a dev dependency, for the test base (`kalfa/cli/vitest.config.ts:2`,
   `kalfa/diagnostics/vitest.config.ts:2`; the owner's yes in M3, and `kalfa/cli/src/Package.test.ts:9`). A
   `kalfa quality boundaries` subcommand needs `@kalfa/quality` to import `@kalfa/cli/Subcommand` and
   `@kalfa/diagnostics`. That is a cycle. Decision 1724 says the ranked import order allows none, and turbo refuses
   one (its binary carries "Cyclic dependency detected", checked when it validates the package graph). Ticket 2239
   (`kalfa quality text`) hits the same wall. The lean: a follow-up ticket moves the test base (`./vitest`) into a
   package of its own at the bottom, so `@kalfa/quality` ranks above `@kalfa/cli` and keeps its commands under
   `kalfa quality` as tickets 2239 and the quality protocol name them. That is the owner's call (open question 2),
   because it changes which package is the one test base.

## How others do it

- **Erlang/OTP, rebar3.** A project lists its plugins in `rebar.config` (`{project_plugins, [...]}`), and each runs
  as `rebar3 <name>`. The project's own checks run through the one front door it ships, found from the project's
  own config (https://rebar3.org/docs/configuration/plugins/). This is `kalfa`'s shape: found from the root
  manifest, run as `kalfa <root name>`.
- **Cargo.** `cargo <name>` runs a `cargo-<name>` binary, and the `xtask` pattern puts a repo's own tasks behind
  `cargo xtask`, so contributors type one command (https://doc.rust-lang.org/cargo/reference/external-tools.html,
  https://github.com/matklad/cargo-xtask).
- **git.** `git <name>` runs `git-<name>` from `PATH`. `kalfa` deliberately does not search `PATH`
  (`kalfa/cli/README.md`).
- **Elm.** The `elm` binary has no plugin hook; elm-review runs as its own command. The lesson that carries: one
  front door per tool, and the tool's own checks go through it.
- **Effect.** `effect/cli`'s `Command.withSubcommands` is how `kalfa` mounts each package's command
  (`kalfa/cli/src/internal/run.ts`, `tree`).

Before any new helper: none is needed. pnpm links the root's `kalfa` bin from `@kalfa/cli`'s `bin` field, and
`pnpm run` puts `node_modules/.bin` on `PATH`.

## The code as built

- `@kalfa/cli` (`kalfa/cli/package.json`) has `"bin": { "kalfa": "./src/bin.ts" }`. `kalfa` reads the root
  `package.json` and nothing else, loads each direct dependency whose manifest has `"kalfa": { "cli": "./…" }`, and
  exits 0 (no error reported), 1 (one or more errors reported through `Diagnostics`) or 2 (could not finish: a bad
  invocation, a refused start, or a handler that failed) (`kalfa/cli/src/internal/run.ts`, `exitCode`).
- **No package exports a `subcommand` today.** `kalfa/records/src/cli.ts:1` says Records waits for "a future
  `kalfa`"; no `kalfa/*/package.json` has a `kalfa` field (`rg '"kalfa"' -g package.json` finds only `@kalfa/cli`'s
  `bin`). `kalfa config` is not mounted either: `kalfa/cli/src/` has no built-in (ticket 2081 is open). So the
  ticket's "packages export subcommands for it" is not yet true; this pull request makes Records the first.
- Records' `check` fails with its own `Failed` error when a runbook finding is found (`kalfa/records/src/cli.ts`).
  Under `kalfa` a failing handler is exit 2 with `kalfa: 3 findings`, not 1: ticket 2077 (carried diagnostics) is
  open. So Records must report each finding through `Diagnostics.report`, and stop failing, to keep exit code 1.
- `kalfa/cli/src/bin.ts` has no `#!` line. pnpm's shim picks the interpreter from that line
  (`apps/fabrika/node_modules/.bin/tsh` runs `/bin/sh` because `packages/pipeline/bin/tsh` starts `#!/bin/sh`), so
  without one, `kalfa` in `node_modules/.bin` would not start under Node. Nothing installs `@kalfa/cli` today, so this
  was never hit.
- Records' `Tracked.layer` runs `git ls-files -s -z` in the process's folder (`kalfa/records/src/Tracked.ts`), and
  needs only `ChildProcessSpawner`, which `Subcommand.Platform` gives. `kalfa` runs in the folder it is called from,
  which is the root under `pnpm run`.

## The audit: every place the repo calls a kalfa package's command

Searched with `rg --hidden` over the root, `.github/`, `.agents/`, `.claude/`, `.kalfa/` (not quests or research),
`kalfa/*/README.md` and `kalfa/*/docs`, for `node kalfa/…`, `bin.ts`, the three lint script names and `kalfa <word>`.
`kalfa/` holds three entry points: `kalfa/cli/src/bin.ts`, `kalfa/records/src/bin.ts` and
`kalfa/quality/src/boundaries/bin.ts` (`rg -l 'import\.meta\.main' kalfa`).

| #   | Place                                                                                                                   | What it runs                                                                                  | Fix                                                                                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | `package.json:15` `lint:records`                                                                                        | `node kalfa/records/src/bin.ts check`                                                         | Switch now: `kalfa records check`                                                                                                                                                       |
| A2  | `package.json:16` `lint:runbooks`                                                                                       | `node kalfa/records/src/bin.ts check runbook`                                                 | Switch now: `kalfa records check runbook`                                                                                                                                               |
| A3  | `package.json:20` `lint:boundaries`                                                                                     | `node kalfa/quality/src/boundaries/bin.ts`                                                    | Ticket to file (T1, below): `kalfa quality boundaries`, after the cycle breaks                                                                                                          |
| A4  | `package.json` `dependencies`, `devDependencies`                                                                        | no `@kalfa/*`                                                                                 | Switch now: devDependencies `@kalfa/cli` and `@kalfa/records`, both `workspace:*`                                                                                                       |
| A5  | `kalfa/cli/src/bin.ts:1`                                                                                                | no `#!` line, so pnpm's shim cannot run it                                                    | Switch now: first line `#!/usr/bin/env node`                                                                                                                                            |
| A6  | `kalfa/records/README.md:8`, `:33`, `:34`                                                                               | tell people to run `node kalfa/records/src/bin.ts check`                                      | Switch now: `kalfa records check`                                                                                                                                                       |
| A7  | `kalfa/records/README.md:38`–`:39`                                                                                      | says the package has `"kalfa": { "cli": "./cli" }` "as `@kalfa/quality` does"; neither has it | Switch now: true once A4 lands for Records; drop the Code quality clause                                                                                                                |
| A8  | `kalfa/records/src/bin.ts:3`                                                                                            | doc comment: "`pnpm lint` runs `node kalfa/records/src/bin.ts check`"                         | Switch now: the file is deleted                                                                                                                                                         |
| A9  | `kalfa/records/src/cli.ts:1`–`:11`                                                                                      | doc comment: "the root a future `kalfa` will find"                                            | Switch now: rewritten                                                                                                                                                                   |
| A10 | `pnpm-workspace.yaml:14`, `:21`                                                                                         | comments say "as the root names none"                                                         | Switch now: "the root names only the kalfa packages its scripts run"                                                                                                                    |
| A11 | `package.json` `lint`, `lint-pr`, `lint-queue`, `lint-prose`                                                            | run A1 to A3 by name                                                                          | No change: they inherit the switch                                                                                                                                                      |
| A12 | `.github/workflows/check.yaml:138`, `:141`                                                                              | `pnpm run lint-pr`, `pnpm run lint-queue`                                                     | No change: CI runs the same scripts, after `pnpm install --frozen-lockfile` (`:118`), so the bin is there                                                                               |
| A13 | `AGENTS.md:41`, `:42`, `:53`, `:59`                                                                                     | `pnpm lint`, `pnpm lint-prose`                                                                | No change: the commands people type stay                                                                                                                                                |
| A14 | `.agents/skills/lead/SKILL.md:63`, `laws-and-build/SKILL.md:64`, `guidelines/SKILL.md:95`, `write-pattern/SKILL.md:235` | `pnpm lint`, `pnpm lint-prose`                                                                | No change                                                                                                                                                                               |
| A15 | `turbo.json`                                                                                                            | no kalfa task (`//#lint:dead` runs code-graph)                                                | No change                                                                                                                                                                               |
| A16 | `kalfa/quality/README.md:174`, `packages/fabrika/README.md:165`, `packages/pipeline/README.md:62`                       | name `pnpm lint:boundaries`                                                                   | No change: the script name stays                                                                                                                                                        |
| A17 | `.github/ci/lint.repo.test.ts:20`, `:155`                                                                               | reads the lint script names, not their bodies                                                 | No change                                                                                                                                                                               |
| A18 | `.github/ci/config.mjs`                                                                                                 | CI's own settings reader, run before install                                                  | Not around kalfa: it reads CI's settings file by decision 3173 and imports no kalfa package. A move to `kalfa config` would wait on ticket 2081 and on an install step; nothing to file |

Other root scripts (`typecheck`, `lint:layers`, `lint:dead`, `lint:browser`, `lint:compiler`, `lint:twin`,
`tokens`, `tsh`) run code-graph, `scripts/`, frozen `packages/` or `next/`, none of them a kalfa package.

## The shape

### The root

```jsonc
// package.json (root), the changed lines
"lint:records": "kalfa records check",
"lint:runbooks": "kalfa records check runbook",
// devDependencies, beside the rest, sorted
"@kalfa/cli": "workspace:*",
"@kalfa/records": "workspace:*",
```

devDependencies, because both are tools the root's scripts run. `kalfa` reads all three dependency kinds the same
way (`kalfa/cli/README.md`).

### Records' subcommand

A sketch, not type-checked. Five codes, each declared once, each starting with the root name `records`:

```ts
// kalfa/records/src/cli.ts
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";

export const MapTooLong = Diagnostic.make("records/map-too-long", { explain: "…200 lines, the memory guide's limit…" });
export const NoSummary = Diagnostic.make("records/no-summary", { explain: "…" });          // the name ticket 2272 uses
export const MissingHeading = Diagnostic.make("records/missing-heading", { explain: "…" });
export const UnlinkedRunbook = Diagnostic.make("records/unlinked-runbook", { explain: "…" });
export const DanglingLink = Diagnostic.make("records/dangling-link", { explain: "…" });

const CODES = { summary: NoSummary, heading: MissingHeading, unlinked: UnlinkedRunbook, dangling: DanglingLink } as const;

/** One finding as the fields of its report: map findings are warnings (today's "advice"), runbook findings errors. */
const fields = (finding: Finding): readonly [Diagnostic.Declared, Diagnostics.Fields] =>
  Findings.match(finding, {
    map: ({ path, lines, max }) => [MapTooLong, {
      severity: "warning",
      message: `The map has ${lines} lines, over ${max}.`,
      place: at(path),
      hint: "A shorter map is followed better: move text to its home.",
    }],
    runbook: ({ path, line, rule, raw }) => [CODES[rule], {
      severity: "error",
      message: /* today's first line for the rule, as a sentence */,
      place: at(path, line),
      hint: /* today's indented line, as a sentence */,
    }],
  });

// `check`: same arguments as today. It reports each finding, sorted as today, and never fails for a finding.
// `Failed` and the count line go.

export const subcommand = Subcommand.make(records, {
  layer: Tracked.layer,
  diagnostics: [MapTooLong, NoSummary, MissingHeading, UnlinkedRunbook, DanglingLink],
});
```

- **A path `Diagnostic.Place` refuses** (a `\`, a first part holding `:`, and the other rules in
  `kalfa/diagnostics/src/Diagnostic.ts:132`) is reported at the whole repo, `{ _tag: "repo", path: "." }`, with the
  path in the message, whose escaping the printer owns. `at(path, line)` decides with `Schema.is(Diagnostic.Place)`.
  Without this, `report` dies and the run ends 2 on a file name. A map finding has no line; a runbook finding's
  line counts from 1.
- `Records` imports `@kalfa/cli` only for `Subcommand` (decision 1906), and `@kalfa/diagnostics` to report.
- The `records` command stays exported, so the laws run it with the memory repo; `subcommand` carries the real
  `Tracked.layer`, and `Subcommand.make`'s types already prove that layer covers what the command needs.

### What a person sees

| Run                | Today                                             | After                                                                                               |
| ------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| map over the limit | stdout: the block, `(advice)`, `1 advice`; exit 0 | stderr: `AGENTS.md: warning records/map-too-long: The map has 231 lines, over 200. Hint: …`; exit 0 |
| a runbook finding  | stdout: the block, `1 finding`; exit 1            | stderr: `.kalfa/runbooks/sev-x.md:1: error records/missing-heading: … Hint: …`; exit 1              |
| clean              | nothing; exit 0                                   | nothing; exit 0                                                                                     |
| `check nope`       | stderr: the error; exit 2                         | stderr: help, then `kalfa: …`; exit 2                                                               |

The exit codes are the same in every row, so `pnpm lint`'s `s=$?` and `pnpm run --no-bail` fail exactly when they
did. The lines move from standard output to standard error and take `kalfa`'s one format; the count line goes.

## One value traced through

A sev runbook lacks its `## Exit` heading.

1. `pnpm lint` runs `pnpm run --no-bail "/^lint:(?!dead$)/"`, which runs `lint:runbooks`: `kalfa records check
   runbook`, found in `node_modules/.bin` (pnpm's shim, which runs Node because of the `#!` line).
2. `kalfa` reads the root `package.json`, lists its direct dependencies, finds `@kalfa/records` with
   `"kalfa": { "cli": "./cli" }`, loads `./src/cli.ts` (the symlink resolves to `kalfa/records/`, outside
   `node_modules`, so Node strips its types) and checks `subcommand` with `isSubcommand`.
3. It runs `records check runbook` with `Tracked.layer`, Node's platform and the printing `Diagnostics`.
4. `Runbooks.check` gives `{ _tag: "runbook", path: ".kalfa/runbooks/sev-x.md", line: 1, rule: "heading", raw: "Exit" }`.
5. `fields` makes `MissingHeading` with severity `error`, place `{ _tag: "repo", path: ".kalfa/runbooks/sev-x.md",
   line: 1 }`, and `Diagnostics.report` hands it to `kalfa`'s printer: one readable line on standard error.
6. The handler ends. `kalfa` counted one error, so the outcome is `reported` and the exit code 1.
7. `lint:runbooks` is non-zero, so `pnpm lint` ends non-zero, as today.

## Laws

All run Records' exported `records` command through `Command.runWith`, on the memory repo of
`Records.test-support.ts` (`cliLayers`), with `TestDiagnostics.layer` from `@kalfa/diagnostics/TestDiagnostics`, and
read `TestDiagnostics.reported` and `TestConsole`. Each is a property with `runsFor` unless it says otherwise. They
replace the property in today's `kalfa/records/src/cli.test.ts`. The exit code itself is `kalfa`'s law, already
held in `kalfa/cli` (`run.test.ts`, `bin.integration.test.ts`); these laws hold the severity that picks it.

| Id  | Law                                                                                                                                                                              | Kind | Inputs                                     | Plant (product code)                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| R1  | Each runbook finding gives exactly one report: severity `error`, the code its rule maps to, place its path and line, a message and hint that are not blank; the command succeeds | test | (a) each rule, (b) path and line           | map `unlinked` to `UnlinkedRunbook` with severity `warning`; or drop `line` from the place |
| R2  | Each map finding over the limit gives one `warning` with `records/map-too-long` and no line; a map at or under the limit gives none; the command succeeds                        | test | (m)                                        | make the map severity `error` (lint would fail on advice); or report at `lines >= max`     |
| R3  | A repo with nothing to report: no report, nothing on standard output, success                                                                                                    | test | (c)                                        | keep printing the count line when it is empty; or fail with `Failed` for zero              |
| R4  | `check` runs only the map check, `check map` only the map check, `check runbook` only the runbook check                                                                          | test | (a), (m) together in one repo              | set `ALL` to `["map", "runbook"]`                                                          |
| R5  | Reports come in path order, then line order                                                                                                                                      | test | (a) with several files and lines, shuffled | drop the `.sort(order)`                                                                    |
| R6  | A finding whose path `Diagnostic.Place` refuses is still reported, once, at `.`, with the path in its message, and the run does not die                                          | test | (p)                                        | pass the raw path to the place (the report dies, the run fails)                            |
| R7  | No report is written to standard output                                                                                                                                          | test | (a), (m)                                   | `Console.log` the old words beside the report                                              |

No law reads `package.json`, a script's text, the `kalfa` field or an import (the owner's rule: no wiring laws).
What proves the wiring is `pnpm lint` itself: every pull request runs `lint:records` and `lint:runbooks` through the
real `kalfa`, with real git, on the real repo.

## Generators

- **(a) a runbook finding per rule.** A memory repo built per rule: a runbook with no `summary`; a `sev-*.md`
  missing one of Trigger, Roles, Steps, Exit, Comms (drawn); a sev runbook the sev skill does not link; a link in the
  skill to a runbook that is not there. Built from `Records.test-support.ts`, as `Runbooks.test.ts` builds them.
- **(b) paths and lines.** Runbook names drawn from lowercase words joined by hyphens, and lines from 1 up, so the
  place passes `Diagnostic.Place`.
- **(m) a map's size.** `AGENTS.md` at the root or one folder down, 200 − 10 to 200 + 10 lines (today's `Over`).
- **(c) a clean repo.** A map at or under 200 lines and runbooks that each pass every rule.
- **(p) a path the place refuses.** Passes every earlier check (it is tracked, it is a runbook or a map) and reaches
  the place check: a runbook named with a `\` (`.kalfa/runbooks/a\b.md`), and an `AGENTS.md` one folder down in a
  folder whose name holds `:` (`a:b/AGENTS.md`).

## Files

| File                                                                                                                   | Change                                                                                                                                                                         | Product lines expected          |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `package.json`                                                                                                         | two scripts, two devDependencies                                                                                                                                               | 4                               |
| `pnpm-lock.yaml`                                                                                                       | `pnpm install` writes it                                                                                                                                                       | 0 (generated)                   |
| `pnpm-workspace.yaml`                                                                                                  | the two comments (A10)                                                                                                                                                         | 2                               |
| `kalfa/cli/src/bin.ts`                                                                                                 | `#!/usr/bin/env node` as line 1                                                                                                                                                | 1                               |
| `kalfa/records/package.json`                                                                                           | `"kalfa": { "cli": "./cli" }`; dependencies `@kalfa/cli` and `@kalfa/diagnostics`, `workspace:*`; drop `test:integration`                                                      | 6                               |
| `kalfa/records/src/cli.ts`                                                                                             | codes, `fields`, `at`, reports in place of words, count and `Failed`; `subcommand`                                                                                             | about 60 changed, net about +10 |
| `kalfa/records/src/cli.test.ts`                                                                                        | R1 to R7                                                                                                                                                                       | 0 (laws, about 150)             |
| `kalfa/records/src/bin.ts`, `Teardown.ts`                                                                              | deleted (`git rm`): `kalfa`'s own edge writes both streams whole and ignores a closed reader, held by `kalfa/cli/src/bin.integration.test.ts`                                  | −87                             |
| `kalfa/records/src/Teardown.test.ts`, `bin.integration.test.ts`, `bin.test-support.ts`, `vitest.integration.config.ts` | deleted: they test the deleted edge                                                                                                                                            | 0                               |
| `kalfa/records/tsconfig.json`                                                                                          | drop `vitest.integration.config.ts` from `include`                                                                                                                             | 1                               |
| `kalfa/records/boundary-rules.json`                                                                                    | new: `{ "type": "kalfa-records", "imports": ["kalfa-cli", "kalfa-config", "kalfa-diagnostics", "next-vitest"], "pure": false }`, the row moved out of the root (decision 2563) | 1                               |
| `boundary-rules.json`                                                                                                  | drop the `kalfa/records` library and the `kalfa-records` type                                                                                                                  | −2                              |
| `kalfa/records/README.md`                                                                                              | A6, A7, the output example and the exit code paragraph, the edge paragraph                                                                                                     | docs                            |

Records has no row in `layer-rules.json` (its `src` is not among the roots), so nothing changes there. With no
integration file left, Records drops `test:integration`, which a run with no files would fail; the integration
split law (`.github/ci/integration-split.repo.test.ts`) checks only packages that hold one.

## Size

1. **Slice 1, this pull request: Records through `kalfa`.** In order:
   1. `pnpm install` after the root and Records manifest changes. Then measure: `pnpm exec turbo run typecheck
      --filter=@kalfa/git --dry=json` and read `globalCacheInputs.hashOfInternalDependencies` (it should no longer
      be empty), and on a scratch commit that changes only `kalfa/records/README.md`,
      `TURBO_SCM_BASE=HEAD~1 pnpm exec turbo ls --affected`. **If that lists every package, stop and report to the
      lead before writing more.** Put both results in the pull request body.
   2. The `#!` line; `pnpm exec kalfa --version` prints `0.0.0`.
   3. R1 to R7 red, then `cli.ts` until green; the deletions; the boundary rule move; the docs.
   4. By hand, once, recorded in the pull request body: a planted runbook without `summary` makes `pnpm
      lint:runbooks` print one `records/no-summary` line and exit 1; an `AGENTS.md` of 201 lines makes `pnpm
      lint:records` print one warning and exit 0; `pnpm exec kalfa records check nope` exits 2. Undo the plants.
   5. `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`. Never
      a bare `vitest run`, never an integration file.
      About 90 product lines and 150 law lines; 2 to 3 agent hours.
2. **Slice 2, ticket T1 (to file, blocked by T2): `kalfa quality boundaries`.** `@kalfa/quality` gets `./cli` and
   `"kalfa": { "cli": "./cli" }`. `runBoundaries` returns an outcome instead of printing and answering a number:
   code-graph's text is printed through `Console`; its exit 0 reports nothing; its exit 1 reports one error,
   `quality/boundary-break`, at `.`; any other status, a signal or a refused rules file fails the handler, so
   `kalfa` ends 2 as the bin does today. Laws: one per outcome class (0, 1, other status, signal, spawn error,
   refused input), on today's `Edge` stand-in. `lint:boundaries` becomes `kalfa quality boundaries`, and the root
   adds `@kalfa/quality`. About 60 product lines.
3. **T2 (to file): break the cycle.** The lean (open question 2): the test base, `@kalfa/quality/vitest` and
   `./vitest/TestDatabase`, moves with `git mv` to a package of its own ranked at the bottom; every package's
   `vitest.config.ts`, `vitest.integration.config.ts` and dev dependency follow; `kalfa/cli/src/Package.test.ts`'s
   one allowed dev dependency names it. Mechanical, about 25 manifests and 40 config lines, one pull request.
   Ticket 2239 is blocked by it too.

Each slice lands whole. Slice 1 needs neither T1 nor T2.

## Words for the glossaries

No new domain word. Records' README stops saying "advice": a map finding is a diagnostic of severity `warning`,
which is Diagnostics' word. `kalfa/records/GLOSSARY.md` gets nothing.

## Findings

- **Records' README says something false today.** `kalfa/records/README.md:38`–`:39` says the package has a
  `kalfa.cli` field "as `@kalfa/quality` does"; neither manifest has one (ticket 2076's plan,
  `.kalfa/quests/kalfa-cli-command-PLAN.md:95`, took both off). Fixed in slice 1 for Records (A7).
- **The ticket's premise.** "packages export subcommands for it (`kalfa records check`, `kalfa config`)": no package
  exports one, and `kalfa config` is not mounted (ticket 2081 open).
- **Ticket 2239 cannot build as written.** It puts `kalfa quality text` in `@kalfa/quality` with an import of
  `@kalfa/cli`, which is the cycle in "Calls under 80%" 2. T2 should be added to its blockers.
- **The `@kalfa/cli` bin had never been installed anywhere**, so its missing `#!` line went unseen (A5). Its
  published bin, `./dist/bin.js`, is built by rslib; whether rslib keeps a `#!` line was not checked.

## What this plan cannot tell us

- Whether turbo's root closure follows dev dependencies of dependencies (it decides whether `kalfa/quality` and
  `next/packages/vitest` join the global hash), and whether a change to a root dependency marks every package
  affected. Slice 1's first step measures both before anything else is written.
- The turbo cycle refusal is read from the error text in turbo 2.11.13's binary, not from a run.

## Open questions

1. Root lists `@kalfa/cli` and `@kalfa/records`, so their changes bust every turbo cache entry (about 3% of commits).
   OK? Lean yes, 70%.
2. Test base `@kalfa/quality/vitest` moves to its own bottom package, so Code quality can have `kalfa quality`
   commands? Lean yes, 75%; the other way is a new `@kalfa/boundaries` package with root name `boundaries`.
