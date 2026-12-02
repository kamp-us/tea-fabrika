# 2221: Assemble package-owned boundary input

```text
pnpm lint:boundaries → pnpm workspace roots + root rules + each opted-in package's boundary-rules.json
                     → validate and add only library mappings and types
                     → code-graph . --boundaries --ci --boundary-rules <temporary JSON>
```

Follow up in [PR 3139](https://github.com/kamp-us/tea-fabrika/pull/3139) on preserved `f174d61e0`, under the
[owner's scope decision](https://github.com/kamp-us/tea-fabrika/pull/3139#issuecomment-7332820359). This unblocks
Telemetry's existing standalone store, not the separate #2501 work. Leave all 31 root mappings, all root type rows,
non-library policy, ledgers, Code Graph pin and patch, layer rules, workflow files, and Telemetry source alone.
Do not add an exception or give the upper PR any import permission. Do not repeat the native-hook investigation.

## Known way

[Elm decodes data at the edge](https://guide.elm-lang.org/effects/json); [OTP reads declarations from the owning
application's resource file](https://www.erlang.org/doc/apps/kernel/application.html). Here a package supplies data,
not a callback, and no Elm or OTP process is needed. [pnpm list](https://pnpm.io/cli/list) documents `--recursive`,
`--depth -1` and `--json` for listing workspace projects only. Verified this command on pinned pnpm 12.16.1: it emits
project paths and includes the root, which isn't a declaration owner. Use pnpm rather than reproducing workspace globs
or reading installed links or the lockfile as the package census. [0098](../decisions/0098-each-package-owns-its-own-parts.md)
puts each declaration in its package; [0100](../decisions/0100-skills-say-what-good-looks-like.md) keeps enforcement in the
existing tool. The current root script and rules, Quality package, and lint repo laws match `origin/main` (`8fa82554b`)
at the preserved pin. Code Graph is patched 0.15.0 in `pnpm-lock.yaml`. Its native gate already owns B11/B12/B19 and
its `--json` report exposes `passed`, `scopesChecked`, `unrecorded` and `pruned`; do not implement another graph check.

## Shape and invocation

Sketch of the strict local Effect Schema (installed Effect 4.1.3, `Schema.decodeUnknownSync` with
`onExcessProperty: "error"`):

```ts
const Declaration = Schema.Struct({
  type: Schema.NonEmptyString,
  imports: Schema.Array(Schema.NonEmptyString),
  pure: Schema.Boolean,
});
// kalfa/telemetry/boundary-rules.json
// { "type": "kalfa-telemetry", "imports": [], "pure": false }
```

1. `node kalfa/quality/src/boundaries/bin.ts` replaces only the value of `lint:boundaries`, following the root's
   `lint:records` direct Node entry. Use the root cwd for both subprocesses. Keep `pnpm lint`, `lint-pr` and their
   pass selection as is. Require pnpm's successful list to decode as project records with absolute paths and names,
   including this root once. Discover canonical, unique project dirs under the real repo root and join the fixed
   filename at each project root, never a path supplied by a declaration. Check
   that the manifest and declaration are owned regular files, not links; reject directory aliases or escapes. Check
   declaration owners against the existing `libraryRoots` using path segments, not string prefixes. No recursive file
   search. Ignore stray files off the workspace census; reject a declaration at an enumerated but ineligible owner,
   including the root. Missing local file means no contribution, not an implicit mapping. Other read errors fail.
2. Parse the root and local files as JSON, rejecting duplicate object keys before using decoded values. Reuse pinned
   `yaml` 2.9.1 `parseDocument` with `uniqueKeys` for duplicate-key diagnostics after the strict JSON syntax check;
   add `yaml: catalog:` to Quality's runtime dependencies and update only its lockfile importer. Use Quality's
   existing Effect peer and root runtime. Validate the root merge inputs (object, mapping/type records, roots and
   existing mapping references) without projecting or rewriting other policy; native Code Graph still validates its
   complete input. Require local type IDs to be lowercase hyphen-separated identifiers, with no object prototype
   keys. Refuse a local declaration for a root-mapped directory, a type ID already in the root or another declaration,
   duplicate workspace names or dirs, duplicate import IDs, and import IDs not in the combined type set. Check type
   references after collecting the declarations so discovery order does not matter. No local `path`, `libraries`,
   `allowImportNames`, or policy override keys, even if their values look valid. Write only after every input passes.
3. For Telemetry, pnpm supplies `kalfa/telemetry`; the local file adds that directory mapped to `kalfa-telemetry` and
   a fresh type `{ "imports": [], "pure": false }`. No existing type gets `kalfa-telemetry` added to its imports.
   A separate package without a file is absent from the assembled mappings, so the native gate still sees B11. The
   convention is a file, not a `fabrika.toml` setting, and there is no alternate allowlist.
4. Write the JSON to a unique temp directory; always remove it. Explain refusal with the input file and the broken
   field or identity. Do not launch Code Graph on assembly failure or fall back to the root file. Give Code Graph
   the existing argv, replacing only the rules filename, with inherited output/env and unchanged numeric exit
   status. A spawn failure or abnormal termination must not pass. Keep filesystem and process calls at the CLI edge;
   the merge takes data only. No root workspace link, extra entry export, new executable dependency, or install at
   lint time. Verify the entry from a frozen offline install, not by relying on a hoisted dependency in this checkout.

## Laws

| Law | Kind and green evidence | Plant that turns it red |
| --- | --- | --- |
| Add only what is declared | Test: (a) equals the hand-assembled root input plus exactly the local rows; assert every old value, including all 31 mappings and all non-library keys, and unchanged output on no declarations. | Rebuild only recognized top-level fields, replace a root row, or auto-map a missing file (a). |
| Fail closed on bad input | Test: (b), (c) and (d) turn red before the native call, with the failing path or identity. Use a process stand-in to verify nothing was launched and no scratch file remains. | Strip unknown fields, parse with last-key-wins, skip a bad file, trust a supplied path or prefix, follow a link, keep the last collision, or skip a bad import reference (b–d). |
| Preserve the command contract | Test with a process stand-in: (e) gets the root cwd, exact flags, one temp file, stdout/stderr and native status; file is removed on pass and failure. Keep the existing LS1–LS4 in `.github/ci/lint.repo.test.ts` green; no change to their selection contract. | Convert native 1 to 0, drop `--ci`, move cwd, or add a different `lint:` pass (e). |
| Only Code Graph decides imports | Native parity on (f): unchanged pass and identical denied diagnostic identities, and an independent undeclared control. Use named pinned fixtures, not generated graphs, to know which native path each import exercises. | Auto-declare the control, admit the named crossing, disable B19, or redirect a denied import and leave the count unchanged (f). |

## Generators

Use table-driven vectors for the closed malformed shapes; vary valid names, workspace order and directory names in
(a), (c) and (d) with Quality's existing test depth. Each vector keeps earlier checks valid except the one it targets.

- (a) Unchanged root only, then root plus valid declarations in both discovery orders; keep a manifest with no local file.
- (b) Malformed JSON, unreadable file, duplicate text keys in root or declaration, missing field, array/null instead of
  object, wrong field types, empty or unsafe IDs, and extra fields such as `path` and `allowImportNames`.
- (c) Valid-shaped file on a non-workspace path (ignored), root or ineligible workspace (refused), including a sibling
  with a shared prefix; symlinked file or directory, hard-linked manifest or declaration, path escaping the repo,
  and malformed or failed pnpm output.
- (d) Distinct valid declarations that collide by root directory, root type or local type; separately duplicate a
  workspace name or dir, repeat a valid import, and name an unknown import. Include valid local forward references.
- (e) Process stand-in records args and assembled JSON, returns 0/1/2 or fails to start. Check stderr and cleanup.
- (f) Use the same offline scratch checkout and pinned native CLI for the pass case and each independent plant:
  a manifest-only `kalfa` workspace without a declaration (B11), a bare `@kalfa/diagnostics` import from Telemetry
  (B12), and a resolvable relative import from `packages/fabrika` to `packages/fabrika-design` (B19, an otherwise
  allowed type edge). Keep all other inputs fixed.

## Native evidence and finish

In the build, run the real `pnpm lint:boundaries` on the **exact candidate** and on (f)'s fixtures in disposable
checkout copies, with fixtures visible to native repo discovery. In each copy, run direct
`code-graph . --boundaries --ci --boundary-rules <reference>` against identical files and initial ledger state.
Build the reference independently from the untouched root file plus only the two expected Telemetry rows, never
from the assembler. Compare exit codes and all diagnostic lines by identity, not just count or order. For a
machine-readable cross-check, capture the candidate rules via (e)'s stand-in and run native `--json` with those rules
and the independent reference in identical fixture copies. Compare sorted full `unrecorded` entries (`scope`, `kind`, `from`, `to`, `specifier` and any other emitted fields), `pruned` and `scopesChecked`.
Require exactly zero findings on pass and the expected identity in each denied case, with no extras. Remove only
Telemetry's declaration in a separate run to show the original B11 returns. A stand-in cannot prove native package
resolution or its ledger identity rules. Keep real-process parity in `*.integration.test.ts` using Quality's existing
`test:integration` lane. The integration test links only the source checkout's installed root and Quality dependencies
into the disposable clone. It does not install or change Vitest's isolated home. Check fresh frozen offline installation
separately from this parity lane. The product code at `7c833b23e5daa525130a43646ba566db933ff3bd` passed all five
cases after a fresh frozen offline install. Run the parity lane with network and `launchctl` denied, without selecting
any tests that start Electron or send real signals. No CI edits.

Use `PATH="$HOME/.volta/tools/image/node/26.13.0/bin:$PATH"` with pnpm 12.16.1. Run Quality tests and typecheck,
Telemetry tests/lint/typecheck, `pnpm check` (includes LS1–LS4), and full `pnpm lint` on the exact candidate. Verify
`git diff --check` and that both ledgers, `boundary-rules.json` and CI workflows are unchanged. Record all commands,
status and parity identities for independent review. One writer. Do not push, publish or queue from this task.

## Files and size

| Path | Work | Product lines expected |
| --- | --- | ---: |
| `kalfa/quality/src/boundaries/{Input,bin}.ts` | Strict assembly and CLI edge | 100–170 |
| `kalfa/quality/src/boundaries/{Input.test,bin.test,bin.integration.test}.ts` | Input, command and parity laws | 0 (140–220 test lines) |
| `kalfa/quality/{package.json,README.md}`, `pnpm-lock.yaml` | Own the parser dependency and document the convention | 2–5 |
| `kalfa/telemetry/boundary-rules.json`, `package.json` (repo root) | One local declaration, one script value | 6 |

## Size

1. One whole slice, about 10 files and 108–181 product lines, 3–5 agent hours. Plant the laws first; land the input,
   CLI wiring and declaration together only after real parity and full lint. Confidence 90%: this reuses the workspace
   census and existing adjudicator, but exact native parity and the clean install are build evidence, not yet measured.

No new glossary term or owner question. This does not establish a migration or permission for any other package.

## Findings

No new out-of-scope finding. The [recorded B11 hold](https://github.com/kamp-us/tea-fabrika/pull/3139#issuecomment-7331993728)
at the preserved pin is the baseline, not proof that the candidate passes.
