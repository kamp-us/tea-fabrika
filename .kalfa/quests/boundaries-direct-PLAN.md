# Plan: boundaries as a direct code-graph run (ticket 3661)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3661. Spec: https://github.com/kamp-us/tea-fabrika/issues/3649
(stories 17 and 18, section "Boundaries on code-graph"). Detail: https://github.com/kamp-us/tea-fabrika/issues/3457.
Evidence: `.kalfa/research/code-graph-boundaries.md` on branch `research/code-graph-boundaries`.
Branch `fabrikalfa/3661-boundaries-direct`, off main `22bb625`. Today's tooling at the root and in `kalfa/quality`; no
`fabrika/` product code changes, only two comments in `fabrika/` and `scripts/` that name the code-graph version.

## The answer in five lines

1. `lint:boundaries` becomes `code-graph . --boundaries --ci --boundary-rules boundary-rules.json`, run from the root.
2. The **four** per-package rules files (not three: `fabrikalfa/app` joined after the research) fold into the root
   `boundary-rules.json`. The wrapper `kalfa/quality/src/boundaries/` (5 files, 773 lines) and its turbo task go.
3. code-graph moves 0.15.0 to 0.17.0, the newest on npm. The patch carries over with one chunk name changed.
   kamp-us/demlik#1045 has not landed in a release: 0.17.0 has no `configImports` key.
4. `lint-pr` stops excluding `layers` and `boundaries`. No workflow file changes.
5. Decision 2563 (was 0098) gains the one-exception line. AGENTS.md's "On a pull request" lines say the new truth.

## Look first: what I read

- `package.json` (root): `lint:boundaries` is `turbo run lint:boundaries --filter=@kalfa/quality`; `lint-pr` excludes
  `dead|layers|boundaries`; `lint-queue` excludes `dead`; `lint` excludes `dead` then runs it through turbo.
- `kalfa/quality/src/boundaries/bin.ts` (165 lines): runs `pnpm list --recursive`, finds each package's
  `boundary-rules.json`, calls `assemble` from `Input.ts` (95 lines), writes the merged file to a temp folder and runs
  `code-graph . --boundaries --ci --boundary-rules <temp file>` from the workspace root. `Input.ts` holds the duplicate
  JSON key guard (a second parse with `yaml`'s `uniqueKeys`). Tests: `Input.test.ts` (49), `bin.test.ts` (260),
  `bin.integration.test.ts` (204).
- `kalfa/quality/package.json`: script `lint:boundaries`, and `yaml` as a dependency. `yaml` is imported only by
  `Input.ts` in this package (git grep), so it leaves with the wrapper.
- `kalfa/quality/turbo.json`: `"lint:boundaries": { "cache": false }`. The root `turbo.json` has no boundaries task.
- `kalfa/quality/README.md` lines 197 to 202, "Boundary declarations": documents the per-package opt-in.
- The rules files: root `boundary-rules.json` (134 lines, 23 types, 27 libraries, `libraryRoots`
  `fabrika`, `fabrikalfa`, `kalfa`, `configFiles`, `configImports`). Local files at `fabrikalfa/app` (type
  `fabrikalfa-app`, 8 imports), `kalfa/ledger`, `kalfa/records`, `kalfa/telemetry`. `boundary-ledger.json`: 2 entries
  (the research counted 1; `fabrikalfa/app/src/ConfigVariable.ts` was added since).
- Every directory under `kalfa/` and `fabrikalfa/` that holds a `package.json` is in the root file or a local file;
  the others (`kalfa/agents`, `chat`, `delivery`, ...) have no `package.json`, so B11 does not see them.
- code-graph's CLI (0.15.0 and 0.17.0 tarballs, `dist/index.js`, `resolveBoundaryRules`): with no `--boundary-rules`
  it uses built-in defaults, not a file at the root. So the direct run must name the file. The ticket's short form
  `code-graph . --boundaries --ci` would pass with no library rules at all.
- Decision `.kalfa/decisions/2563-each-package-owns-its-own-parts.md` (renamed from 0098 by #3699): "never listed in a
  root file", and a Consequences line that says a kalfa change splits its rows out of `boundary-rules.json`.
- `.github/workflows/check.yaml` lines 235 to 244: the pull request step runs `pnpm run lint-pr`, the queue and main
  run `pnpm run lint-queue`. Not changed here (ticket 3663).
- `kalfa records` could not run in this box (no `node_modules`, and the plan step installs nothing). I searched the
  record folders with `git grep` for `code-graph`, `boundar`, `configFiles`, `root file`. Hits: decisions 2563, 3431
  (a future Manti rule), 3519 (frozen is not read), the runbook `write-a-fabrika-program.md` line 132 (already says
  "add one row to the root `boundary-rules.json`"), and the research inventory. No dropped record names this choice.

### code-graph: 0.15.0 to 0.17.0, and the patch

- `pnpm view @demlik/code-graph versions`: newest is 0.17.0 (2026-11-11). Nothing newer.
- I packed both tarballs into scratch and compared them. Observed: every `dist/chunk-*.js` is byte-identical except one
  renamed chunk (`chunk-HMGUJVD6.js` became `chunk-JD5BRTUG.js`), and that one is identical too once the name is
  replaced. `dist/index.js` differs in 80 lines: B17 accepts a worker's `compositionRoots` (`isMain` became `wires`),
  a use-site record gains `kinds` and `members`, and the help text says so. B11, B12, B19, `--layers` and
  `--unreachable` code is unchanged. We set no B17 key.
- `patch --dry-run` of `patches/@demlik__code-graph@0.15.0.patch` against 0.17.0, with `chunk-HMGUJVD6` replaced by
  `chunk-JD5BRTUG` (3 lines in the patch, lines 95, 97, 98): every hunk applies, some at an offset of 3 or 56 lines.
- `configImports` appears nowhere in 0.17.0's `dist/` (grep). The `configFiles` hit in 0.17.0 is the wrangler census,
  not the boundaries key. So kamp-us/demlik#1045 has not shipped, and the patch's boundaries part stays.
- I could not read kamp-us/demlik: GitHub access to that repo is not enabled in this session (HTTP 403). Whether
  #1045 is merged but unreleased, I cannot say. What counts for us is the release, and no release has it.
- `scripts/code-graph-session.d.ts` declares types for `dist/chunk-3EVT6XKY.js`, which is byte-identical in 0.17.0,
  so it stays valid. The scripts tests import `dist/tsgo-exit.js`, which the patch adds, so they keep working.
- `@demlik/structure-sweep@0.4.1` pulls its own `@demlik/code-graph@0.13.0`. Not ours to move; it stays.

## How others do it

- **Elm**: each package's `elm.json` lists its own `exposed-modules` and dependencies. **Erlang/OTP**: each
  application's `.app` file lists the applications it needs. Both keep the rule with the package, which is what 2563
  asked for.
- **Nx** (`@nx/enforce-module-boundaries`): tags live in each project's `project.json`, the allowed pairs in one root
  ESLint rule. **Turborepo** `turbo boundaries`: tags in each package's `turbo.json`, rules in the root `turbo.json`.
  **dependency-cruiser**: one root `.dependency-cruiser.js`. (From the tools' docs as I know them; not fetched in this
  session.)
- So the field splits the two halves: "what this package is" sits with the package in Nx and Turborepo, "who may
  import whom" sits at the root. code-graph has no tags and reads one file, so today it can only do the root half.
  The owner chose the fold over a wrapper (3457, 2026-12-09). The elegant end state, per-package tags in code-graph,
  is upstream work; see Findings.

## The shape

No new types: this change deletes code. The root rules file after the fold, as a sketch (key order is the builder's;
keep each new type next to its kin):

```jsonc
{
  "libraryTypes": {
    // ...the 23 types today, unchanged...
    "kalfa-ledger": {
      "imports": ["kalfa-diagnostics", "kalfa-quality", "kalfa-transport"],
      "pure": false,
    },
    "kalfa-records": {
      "imports": [
        "kalfa-cli",
        "kalfa-config",
        "kalfa-diagnostics",
        "kalfa-markdown",
        "fabrika-vitest",
      ],
      "pure": false,
    },
    "kalfa-telemetry": { "imports": ["kalfa-ledger"], "pure": false },
    "fabrikalfa-app": {
      "imports": [
        "kalfa-codehost",
        "kalfa-config",
        "kalfa-github",
        "kalfa-ledger",
        "kalfa-permissions",
        "kalfa-quality",
        "kalfa-secrets",
        "kalfa-telemetry",
      ],
      "pure": false,
    },
  },
  "libraries": {
    // ...the 27 rows today, unchanged...
    "kalfa/ledger": "kalfa-ledger",
    "kalfa/records": "kalfa-records",
    "kalfa/telemetry": "kalfa-telemetry",
    "fabrikalfa/app": "fabrikalfa-app",
  },
  // libraryRoots, acrossDeployables, configFiles, configImports: unchanged
}
```

Each `imports` list is copied exactly from its local file, same order. `oxfmt` decides line breaks.

Root `package.json`, the only two lines this change touches there:

```json
"lint-pr": "pnpm run --no-bail \"/^lint:(?!dead$)/\"",
"lint:boundaries": "code-graph . --boundaries --ci --boundary-rules boundary-rules.json",
```

`lint-pr` now matches `lint-queue` exactly. Both stay, because `check.yaml` calls both and this pull request changes no
workflow. Ticket 3663 folds them when it rewrites the workflow.

`pnpm-workspace.yaml`: catalog `"@demlik/code-graph": 0.17.0`; `patchedDependencies` key
`"@demlik/code-graph@0.17.0": patches/@demlik__code-graph@0.17.0.patch`; the comment above it gains one line for the
config-file exemption: `kamp-us/demlik#1045: configFiles and configImports, a package's config files may import what
its src/ may not (lint:boundaries).` (It names every other reason today but not this one.)

## One value traced through

A plant: `kalfa/telemetry/src/<some file>.ts` gains `import "@kalfa/records";`.

1. Today: `pnpm lint:boundaries` runs turbo, which runs `node src/boundaries/bin.ts` in `kalfa/quality`. `bin.ts`
   finds `kalfa/telemetry/boundary-rules.json` through `pnpm list`, `assemble` adds `kalfa/telemetry` as type
   `kalfa-telemetry` with `imports: ["kalfa-ledger"]`, and code-graph reads the temp file.
2. After: `pnpm lint:boundaries` runs code-graph at the root, which reads `boundary-rules.json` directly. The same row
   is there because the builder moved it.
3. code-graph resolves `@kalfa/records` to the workspace package at `kalfa/records`, type `kalfa-records`.
   `kalfa-telemetry` lists only `kalfa-ledger`, so it reports B12 `library-imports-up` from `kalfa/telemetry` to
   `kalfa/records`.
4. `--ci` checks `boundary-ledger.json`; the crossing is not there, so code-graph exits non-zero. `pnpm lint`,
   `lint-pr` and `lint-queue` all fail on it, since all three match `lint:boundaries`.

## Laws

This change deletes custom code and adds none. The laws are the real tool on the real repo, which is what the spec's
Testing Decisions ask for ("no new test code", planted breaks shown in the pull request, not committed). No generated
inputs: the input classes of B11, B12 and B19 belong to code-graph's own suite, and our side has no code left to feed
them. Each plant is made by hand in the working tree, run, shown, and reverted.

| #   | Law                                                                                                                    | Kind | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | `pnpm lint:boundaries` on the head exits 0, and its script is a direct code-graph run that names `boundary-rules.json` | lint | (a) `kalfa/telemetry/src/*.ts` imports `@kalfa/records`: B12, exit non-zero. (b) delete the `"kalfa/records"` row from `libraries`: B11. Both rows came from folded files, so a fold that lost a row or an import shows here. (c) drop `--boundary-rules boundary-rules.json` from the script: exit 0 on plant (a), which is why the flag is load-bearing                                                      |
| L2  | The config-file exemption still holds on 0.17.0                                                                        | lint | (d) a `kalfa/git/src/*.ts` file imports `@kalfa/quality/vitest`: B12 (`src/` may not, config files may). (e) once, remove the code-graph entry from `patchedDependencies` and `pnpm install`: about 39 B12 findings on `vitest.config.ts` and its siblings (the research's count; recount)                                                                                                                     |
| L3  | `lint-pr` runs `lint:layers` and `lint:boundaries`                                                                     | lint | (a) again, through `pnpm run lint-pr`: red. (f) a layer break, such as an upward import inside `fabrika/packages/libfabrika`, through `pnpm run lint-pr`: `[upward]`, red. Today both pass `lint-pr` green                                                                                                                                                                                                     |
| L4  | B19 and the ledger still gate                                                                                          | lint | (g) a new relative import from one workspace into another, such as `kalfa/git/src/*.ts` importing `../../config/src/index.ts`: B19, red, since the ledger does not name it                                                                                                                                                                                                                                     |
| L5  | The carried patch's layers and dead parts still hold on 0.17.0                                                         | test | Existing laws, run as they are: `scripts/code-graph-tsgo-exit.test.ts`, `scripts/code-graph-tsgo-exit.integration.test.ts`, `fabrika/apps/fabrika/src/exam/unreachable.integration.test.ts`. Their plant is a dropped hunk of the patch (for example the `tsgo-exit.js` files): red. The two integration files send real signals or run the real tool on planted trees: cloud box or CI only, never the laptop |
| L6  | `pnpm lint:layers` stays green on 0.17.0                                                                               | lint | (f) above                                                                                                                                                                                                                                                                                                                                                                                                      |

Dropped on purpose, by the ticket: the duplicate JSON key guard. Shown, not fixed: a `"kalfa/records"` key written
twice in `libraries` passes silently, last one wins (research section 3). It comes back only through the bar in
https://github.com/kamp-us/tea-fabrika/issues/3450, after a real miss.

## The proof for the pull request: same findings as the wrapper, under 7 s

The builder runs these and pastes the output. `$S` is a scratch folder outside the repo. Name scratch files `t3661-*`.

```sh
# 0. Two trees: main as it is (the wrapper, 0.15.0) and the branch head.
git worktree add "$S/t3661-main" 22bb625
(cd "$S/t3661-main" && pnpm install --frozen-lockfile)
pnpm install --frozen-lockfile                      # in the branch worktree

# 1. Same input: the wrapper's merged rules equal the folded root file.
cd "$S/t3661-main"
node --input-type=module -e '
  import { readFileSync, writeFileSync } from "node:fs";
  import { assemble } from "./kalfa/quality/src/boundaries/Input.ts";
  const read = (path) => readFileSync(path, "utf8");
  const locals = ["fabrikalfa/app", "kalfa/ledger", "kalfa/records", "kalfa/telemetry"]
    .map((dir) => ({ dir, path: `${dir}/boundary-rules.json`, text: read(`${dir}/boundary-rules.json`) }));
  writeFileSync(process.argv[1], JSON.stringify(assemble({ path: "boundary-rules.json", text: read("boundary-rules.json") }, locals)));
' "$S/t3661-assembled.json"
diff <(jq -S . "$S/t3661-assembled.json") <(jq -S . <branch>/boundary-rules.json) && echo "same rules"

# 2. Same findings, as data: main's tool on the wrapper's file, the head's tool on the root file.
(cd "$S/t3661-main" && pnpm exec code-graph . --boundaries --json --boundary-rules "$S/t3661-assembled.json") > "$S/t3661-main.json"
(cd <branch> && pnpm exec code-graph . --boundaries --json --boundary-rules boundary-rules.json) > "$S/t3661-head.json"
diff <(jq -S . "$S/t3661-main.json") <(jq -S . "$S/t3661-head.json") && echo "same findings"

# 3. Same result through each tree's own script, exit code included.
(cd "$S/t3661-main" && pnpm lint:boundaries; echo "exit=$?") > "$S/t3661-main.txt" 2>&1
(cd <branch> && pnpm lint:boundaries; echo "exit=$?") > "$S/t3661-head.txt" 2>&1
diff "$S/t3661-main.txt" "$S/t3661-head.txt"

# 4. Same catch on plant (a), in both trees, then revert it.
#    Add `import "@kalfa/records";` to one kalfa/telemetry/src file in each tree, rerun step 3, show both red
#    with the same B12 line, then `git checkout -- kalfa/telemetry` in each.

# 5. Time, warm, three runs each, same box. Paste `nproc` and the OS with it.
for i in 1 2 3; do (cd "$S/t3661-main" && /usr/bin/time -p pnpm lint:boundaries >/dev/null); done
for i in 1 2 3; do (cd <branch> && /usr/bin/time -p pnpm lint:boundaries >/dev/null); done
```

Expected: steps 1 and 2 print "same rules" and "same findings"; step 3 differs at most in turbo's own lines from the
main tree (turbo prints a task header there; the direct run does not). If the JSON in step 2 holds a field that names
a version or a time, the builder strips it with `jq 'del(...)'` and says which. Step 5's head median is under 7 s.
The 7 s came from a 12-core Mac; on a smaller cloud box, report both trees' medians, and the head must still be the
faster one. If the head is over 7 s on the builder's box, say so plainly and give the ratio; the laptop run is then
the owner's to repeat, not a blocker.

Then the end checks:

```sh
pnpm format
pnpm lint                                     # includes lint:layers, lint:boundaries, and lint:dead through turbo
pnpm run lint-pr                              # now runs layers and boundaries
nice -n 15 pnpm exec turbo run test typecheck --affected
nice -n 15 pnpm exec turbo run test:integration --filter=@tea-fabrika/scripts --filter=@kampus/fabrika   # cloud box only
```

`pnpm lint` runs `lint:dead` (needs about 6 GB). On a box with less, run the rest and say `lint:dead` was not run; the
0.17.0 `--unreachable` code is byte-identical to 0.15.0's apart from the use-site fields, and main's scheduled run
checks it after merge.

## Files

| File                                                                                                                                                 | Change                                                                                                               | Product lines expected |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `package.json`                                                                                                                                       | `lint-pr` regex; `lint:boundaries` direct                                                                            | 2 changed              |
| `boundary-rules.json`                                                                                                                                | 4 types and 4 library rows folded in                                                                                 | about +30              |
| `fabrikalfa/app/boundary-rules.json`, `kalfa/ledger/boundary-rules.json`, `kalfa/records/boundary-rules.json`, `kalfa/telemetry/boundary-rules.json` | deleted                                                                                                              | -27                    |
| `kalfa/quality/src/boundaries/` (`bin.ts`, `Input.ts`, `bin.test.ts`, `bin.integration.test.ts`, `Input.test.ts`)                                    | deleted                                                                                                              | -773                   |
| `kalfa/quality/package.json`                                                                                                                         | drop the `lint:boundaries` script and the `yaml` dependency                                                          | -4                     |
| `kalfa/quality/turbo.json`                                                                                                                           | drop the `lint:boundaries` task                                                                                      | -1                     |
| `kalfa/quality/README.md`                                                                                                                            | delete "Boundary declarations" (lines 197 to 202): the rules are code-graph's own file now, documented by code-graph | -6                     |
| `pnpm-workspace.yaml`                                                                                                                                | catalog 0.17.0; patched key and path; one comment line for demlik#1045                                               | 3 changed, +1          |
| `patches/@demlik__code-graph@0.15.0.patch`                                                                                                           | `git mv` to `@demlik__code-graph@0.17.0.patch`; `chunk-HMGUJVD6` to `chunk-JD5BRTUG` (3 lines)                       | 3 changed              |
| `pnpm-lock.yaml`                                                                                                                                     | written by `pnpm install` (version, patch hash, `yaml` leaves `kalfa/quality`)                                       | generated              |
| `scripts/code-graph-session.d.ts`, `fabrika/apps/fabrika/src/exam/unreachable.integration.test.ts`                                                   | comments that name "0.15.0" say "0.17.0"; the code they describe is unchanged in 0.17.0                              | 7 comment lines        |
| `.kalfa/decisions/2563-each-package-owns-its-own-parts.md`                                                                                           | one exception line; the Consequences line drops `boundary-rules.json`                                                | +1, 1 changed          |
| `AGENTS.md`                                                                                                                                          | the "On a pull request" sentence                                                                                     | 2 changed              |

Not touched: `.github/workflows/check.yaml` (ticket 3663), `boundary-ledger.json` (stays as is), `layer-rules.json`,
`kalfa/quality/src/vitest/Base.ts` (its `**/boundary-rules.json` rerun trigger still matches the root file).

Patch file: `git mv` then the 3-line rename, then `pnpm install` to write the new patch hash. This keeps the diff a
rename with 3 changed lines, which a reviewer can read. `pnpm patch` / `pnpm patch-commit` would rewrite the whole file
with new index hashes for the same content. If `pnpm install` refuses the patch, fall back to `pnpm patch`.

The two decision lines, as a sketch:

- After "What a package owns": `- **One exception:** the root \`boundary-rules.json\` lists every package's boundary
  rules. code-graph reads one rules file and merges none, and a wrapper to merge several is custom code no tool needs
  (ticket https://github.com/kamp-us/tea-fabrika/issues/3661).`
- Consequences, first line: drop "and `boundary-rules.json`" and add "(`boundary-rules.json` stays one root file:
  ticket 3661)".

AGENTS.md, as a sketch: "On a pull request and in the merge queue, CI's lint runs every pass but `lint:dead`, which
reads the whole repo and runs after merge in main's scheduled run. So a green pull request does not prove `pnpm lint`:
run it yourself before you call a code change done." Lane 3660 may also edit AGENTS.md's Checks; keep the edit to
these lines.

## Size

About 0.5 agent hours of building and 0.5 of proof runs. Net about -780 lines. Four slices, each green on its own:

1. **code-graph 0.17.0.** Catalog, patched key, `git mv` plus the 3-line rename, comment line, `pnpm install`, the two
   version comments. Run `pnpm lint:layers`, `pnpm lint:boundaries` (still the wrapper), L5's unit test, and its
   integration tests on a cloud box.
2. **Fold and go direct.** Fold the four files, switch the root script, delete the wrapper folder, its script, its
   turbo task, its `yaml` dependency and its README section, `pnpm install`. Run the proof steps 0 to 5 and plants
   (a) to (d), (g).
3. **Every pull request.** The `lint-pr` regex and the AGENTS.md lines. Plant (a) and (f) through `pnpm run lint-pr`.
4. **The decision lines** in 2563. `pnpm lint-prose`.

Lane 3660 may edit root `package.json`'s lint lines. Our two lines are `lint-pr` and `lint:boundaries`; on a conflict,
keep both sides' lines and run `pnpm install`.

## Glossary

No new word. `kalfa/quality/GLOSSARY.md` names nothing of the wrapper (its "Edge" is the oxlint one). The words for
deleted pieces are ticket https://github.com/kamp-us/tea-fabrika/issues/3605's.

## Calls I made

- **Name the rules file in the script** (`--boundary-rules boundary-rules.json`), not the ticket's short form. code-graph
  has no default path for it (read in `resolveBoundaryRules`); without it, B11 and B12 run on empty rules and pass. 97%.
- **Fold four files, not three.** `fabrikalfa/app/boundary-rules.json` came after the research. The ticket's intent is
  "one rules file". 95%.
- **Edit 2563 in place, no new decision.** The records prompt says a changed choice gets a new decision first, but the
  ticket and the spec both say 2563 "gains a line", the same as 0099 (now 2523) for oxlint. The owner set this in the
  spec. 85%.
- **Delete the README section** rather than rewrite it: what it describes is gone, and the root file is code-graph's
  own config, which code-graph's docs explain. 80%.
- **Keep `lint-pr` and `lint-queue` as two names** with the same regex, since the workflow calls both and this pull
  request changes no workflow. 3663 folds them. 85%.
- **Update AGENTS.md's two lines** in this pull request: the sentence would be false the moment this lands. 90%.
- **Bump the two "0.15.0" comments**: their claims hold for 0.17.0, checked by diff. 85%.

## Findings

- `.github/workflows/check.yaml` lines 235 to 237: the comment says the pull request step skips `lint:layers` and
  `lint:boundaries`. After this lands, it does not. Left to ticket
  https://github.com/kamp-us/tea-fabrika/issues/3663, which rewrites the workflows. Also for 3663: `lint-pr` and
  `lint-queue` become the same script; one name can go.
- The spec (https://github.com/kamp-us/tea-fabrika/issues/3649, "Further Notes") says "`ratchet.ts` is already gone".
  On main `22bb625` it is not: `fabrika/apps/fabrika/src/exam/ratchet.ts` exists and `check.yaml` line 250 runs it.
  It does not read any boundaries file, so this ticket is not affected.
- The ticket and 3457 say "three per-package boundary rules files"; main has four (`fabrikalfa/app` too). The research
  counts 1 ledger entry; main has 2.
- Decision 3431 says "a boundaries rule fails an `@manti-ui` import outside `@kalfa/design`". No such rule exists in
  `boundary-rules.json` or `layer-rules.json` today, and `kalfa/design` does not exist yet. B12 judges only workspace
  packages, so an outside package like `@manti-ui/*` needs another key (code-graph's `worldLibraries` applies only to
  pure libraries). Whoever builds `@kalfa/design` should check what code-graph can say here.
- The tidy end state for 2563 is per-package tags in code-graph, the way Nx and Turborepo do it: each package says
  what it is, the root says who may import whom. That is an upstream feature request for kamp-us/demlik, not filed by
  me (no access from this session).

## What this plan cannot tell us

- I ran nothing in the repo: no install, so no lint run, no timing, no JSON shape of `--boundaries --json`. The
  proof's step 2 assumes the JSON holds no per-run field; the builder checks.
- I could not read kamp-us/demlik, so #1045's state is inferred from the 0.17.0 tarball only.
- The patch applies to 0.17.0 as text (`patch --dry-run`); that it behaves the same rests on the byte comparison
  above, not on a run.
- The how-others-do-it notes are from the tools' docs as I know them, not fetched here.

## Unresolved questions

None for the owner. For the lead: OK to edit 2563 in place, no new decision (ticket says so)?
