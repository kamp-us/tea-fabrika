---
summary: What code-graph can hold of lint:boundaries' rules. Every import rule already runs in code-graph, and the 212-line wrapper only assembles the rules file. Of 8 pieces, 4 map straight across, 2 roughly (a patched key, and rules that live with their package), 1 not at all, 1 unused. Timings, and whether the code-graph patch is still needed, are measured
---

# What code-graph can hold of lint:boundaries' rules

Question (map https://github.com/kamp-us/tea-fabrika/issues/3442, ticket https://github.com/kamp-us/tea-fabrika/issues/3447):
`lint:boundaries` is our own script, `lint:layers` and `lint:dead` already run on code-graph. What can code-graph express
of the boundary rules today: which map straight across, which only roughly, which not at all? How long does each
code-graph pass take here? Is anything in `patches/@demlik__code-graph@0.15.0.patch` still needed?

Read on 2026-12-06. Sources: this repo at `96697b61c`; code-graph's own docs and source at
https://github.com/kamp-us/demlik/tree/c9b406a03c17472c0531e1f757deccc3e5246fd1/packages/code-graph (version 0.17.0, the
latest on npm; this repo pins 0.15.0); the 0.15.0 and 0.17.0 npm tarballs; GitHub's Actions API for this repo.

How to read this file: **Observed** is something I ran or read from an API. **Inferred** is my reading. **Not run**
means I reasoned and did not execute it.

## The short answer

1. **The premise is half wrong, and the good half.** `lint:boundaries` does not decide any import rule itself.
   `kalfa/quality/src/boundaries/bin.ts` collects the rules files, assembles one, and runs
   `code-graph . --boundaries --ci --boundary-rules <file>`. Its own test is named "only Code Graph decides imports"
   (`kalfa/quality/src/boundaries/bin.integration.test.ts`). The custom code is 133 lines (`bin.ts`) plus 79 lines
   (`Input.ts`), with 436 lines of tests.
2. **Every rule the repo uses is a code-graph rule.** Library import limits (B12), undeclared packages (B11) and relative
   imports across a workspace (B19) map straight across. Nothing needs a new rule.
3. **Two pieces do not map cleanly.** (a) The config-file exemption (`configFiles`, `configImports`) exists only in our
   patch. (b) Rules that sit beside their package (3 of 33 libraries so far, decision 0098) cannot be expressed:
   code-graph reads one rules file and has no merge, no `extends`, no glob of files.
4. **The patch is still needed, for all three passes.** Every demlik issue it answers is still open. Dropping the
   `configFiles` part alone brings 39 B12 findings back, all on `vitest.config.ts` and its siblings. It also applies to
   0.17.0 with one file name changed.
5. **Speed is not a reason to skip them on pull requests.** On this Mac, `lint:layers` takes 5 to 6 s and
   `lint:boundaries` 7 s. In CI, the two together add about 8 to 12 s. `lint:dead` takes 2 to 3 minutes uncached and 1 s
   replayed from cache.
6. **A lean, for the grilling ticket.** Fold the 3 local files into the root file (3 lines), delete the wrapper, and run
   `code-graph` directly. Same findings, about 1 s faster, 212 lines and their tests gone. It costs decision 0098's "no
   central list" for this one file, which is the owner's call. Details in section 5.

## 1. What `lint:boundaries` is made of

Observed, from `package.json`, `boundary-rules.json`, the three `kalfa/*/boundary-rules.json` files and
`kalfa/quality/src/boundaries/`:

- The root `boundary-rules.json` holds 24 library types and 30 libraries (27 and 33 once the 3 local ones join), `libraryRoots`
  (`next`, `kalfa`), `acrossDeployables: ["relative-import-crosses-workspace"]`, `configFiles` (4 names) and
  `configImports: ["kalfa-quality"]`.
- Three packages (`kalfa/ledger`, `kalfa/records`, `kalfa/telemetry`) carry their own one-line `boundary-rules.json`:
  `{ type, imports, pure }`. `bin.ts` finds them with `pnpm list --recursive`, `Input.ts` checks them and merges them
  into the root file's `libraries` and `libraryTypes`, and the merged file goes to a temp folder.
- Every type has `pure: false`, so the impure-global rule (B7) never fires here.
- `boundary-ledger.json` holds 1 accepted crossing (a B19 in a `kalfa/identity` test).
- No `features`, `testFiles`, `worldLibraries`, `allowImportNames` or `importedFrom` key is set, so none of the
  hexagonal-feature rules run.

## 2. Rule by rule

Maps across means code-graph does it today with the same rule, no glue beyond the rules file.

| # | Piece | Verdict | Evidence |
|---|---|---|---|
| 1 | A library may import only the types its type lists (`libraryTypes[].imports`, `libraries`) | **Maps across** | B12 `library-imports-up`. Documented in `boundaries.md`. 27 types and 33 libraries run through it today. The 39 findings in row 6 are this rule firing. |
| 2 | Every package under `next/` and `kalfa/` must be declared (`libraryRoots`) | **Maps across** | B11 `library-undeclared`. Observed: dropping `kalfa/ledger` from the merged file puts it in `undeclared` and reports a B11 on it. |
| 3 | A relative import may not cross into another workspace (`acrossDeployables`) | **Maps across** | B19 `relative-import-crosses-workspace`. 1 ledger entry today. |
| 4 | Accepted crossings in `boundary-ledger.json`, `--ci` fails on a new one and prunes a gone one | **Maps across** | The `--ci` gate and the ledger belong to code-graph (`cli.md`). |
| 5 | Purity (`pure: true`, B7) and the other library rules (B14 `importedFrom`, `worldLibraries`, `allowImportNames`, B21) | **Unused, would map across** | Documented and tested in code-graph. Nothing in our files turns them on. A gain, not a loss. |
| 6 | Config files at a package root may import `@kalfa/quality`, `src/` may not (`configFiles`, `configImports`) | **Roughly** | Not in 0.15.0 or 0.17.0. Our patch adds both keys (kamp-us/demlik#1045, open) and a rule that a config file is imported by no other file of its library. Without the keys, 39 B12 findings (observed). |
| 7 | Rules live beside their package, and a package's declaration joins the central file (decision 0098; 3 of 33 libraries today) | **Roughly** | `--boundary-rules` takes one file. There is no merge, no `extends`, no glob in the CLI docs or in `src/config.ts`. Our wrapper does the merge. Once the 3 files are folded into the root file, code-graph expresses all of it. |
| 8 | The wrapper's own checks (duplicate directory or type across files, a local file outside `libraryRoots`, a local file with extra keys, one declaration file per package that is a plain file, hard-link and symlink refusal, a duplicate JSON key) | **Mostly not needed, one gap** | See section 3. |

Counting the 8 pieces: 4 map across (1 to 4), 1 is unused (5), 2 are rough (6, 7), 1 is mostly not needed with a
small gap (8). Not at all: one sub-part of row 8, a duplicate JSON key.

## 3. What code-graph already refuses on its own, and what it does not

The wrapper's checks matter only if code-graph would miss the same mistake. I built variants of the merged rules file
and ran `code-graph . --boundaries --json` on each. Observed:

| Mistake in the rules file | code-graph (0.15.0, patched) |
|---|---|
| A library whose type names no declared type | exits 2, one line naming the library and the declared types |
| A type whose `imports` names no declared type | exits 2, one line naming both |
| An unknown top-level key | exits 2, "Unrecognized key" |
| An unknown key inside a library type | exits 2, "Unrecognized key" |
| A library directory that holds no workspace package, or a `libraryRoots` entry that is no directory | refused in source (`readLibraries`, `src/boundaries/libraries/libraries.ts`); not run |
| A package removed from `libraries` | B11 reports it (needs `--ci` to fail the run) |
| A duplicate key in the JSON text (`"kalfa/ledger"` twice) | **silent**: exit 0, the last one wins |
| The same name twice in one `imports` list | silent, harmless |

The wrapper's duplicate-key guard (a second parse as YAML with `uniqueKeys`) has no counterpart in code-graph. Inferred:
with one file the risk stays, but it is a hand-edit typo in a 150-line file. I did not check whether the formatter or
oxlint catches it. Everything else the wrapper checks is about the several-files shape, so it goes away with the several files.

## 4. Time

Local: a 12-core Mac with 96 GB, `nice -n 15`, one pass at a time, in a fresh worktree after `pnpm install`. Each pass
run twice, warm.

| Pass | Local, observed | CI, observed |
|---|---|---|
| `pnpm lint:layers` | 5 s and 6 s | not shown apart |
| `pnpm lint:boundaries` | 7 s and 7 s (35 scopes). The same run called directly: 5.9 s. The wrapper's `pnpm list` costs about 1 s | not shown apart |
| `pnpm lint-queue` (everything but `lint:dead`) in CI | not run | 11 to 17 s (13 runs on main, 2026-12-06) |
| `pnpm lint-pr` (also without layers and boundaries) in CI | not run | 3 to 5 s (6 pull request runs) |
| `lint:dead` | not run (it needs 6 GB) | 119, 138, 154, 177 and 178 s uncached (5 runs of `scheduled.yaml`'s `dead-exports`), 0 to 1 s replayed from the turbo cache (6 runs) |

Inferred: the two whole-repo passes that CI skips on pull requests (`layers`, `boundaries`) cost about 8 to 12 s together
there (queue step minus pull request step). The comment in `.github/workflows/check.yaml` says they are skipped because
they are slow. They are not slow at this size. `lint:dead` is the slow one, and turbo's cache already makes it free on
a head with no code change.

## 5. The patch

`patches/@demlik__code-graph@0.15.0.patch` is 29 KB, with six reasons. Which pass each serves, from the hunks and from
which keys our rules files set:

| Reason in the patch | Pass | Still needed? |
|---|---|---|
| `configFiles` and `configImports`, plus the config-file hop rule (kamp-us/demlik#1045, open; the hop rule is tea-fabrika#3275, closed) | boundaries | **Yes.** Without the keys, 39 B12 findings on 39 `vitest.config.ts`, `vitest.integration.config.ts`, `vitest.setup.ts` and `oxlint.config.ts` files (observed). Absent from 0.17.0 (grep of the tarball). Related and open: kamp-us/demlik#1063. |
| `layer` rank, `roots`, `testFiles` on layer rules (kamp-us/demlik#913, #947, #948, all open) | layers | **Yes.** `layer-rules.json` sets `layer` on 53 of 80 rows, 17 `roots` and 2 `testFiles` globs. Absent from 0.17.0. Not run unpatched. |
| A workspace package's `exports` map picks the file (kamp-us/demlik#915, open) | layers | **Yes by the open issue.** Only the layers pass calls the patched resolver. Not run unpatched. |
| A dead tsgo server reports its real cause (tea-fabrika#2758 and #2780, both closed) | dead | Yes while the passes spawn tsgo. Absent from 0.17.0. `layers` and `boundaries` read syntax and never start tsgo (`layers.md`, `boundaries.md`). |
| `export type X` no longer marks an unrelated `const X` as exported (kamp-us/demlik#905, open), and a test-support file nothing names can be dead | dead | Yes by the open issue. Not run unpatched. |

Version: 0.17.0 is out (0.15.0 pinned here). Observed with `patch --dry-run`: the patch applies to 0.17.0 once one file
name in it is changed (`chunk-HMGUJVD6.js` became `chunk-JD5BRTUG.js`); the rest applies as is. 0.16.0 and 0.17.0 change
B17 and the use-site output, neither of which we use (changelog). I did not run it through `pnpm patch`.

## 6. Options for the rules that sit with their package

This is the one real choice in the ticket. It touches decision 0098, so it is the owner's.

| Option | What it costs | Fit with the map's rules |
|---|---|---|
| A. Keep the wrapper | 212 lines of code, 436 of tests, 1 s per run, one more thing to keep in step with code-graph's rules file | Keeps 0098 as written. Custom glue stays, with no tool holding the line. |
| B. Fold the 3 local files into the root file, delete the wrapper, call code-graph directly | 3 rows go into a 150-line central file, 0098's "never listed in a root file" bends for this file, a new decision is needed | "Moving files to match a tool's layout beats writing our own glue." |
| C. Ask code-graph (kamp-us/demlik) to read several rules files | One feature request upstream, about the same wrapper logic written there. The tool is our own, so it is open to us | Standard tool, but only after the work lands. Until then A stays. |

Recommendation: B, because it ends custom code and the pass keeps every catch (the integration test already compares
the wrapper's output to a direct run, and they match). It costs the 0098 line above. About 65% sure, because 0098 was
a deliberate owner call about this exact file shape and I have not seen what changed since it. If the owner wants 0098
kept as written, C is the next best, and A stays until C lands.

## 7. What this cannot tell us

- I did not run `lint:dead`, `lint:layers` or `lint:boundaries` on 0.17.0, or with an unpatched 0.15.0. The claims that
  the layers and dead parts of the patch are still needed rest on open upstream issues and on the keys our files set,
  not on a run. Only the boundaries part was tested by removing it.
- CI's lint step timings are for `pnpm run lint-queue` and `lint-pr` as a whole. The 8 to 12 s for `layers` plus
  `boundaries` is a difference of two ranges, not a measurement of the two passes.
- Local timings come from one machine, a few runs, with the OS file cache warm. A cold run, or a smaller CI runner, will
  differ. `lint:dead` timings are CI's only.
- The duplicate JSON key result was tried on the `libraries` key only.
- I did not test the 7 s wrapper run against a direct run on the same warm cache more than once; the 1 s difference is
  one sample.
- I read code-graph's source and docs for what it expresses, not its full test suite. A rule that works in a way the docs
  do not say would not show here.
- The `patch --dry-run` check says the text applies, not that code-graph 0.17.0 behaves the same with it.
