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

The [combined review hold](https://github.com/kamp-us/tea-fabrika/pull/3143#issuecomment-7333580348) narrows the
remaining work to the native integration law on lower `3e0d19649ddd595306ba87ece506887e46f21be1`. The comparison
is the exact local stack `b3f1fd4aaa606b0ddd5ca4983daca624ca76ba6c`. The current test clones the stack, where
Telemetry imports Ledger, but supplies the direct native oracle with the lower's empty `imports` row. The real
assembled gate passes and the direct comparison fails. Fix the lower test's inputs, not either checkout's policy.
The assembly design below records the existing lower slice; only the review fix in “Native evidence and finish”
is left to build here.

## Known way

[Elm decodes data at the edge](https://guide.elm-lang.org/effects/json); [OTP reads declarations from the owning
application's resource file](https://www.erlang.org/doc/apps/kernel/application.html). Here a package supplies data,
not a callback, and no Elm or OTP process is needed. [pnpm list](https://pnpm.io/cli/list) documents `--recursive`,
`--depth -1` and `--json` for listing workspace projects only. Verified this command on pinned pnpm 12.16.1: it emits
project paths and includes the root, which isn't a declaration owner. Use pnpm rather than reproducing workspace globs
or reading installed links or the lockfile as the package census. [2563](../decisions/2563-each-package-owns-its-own-parts.md)
puts each declaration in its package; [2602](../decisions/2602-skills-say-what-good-looks-like.md) keeps enforcement in the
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

| Law                             | Kind and green evidence                                                                                                                                                                                                                                          | Plant that turns it red                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add only what is declared       | Test: (a) equals the hand-assembled root input plus exactly the local rows; assert every old value, including all 31 mappings and all non-library keys, and unchanged output on no declarations.                                                                 | Rebuild only recognized top-level fields, replace a root row, or auto-map a missing file (a).                                                                                       |
| Fail closed on bad input        | Test: (b), (c) and (d) turn red before the native call, with the failing path or identity. Use a process stand-in to verify nothing was launched and no scratch file remains.                                                                                    | Strip unknown fields, parse with last-key-wins, skip a bad file, trust a supplied path or prefix, follow a link, keep the last collision, or skip a bad import reference (b–d).     |
| Preserve the command contract   | Test with a process stand-in: (e) gets the root cwd, exact flags, one temp file, stdout/stderr and native status; file is removed on pass and failure. Keep the existing LS1–LS4 in `.github/ci/lint.repo.test.ts` green; no change to their selection contract. | Convert native 1 to 0, drop `--ci`, move cwd, or add a different `lint:` pass (e).                                                                                                  |
| Only Code Graph decides imports | Native parity on (f): a named allowed bare import passes; B11, B12 and B19 retain their exact diagnostic identities. Use an authored graph, not generated or checkout-dependent graphs, to know which native path each import exercises.                         | Drop the allowed import from the assembled row, auto-declare the control, admit the denied bare import, disable B19, or redirect a denied import and leave the count unchanged (f). |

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
- (f) Use the controlled graph and per-case inputs below. Keep cases separate so each expected finding names one
  rule, not a consequence of another plant.

## Native evidence and finish

Replace only the checkout-dependent fixture in `kalfa/quality/src/boundaries/bin.integration.test.ts`. Author a
standalone minimal pnpm workspace in the existing run folder: a private root manifest and `pnpm-workspace.yaml`,
the real `lint:boundaries` entry, and only the manifests, source and rules listed by the fixture. Use the installed
Node 26.13.0, pnpm 12.16.1 and patched Code Graph 0.15.0. Reuse installed tools and run the real `bin.ts` from the
candidate, with the fixture as cwd. Give the native scan a local Git index containing the fixture inputs, including
case files, not the reference, captures or tool links. Use fresh case directories or restore the same initial ledger
before each native invocation. Do not install, touch the pnpm store, or change Vitest's isolated home.

Author fixture root mappings for `kalfa/ledger`, `kalfa/diagnostics`, `packages/fabrika`, and
`packages/fabrika-design`. Keep the `library` → `design` type edge and the native relative-crossing check. Give the
bare import targets real manifests with the matching names and minimal exported source. In the fixture only, write
`kalfa/telemetry/boundary-rules.json` as `{ "type": "kalfa-telemetry", "imports": ["kalfa-ledger"], "pure": false }`.
Use these named cases, preserving the existing negative diagnostic identities:

| Case                     | Fixture source or change                                                                                    | Expected native result                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Allowed                  | `kalfa/telemetry/src/boundary-proof.ts` imports `@kalfa/ledger` by bare name                                | 0, no findings                                                               |
| Undeclared               | Add only the manifest at `kalfa/boundary-proof-undeclared/package.json`                                     | 1, existing B11 for `kalfa/boundary-proof-undeclared`                        |
| Denied bare import       | `kalfa/telemetry/src/boundary-proof.ts` imports `@kalfa/diagnostics`                                        | 1, existing B12 from Telemetry to Diagnostics                                |
| Denied relative crossing | `packages/fabrika/src/boundary-proof.ts` imports `../../fabrika-design/src/index.ts`, which exports `Theme` | 1, existing B19 from Fabrika to Fabrika Design despite the allowed type edge |
| No Telemetry declaration | Omit only the fixture declaration from the import-free base graph                                           | 1, existing B11 for `kalfa/telemetry`                                        |

Write the complete expected merged input independently from the authored fixture: its exact root policy plus the
literal mapping `"kalfa/telemetry": "kalfa-telemetry"` and type row
`"kalfa-telemetry": { "imports": ["kalfa-ledger"], "pure": false }`; for the no-declaration case expect exactly the
fixture root policy. Do not read either checkout's root rules, Telemetry declaration, ledger or source graph to
construct the fixture or oracle. Do not branch on the ref or use the assembler or its output for the reference.

For each case, compare the real `pnpm lint:boundaries` with direct
`code-graph . --boundaries --ci --boundary-rules <reference>` over the same files and initial ledger state. Check
numeric status against the table and compare sorted full text diagnostic lines, with no extras. Keep the capture
seam in `runBoundaries`: let the real pnpm census run, intercept only the native launch, parse the captured input and
assert full equality with the explicit expected input **before** using it in a native comparison. Run direct native
`--json` on both the capture and the independent reference. Assert numeric status, `passed`, `scopesChecked`, sorted
full `unrecorded` entries (including `scope`, `kind`, `from`, `to`, `specifier`), and `pruned`; require the named
identities and no extras, with no findings or pruning on pass. To show the bare edge is resolved, change only that
fixture's allowlist to `[]` in a disposable plant; the same import must yield B12 with the Ledger identity. A stand-in
cannot prove the native gate or ledger behavior, so keep this in Quality's existing integration lane and select only
`kalfa/quality/src/boundaries/bin.integration.test.ts`.

1. **Red:** replay the unmodified integration law at `b3f1fd4aaa606b0ddd5ca4983daca624ca76ba6c`. Record the real
   assembled pass and the direct reference failure from the missing Ledger permission, not an install or tool failure.
2. **Green on both:** run the same amended test on the lower candidate based on
   `3e0d19649ddd595306ba87ece506887e46f21be1` and with only that test diff overlaid on the exact comparison pin in
   a disposable checkout. Record base SHAs, test diff, statuses, assembled input and native identities. Keep the
   existing `Input.test.ts` proof of all 31 root mappings unchanged and run it explicitly on the lower.
3. Run Quality typecheck and full `pnpm lint` on the exact lower candidate, including the real repository boundary
   gate. Verify `git diff --check` and that only the integration test changes in the build: production code, scripts,
   dependency pins, declarations, root policy, ledgers and workflows are unchanged. Keep the upper ref untouched;
   do not push, publish or queue. No signals, `launchctl`, or Electron.

## Files and size

| Path                                                   | Work                                                           |              Product lines expected |
| ------------------------------------------------------ | -------------------------------------------------------------- | ----------------------------------: |
| `kalfa/quality/src/boundaries/bin.integration.test.ts` | Authored fixture, independent expected input and native parity | 0 (about 70–120 changed test lines) |
| `kalfa/quality/src/boundaries/Input.test.ts`           | Run the existing pinned 31-mapping proof unchanged             |                                   0 |

## Size

1. One test-only slice, one changed test file, about 70–120 changed test lines and 1–2 agent hours. Confidence 90%:
   an authored graph isolates the law from both checkouts' policy, but the pinned native replays must prove resolution
   and exact parity. This is test data, not a new policy setting.

No new glossary term or owner question. This does not establish a migration or permission for any other package.

## Findings

The [recorded B11 hold](https://github.com/kamp-us/tea-fabrika/pull/3139#issuecomment-7331993728) at the preserved
pin is the original baseline. No new out-of-scope finding.

- **Red:** At exact `b3f1fd4aaa606b0ddd5ca4983daca624ca76ba6c`, the unmodified law returned Vitest status 1
  (four failed, one passed). In the pass case the assembled `pnpm lint:boundaries` returned 0, then the direct
  reference returned 1. Its empty Telemetry import row added two B12 findings for `@kalfa/ledger`, from
  `kalfa/telemetry/src/Ledger.ts` and `kalfa/telemetry/src/Ledger.test.ts`, visible in the negative-case text diffs.
- **Green:** The same integration test blob `09905e50966c16e5a2bfe14ad27c4caf8a4ea87e` passed all five cases on
  lower `3e0d19649ddd595306ba87ece506887e46f21be1` and as the only overlaid file on the exact comparison pin above.
  The captured input equaled all four authored root mappings and their policy plus the literal Telemetry row in
  each declared case, and exactly the root fixture in the no-declaration case. In table order, all native checks
  returned `0, 1, 1, 1, 1`; scopes checked were `7, 7, 7, 7, 6`. Each negative had only the named B11, B12 or B19
  identity and no pruning; the allowed case had no findings or pruning.
- **Plants:** Removing only Ledger from the fixture's allowlist produced B12 from
  `kalfa/telemetry/src/boundary-proof.ts` to `kalfa/ledger` for `@kalfa/ledger`. Auto-declaring the control, allowing
  Diagnostics, and disabling the B19 check each made its denied case pass when it should fail. Redirecting the
  denied bare import to `@kampus/fabrika` kept one B12 but failed on the changed specifier and target. No plant
  was retained.

The explicit Quality runs used Node 26.13.0 and pnpm 12.16.1 under a sandbox that denied network access and
`launchctl`. The unchanged `Input.test.ts` passed both tests at full depth, including the 31-mapping check.
