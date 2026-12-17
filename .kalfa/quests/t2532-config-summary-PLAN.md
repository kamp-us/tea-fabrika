# Plan: ticket 2532, CI shows the CI_CONFIG it resolved, optional keys included

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2532, scope from its 2026-11-30 triage comment. Today's tooling
(today's CI, `.github/`), serving both versions.

```js
// The whole idea, as a sketch: resolve keeps the optional strings and which keys CI_CONFIG set; one pure report()
// turns that into the three texts; the script's tail only writes them.
resolve('{"turbo_test_concurrency":1,"turbo_team":"tea-fabrika"}');
// => { _tag: "resolved", values: { turbo_timeout_minutes: 90, ..., turbo_test_concurrency: 1, ... },
//      optional: { turbo_team: "tea-fabrika" }, set: ["turbo_test_concurrency", "turbo_team"] }
report(resolved);
// => { code: 0, output: "turbo_timeout_minutes=90\n...",       // numbers only, for $GITHUB_OUTPUT
//      summary: "### CI_CONFIG, resolved\n\n| key | value | from |\n...", // every key, for $GITHUB_STEP_SUMMARY
//      lines: ["config: turbo_timeout_minutes=90 (default)", ..., "config: turbo_api unset"] } // the log
```

## Doubts first

- **The job summary cannot be read over REST.** Checked live on 2026-11-30: the `gate` job of scheduled run
  46391548867 writes a step summary (gate.mjs appends one on every run), yet its check run
  (`gh api repos/kamp-us/tea-fabrika/check-runs/141754957527`) answers `output.summary: null`, and
  `actions/jobs/<id>/summary` and `actions/runs/<run>/jobs/<id>/summary` both answer 404. GitHub's community thread
  says the same: no REST or GraphQL path returns a job summary
  ([discussion 27649](https://github.com/community/community/discussions/27649)). The job log does come back over REST
  through the cloud proxy (`actions/jobs/141755015692/logs`, read in this session). So the summary is for people on
  the run page, and **the log is the agent's way in**. The lead skill points at the log, not the summary. Sure: 95%.
- **Writing project content into the lead skill.** `AGENTS.md` says a skill names no project content, yet the ticket's
  Done-when asks the lead skill to name the `config` job, and the lead and sev-commander skills already name the
  `FREEZE` variable and the proxy's refusal. I follow the ticket and the skills' practice: one short paragraph and the
  command, in the lead skill's "Cloud sessions" section. The other home would be a runbook the lead skill points to.
  Sure: 80%. Ticket 2530 lands its command in the lead skill too, so both tickets should pick the same home.

## The answer

1. `config.mjs`'s `resolve()` also returns the optional strings it already validates (`optional`) and the keys
   CI_CONFIG set (`set`). The numbers stay in `values`, the one field the outputs come from.
2. A new pure `report(resolved)` builds the `$GITHUB_OUTPUT` text (numbers only, as today), the step summary (a table
   of every key, its value or `unset`, and where it came from) and the log lines (`config: key=value (from)`). The
   file's run block only writes what `report` returns, as gate.mjs does.
3. No workflow edit: GitHub sets `$GITHUB_STEP_SUMMARY` for every step, so check.yaml stays as it is and nothing
   meets PR 2781's rewrite of the `config` job.
4. The lead skill's "Cloud sessions" section gets the three `gh api` commands that read the latest main run's
   `config` job log.
5. A new `.github/ci/config.test.ts` holds the laws, with generated inputs.

## How others do it

- **Print the effective config with where each value came from.** `git config --list --show-origin` prints each
  setting beside the file it came from (https://git-scm.com/docs/git-config#Documentation/git-config.txt---show-origin);
  `npm config ls -l` prints defaults beside set values (https://docs.npmjs.com/cli/v10/commands/npm-config). The
  `from` column (`CI_CONFIG` or `default`) is that idea. It matters here: the live CI_CONFIG sets no current key at
  all (Findings 1), and nothing showed it.
- **Job summaries are GitHub's own place for a run's human-facing Markdown**
  (https://github.blog/news-insights/product-news/supercharging-github-actions-with-job-summaries/). They are not in
  the API (Doubts first), so the machine-facing copy stays in the log, which `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs`
  returns (https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run).
- **Canonical log lines** (Stripe): one line per fact, with a fixed prefix so a plain `grep` finds it. gate.mjs already
  prefixes its line `gate: `; config.mjs's lines take `config: `.
- **Twelve-factor config, ADR 2523**: one JSON repository variable, checked against a schema in the repo. This ticket
  only shows what was resolved; it changes no rule of that decision.
- **The in-repo shape to copy**: gate.mjs's `main()` returns `{ code, output, summary, line }` and its run block only
  appends to `$GITHUB_OUTPUT` and `$GITHUB_STEP_SUMMARY` (`.github/ci/gate.mjs`, the end of the file). `report()` is the
  same split, without the async read.
- Elm and OTP have nothing special to say about a CI script; the nearest is OTP's `application:get_all_env/1`, which
  lists an application's effective environment. No new helper: Node's `appendFileSync`, as today.

## The shape

`config.mjs` stays a plain `.mjs` with JSDoc types, run by the runner's own Node with no install (its header says why),
so no Effect Schema here. Sketch:

```js
/** @typedef {keyof typeof defaults} NumberKey */
/** @typedef {keyof typeof optional} StringKey */

/**
 * @typedef {{
 *   _tag: "resolved",
 *   values: Record<NumberKey, number>,            // every number key, set or default: the job's outputs
 *   optional: Partial<Record<StringKey, string>>, // only the optional keys CI_CONFIG set, each in its format
 *   set: readonly (NumberKey | StringKey)[],      // the known keys CI_CONFIG set, in defaults-then-optional order
 * } | { _tag: "refused", error: string }} Resolved
 */

/**
 * @param {Resolved} resolved
 * @returns {{ code: 0 | 1, output: string, summary: string, lines: readonly string[] }}
 */
export const report = (resolved) => {
  /* pure: no env, no fs */
};
```

Calls, each one line:

- **Why `optional` and not step outputs.** No step reads `turbo_api` or `turbo_team` yet (M9; the turbo job writes
  its own `TURBO_API` and `TURBO_TEAM`, Findings 3), and a step output is unseen unless check.yaml lists it in the
  job's `outputs:`, which would mean a check.yaml edit that meets PR 2781. Keeping them apart from `values` means an
  optional string cannot become an output by accident: `report` builds `output` from `values` alone. The ticket that
  wires M9 adds them to `outputs:` then. Sure: 90%.
- **`set` is recorded, not derived later.** Whether a value came from CI_CONFIG or its default is lost once resolve
  folds them together (the design reference's "what fact is lost"). `set` lists only known keys; an unknown key is
  still ignored, as today. Sure: 85%.
- **Absent optional key prints `unset`**, so a reader sees it was checked, as the ticket asks ("every resolved key,
  optional ones included").
- **No escaping in the table.** Every printed value is a whole number or a string that passed `FORMATS`, whose
  characters hold no `|`, backtick or newline. A law holds that (C3).
- **A refusal goes to the summary too**, with the same error text and still no value (the URL rule in resolve's doc
  comment). The run page then says why the turbo job never started.
- **Room for ticket 2530.** resolve stays one straight run of checks: JSON object, then (2530 inserts here) unknown
  key, then numbers, then strings, then relations. 2530 adds one `find` and one law, and changes law C1's class (x)
  from "ignored" to "refused". `report` needs no change for it.

## One value traced through

CI_CONFIG on GitHub: `{"turbo_test_concurrency":1,"turbo_team":"tea-fabrika","most_tooling":6}`.

1. The `config` job runs `node .github/ci/config.mjs`; GitHub hands it `CI_CONFIG`, `GITHUB_OUTPUT` and
   `GITHUB_STEP_SUMMARY` (the last two are file paths GitHub sets for every step).
2. `resolve` parses an object. `most_tooling` is no known key: ignored (until 2530). `turbo_test_concurrency` is a
   whole number from 1; `turbo_team` matches the slug format.
3. Relations: 1 × 2 ≤ 4, and the two timeouts keep their defaults, so all hold. Result:
   `values` = the seven numbers with concurrency 1; `optional` = `{ turbo_team: "tea-fabrika" }`;
   `set` = `["turbo_test_concurrency", "turbo_team"]`.
4. `report` returns `code: 0`; `output` = the seven `key=value` lines (no `turbo_team`); `summary` =

   ```md
   ### CI_CONFIG, resolved

   | key                          | value       | from      |
   | ---------------------------- | ----------- | --------- |
   | turbo_timeout_minutes        | 90          | default   |
   | turbo_run_timeout_minutes    | 30          | default   |
   | turbo_times_timeout_minutes  | 60          | default   |
   | turbo_tables_timeout_minutes | 2           | default   |
   | turbo_test_concurrency       | 1           | CI_CONFIG |
   | turbo_test_max_workers       | 2           | default   |
   | fast_times_retention_days    | 90          | default   |
   | turbo_api                    | unset       | default   |
   | turbo_team                   | tea-fabrika | CI_CONFIG |
   ```

   and `lines` = nine `config: ...` lines in the same order, such as `config: turbo_test_concurrency=1 (CI_CONFIG)`
   and `config: turbo_api unset`.

5. The run block appends `output` and `summary` to their files and `console.log`s each line. The turbo job reads its
   numbers from the job outputs, as today.
6. An agent in a cloud session runs the lead skill's commands and reads the nine `config:` lines from the log.

## The lead skill's text

Added to `.agents/skills/lead/SKILL.md`, section "Cloud sessions", after the sentence on repo variables (about 8
lines):

````md
The proxy refuses `actions/variables` too, so read CI's live settings (`CI_CONFIG`, resolved against its defaults)
from the log of the `config` job of the latest finished main run. It shows what that run read: a change to the
variable shows at the next push to main.

```sh
run=$(gh api 'repos/kamp-us/tea-fabrika/actions/workflows/check.yaml/runs?branch=main&event=push&status=completed&per_page=1' --jq '.workflow_runs[0].id')
job=$(gh api "repos/kamp-us/tea-fabrika/actions/runs/$run/jobs" --jq '.jobs[] | select(.name == "config") | .id')
gh api "repos/kamp-us/tea-fabrika/actions/jobs/$job/logs" | grep -o 'config: .*'
```
````

The job summary on the run page shows the same table to a person; the API does not return it. Main has no run of the
new code before merge, so the builder runs the three commands against today's main (the first two lines and the log
read work there; the grep finds nothing until the new lines exist), and the review checks the grep against the
`config: ` lines law C4 pins. The job name and the log read were checked on run 46391550106.

## Generators

Inputs to `resolve`, each a CI_CONFIG text. Laws use `it.prop` from `@effect/vitest` with `runsFor` from
`@kampus/vitest`, as `required.test.ts` does. The known keys and their defaults are the test's own copy, never the
module's, so a key dropped from `defaults` turns a law red.

- **(u)** unset or blank: `undefined`, `""`, and whitespace strings.
- **(n)** valid number keys: a subset of the seven, each a whole number drawn so every relation holds (draw the outer
  timeout first, the inner ones below it; concurrency and workers with a product of at most 4).
- **(s)** valid optional strings: each of `turbo_api` and `turbo_team` absent or present; a URL built from 1 to 3
  lowercase labels plus a TLD and an optional plain path, a slug from `[a-z0-9-]+`.
- **(x)** unknown keys beside (n) and (s): names such as today's live `most_tooling` or `select_timeout_minutes`, with
  any JSON value. Passes the object check and reaches the key handling.
- **(j)** no JSON object: invalid JSON, `null`, an array, a number, a JSON string. Reaches the object check.
- **(b)** a bad number: one number key set to `0`, a negative, a fraction, `"5"`, `null` or `true`, the rest as (n).
  Passes the object check and reaches the whole-number check.
- **(f)** a bad optional string: `turbo_api` with `user:secret@`, `http://`, a port, a query, an uppercase host, or a
  number; `turbo_team` with an uppercase letter or `_`. Each carries a marker substring (such as `s3cr3t`). Passes the
  object and number checks and reaches the format check.
- **(r)** a broken relation: valid whole numbers that break exactly one of the three relations. Passes every format
  check and reaches the relations.

## Laws

All in `.github/ci/config.test.ts`; all are tests (each is about values, not the shape of code, so no lint fits; the
types are JSDoc, so no type law beyond `tsc` passing).

| Law | What holds                                                                                                                                                                                                                                                      | Inputs                                              | Plant (the wrong product code that turns it red)                                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | A resolved config has every number key at its set value or default, `optional` holding exactly the optional keys set, and `set` exactly the known keys given, in key order; unknown keys change nothing                                                         | (u) (n) (s) (x)                                     | resolve drops `optional` (today's code); `set` lists defaulted keys too; an unknown key (x) lands in `set`                                    |
| C2  | `output` is exactly one `key=value` line per number key, from `values`, and names no optional key, set or not                                                                                                                                                   | (n) (s)                                             | `report` builds `output` from `values` and `optional` together                                                                                |
| C3  | `summary` is the heading, the table head and one row per known key in key order, value as resolved or `unset`, `from` `CI_CONFIG` exactly for keys in `set`; no row holds a `\|` beyond its four, and no newline inside a row                                   | (u) (n) (s) (x)                                     | `report` skips optional keys; or marks every row `default`; or prints `undefined` for an unset key                                            |
| C4  | `lines` hold one `config: ` line per known key, same order and values as the summary rows                                                                                                                                                                       | (n) (s)                                             | the log drops optional keys, or prints `key=` for an unset one                                                                                |
| C5  | A refused config gives `code: 1`, an empty `output`, a summary and one `::error title=CI_CONFIG::` line, both holding the error; neither holds any value from the input                                                                                         | (j) (b) (f) (r)                                     | `report` writes the raw CI_CONFIG or the bad value into the summary; or `output` keeps numbers on a refusal                                   |
| C6  | Each refusal names its cause: (j) says no JSON object, (b) names the number key, (f) names the optional key, (r) names the relation                                                                                                                             | (j) (b) (f) (r)                                     | the format check runs before the number check, so (b) with a bad URL beside it names the wrong key; or a relation is dropped from `relations` |
| C7  | Run as a program (`node config.mjs` via `spawnSync(process.execPath, ...)` with temp `GITHUB_OUTPUT` and `GITHUB_STEP_SUMMARY` files), the files hold exactly `report(resolve(CI_CONFIG)).output` and `.summary`, stdout the lines, and the exit code is `code` | three examples: unset, (n)+(s) set, one (f) refusal | the run block stops appending the summary; or appends the summary only on success                                                             |

C7 uses three fixed examples, not generated ones: it checks the wiring of the run block, which takes no branch on the
input beyond `code`, and each case starts a Node process (about 50 ms). `apt.test.ts` already spawns a process in a
unit test, so this is not a `*.integration.test.ts`: no signal, no launchd, no Electron.

C1 class (x) records today's "unknown keys are ignored". Ticket 2530 flips that row to a refusal; say so in a comment
beside it.

## Files

| File                           | Change                                                                                                                         | Product lines expected    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `.github/ci/config.mjs`        | `resolve` keeps `optional` and `set`; new `report`; run block writes `report`'s texts; header comment says the summary and log | about 45 changed or added |
| `.github/ci/config.test.ts`    | new: laws C1 to C7 and the generators                                                                                          | 0 (about 220 test lines)  |
| `.agents/skills/lead/SKILL.md` | the paragraph and three commands above                                                                                         | about 8 prose lines       |
| `.github/workflows/check.yaml` | none: no conflict with PR 2781                                                                                                 | 0                         |
| `.github/ci/fast-times.ts`     | untouched                                                                                                                      | 0                         |

## Size

1. **Laws.** `config.test.ts`, red on main: C1 (no `optional`, no `set`), C2 to C5 and C7 (no `report`). C6 passes on
   main and stays as a guard. One commit, plants in the body.
2. **Build.** `config.mjs`. One commit; every law green.
3. **Skill.** The lead skill paragraph. One commit; `pnpm lint`.

One pull request, about 1.5 agent hours. Checks: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec vitest run .github/ci/config.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@tea-fabrika/ci`. After merge, the lead reads the first main
run's `config` job log with the skill's commands and checks the run page's summary: the Done-when.

## Is this a setting?

No new choice is a setting: the table's columns and the log prefix are output formats, and no one tunes them.

## What fact is lost if not recorded now

Which keys CI_CONFIG set versus took by default. Today nothing records it, and the live variable sets none of the
current keys (Findings 1). `set` records it from this change on.

## Glossary

No new domain words. "Resolved" is config.mjs's existing word; it is not in a `GLOSSARY.md` and stays code-local.

## Out of scope

- Refusing an unknown key and the PR-body command: ticket https://github.com/kamp-us/tea-fabrika/issues/2530.
- The sev-commander skill: the ticket's first Done-when named it, the narrowed one names only the lead skill.
- Wiring `turbo_api` and `turbo_team` into the turbo job (M9).

## Findings

1. **The live CI_CONFIG sets no current key.** The `config` job of main run 46391550106 (job 141755015692) echoes its
   env: `CI_CONFIG: {"most_integration":5,"most_tooling":6,"limit_integration":17,"limit_tooling":30,"max_parallel":11,"select_timeout_minutes":10,"select_set_timeout_minutes":5,"related_integration_timeout_minutes":20,"related_tooling_timeout_minutes":33}`.
   All nine are keys of the deleted `select` job; config.mjs ignores them, so every value on main is a default. When
   https://github.com/kamp-us/tea-fabrika/issues/2530 refuses unknown keys, every check run fails until the owner
   clears or rewrites the variable. 2530's plan must put that owner step before its merge.
2. **CI_CONFIG's raw text is already public in every `config` job log.** GitHub prints a step's `env:` block in the
   log (same job, the lines above). resolve's rule "never print a value: a URL can carry a user and a password" keeps
   the error clean, but the raw variable is printed anyway. Today the format refuses a URL with a user, so a password
   only shows when someone pastes one by mistake. Not fixed here; the owner should know the rule does not hide it.
3. **Two homes for the cache URL and team.** check.yaml's turbo job writes `TURBO_API` and `TURBO_TEAM` itself, while
   CI_CONFIG's `turbo_api` and `turbo_team` are validated and read by no step (config.mjs's comment says M9). A
   summary that shows a CI_CONFIG `turbo_api` may differ from the URL turbo uses. M9 should pick one home.
4. **The ticket's premise "readable over REST" holds for the log, not the summary** (Doubts first, with the probes).
5. **AGENTS.md's "a skill names no project content" is not what the skills do**: the lead and sev-commander skills
   name `FREEZE`, `sev-fix` and the proxy's refusals. Either the rule or the skills should move.

## Open questions

None the owner must answer for this ticket. The two calls above (log, not summary, for agents; the lead skill as the
home) are made with how sure I am.

## What this plan cannot tell us

- Whether GitHub uploads a step summary written by a step that exits non-zero. Its docs do not say; the refusal row in
  C5 is tested on `report`, not on GitHub. The first refused run shows it.
- Whether GitHub adds a summary API later; if it does, the lead skill can point there instead.
- The exact width of a nine-row table on the run page; it is plain GitHub Markdown, so it should render.
