# Plan: ticket 2530, config.mjs refuses a CI_CONFIG key it does not know

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2530, scope from its 2026-11-30 triage comment. Today's tooling
(today's CI, `.github/`), serving both versions. Built on ticket 2532's unmerged PR
https://github.com/kamp-us/tea-fabrika/pull/2791 (branch `fabrikalfa/ci-config-summary`), whose `config.test.ts` this
plan extends.

**Names follow 2791 as it lands.** 2791's fix round renames one of config.mjs's two `optional` names (the key-to-format
map, or the `optional` field of a resolved config) and reshapes generators (b), (f) and (r) in `config.test.ts`. This
plan says "the number map" for `defaults` and "the optional-key map" for the key-to-format map; `optional` in code
below means that map, under whatever name lands. The builder merges the updated 2791 branch first and uses its names
and its generators' shapes.

```js
// The whole idea, as a sketch: one more check in resolve, right after "is it a JSON object".
resolve('{"most_tooling":6,"turbo_test_concurrency":1}')
// today => { _tag: "resolved", ... }            most_tooling ignored without a word
// after => { _tag: "refused",
//            error: 'CI_CONFIG repository variable holds 1 key config.mjs does not know ("most_tooling"); remove it, or add it to defaults or optional in .github/ci/config.mjs' }
```

## Doubts first

No call below is under 80%. The one hard fact: **this change fails every CI run until the owner clears CI_CONFIG.**
The live variable holds nine keys of the deleted `select` job and no current key (2532 plan, Findings 1, read from the
`config` job log of main run 46391550106). From this change on each of them is refused. The merge waits for the owner
step in `## The pull request body` below, and this pull request's own `config` job is red until then, so its laws are
shown green by a local run (`## Size`, slice 4).

## The answer

1. `resolve` in `.github/ci/config.mjs` gets one check after the JSON-object check: every key of the object must be an
   own key of the number map (`defaults`) or the optional-key map. If not, it refuses, and the error gives the count of unknown keys and quotes
   each unknown key that is a plain name, sorted. It never quotes a value, and never quotes a key that is no plain
   name.
2. `report` needs no change: a refusal already writes no output, its error to the summary and one `::error` line.
3. The pr skill's "In this repo" list gets a `## Config to set` bullet with the check command,
   `CI_CONFIG='<json>' node .github/ci/config.mjs`. The lead skill's "Cloud sessions" sentence on owner steps points
   at it.
4. `config.test.ts` moves class (x) from "resolves" to "refused" (laws C1 and C3 stop drawing it), adds the classes
   that reach the new check to the refusal laws C5 and C6, adds law C8 for the error's list, and gives C7 two more
   scenarios.

## How others do it

- **JSON Schema** says it with `additionalProperties: false`: any property not in `properties` fails validation
  (https://json-schema.org/understanding-json-schema/reference/object#additionalproperties).
- **Effect Schema 4.1.3** (the lockfile's version) has the same switch as a parse option: `onExcessProperty`,
  `"ignore"` by default, `"error"` to refuse (`effect/dist/SchemaAST.d.ts`, lines 399 and 447 of the installed
  package). config.mjs cannot import it: it runs on the runner's own Node with no install (its header says why), so
  this is the hand-written form of `onExcessProperty: "error"`.
- **Zod's `.strict()`** refuses unknown keys and lists all of them in one issue ("Unrecognized key(s) in object:
  'a', 'b'", https://zod.dev/api#zstrictobject). One error with every unknown key is the model for this one: the
  owner clears the nine stale keys after one failed run, not nine.
- **Kubernetes** `kubectl apply --validate=strict` fails on an unknown field
  (https://kubernetes.io/docs/reference/using-api/api-concepts/#field-validation), and Terraform fails on an
  "Unsupported argument". Both are tools where config is typed by hand, as CI_CONFIG is.
- **Elm goes the other way**: `Json.Decode.field` reads the fields it names and ignores the rest
  (https://package.elm-lang.org/packages/elm/json/latest/Json-Decode#field). That fits a decoder of data another
  program wrote. CI_CONFIG is typed by a person into a web form with no type check, so an unknown key is almost
  always a typo or a stale key, as the sev of 2026-11-28 showed. Erlang/OTP's `application` env also keeps unknown
  keys without a word; same reason to differ.
- **In this repo**: the refusal reuses config.mjs's existing refusal path and its rule "never print a value". No new
  helper: `Object.hasOwn` (Node 16.9+) and `Array.prototype.toSorted` (Node 20+), both built in on the runner's Node;
  `config.test.ts` already uses `toSorted`.

## The shape

config.mjs stays plain `.mjs` with JSDoc types, so no Effect Schema here. Sketch, placed right after the object check
and before the number check:

```js
// A key printed in an error: letters, digits, _ and -, at most 64. Anything else (a space, a quote, a newline, a
// colon) could break the one ::error line or the summary's Markdown, so such a key is counted, never shown.
const PLAIN = /^[A-Za-z0-9_-]{1,64}$/;

const unknown = Object.keys(given).filter((key) => !Object.hasOwn(defaults, key) && !Object.hasOwn(optional, key)); // `optional`: the optional-key map, as named after 2791

if (unknown.length > 0) {
  const shown = unknown.filter((key) => PLAIN.test(key)).toSorted();
  // ... build the error from unknown.length and shown (wording below) ...
  return { _tag: "refused", error };
}
```

The error, as the laws pin it (exact wording is the builder's within these):

- It starts `CI_CONFIG repository variable holds <n> key` (`key` or `keys`), where `<n>` is the count of unknown keys.
- It holds each key of `shown`, in double quotes, in sorted order, and no other double-quoted text.
- When some keys are not shown, it says how many and that they are no plain name.
- It ends with what to do: remove them, or add each to the number map or the optional-key map in
  `.github/ci/config.mjs`, by the names those maps have in the code.

Example with the live value: `CI_CONFIG repository variable holds 9 keys config.mjs does not know ("limit_integration",
"limit_tooling", "max_parallel", "most_integration", "most_tooling", "related_integration_timeout_minutes",
"related_tooling_timeout_minutes", "select_set_timeout_minutes", "select_timeout_minutes"); remove them, or add each
to defaults or optional in .github/ci/config.mjs` (the two map names as they stand after 2791).

Calls, each one line with how sure:

- **`Object.hasOwn`, not `in`.** `"constructor" in defaults` and `"__proto__" in defaults` are both `true` (checked
  with Node in this session), so `in` lets `{"constructor":1}` through. Class (p) holds this. Sure: 95%.
- **Every unknown key in one error, sorted**, as Zod does, so one failed run tells the owner the whole list. Sorted
  makes the text the same whatever order the JSON had. Sure: 85%.
- **Unknown keys are checked first**, before numbers, strings and relations. A config with a stale key and a bad
  number names the stale key. Either order is defensible; first keeps the checks in "shape, then values" order, as
  2532's plan left room for. Class (xb) pins it. Sure: 80%.
- **A key that is no plain name is counted, never shown.** This is for the log line and the Markdown table, not for
  secrecy: GitHub already prints the raw CI_CONFIG in the job log's env block (2532 plan, Findings 2), so printing a
  key name adds nothing a reader cannot already see. Every key the two maps hold is plain. Sure: 80%.
- **The error suggests the fix in the repo too** ("or add each to" the two maps), because a new tunable is
  added there first; the key is then known on the next run. Sure: 85%.

## One value traced through

CI_CONFIG on GitHub: the live value, `{"most_integration":5,"most_tooling":6,...,"select_set_timeout_minutes":5}` (nine
keys, all numbers).

1. The `config` job runs `node .github/ci/config.mjs` with `CI_CONFIG` in its env.
2. `resolve` parses an object. The new check finds nine keys that are own keys of neither map.
   All nine are plain, so `shown` is all nine, sorted.
3. It returns `{ _tag: "refused", error: "CI_CONFIG repository variable holds 9 keys config.mjs does not know (...)" }`.
   No value (`5`, `6`, ...) is in it.
4. `report` returns `code: 1`, `output: ""`, the summary `### CI_CONFIG, refused` with the error, and one line
   `::error title=CI_CONFIG::<error>`.
5. The run block writes the summary, prints the line to stderr, and exits 1. The `config` job fails, so the `turbo`
   job (it `needs: [config]`) never starts and the run is red.
6. The owner deletes CI_CONFIG. The next run: `resolve(undefined)` is every default, the job is green, and its log
   holds nine `config: <key>=<default> (default)` lines.

## The skills' text

**`.agents/skills/pr/SKILL.md`**, the "In this repo" list, a new bullet after `## New names` (about 6 lines):

````md
- **`## Config to set`**, when the change needs a repository variable a person sets by hand, such as `CI_CONFIG`: the
  owner step, the exact JSON, and the command that checks it with the code CI runs, on any machine with Node:

  ```sh
  CI_CONFIG='<json>' node .github/ci/config.mjs
  ```

  It prints one `config:` line per key and exits 0, or prints the error and exits 1. If the merge would turn CI red
  before the owner step, the section says so and the merge waits for it.
````

**`.agents/skills/lead/SKILL.md`**, "Cloud sessions": the sentence "A ticket that needs one of those names it as an
owner step up front." gains "and in its pull request body's `## Config to set`, as the pr skill says." (1 line).

Why the pr skill holds the command: it is the skill whose job is the PR body, and its "In this repo" list is where
this repo's extra body sections live (`## New names`). The lead skill has no PR body section, so it gets a pointer,
not a copy. The ticket's comment says "the lead skill's PR body guidance"; this is the closest true reading. Sure:
80%. Naming a repo path in a skill goes against `AGENTS.md`'s "a skill names no project content", but the lead skill
already names `CI_CONFIG`, `check.yaml` and the `config` job (2532 plan, Findings 5); this follows that practice.

## The pull request body

The builder writes it with the pr skill. It must hold this section, above `## Merge Danger`:

````md
## Config to set

**Owner step, before merge:** delete the `CI_CONFIG` repository variable (Settings, Secrets and variables, Actions,
Variables; or `gh variable delete CI_CONFIG`), or set it to `{}`. Today it holds nine keys of the deleted `select`
job and no current key, so every value CI uses is already a default: clearing it changes nothing on main today. After
this merges, any of those keys fails every check run.

Check:

```sh
CI_CONFIG='{}' node .github/ci/config.mjs   # exits 0, nine `config:` lines, all (default)
```

This pull request's own `config` job stays red until the variable is cleared; that is the change working. Do not
merge before it is cleared and a new run of this pull request is green.
````

Evidence in the body: the local law run (slice 4), and the command run on the live value (exit 1, the error line)
and on `{}` (exit 0, nine lines).

## Generators

The existing classes in `config.test.ts` stay: (u) unset, (n) valid numbers, (s) valid strings, (j) no JSON object,
(b) bad number, (f) bad string, (r) broken relation. Changed and new:

- **(x)** plain unknown keys (changed: now refused, not resolved): 1 to 4 keys from the existing `unknownKey`
  arbitrary (the live names plus `[a-z][a-z_]{0,14}` minus known keys), each value any JSON value or a string holding
  `MARKER`, beside (n) and (s). Passes the object check and reaches the new check.
- **(p)** prototype names: 1 or 2 of `constructor`, `toString`, `__proto__`, `hasOwnProperty`, `valueOf`,
  `isPrototypeOf`, beside (n) and (s), values as (x). Plain, so they are shown. Passes the object check and reaches the
  new check; an `in` check lets them through. `JSON.stringify(Object.fromEntries(...))` keeps an own `__proto__` key
  (checked with Node in this session), so `asText` builds them as it builds the rest.
- **(q)** keys that are no plain name, each holding `MARKER`: `https://user:${MARKER}@example.com`, `${MARKER} key`,
  `${MARKER}\n::warning::x`, `"${MARKER}"`, `${MARKER}|x`, and `${MARKER}` followed by 59 `a`s (plain letters, 65 long),
  plus the empty key `""`. Mixed 0 to 2 of these with 0 to 2 of (x), at least one key in all. Reaches the new check;
  only a check that hides them keeps the marker, a newline and a `|` out of the error.
- **(xb)** (x) beside one bad entry from (b) or (f) instead of valid numbers and strings, in whatever shape 2791's
  fix round gives those generators (if they now keep the bad value on the case, (xb) carries it too, unused). Passes the object check,
  and reaches both the new check and a later one; the new check must win.

Each refused class carries `unknown: readonly string[]` (every unknown key it holds) next to `names` (the known keys
the error must name). For (x), (p), (q) and (xb), `names` is empty.

## Laws

All in `.github/ci/config.test.ts`, run with `fc.assert` and `OPTIONS` (seed 2532, `runsFor`) as the file does today.
All are tests: each is about values, and the types are JSDoc, so no lint or type law fits.

| Law | What holds | Inputs | Plant (the wrong product code that turns it red) |
| --- | --- | --- | --- |
| C1 (changed) | A config with only known keys resolves, as today | (u) (n) (s); (x) removed, and the comment beside it | the new check tests against `defaults` alone, so every (s) config is refused |
| C3 (changed) | The summary table, as today | (u) (n) (s); (x) removed | as above |
| C5 (more classes) | A refusal writes no output, one `::error` line, and no value from the input | adds (x) (p) (q) (xb) | the error quotes every unknown key raw: a (q) key puts the marker in, and its newline makes two lines |
| C6 (more classes) | A refusal names its cause's known keys, and for an unknown-key refusal none | adds (x) (p) (q) (xb) | the unknown check runs after the number check, so (xb) names the bad number key |
| C8 (new) | An unknown-key refusal starts `CI_CONFIG repository variable holds <n> key`, with `<n>` the count of unknown keys; its double-quoted strings are exactly the plain unknown keys, sorted; it names no key that is no plain name | (x) (p) (q) (xb) | today's code (no check: resolves); `key in defaults` (lets (p) through); only the first unknown key quoted; keys in input order, not sorted; a (q) key counted as shown |
| C7 (two scenarios more) | Run as a program, the files, the log and the exit code are `report(resolve(...))`'s | adds: the live nine-key value (exit 1, one stderr line); `{}` with no `GITHUB_OUTPUT` or `GITHUB_STEP_SUMMARY` set, as the skill's command runs on a laptop (exit 0, the lines on stdout, no file written); and drops `most_tooling` from the "numbers and strings set" scenario | the run block appends to `process.env["GITHUB_OUTPUT"]` without checking it is set, so the laptop run throws |

C8 reads quoted strings with `/"([^"]*)"/g`. That works because a plain key holds no `"`, and the law also checks no
other quoted text is in the error. C7's laptop scenario is green on the base (the run block already checks the env);
it guards the command the skill now tells people to run. Red on the base: C5, C6 and C8 on the new classes, and C7's
live-value scenario.

**For the lead's test-diff read:** C1 and C3 stop drawing (x). That is not a loosened law: 2532 marked (x) in C1 as
the class this ticket flips, and (x) moves into C5, C6 and C8, where it is refused. The PR body says so.

## Files

| File | Change | Product lines expected |
| --- | --- | --- |
| `.github/ci/config.mjs` | `PLAIN`, the unknown-key check in `resolve`; header and `resolve` doc comments say unknown keys are refused | about 20 |
| `.github/ci/config.test.ts` | classes (x) moved, (p) (q) (xb) new, C8 new, C1 C3 C5 C6 C7 as the table says | 0 (about 90 test lines) |
| `.agents/skills/pr/SKILL.md` | the `## Config to set` bullet | about 8 prose lines |
| `.agents/skills/lead/SKILL.md` | the pointer in "Cloud sessions" | 1 prose line |
| `.github/workflows/check.yaml` | none | 0 |
| `.github/ci/fast-times.ts` | untouched | 0 |

No new script.

## Size

1. **Laws.** `config.test.ts` as the table says; C5, C6 and C8 red on the new classes, C7's live-value scenario red.
   One commit, plants in the body.
2. **Build.** `config.mjs`. One commit; every law green.
3. **Skills.** The pr skill bullet and the lead skill pointer. One commit; `pnpm lint`.
4. **Local proof, since CI's `config` job is red until the owner step.** Run and paste into the PR body's Evidence:
   `nice -n 15 pnpm exec vitest run .github/ci/config.test.ts`, then
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@tea-fabrika/ci`, then the skill's command on `{}` and on the
   live nine-key value (in the 2532 plan's Findings 1). Every other CI job is skipped, not passed, while `config` is
   red, so this local run is the only green the laws have until the variable is cleared.

One pull request, about 1 agent hour. Order of landing: PR 2791 merges first, then this branch is rebased on main.
The owner clears CI_CONFIG (before or after 2791; clearing is safe on today's main). The rebase push starts a fresh
run (a cloud session cannot start one by hand); its `config` job must be green, then the lead lands it. If the owner
step comes after the rebase, the lead pushes again or uses "Update branch" to get a new run.

## Is this a setting?

No. Refusing unknown keys is the schema's rule (ADR 0099: "checked against a schema kept in the repo"), not a value
anyone tunes. `PLAIN`'s cap of 64 is a print guard, not a tunable.

## What fact is lost if not recorded now

None. The refusal writes no new data; it stops stale keys from hiding.

## Glossary

No new domain words. "Unknown key" and "plain name" stay code-local to config.mjs, as "resolved" did in 2532.

## Out of scope

- Hiding CI_CONFIG's raw text from the job log's env block (2532 plan, Findings 2).
- The sev-commander skill.
- Wiring `turbo_api` and `turbo_team` into the turbo job (M9).

## Findings

1. **The 2532 plan says its laws use `it.prop` from `@effect/vitest`; the test it shipped uses `fc.assert` with
   fast-check 4.10.2** (`.github/ci/config.test.ts`, the `law` helper; `.kalfa/quests/t2532-config-summary-PLAN.md`,
   `## Generators`). The code is right for a plain `.mjs` with no Effect; the plan's sentence is behind it. This plan
   follows the code.
2. **No skill said where a PR body puts an owner step for a repository variable** before this change, though the
   ticket says "every `## Config to set` section": `rg -i "config to set" .agents` found nothing on this branch. This
   pull request adds it, so it is fixed here, not filed.
3. **2532's Findings 2 still holds and matters more now**: the refused run's log shows the error with key names only,
   but the env block above it shows the whole CI_CONFIG, values included. Anyone tempted to paste a URL with a
   password into CI_CONFIG should know the log is public either way.

## Open questions

None for the owner. The owner step (clear CI_CONFIG) is already being asked for, and the merge waits on it. The calls
above are made with how sure I am.

## What this plan cannot tell us

- Whether other repository variables or workflows read CI_CONFIG's stale keys. A search of `.github/` on this branch
  finds `vars.CI_CONFIG` only in check.yaml's `config` job, but a workflow on another branch could read it.
- Whether GitHub keeps showing a step's `env:` block in logs; the "not for secrecy" call leans on it.
- How the error reads on the run page for nine keys: it is one long line, plain Markdown, and should wrap.
