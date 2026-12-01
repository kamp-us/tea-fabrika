# Plan: #2816, keep raw CI configuration out of public logs

**Hold publication.** No supported transport was found that reads the existing repository variable without a loggable
handoff under the current permissions. One local step can remove the resolver's duplicate value logging and keep the
resolved summary and numeric outputs. It does **not** hide the runner's `env:` block or finish
[#2816](https://github.com/kamp-us/tea-fabrika/issues/2816). Do not use `Closes #2816` for that step.

```js
// Sketch: the resolver stays the same. Only the success report's log changes.
report(resolve(fixture));
// code: 0; output: the same seven numeric lines; summary: the same resolved table;
// lines: ["config: resolved"]
```

Today's shared tooling, serving both versions. The original local slice started from held [PR #2797](https://github.com/kamp-us/tea-fabrika/pull/2797)
at `f019c7b85dcf8e34f64acd4fd4a89715cc1eff00`. The separately inspected `origin/main` pin was
`4f8af64109180fb6c7c7a7e50e2c5bd449c320c8`. No call below is under 80%.

**Local reconciliation pin:** Recheck the laws and build on the independently reviewed, local-only #2530 base
`c8f25ec6f63f7f8c2b83e7f5c9a363f0150a76ab`. It remains strict about unknown keys and supplies the updated repair
diagnostic. Preserve its shared validator and both workflows. This pin is distinct from the held #2797 remote pin
and does not authorize publication. Keep #2816 open.

**Refusal coverage note:** Replace the former live and adversarial CLI examples with a wrong-scheme fixture URL and a
synthetic unknown key with a generated number. Test each with exact channel allowlists alongside the bad count. The
unknown-key refusal checks the strict local base's existing repair diagnostic.

## Supported mechanisms first

[GitHub's variables reference](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) describes
configuration variables as non-sensitive. They are available in the [`vars` context](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#vars-context),
not an automatically exported repository-variable environment entry. Our [ADR 0099](../decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md)
keeps one JSON repository variable with validation in the repo. This is GitHub transport, not Elm or OTP coordination.
Use GitHub's existing [job summary](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)
and [step output](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-output-parameter)
files and the existing Node resolver, not a new action or service.

| Mechanism | What the primary sources establish | Call |
| --- | --- | --- |
| `env` at step, job or workflow scope | The [context table](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#context-availability) allows `vars` there. The runner [merges global and step env](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/StepsRunner.cs#L100-L130) and [passes it to the handler, printing details before execution](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/ActionRunner.cs#L239-L278). The [script handler prints the env entries](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/Handlers/ScriptHandler.cs#L128-L137). | Moving the binding to a wider scope does not hide it. |
| Expression in `run`, step `with`, reusable workflow | The runner [evaluates step inputs](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/ActionRunner.cs#L174-L185), then prints the [script text](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/Handlers/ScriptHandler.cs#L41-L58) or [action inputs](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/Handlers/Handler.cs#L143-L166). [Reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) pass workflow inputs, but that does not privately deliver them to Node. | Do not interpolate the value into a shell script, move it to an action input, or wrap the same handoff. |
| Job container or service `env` | The [context table](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#context-availability) allows it, but the runner [adds nonempty container env values to Docker create arguments](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/Container/DockerCommandManager.cs#L128-L143) and [logs the command](https://github.com/actions/runner/blob/a5af204a857807848fd3e6c2a52da83ede3095d9/src/Runner.Worker/Container/DockerCommandManager.cs#L386-L395). | Not a quiet alternative. |
| `add-mask`, workflow command files or expression transforms | GitHub requires [registering a mask before any logging](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#masking-a-value-in-a-log). [`GITHUB_ENV`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-environment-variable) takes values a step already has. [`fromJSON`](https://docs.github.com/en/actions/reference/workflows-and-actions/expressions#fromjson) parses an expression value, but does not run the repo's validation or provide a private runtime channel. | A first masking step is already too late with a logged handoff. Do not forward raw config as an output or replace the schema with workflow expressions. |
| Read the variable inside the step through GitHub REST | [Get a repository variable](https://docs.github.com/en/rest/actions/variables#get-a-repository-variable) requires repository **Variables: read** for supported fine-grained credentials, or `repo` scope for classic PATs/OAuth. GitHub's [`GITHUB_TOKEN` workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions) do not offer Variables. Existing `contents: read`, `pull-requests: read` (check) and `actions: read` (scheduled) do not grant it. | GitHub supports an in-process API read with the right credential, not one authorized here. Do not call the endpoint, borrow another credential, or expand permissions. |
| Store it as a GitHub secret | GitHub's [secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use#use-secrets-for-sensitive-information) warns against using structured data as a secret because exact-match redaction can fail. | Not approved. Do not add secrets or rely on masking the JSON blob. |

**Call, 95%:** hold the transport change. Full completion needs a separately authorized design that delivers the
variable to the resolver before any logging surface, or owner approval for a different source that changes ADR 0099.
Neither is part of this step. Leave workflow bindings, triggers, freeze behavior and permissions alone. Keep
`CI_CONFIG` for non-sensitive settings only; the allowed summary is public too.

## Base and publication gates

- The held #2797 and inspected `origin/main` pins both bind `vars.CI_CONFIG` in `.github/workflows/check.yaml`,
  `jobs.config.steps[id=resolve]`. Its seven numeric job outputs feed `jobs.turbo` timeouts, counts and artifact
  retention. The inspected `origin/main` pin also has #2850's binding in `.github/workflows/scheduled.yaml`,
  `jobs.tests.steps[id=config]`, on each matrix leg. It uses the concurrency and worker outputs, leaving workers unset
  for the visual leg. The local reconciliation pin has both bindings. Both sites still need a transport fix.
- The held #2797 pin validates unknown keys strictly in `.github/ci/config.mjs`. The inspected `origin/main` pin has
  #3061's `.github/ci/config-value.mjs`: its workflow CLI passes `allowUnknownKeys: true`, and
  `fabrikalfa/src/ConfigVariable.ts` validates writes with the strict default. The local reconciliation pin keeps the
  shared module and refuses unknown keys in both the CLI and shared resolver. Do not choose parser policy, edit the
  shared validator, or use Fabrikalfa's separate writer or grant path in this ticket.
- **Do not open even a draft or push to an open PR without coordination.** `check.yaml` explicitly subscribes to
  `pull_request.opened` and `synchronize` without a draft exclusion. It ignores a plan-only PR diff, not a build diff.
  A PR to `main` from the held stack already has other changed paths; a plan-only diff to the held head would skip
  `check` under the path filter, but `mutation.yaml` and `text-rules.yaml` still subscribe to PR opening. A code PR
  starts `check` when eligible, and can reach the unresolved step. `scheduled.yaml` on main has no PR trigger; its
  unresolved binding can run on a main push, schedule or dispatch if its gate admits the run. `check` also has main
  push and merge queue triggers. See GitHub's [PR event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)
  and [path filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore).
  The lead coordinates any publication; do not use the PR as a test or disable gates.

## One bounded hardening step

**Call, 95%:** retain `report`'s existing `{ code, output, summary, lines }` contract. Replace the success `lines`
with one constant, `config: resolved`. Keep the refusal's existing one error annotation, its summary and exit code.
Preserve the whole successful summary (including optional rows and the `from` column), numeric-only output and CLI
wiring. No parser change, install, new helper, or new setting. `report` can still use the existing rows for the summary.
Update the lead skill's cloud-session note to point people to the existing job summary on the run page and stop
sending agents to download public job logs to read values. This intentionally drops the value-bearing log view. If
#2797's PR-body guidance survives reconciliation, update its `CI_CONFIG` example to use only `{}` and describe the
exit status, not per-key stdout. Do not ask for repository-variable values in public evidence.

**One value through the code:** A generated fixture sets `turbo_test_concurrency` to `1` and `turbo_team` to a slug
under `fixture-`. The parser keeps the set keys and fills the other defaults. The summary identifies those two rows
as `CI_CONFIG`, keeps the defaults and marks the absent URL unset. `$GITHUB_OUTPUT` has the same seven numeric lines,
including `turbo_test_concurrency=1`. The program's stdout is exactly `config: resolved` plus a newline. This trace
starts at Node's input, so it proves nothing about runner preambles. The summary remains the human-facing resolved
view, not a promise that downstream runner metadata never shows numbers intentionally passed as job outputs.

## Generators

Use the locked fast-check `4.10.2` and Vitest `5.1.2` with the existing `law`/`runsFor` pattern. Draw only new,
non-sensitive fixtures. No historical, live, credential-like or adversarial cases for these laws.

- **(u)** Unset and empty, with independent expected defaults and optional rows unset.
- **(v)** Valid generated known numbers and optional strings, with a set case for each optional key. Draw the test counts
  as valid pairs and keep timeout relations valid. Use `https://fixture.example` paths and `fixture-` slugs only.
- **(r)** Ordinary refusals, one override each: an integer from 0 down to -4 for `turbo_test_concurrency`, an
  `http://fixture.example` URL with a generated path, or the unknown `fixture_extra` key with a generated number.

## Laws

These are value tests, not lint or type rules. Static review covers workflow wiring; no runner reproduction or
host-only test. Use exact expected allowlisted text and file contents, not payload search or a self-comparison to
`report` for the new CLI assertions.

| Law | What holds | Inputs and plant |
| --- | --- | --- |
| 2816 C4, report | On success `lines` equals `["config: resolved"]`. | (u) (v): the old per-key mapping, or keeping it just for an explicitly set value, fails. |
| 2816 C7, CLI success | Run the existing Node test seam with a clean, explicitly listed child env and two fresh command files. Expect status 0, that exact stdout, empty stderr, and the independent seven numeric lines and full resolved summary. | Once per (u) and one (v) with both optional fields set, drawn from the seeded fixture generators to keep the spawn count small: the old logging fails; deleting a summary row, omitting an output, or adding an optional string to outputs also fails. |
| 2816 C7, CLI refusal | Expect status 1, empty stdout and outputs, and the exact existing repair diagnostic in the summary and single stderr annotation. | One seeded input per (r) class: a success fallback, stale output, or dropping the annotation fails. |

Replace C4's former value-log contract. Keep the existing C2/C3 coverage for numeric outputs and summary, and keep
unrelated parser policy laws. For C7, replace value-log expectations with the explicit channel contracts above;
if the no-command-files case from the held base survives, keep it for the same successful status and fixed line.
Do not run existing historical or adversarial fixtures for this work. Run only the new/updated safe laws, for example
`nice -n 15 pnpm exec vitest run .github/ci/config.test.ts -t '2816'`, and local `pnpm lint`. Review each workflow's
bindings, output mappings, triggers and permissions statically against the reconciled base. No actual variable reads,
repo environment dumps, credentials, remote writes, live runs or disclosure tests.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.github/ci/config.mjs` | Fixed success status and comments that distinguish summary from log. | 8 changed |
| `.github/ci/config.test.ts` | Safe fixtures and report/CLI laws. | 0 (about 40 test lines) |
| `.agents/skills/lead/SKILL.md` | Remove value-log read guidance. | 10 prose lines changed or removed |
| `.agents/skills/pr/SKILL.md` | Only if the held guidance survives: keep the example synthetic and describe status. | 4 prose lines |
| `.github/workflows/check.yaml`, `.github/workflows/scheduled.yaml` | Inspect only, no workflow change in the partial step. | 0 |

## Size

1. After base reconciliation and plan approval, one local laws-and-build slice, three files (four if the held guidance
   survives), roughly 60 changed lines and one agent hour. Record the old report failing the success law and the new
   report passing all selected laws. Keep the result local pending publication coordination. There is no transport
   implementation or other slice authorized by this plan.

## Setting, records and names

The status line is an output format, not a tunable. No new setting, data record or glossary term. The resolved summary
retains where each value came from. This plan cannot establish what the live variable holds, what any particular run
logged, or whether a future credential or platform feature will be available. No owner or credential action is
requested for the local slice. Publication and any change to the source decision are separate gates.

## Findings

- The held #2797 and inspected `origin/main` pins differed on unknown keys and on the scheduled reader. The static
  evidence at the inspected main pin was the CLI's `allowUnknownKeys` call, its strict user in
  `fabrikalfa/src/ConfigVariable.ts`, and the extra `vars.CI_CONFIG` binding in its scheduled workflow. The strict
  local #2530 pin resolves the base choice for this local replay only.
