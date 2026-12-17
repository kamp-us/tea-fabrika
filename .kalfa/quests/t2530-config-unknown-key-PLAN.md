# Plan: #2530, validate the reviewed CI config and refuse unknown keys

**Keep publication on hold.** Finish [#2530](https://github.com/kamp-us/tea-fabrika/issues/2530) in existing
[PR #2797](https://github.com/kamp-us/tea-fabrika/pull/2797), with the minimum [#2816 transport cutover](https://github.com/kamp-us/tea-fabrika/issues/2816#issuecomment-7331207660)
needed to make that PR safe to run. Both workflows must read the same reviewed, non-secret JSON file at their
revision and use the strict shared schema. Do not publish the strict-only or log-only intermediate tree. Today's
operational CI serves both versions. This pass changes only the plan; it does not authorize a push, GitHub write,
workflow run, live config or production read, Actions log access, transport experiment, or any change to secrets,
variables, environments, permissions or rules.

```text
# Sketch: same command locally, in check and in scheduled.
node .github/ci/config.mjs .github/ci/config.json
# reviewed JSON file -> shared resolve(text) -> resolved | refused
# resolved: seven numeric outputs, resolved summary, fixed success line
# refused: no outputs, safe cause only, exit 1
```

## Known way and scope

Elm's [`Json.Decode.field`](https://package.elm-lang.org/packages/elm/json/latest/Json-Decode#field) and OTP's
[`application` environment](https://www.erlang.org/doc/apps/kernel/application.html) read named fields and leave
others alone. Here the object is closed: an extra field is probably a typo or a retired key. Use the
[closed-object rule](https://json-schema.org/understanding-json-schema/reference/object#additionalproperties) already
implemented by the strict shared resolver. This is neither an Elm state machine nor OTP coordination. GitHub's
[step output and job summary files](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)
already give the runner and people the two views they need. Plain Node reads the file, without installing anything:
check sparsely checks out `.github/ci`, and scheduled checks out the full tree. Keep the JSON shape and schema in
`config-value.mjs`, not in YAML or a second decoder. The lockfile pins Effect 4.1.3, fast-check 4.10.2 and Vitest 5.1.2;
no dependency change. [ADR 0089](../decisions/0089-a-settings-value-is-plain-data.md) also favors plain data, but
`@kalfa/config` is not needed at this no-install boundary.

**Calls (95%):** Use `.github/ci/config.json`, initially `{}` plus a newline to take the existing defaults. Add an
override only if it has a reviewed non-sensitive source independent of the old variable. These values are settings;
the file path in the two workflow commands and the validation rules are not tunables. Do not wire optional strings
into downstream jobs that don't consume them. This isn't a migration of other config, credentials, `FREEZE`, schedules,
runner settings or cache/auth wiring. Fixed presets hide the individual setting diff; a GitHub variable hides the
value history and can be echoed before Node starts. The owner chose reviewed file history instead of either. Reuse the
local status-only logging work in scope, not its old transport assumptions. The public summary can show reviewed
values; neither the summary nor the schema is a secret scanner. Review every entry and its provenance.

## Current trees and prior evidence

| Pin                                                                                      | What it proves, and what to keep                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main `8fa82554b0c385d03f897fd08816268012a88d25`                                          | `.github/workflows/check.yaml:85` and `.github/workflows/scheduled.yaml:114` both pass `CI_CONFIG: ${{ vars.CI_CONFIG }}`. The CLI allows unknowns; #3061's pure resolver and Worker are strict by default.                                                                                     |
| Published #2797 `f019c7b85dcf8e34f64acd4fd4a89715cc1eff00`                               | Existing draft head, not the local strict reconciliation or a safe trigger target.                                                                                                                                                                                                              |
| Local `c8f25ec6f63f7f8c2b83e7f5c9a363f0150a76ab`, merged with pinned main at `3c8928ebc` | Preserve the shared strict parser, no bypass, and the C5/C8/V2 fixes. [Independent recheck](https://github.com/kamp-us/tea-fabrika/pull/2797#issuecomment-7309482561) reported 15/15 config tests at both depths and three formerly escaping plants caught. It did not review the file cutover. |
| Local #2816 `33b6fde95`                                                                  | Its `config: resolved` success line is reusable; both raw bindings remain. Do not land or publish its old plan or literal environment-based skill example.                                                                                                                                      |

For earlier review evidence and superseded instructions, see `git show 2f66b1fc6:.kalfa/quests/t2530-config-unknown-key-PLAN.md`.
Recheck remote head and target when authorized; keep the published head and reviewed base in the ancestry, and merge
forward without rebase, forced update or replacement PR. Re-review any changed pin rather than trusting old checks.

## Record the decision and establish a safe base first

**Call (99%):** Record a new, separately reviewed ADR using the next free number and the [ADR skill](../../.agents/skills/adr/SKILL.md).
The owner changed a deliberate trade-off in [ADR 0099](../decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md):
review and Git history now govern non-secret CI settings instead of unreviewed runtime tuning. Reversal changes both
workflows and the operational trust boundary. In the ADR-only PR, write the new decision first and reword only the
changed config-source sentences and variable audit/access consequence of 0099, pointing them to the new ADR. Do not
supersede the whole ADR, change its Turborepo work or turn its unaffected environment and pin rules into file settings.
The owner ruling is the spec meanwhile, not a waiver of the separate green ADR PR or the code landing steps.

**Sequencing blocker:** The docs-only ADR PR on this base has an ordinary `pull_request` check. `paths-ignore` covers
`.kalfa/quests/*.md`, not `.kalfa/decisions/`, and applies to the entire PR diff. The ADR-only merge tree would inherit
both bindings, so even opening that draft can run the unsafe check. Prepare the ADR locally in a later authorized
lane, but do not open it on this base. The chief coordinates any independently authorized prerequisite that makes
the ADR PR's would-run revisions safe; establish that evidence, land the ADR separately on green, then advance the
#2797 candidate under normal review and queue rules. No workaround is assumed or approved here. Do not bundle the
ADR into #2797, skip checks, change protections, or use the ADR PR as a probe. If there is no compliant sequencing
path, keep both held. The candidate must prove both bindings absent even if a prerequisite has already removed them.

## Shape and one value traced through

```ts
// Sketch of existing boundaries; names and number/string key types stay as in config-value.mjs.
type Resolved =
  | {
      _tag: "resolved";
      values: Record<NumberKey, number>;
      strings: Partial<Record<StringKey, string>>;
      set: readonly (NumberKey | StringKey)[];
    }
  | {
      _tag: "refused";
      error: string;
    };

declare const resolve: (text: string | undefined) => Resolved;
```

The CLI takes exactly one file argument and reads it as UTF-8. Missing or extra args, unreadable or whitespace-only
files fail with fixed messages, without echoing the supplied path, filesystem error or contents. Do not fall back to
an environment value or to defaults on read failure. An explicit `{}` requests defaults. Nonblank content goes to
`resolve`; keep its pure API, existing unset/blank behavior for non-file callers, own-key checks, validation order,
formats and relations. Keep the same `resolve` re-export. Use source-neutral resolver diagnostics, preserving the
exact unknown/hidden counts, narrow name filter, both repair actions and no-value rule. Leave the Worker path in
`fabrikalfa/src/ConfigVariable.ts`, its 48 KiB limit, tags, policy, ledger and adapter alone. No new access is granted,
no caller is enabled and no Worker deployment or variable operation is a dependency.

For a synthetic file containing `{"turbo_test_concurrency":1}`, Node reads the file, the resolver sees one own
known key, fills six numeric defaults and marks the two optional strings unset. The CLI writes seven step outputs,
including `turbo_test_concurrency=1`, and keeps the resolved summary's rows, with `file` or `default` provenance.
Stdout is exactly `config: resolved` plus a newline. Adding `"retired_switch":54321` fails before value checks:
exit 1, no output-file write, one safe stderr annotation and the refused summary when requested, never `54321`.
The check turbo job still waits on config; scheduled still uses the same count outputs and visual worker behavior.
No general guarantee is made about logs of downstream steps that intentionally consume resolved numbers.

## Generators

Keep synthetic (u) unset/blank on the pure boundary; (n) known valid numbers and (s) known valid optional strings;
(j) malformed or non-object JSON; (b) bad number; (f) bad optional value; (r) each violated relation after valid
shape, keys and values. Keep existing `runsFor` depths and seed 2532. (x) distinct printable unknown names with
valid known values, including 1- and 64-character names; (p) own prototype names built with `Object.fromEntries`;
(q) hidden and mixed names, including `__proto__`, annotation-like newline, punctuation and the 65-character cutoff;
(xb) unknown plus a bad known value, to reach the unknown check first. For unknowns draw marker strings, numbers,
arrays and objects, and assert that neither unknown nor valid or invalid known values leak. Never use a historical
value as a fixture. (file) finite CLI cases: explicit `{}`, valid nondefault inputs, each refusal route, no args,
extra args, a missing path, a directory, whitespace, and valid or rejected files against a contradictory synthetic
legacy environment value. Fixed child processes cover routing and file failures; generated inputs cover schema behavior.

## Laws

| Law                  | Kind, inputs and result                                                                                                                                                                                                                                                                                     | Plant that turns it red                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1–C3                | Tests, (u), (n), (s): preserve defaults, configured values, seven numeric-only outputs, optional rows and correct provenance.                                                                                                                                                                               | Drop optional handling or output a string row for (s).                                                                                                                  |
| C4                   | Test, (u), (n), (s): replace the old value-log expectation with a fixed success line and no synthetic payload anywhere in that stream.                                                                                                                                                                      | Restore per-key value logging for (n) or (s).                                                                                                                           |
| C5, C6               | Tests, (j), (b), (f), (r), (x), (p), (q), (xb): fail with empty step output, exact safe refusal channels, no values, and only the expected cause. Unknowns win over bad known values.                                                                                                                       | Append an unknown number, a valid known value or a hidden key; move unknown validation later for (xb).                                                                  |
| C8                   | Test, (x), (p), (q), (xb): count all names and hidden names separately; compare complete sorted quoted names and both repair actions.                                                                                                                                                                       | Accept inherited keys, widen print filter, count only visible names or drop either repair action.                                                                       |
| V2                   | Test, (n), (s), (x), (p), (q), (xb): same CLI/shared resolver for known and refused values, and retain the mixed printable/hidden regression.                                                                                                                                                               | Pass the temporary compatibility option again or loosen the conservative filter.                                                                                        |
| C7 and file boundary | Child-process tests, (file): independently check exit, exact stdout/stderr, output and summary files (including absent paths), no input values on refusals, no fallback on read error, and no effect from the legacy env. Include readable malformed JSON and unknown keys so both reach shared validation. | Use `process.env.CI_CONFIG`, accept blank or missing file, or append outputs after refusal.                                                                             |
| Both workflow paths  | Existing `actionlint` for syntax; static acceptance inspection below for wiring, not a YAML unit test.                                                                                                                                                                                                      | Restore the old binding independently in either tree, omit the sparse file, or move raw interpolation to a different expression. The inspection must reject each plant. |

Use local fixtures and explicit child environments. Run normal and full depth `.github/ci/config.test.ts`, the CI
package tests and typecheck, existing Worker grant tests with their GitHub stand-in, `actionlint` at the workflow pin
(v1.7.12), and repo format/lint and affected checks per `AGENTS.md`. Record the plants and results, especially both
numeric-leak plants and both independent binding restorations, using local fixture or worktree changes only. No new
host-only law or hosted transport test: runner routing is a static revision proof followed by ordinary required checks.

## Publication, private cutover and handoff

1. **Before any permitted trigger**, pin and inspect the exact head and base and compute the prospective merge tree
   locally (`git merge-tree --write-tree <base> <head>` in the build lane). The [GitHub PR event docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)
   identify `refs/pull/<number>/merge` and the PR merge commit, not just the branch head. Check the `opened`,
   `synchronize`, `reopened`, `ready_for_review`, `labeled` and `unlabeled` surfaces. Inspect both workflow blobs and
   their local call paths in each would-run tree: no `vars.CI_CONFIG` reference or equivalent raw path in env,
   expressions, arguments, local actions or reusable workflows; the file and resolver are in the checked-out revision
   and the output/required-check wiring is unchanged. Draft status, the freeze, and the scheduled gate are not proof.
2. Before queue admission, prove the would-run merge-group composition against its actual base and included changes;
   before main advances, prove its resulting push tree (both workflows). Scheduled also runs on the default branch's
   latest commit or the ref selected for dispatch: prove those target trees, not just the PR tree. Current main's
   scheduled path remains unsafe until a safe main revision is in place. Don't dispatch or rerun a pre-cutover ref;
   don't claim this fixes old runs or other open PRs. Chief coordinates exposure and any needed prerequisite. If a base,
   head, group, dispatch ref or workflow changes, or a would-run revision cannot be verified before the event, hold and
   recheck rather than trigger to learn. Publication and hosted checks require separate authorization.
3. **Private cutover gate:** An already authorized owner/operator must separately attest compatibility with the exact
   public candidate before cutover. Check schema compatibility and operational parity for the effective settings
   each workflow consumes, or get explicit acceptance of changed behavior. If the legacy source is invalid, differs,
   or cannot be assessed, stop for the owner; do not assume `{}` is compatible. Keep any legacy inspection and
   comparison private, under separate authorization; share only the reviewed candidate pin and pass/hold outcome,
   no live input, resolved legacy values, diagnostic excerpts or logs. Do not copy any value from that source into the
   file. No write, deletion, cleanup, permission change or alternate credential is implied. After authorization and
   the static gate, require fresh hosted check status for the reviewed PR revision and normal merge queue, not logs.
   A rollback must also prove safe would-run trees; a revert that restores either binding is not a safe rollback.
4. **Retire active guidance in the future code PR.** Remove the lead skill's log download recipe; generic handoff
   says to use the reviewed revision and local validator, not to obtain live config. Keep the PR skill's generic
   `## Config to set` rule for other changes that really need a manual setting; no embedded repo path or CI_CONFIG
   example in skills. Replace #2797's stale transport and setter claims with the reviewed file path, exact validator
   command and synthetic exit/refusal examples, and say no config to set in production. At
   `.kalfa/runbooks/deploy-fabrikalfa.md#enable-ci_config-writes`, remove the enablement and cleanup steps and
   replace them with a note that CI no longer uses the variable. Leave the existing pending-write recovery notes
   under a legacy-only heading for separately authorized recovery, not as a deployment or cutover step. Do not touch
   unrelated runbook material.
   Historic plans and review comments remain evidence, not active directions; don't rewrite them.

**Remaining decisions/evidence:** No new transport choice for the owner. Chief needs a safe ADR-first prerequisite
and independently reviewed proof for the exact would-run revisions. An authorized operator must supply the private
pass/hold outcome; any necessary nondefault public override or accepted behavior change needs its own reviewed basis.
Neither an installed Worker grant nor a successful write is required. None of those rollout facts was inspected live.

## Files

| Path                                                                        | Future change                                                                                              | Product lines expected |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------: |
| `.github/ci/config.json`                                                    | Seed reviewed defaults, with only independently documented and reviewed non-sensitive overrides if needed. |                   1–10 |
| `.github/ci/config-value.mjs`                                               | Keep strict shared validation and remove variable-specific diagnostic wording only.                        |                   5–12 |
| `.github/ci/config.mjs`                                                     | Read the explicit file, fail closed, report file provenance and log success status only.                   |                  20–40 |
| `.github/ci/config.test.ts`                                                 | Adapt the reviewed resolver laws and prove CLI and reporting boundaries.                                   |  0 (70–130 test lines) |
| `.github/workflows/{check,scheduled}.yaml`                                  | Replace both raw bindings with the same file command. Keep other wiring untouched.                         |             6–14 total |
| `.agents/skills/{lead,pr}/SKILL.md`, `.kalfa/runbooks/deploy-fabrikalfa.md` | Restore only current generic handoff and retire stale CI deployment guidance.                              |  0 (15–40 prose lines) |
| `.kalfa/decisions/` new ADR and ADR 0099                                    | Separate decision-only PR, held pending a safe prerequisite.                                               |   0 (5–15 prose lines) |
| `.kalfa/quests/t2530-config-unknown-key-PLAN.md`                            | Only file edited in this pass.                                                                             |                      0 |

No new glossary term: **repository variable** keeps its meaning in `kalfa/codehost/GLOSSARY.md`; it is not a secret
or an environment variable. **CI config file** names the JSON file, not a new configurable source type.

## Size

1. Prepare the ADR and narrow 0099 amendment as one docs change, 2 files and about 30 agent minutes, excluding the
   chief's sequencing prerequisite and review. Do not publish it on the pinned unsafe base.
2. Build the strict file cutover and current handoff together on #2797, 9 files and about 2–3 agent hours, including
   synthetic laws, plants and static revision proofs. No independently published strict-only or log-only slice.
   Private attestation, authorization and ordinary remote review/checks are separate gates, not agent estimates.

## Findings

- Historical quest plans for #2469 and #2532 describe the superseded variable/log path. They aren't active runbooks.
  This plan cannot certify prior run exposure, current settings, or behavior at any ref other than the pins examined.
