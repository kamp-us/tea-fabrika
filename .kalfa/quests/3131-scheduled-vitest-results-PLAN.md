# Plan: Keep scheduled Vitest results (#3131)

[Ticket #3131](https://github.com/kamp-us/tea-fabrika/issues/3131). Inherited CI tooling, not an app change. Local branch
`umut/3131-scheduled-vitest-results`, pinned base `9f5a8b136608f5ee59f72861448f1d9cc29bab94`. No PR.

```text
exact workspace .turbo/test-report.json paths + tracked test paths at HEAD
  -> project file, case ordinal, outcome and duration -> one visible vitest-results.json per leg
  -> existing results-* download -> scheduled.mjs reads that file -> existing failure and verdict logic
```

## Known way and base evidence

- [Elm separates data transformation from runtime work](https://guide.elm-lang.org/architecture/). Here the projection
  is a pure transformation and the checkout, staging folder and download tree are I/O. No tea state, Effect runtime
  service or OTP coordination is needed. The existing matrix still runs and the report still judges its results.
- [The pinned uploader's inputs](https://github.com/actions/upload-artifact/blob/cf430e030ddbb5b0abf93d22962f4752f3646cd9/action.yml)
  default to excluding hidden files and archiving the selected files. [Its search](https://github.com/actions/upload-artifact/blob/cf430e030ddbb5b0abf93d22962f4752f3646cd9/src/shared/search.ts)
  uses the file's parent as the archive root when one literal file matches. #3131 records a synthetic search-only
  probe of that pin: zero matches for the existing hidden glob by default, one with hidden matching enabled, and one
  when staged at a visible path. No upload or test job ran in that probe. Use a literal visible file, not opt-in to
  hidden files. [The pinned downloader](https://github.com/actions/download-artifact/blob/9000827ccba6bdab643e8b6fd33ac0654aef8333/src/download-artifact.ts)
  puts a single match directly at `RESULTS`, even when selected by `pattern`; multiple matches are in directories
  named after their artifacts. A one-leg fixture must test the flat tree, not just the multiple-leg layout.
- [`Base.ts`](../../kalfa/quality/src/vitest/Base.ts#L23-L27) writes `.turbo/test-report.json` per package. The
  installed Vitest `5.1.2` JSON reporter (`dist/chunks/cli-api.9v9AxcPO.js`, `JsonReporter`) agrees with the lockfile:
  `file.filepath` becomes `name`; file `startTime` and `endTime` bound the case times, not whole-file wall time;
  assertion `duration` is optional and in milliseconds. File statuses are passed or failed. Case statuses are
  passed, failed, skipped, todo or pending. `fullName` includes suite and case text at runtime. `failureMessages`,
  `message`, `meta`, snapshots and coverage are not safe payloads either.
- On a cold run, Vitest writes the same path [`check.yaml`](../../.github/workflows/check.yaml#L159-L169) and
  [`fast-times.ts`](../../.github/ci/fast-times.ts#L191-L202) expect; the check's direct root repo run writes its own
  `next.json`. On a test cache hit, [`turbo.json`](../../turbo.json#L10-L12) restores the same package report (integration
  and visual are uncached). The integration [receipt](../../.github/workflows/scheduled.yaml#L137-L156) copies its raw
  report to its own runner-temp `results.json`; [`receipt.ts`](../../.github/ci/receipt.ts#L66-L85) needs raw fields.
  Do not rename, replace, or sanitize any of these inputs in place. `fast-times.ts` and `receipt.ts` have parsers for
  their own contracts, not a safe scheduled projection. No new dependency or package is needed. This follows
  [0098](../decisions/0098-each-package-owns-its-own-parts.md),
  [0099](../decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md) and
  [0100](../decisions/0100-skills-say-what-good-looks-like.md).

## Calls and scope

1. **Allow only scheduled package report paths (97%).** Derive package roots from tracked regular blobs at the
   checked-out `HEAD`: a `package.json` and `vitest.config.ts` at the same directory, in the workspace locations
   already named by `pnpm-workspace.yaml` and `vitest.config.ts`: `kalfa/*`, `next/{apps,packages,programs}/*`,
   `fabrikalfa`, `scripts`, `.github/ci`, `.agents/skills/*/scripts`. The last family is intended even though no
   tracked config/manifest pair there exists at this base. The hidden roots are exact exceptions, not a search of
   hidden folders. The repo root config has no package output; frozen `apps/`, `packages/`, and `programs/` and
   arbitrary nested fixtures are not producer roots. Query Git's local tree once (read-only, NUL-delimited regular
   entries; no network), behind the staging program's thin typed filesystem/checkout boundary. From each root read
   exactly `<package>/.turbo/test-report.json`. No recursive file search. Require real directories and a regular file,
   checking components without following symlinks before opening. Reject linked directories, linked files and
   nonregular files. I/O, parse or validation failures in one report must not suppress valid neighbors.
2. **Only trusted test paths and ordinal case IDs (98%).** Accept a canonical repo-relative test path or a canonical
   absolute path under the actual checkout (including its verified canonical root if the runner spells it differently).
   Match exactly to a tracked regular `*.test.*` or `*.spec.*` source in that reporting package; allow only plain safe
   path segments with the two workspace-root hidden exceptions above. Reject traversal, controls, Markdown delimiters,
   URI/drive/backslash forms and prefix lookalikes before lookup. Do not strip a guessed host prefix, infer a suffix
   match or use a cached report's strings as path authority. A replay from another checkout path that cannot be
   verified stays unavailable; admissible replay durations are historical, not proof of timing in this leg. Never
   export a runtime title, even if it looks like plain test text: interpolation can put an arbitrary credential or
   host path there. Use the one-based position in `assertionResults`, before omissions, so a safe failure label is
   `path > case 3`. The ordinal is local to that file's reported order, not a stable name across edits or filters.
   This costs a diagnostic step for parameterized tests but keeps the source file and case position without trying
   to detect secrets by pattern. No raw strings, raw logs, environment files or credentials are published.
3. **Keep scheduling and verdicts, change only result collection (98%).** Stage after the archive step under
   `!cancelled()` so an ordinary failed test step can still yield evidence. Give the existing install step an ID
   and also require its outcome to be `success` for staging. That prevents the new entrypoint and its Effect import
   from running after a failed checkout or install, without changing the install itself or gating evidence on Turbo's
   outcome. Write one file atomically in a fresh visible directory under runner temp. Set its exact path via a step
   output only after success with admissible results. The staging step is best effort (`continue-on-error`); no output
   means skip the upload, as an empty old upload produced no artifact. Never log raw input, exception details or host
   paths from the staging code. Keep the
   upload pin, `results-${{ matrix.shard }}`, seven-day retention and `if-no-files-found: ignore`; no
   `include-hidden-files`. Keep the download step and install-free report job. Leave `check.yaml`, tests and checks
   selection, `gate`, triggers, deadlines, matrix and concurrency, fail-fast, archive receipt and upload unchanged.
   Nothing here recovers an unfinished reporter or diagnoses the separate 45-minute timeout.

The artifact layout, allowed fields and case ordinal are a protocol, not settings. No new environment tuning or
`fabrika.toml` key. No new glossary word. No unresolved design call for offline work.

## Shape and one example

```ts
// Sketch of the scheduled artifact, not Vitest's raw JSON.
type Results = {
  readonly files: readonly {
    readonly path: string; // tracked repository-relative path
    readonly status: "passed" | "failed";
    readonly durationMs: number | null;
    readonly cases: readonly {
      readonly ordinal: number;
      readonly status: "passed" | "failed" | "skipped" | "todo" | "pending";
      readonly durationMs: number | null;
    }[];
  }[];
};
```

Staging runs after the test job's existing install in Node `26.13.0`. Use its existing Effect `4.1.3` Schema for the
raw report, file and case fields the projector needs; decode by row so a bad sibling does not hide a valid one.
Copy only a recognized status; use `null` for missing or invalid durations, never fabricate zero. A retained file
whose report has finite times with a finite nonnegative difference gets that difference; a case gets a finite
nonnegative duration if present. Drop untrusted paths and unknown statuses. Build output objects explicitly, not
by spreading decoded input. With no admissible files, stage nothing.

A report under `kalfa/config/.turbo/test-report.json` names a tracked `kalfa/config/src/Example.test.ts` under the
synthetic checkout. Its first assertion ran for `1.5` ms, its second was skipped and its third failed at `3` ms;
the file's case span is `6` ms. Stage the relative path, file `failed` and `6`, and three ordinal rows with
`passed`, `skipped`, `failed` and `1.5`, `null`, `3`. Discard the third assertion's entire interpolated title and
error. The upload named `results-test` contains only `vitest-results.json`.

Make the existing `scheduled.mjs` `readReports` seam callable by tests; it stays on the direct CLI path and
returns the validated projection, including durations. Read only `RESULTS/vitest-results.json` or
`RESULTS/results-{test,integration,visual}/vitest-results.json` in the pinned layouts. An unset or empty `RESULTS`
means no evidence, not the current directory. Do not recurse, follow links, or read unrelated JSON, even if it
looks like a raw Vitest report. Validate at this no-install boundary with the module's existing Node/JSDoc guard
style: require the projection shape, canonical relative paths and recognized outcomes, positive safe integer
ordinals and nullable nonnegative finite durations; never trust extra text. At the CLI boundary, adapt only the
fields used by the existing `failures` function to its current internal shape before calling `main`, with `name`
from the guarded path and `fullName` synthesized as `case 3`. The existing failure lines, file-only fallback for
import/hook failures, deduplication, cap, missing-evidence behavior and verdict/issue logic stay in place. With
the example above and a fake main run, the issue lists `kalfa/config/src/Example.test.ts > case 3`.

## Generators

- (a) Place an otherwise valid synthetic report in each producer family, including the exact two hidden families.
  Pair it with valid reports under unsupported, frozen, nested, untracked and unrelated hidden roots, and with
  an adjacent `.env`, log, archive receipt and JSON decoy. Include the `test-report.json` leaf as a directory,
  a link to a valid file, and valid files behind both a linked package parent and a linked `.turbo`.
- (b) Use a tracked plain file under the current workspace in absolute and relative form. Hold the other fields
  valid and substitute an untracked test path, a non-test tracked path, a different package's tracked path, a
  foreign/cache root, sibling-prefix lookalike, traversal, a drive/URI/backslash path, or a control/backtick path.
- (c) Use good, missing, malformed and mixed reports. Vary all pinned statuses and missing, zero, fractional,
  negative, nonnumeric, overflowing and reversed times. Put synthetic host-path text, innocuous-looking arbitrary
  token text and a newline/backtick sentinel in runtime titles, nested metadata, messages, errors and extra keys.
  Mix failed cases, a failed file with no failed case, and an omitted case before a valid failure.
- (d) Place the staged bytes in both real download layouts. Add an unrelated valid-looking report, nested and
  hidden decoys, malformed projection, symlink file and symlink directory, and test empty or missing downloads.
  Make each rejection case valid on every other field or position so it reaches the intended guard.

## Laws

| Law | Kind and evidence | Plant that turns it red |
| --- | --- | --- |
| SR1: Only allowlisted producer files are opened. | Test, generated (a). In-memory filesystem and tracked-tree stand-in behind the production stage seam; assert candidate reads as well as final bytes. | Recurse for `.json`, ignore the tracked root check, read from a nested fixture, omit a hidden intended family, or follow a link (a). |
| SR2: Only a tracked in-package test path becomes public. | Test, generated (b). For each bad name, pair it with another valid file and assert only the latter survives. | Retain a raw name, use a prefix or suffix match, skip the tracked or package check, or normalize traversal before rejecting it (b). |
| SR3: Project only the four facts; preserve failure positions and represent absent time honestly. | Test, generated (c), with exact JSON equality, unchanged raw fixture bytes, and negative byte checks. Mixed valid input still stages; all unavailable input emits no path. | Spread raw fields, keep `fullName`, reindex after filtering, treat missing time as zero, accept a bad status, or abandon valid neighbors after a parse error (c). |
| SR4: The actual report reader consumes staged evidence, not decoys. | Test using (c, d). Place the bytes from the production stage seam as the pin would in the stand-in; call the production reader and CLI adapter, with a synthetic `send` for `main`. Assert exact projection including durations, red failure names, file-only fallback, and verdict/exit behavior for green or red jobs with no evidence. Rehearse separately on disk. | Assume every download is nested; glob any JSON; follow a download link; drop a duration; bypass the validated reader; lose a case failure or a file-only failure (c, d). |
| SR5: Only scheduled results wiring changes. | Static workflow check with `yaml` in the existing CI test package. One real YAML input, not generated. Check placement, `!cancelled()`, install-outcome guard, exact upload source, pin, name, retention and download pattern. Review the pinned diff for unchanged gates, checks, time caps, permissions, concurrency, fail-fast and receipt/archive steps. | Restore a hidden/broad glob, opt into hidden files, require Turbo success, run staging after failed install, route raw receipt JSON to results, or alter an invariant in the pinned diff. |

Use ordinary `.test.ts` laws with a filesystem stand-in on the real stage and reader entry seams, not a second
implementation. The fake API is the existing `send` seam. Run the ordinary tests by path with Node `26.13.0`.
Put the separate disk-writing rehearsal in `stage-vitest-results.integration.test.ts`, per the laws skill, and
run it offline by path against a disposable tree and both download layouts. Use real files and links, the actual
stage and reader I/O, and no real API. The package's plain script excludes integration tests; do not change the
script or scheduled selection to add the rehearsal. No host integration beyond ordinary temp-file I/O is needed.
If reusing the pinned uploader search, run only its file matcher on the staged literal and decoys with a clean
environment, never the uploader entrypoint. The ticket's search and pinned download source are enough to model
path placement; neither proves a remote upload. Use local format/lint/typecheck as applicable. Do not run a new
full test workflow for validation.

## Files and size

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.github/ci/stage-vitest-results.ts` | Checkout allowlist, projection and visible staging | 100–145 |
| `.github/ci/scheduled.mjs` | Exact download reader and adapter to existing failure logic | 35–55 |
| `.github/workflows/scheduled.yaml` | Add the stage and narrow `results` upload | 8–12 |
| `.github/ci/stage-vitest-results.test.ts`, `.github/ci/scheduled.test.ts` | Stand-in laws and fake API | 0 (about 110–160 test lines) |
| `.github/ci/stage-vitest-results.integration.test.ts` | Separate offline on-disk rehearsal, run by path | 0 (about 40–70 test lines) |

1. Plan, at most 20 minutes (0.33 agent hour). Read local base and public evidence, write and check this note only.
2. One offline build slice, about 45 minutes (0.75 agent hour, 90%): stage, reader and workflow wiring with red/green
   laws and both layout rehearsals. Keep all three parts together so no reader sees the wrong protocol.
3. Independent review, about 15 minutes (0.25 agent hour, 90%). Aim for 80 minutes total, leaving 40 minutes for
   fixes and re-review within the two-hour budget. If the proof does not fit, stop locally and tell the lead what
   remains; do not spend the buffer on a live run.

Model cost per the [lead skill](../../.agents/skills/lead/SKILL.md#money): illustrative estimate only, using the
[GPT-5.4 standard rates](https://developers.openai.com/api/docs/models/gpt-5.4) of $2.50 per million uncached input
and $15 per million output tokens. At 30k input and 6k output, planning is about $0.17. At 100k input and 20k output,
the whole ticket (including plan) is about $0.55. Neither is a claim about this session's model, cache or bill.
Actual dollar cost is not exposed to this planning session. No additional model trial or paid account was launched;
start with a handful of synthetic cases before scaling the offline laws.

## Publication hold

Do not push, open a PR (including a draft), dispatch or rerun a workflow, post on GitHub, read CI logs or variable
values, or upload anything. Static [`check.yaml`](../../.github/workflows/check.yaml#L14-L18) listens to PR `opened`
and later PR events; its [resolver step](../../.github/workflows/check.yaml#L82-L86) still binds raw `CI_CONFIG`.
Plan-only path filtering does not protect a subsequent code diff. [#2816](https://github.com/kamp-us/tea-fabrika/issues/2816)
is open. [#3054](https://github.com/kamp-us/tea-fabrika/issues/3054) is also open; read-only branch-rule metadata
for `main` returned only ruleset `26683281`, not proof of the proposed owner review. Do not work around either hold.
The next eligible natural run after an authorized landing is the remote acceptance point: confirm an artifact for
completed reporters and its safe file/case outcomes and durations. Local proof does not substitute for it.

## Findings

- The unresolved raw binding also exists in [`scheduled.yaml`](../../.github/workflows/scheduled.yaml#L111-L115).
  This plan changes neither binding and did not inspect logs or the configured value.
- The absence of an artifact does not show whether a stopped reporter wrote a file. The metadata-only evidence in
  [#3131](https://github.com/kamp-us/tea-fabrika/issues/3131) proves collection can miss an existing file, not what
  caused the separate timeout in [#2891](https://github.com/kamp-us/tea-fabrika/issues/2891).
