# Plan: #2530, make the CI_CONFIG check refuse unknown keys

[Ticket and triage](https://github.com/kamp-us/tea-fabrika/issues/2530#issuecomment-7274035759) ·
[Draft PR 2797](https://github.com/kamp-us/tea-fabrika/pull/2797). This is today's operational CI tooling, serving both
versions. Branch `fabrikalfa/ci-config-unknown-key`, published head `f019c7b85dcf8e34f64acd4fd4a89715cc1eff00`;
main pinned at `4f8af64109180fb6c7c7a7e50e2c5bd449c320c8`.

```js
// Sketch: keep config.mjs's report and entry point; both callers use config-value.mjs's resolve(text).
resolve('{"turbo_test_concurrency":1,"retired_switch":54321}')
// => { _tag: "refused", error: /* names "retired_switch", never 54321 */ }
```

**Code work is ready to reconcile. Landing is not cleared.** #3061 landed the Worker implementation and the shared
strict resolver, but the Node CLI still opts out of unknown-key checks. There is no current evidence that the App has
repository **Variables: Read and write**, the installation accepted that permission, or a production caller is
authorized for this repository. Likewise, the currently configured value and cleanup status are unknown. This pass
uses synthetic values only. Do not read the actual variable, download CI logs, push, write to GitHub, or change admin
settings, grants, Variables, or rulesets.

## Known way

Elm's [`Json.Decode.field`](https://package.elm-lang.org/packages/elm/json/latest/Json-Decode#field) reads just the field
it names. OTP's [`application` environment](https://www.erlang.org/doc/apps/kernel/application.html) also exposes
keys by name without a global unknown-key rule. That is useful for extensible inputs. Here a person enters a closed set
of CI tunables, so an extra field is likely a typo or a stale key. Follow [JSON Schema's closed-object rule](https://json-schema.org/understanding-json-schema/reference/object#additionalproperties),
using the existing `Object.hasOwn` checks. Effect Schema 4.1.3 also supports `onExcessProperty: "error"`, but the CI
job sparse-checks out `.github/ci` and runs plain Node without an install. No dependency, new schema, or new command.
The pinned lockfile has fast-check 4.10.2 and Vitest 5.1.2; keep the existing `fc.assert`, `runsFor`, and seed 2532.

[ADR 0099](../decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md) and the
[#3057 owner decision](https://github.com/kamp-us/tea-fabrika/issues/3057) keep `CI_CONFIG` a GitHub **repository
variable**, with its schema in the repo. A bad checked-in value could block the very PR that repairs it. The workflow
still passes `vars.CI_CONFIG` to the existing command. Validation is a code rule, not another setting.

## What changed since the first review

| Seam | Published PR 2797 | Pinned main and what to keep |
| --- | --- | --- |
| Parser | `config.mjs` owns defaults, formats, relations, strict own-key check and diagnostics. | #2791 landed the existing report. [#3061](https://github.com/kamp-us/tea-fabrika/pull/3061) moved the parser to `config-value.mjs`. That module is pure and strict by default; `config.mjs` wraps it with `{ allowUnknownKeys: true }`. Keep the split, remove the wrapper's bypass and the now unused option. |
| Diagnostic | Counts all unknown and hidden keys, quotes printable names sorted, gives a repair hint. Allows upper case, initial digits, `_` and `-`, including `__proto__`. | The shared parser already sorts names and limits printing to `/^[a-z][a-z0-9_]{0,63}$/u`, using `<unprintable key>` for the rest. Keep that narrower print rule, including hiding `__proto__`. Carry the reviewed total and hidden count and the repair hint into the shared parser, pointing it at `config-value.mjs`. |
| Tests | C1/C3 stop drawing unknowns; C5/C6/C8 exercise strictness, safe output and precedence; C7 tests the CLI including no GitHub files. | Main's V2 proves shared strict resolution and temporary CLI compatibility, including hiding `__proto__` and a newline key. Keep V2's known-case parity and print guards. Replace only its temporary acceptance expectation with strict parity on rejected inputs. |
| Worker | No write path on this branch. | `fabrikalfa/src/ConfigVariable.ts` uses the pure resolver and enforces GitHub's 48 KiB limit. #3061 validates, checks caller policy, scopes and revokes the token, and records hashes. Keep the Worker, ledger, policy, and GitHub adapter unchanged. Its invalid-value reply does not echo resolver diagnostics. |

[First review at `808d03434`](https://github.com/kamp-us/tea-fabrika/pull/2797#issuecomment-7275644454) found a real C5
hole: appending unknown numeric values passed all laws. [The recheck through `7833961e4`](https://github.com/kamp-us/tea-fabrika/pull/2797#issuecomment-7275744247)
reported the fix green and both value-leak plants red. Bring `unknownValue` and `refusedText`'s `Object.values(more).flatMap(shownOf)`
together. The recheck did not review #3061 or the reconciled tree. It also left notes about C8's loose hidden-count
assertion, hard-coding a repo path in a skill, and printing a key that itself resembles a credential. Pin the count in
its own phrase, use generic skill prose, and keep main's narrower display rule. A valid-looking key may still be
sensitive; this is a print guard, not a guarantee of secrecy. `CI_CONFIG` is not a place for credentials.

## Reconcile main without rewriting the branch

1. This pass writes only this unstaged plan. In the approved build lane, check that the remote PR head still equals
   the published head. Fetch main, confirm its SHA against the reviewed pin, and start from the published branch tip in
   a clean worktree. If either ref moved, inspect the delta before using a new pin.
2. Merge the pinned main commit into the PR branch. Do not rebase, force-push (even with lease), reset the published
   head, or create a replacement PR. `git merge-tree --write-tree f019c7b85dcf8e34f64acd4fd4a89715cc1eff00
   4f8af64109180fb6c7c7a7e50e2c5bd449c320c8` found conflicts in `.github/ci/config.mjs` and
   `.github/ci/config.test.ts`; `.agents/skills/lead/SKILL.md` auto-merged. Start both conflict resolutions from main's
   layout. Port the branch laws and CLI behavior rather than resurrecting the inline parser. Read the automatic skill
   merge too and retain main's newer landing guidance.
3. Before review, prove both the published head and pinned main are ancestors with `git merge-base --is-ancestor`,
   inspect `git diff <main-pin>...HEAD` and its test-only diff, and check for conflict markers. #2791 and #3061 are
   already ancestors of the pin, so neither gets stacked or cherry-picked. Request fresh independent review of the
   reconciled head. Any later publication must be an ordinary fast-forward push to the existing PR branch. Stop if
   rejected rather than overwriting the remote. No publication in this pass.

Confidence: 99% on the merge direction and parser split (the conflict preview and both ancestry checks are
reproducible against the pins). 95% on removing the option: the wrapper is the only product caller passing it.

## Shape and one value traced through

```js
// Sketch: config.mjs imports resolve for the CLI and re-exports the same binding for its existing callers.
import { optional, resolve } from "./config-value.mjs";
export { defaults, optional, relations, resolve } from "./config-value.mjs";
```

Keep `resolve(text: string | undefined): Resolved` in the pure `.mjs` with its existing JSDoc `_tag` union. Keep the
object-shape check first; check own-key membership of `defaults` or `optional` next, then numbers, optional strings and
relations as today. Start `CI_CONFIG repository variable holds <n> unknown key` (plural as needed). Follow with sorted quoted names
using main's existing predicate, and a separate `<n> names not shown` phrase when needed (`1 name not shown` for one).
Quote nothing else. Tell the reader to
remove unknown keys, or declare a new supported key in `defaults` or `optional` in `.github/ci/config-value.mjs`. No
values, raw hidden keys, or original JSON in a refusal.

For the synthetic example above, `JSON.parse` yields an object with one known number key and one unknown key. The
shared resolver refuses before checking the number. `report` gives exit 1, empty output, the refused summary, and one
`::error` line to stderr naming `retired_switch`. The CLI leaves the output file untouched and writes the summary only
if a summary file is set. In CI the `config` job would fail and its dependent `turbo` job would not start. The same
unknown input fails Worker validation before a host request. `{}` exits 0, producing seven default number rows and two
unset optional rows. A JSON string such as `"two"` at `turbo_test_concurrency` still refuses and names that key.

Confidence: 90% on retaining main's conservative name filter while preserving the count and repair guidance from the
reviewed branch. This keeps V2's hiding guarantees without weakening the unknown-key rule. 95% on keeping report,
workflow, and the Worker unchanged.

## Generators

Use synthetics only. Keep (u) unset/blank, (n) valid numbers, (s) valid optional strings, (j) non-object or bad JSON,
(b) bad number, (f) bad optional value, and (r) each broken relation with otherwise valid input.

- **(x)** One to four distinct printable unknown names beside valid known values. Use invented names, include digits
  after the first letter and lengths 1 and 64, and shuffle entries. Generate unmistakable values: four-digit-or-larger
  numbers, synthetic marker strings, arrays and objects of them. Keep value samples distinct from names and counts.
- **(p)** Own prototype names, including `constructor`, `toString`, `__proto__`, and `hasOwnProperty`, made with
  `Object.fromEntries` so `__proto__` survives. Printable and hidden cases both refuse. Use the same values as (x).
- **(q)** Hidden names: empty, uppercase, initial digit or `_`, hyphen, quote, pipe, newline with annotation syntax,
  URL-like synthetic names, and a lowercase name that is 65 characters long. Include hidden-only and mixed cases with
  multiple hidden names. Use the same values as (x). Each input is an otherwise valid object.
- **(xb)** (x) with one bad known number or optional string. Keep both the unknown-entry values and the bad known
  value in the no-value-leak assertion. This passes the shape check and makes precedence observable.

## Laws

All are tests in `.github/ci/config.test.ts`, because they exercise input and output, not source shape. Keep C2 and C4
and the known behavior in C1/C3/C5/C6 unchanged. Remove (x) from the successful C1/C3 generator because it moves to
C5/C6/C8. This is a change of behavior, not loss of coverage.

| Law | Inputs and result | Plant that turns it red |
| --- | --- | --- |
| C1, C3 | (u), (n), (s): known keys, defaults and summary unchanged. | Check only the number map so (s) refuses. |
| C5 | (j), (b), (f), (r), (x), (p), (q), (xb): exit 1, no output, exactly one stderr annotation without embedded newlines, refused summary, no input values. | Append unknown numbers or stringify unknown entries. Restore pre-review `refusedText` to confirm the first plant escapes again. Render hidden keys raw so (q) adds a marker or newline. |
| C6 | Same refusal inputs: shape errors name no key, value/relation errors name their known keys, unknown refusals name no known key. For unknown refusals compare complete quoted names, not substrings of longer unknown names. | Move unknown checking after number or optional checking: (xb) names a known key. |
| C8 | (x), (p), (q), (xb): C8 requires the exact total and explicit hidden count, extracts exactly the sorted quoted printable names, and verifies the remediation points at the shared maps. Assert the hidden count in its own phrase, not as any number in the error. | Delete the strict check, use `in` for own-key membership, quote only the first name, keep input order, widen the print filter or remove the 64 cap, count only shown names, omit the hidden count or point at the old parser. |
| V2 | (n), (s) retain known parity; (x), (p), (q), (xb) require the CLI resolver and the shared one to agree and refuse. Retain the fixed mixed example proving that `removed_toggle` shows, and `__proto__`, the newline key and the synthetic values do not. | Restore CLI compatibility or weaken filtering in the shared parser. |
| C7 | Fixed child-process fixtures are enough for file and exit routing, which C1–C6/C8 cover in depth through generated inputs. Keep unset, known settings and bad URL, and add a synthetic unknown fixture and `{}` without GitHub file vars. Supply explicit env, assert exit status independently of `report`, and assert the opposite stream is empty. | Bypass strictness in the CLI entry, route a refusal to stdout, append outputs on refusal or write unconditionally when GitHub paths are absent. |

The old "live nine stale keys" fixture is historical, not synthetic. Replace it with invented keys and values; never
reuse the checked-in snapshot as proof. Explicitly check the numeric-value plant from the first review against the
reconciled C5, as well as at least the CLI bypass and unsafe-name plants. Use local temporary test fixtures, not a
production host. There is no new host-only law for #2530.

## PR guidance and landing gate

The future PR body needs `## Config to set` above `## Merge Danger`. The pr skill says to show the exact shared
validator invocation with the proposed JSON, expected exit and diagnostic, and any owner action that gates landing.
The lead skill points to that section. `AGENTS.md` bars project content in skills. Keep these changes generic without
expanding existing exceptions; put the literal repo command in the PR body. Leave the deploy runbook's owner steps
as written; they do not assert a current value. Confidence: 90%, because the ticket asks for the command in
every applicable PR body and this also addresses the prior review's path finding. Use only a clearly labeled example
in #2797, not a claim that `{}` is the production replacement:

```sh
CI_CONFIG='{}' node .github/ci/config.mjs
CI_CONFIG='{"turbo_test_concurrency":"two"}' node .github/ci/config.mjs
CI_CONFIG='{"retired_switch":54321}' node .github/ci/config.mjs
```

Replace the draft's old claim about the current value and instruction to clear it unconditionally. Note: if an
authorized operator separately finds stale keys, retain every supported key and its value, remove only unsupported
keys, and validate the replacement. If the value is already compatible, no write is needed. Record only the outcome,
not the raw variable or a log excerpt. Local synthetic green is not live acceptance.

| Gate | Evidence, and owner of the remaining action |
| --- | --- |
| Implementation | #3061 (`d6c823bce91f54a4842fc2a0fa6faa327b7b5abc`) is an ancestor of pinned main. Its review and tests used a GitHub stand-in. Merged code is not proof of a deployed or enabled operation. |
| App permission and installation | An owner must separately verify the App has **repository Variables: Read and write** and the installation approved that change. Permission configured on the App and permission accepted on the target installation are distinct. The [deploy runbook](../runbooks/deploy-fabrikalfa.md#enable-ci_config-writes) calls for confirming a token scoped to `kamp-us/tea-fabrika`, `variables: write` and implicit `metadata: read`, then revoking it. Stop if explicit narrowing fails or returns wider scope. [GitHub documents installation approval](https://docs.github.com/en/apps/using-github-apps/approving-updated-permissions-for-a-github-app) and [repository Variables access](https://docs.github.com/en/rest/actions/variables#update-a-repository-variable). None of these steps is authorized in this pass. |
| Production caller | The checked-in `fabrikalfa/.fabrikalfa/fabrikalfa.toml` contains no `variable_writer` relation. Verify the deployed code and the named caller's relation on the target repository before relying on the Worker. A token mint alone does not authorize a caller or prove a real write. If the Worker is used for separately authorized cleanup, require the recorded outcome and replacement hash without disclosing values. [The #3057 merge update](https://github.com/kamp-us/tea-fabrika/issues/3057#issuecomment-7301311512) confirms live verification remains open. |
| Compatibility and queue | Require an authorized operator's compatibility confirmation (and separately authorized cleanup if needed), then fresh green `config` and required checks on the reconciled head and through the normal merge queue. Inspect check status only, never download logs. If the Worker is not enabled, a separately authorized repository operator can handle compatibility without waiting for #3057 rollout. With neither path verified, keep the PR draft; do not bypass checks or change rulesets. |

## Files

| Path | Reconciled change | Product lines expected |
| --- | --- | ---: |
| `.github/ci/config-value.mjs` | Remove the temporary option, keep strict own-key validation and narrow print rule, add totals and repair hint. | 10–15 |
| `.github/ci/config.mjs` | Use and re-export the same resolver, keep reporting and CLI wiring. | 4–10 |
| `.github/ci/config.test.ts` | Port reviewed laws, convert V2 to strict parity and replace the historical fixture. | 0 (about 140–200 test lines) |
| `.agents/skills/{pr,lead}/SKILL.md` | PR section guidance and lead pointer; no log guidance change here. | 4–8 prose lines |
| `.kalfa/quests/t2530-config-unknown-key-PLAN.md` | This plan only in the planning pass. | 0 |

No workflow, Worker, permission, lockfile or new script. No new domain words or durable data. Keep **repository
variable** as named in `kalfa/codehost/GLOSSARY.md` (_Avoid_: secret, environment variable, host setting).

## Size

1. Reconcile both parents and port the laws and product change together, about 3 files and 45–60 agent minutes. Before
   applying the strict build, show the new parity and refusal cases red against main's CLI wrapper.
2. Review skill and PR body guidance, about 2 files and 10–15 agent minutes. Run `pnpm format`, then
   `nice -n 15 pnpm exec vitest run .github/ci/config.test.ts` at normal depth and with `FABRIKA_TEST_DEPTH=full`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@tea-fabrika/ci`, and `pnpm lint`. Run the existing Worker
   variable tests with their GitHub stand-in, and the affected checks for the shared import. Record plants and exit
   codes with synthetic examples. Reserve the remaining shared time for independent review; the live gate is not
   work this pass can complete.

## Findings

- The old draft's cleanup claim is historical. This refresh cannot tell whether today's value needs cleanup, whether
  the production App and installation have the permission, or whether a caller is authorized. These are rollout facts,
  not new design questions. Do not infer them from merged code, the old review, or a green synthetic test.
- [`#2816`](https://github.com/kamp-us/tea-fabrika/issues/2816) is the separate dependent stack after #2797. Pinned
  `.github/workflows/check.yaml` still puts `vars.CI_CONFIG` in the step environment; the issue reports that GitHub's
  env block can expose the raw value. Leave workflow transport and log handling unchanged here. No logs were fetched
  for this plan.

## Amendment: 2026-12-01, hold publication

Keep the reconciled candidate local for review and stacking. Do not publish a ref for PR 2797 or trigger its workflows,
even after local review, until #2816 makes ordinary workflow triggering safe. A synchronize event can expose the
existing raw environment binding. #2530 does not change that transport. The owner and landing gates above still apply.
