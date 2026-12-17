# Plan: ci.github.lookback is one exact pattern, so the github settings group has a JSON Schema (ticket 2987)

The kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2987. One pull request, `Closes #2987`, one slice, three files in
`kalfa/ci/src/github/`. It is slice 3 of `.kalfa/quests/settings-json-schema-2804-PLAN.md`, split out of
https://github.com/kamp-us/tea-fabrika/pull/2990, and follows that pull request's shape.

```ts
// The whole idea. Today the 400-day cap is a bare filter, which JSON Schema cannot hold, so the group's schema throws.
// It becomes a second pattern on top of config's duration text: for each unit, the amounts that stay within 400 days.
export const Lookback = Setting.DurationText.check(Schema.isPattern(BOUND))
  .annotate({
    title: "a length of time above zero, at most 400 days",
    description: "Write it as text: ...",
  })
  .pipe(Schema.brand("@kalfa/ci/github/Lookback"));

SettingGroup.jsonSchema(SettingGroup.make("demo", ...GitHubSettings.all), "repo"); // written (today: throws)
// lookback = "401 days"  ->  "ci.github.lookback is not a length of time above zero, at most 400 days. Write it as text: ..."
//                            (today: "ci.github.lookback is not a valid value. Its schema names no rule.")
```

## Doubts, read first

None under 80%. Calls taken so the build can start:

- **The two new laws are A14 and A15, 80%.** Main's highest A law in `kalfa/ci` is A13 (`kalfa/ci/src/Settings.test.ts`,
  ticket 2804); no A14 or higher exists anywhere in `kalfa/ci` (searched). The 2804 plan called the github refusal law
  "A13's github half", but A13 landed as one law over `ci`'s own group only. A second law named A13 in another file
  would make the id mean two things, so the github half is A15. A14 keeps the name the 2804 plan gave it.
- **B2 does not change, 95%.** Its seven refused look-backs (`six`, `Infinity`, `-6 hours`, `99999999999999999 weeks`,
  `999999999999999 weeks`, `401 days`, `0 seconds`) stay in its body as they are, and each is still refused (probed,
  below). A14 holds the stronger claim: the new setting takes a text exactly when today's rule does.
- **The number-range helper is written in `@kalfa/ci`, not taken from config, 85%.** Config's `upTo`
  (`kalfa/config/src/internal/schema.ts:11`) builds the same kind of pattern but is internal, and exporting it is a
  config change (config's lane, ticket 2989's package). No installed package builds number-range patterns
  (`to-regex-range` is not in the lockfile). The helper is about ten private lines. Sharing it is a new-issue
  candidate (Findings 3).

## Searched first

- The ticket and its comment (the lead's start note). The brief: follow
  https://github.com/kamp-us/tea-fabrika/pull/2990; keep B2 as strong; stay out of tickets 2159, 2939 and 2989.
- The 2804 plan's slice 3 (sketch, A13's github half, A14, the 176,868-text probe) and the merged diff's commit
  message on main (`b20313e`).
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/ci/GLOSSARY.md`
  for "lookback|look-back", "duration text", "json schema", "regex|upTo": decision 0089 (a duration is text, "checked
  when the file is read by one pattern, so the editor's JSON Schema takes exactly what the start takes"), 0087 (not
  about this), `kalfa/ci/GLOSSARY.md`'s **Look-back** (no change), two pattern docs that only mention patterns in
  passing.
- Code read on main: `kalfa/ci/src/github/{Settings,Settings.test,Settings.test-support,GitHubBuildHost,
  GitHubBuildHost.test-support,GitHubBuildHost.types.test}.ts`, `kalfa/ci/src/Settings.test.ts` (A11, A13),
  `kalfa/ci/src/BuildHost.test-support.ts` (`SEED`, `between`, `pick`, `text`), `kalfa/ci/package.json` (ajv is
  already a dev dependency, from 2990), `kalfa/ci/README.md:165`, `kalfa/config/src/internal/{duration,schema,check}.ts`,
  `kalfa/config/src/JsonSchema.ts` (`loose`).
- Effect 4.1.3 with the repo's patch (`pnpm-lock.yaml`), read in the installed `src/Duration.ts`: `DURATION_REGEXP`
  (`\s+`, the 16 unit spellings), `parseNanos` and `fromMillisString` (the patch reads every unit from millis up as an
  exact bigint of nanos, so the bound is exact arithmetic, never a float), `toNanosUnsafe` (takes a duration text).
- Other lanes. Open pull requests touching `kalfa/ci/src/github/Settings*`, `kalfa/config/src/internal/{schema,
  duration}.ts` or `kalfa/ci/README.md`: only https://github.com/kamp-us/tea-fabrika/pull/3004 (ticket 2939, clock
  skew), which touches the README. This plan does not touch the README. Ticket 2159 works in `CI.ts` and the
  catch-up path; nothing here.

## The ticket still applies (hand probe)

Run by hand from a scratch file against this tree (deleted after; nothing committed):

```
github group, repo and user, SettingGroup.jsonSchema     THROWS "cannot be written as JSON Schema without loosening it"
lookback = "401 days"   -> "ci.github.lookback is not a valid value. Its schema names no rule."
lookback = "six"        -> "ci.github.lookback is not a valid value. Expected a string matching the RegExp ^(?:(?:0*[1-9]..."
lookback = "Infinity", "0 seconds"   -> the same raw RegExp
```

The second line is the ticket's "a refused lookback names its rule". The third is worse than the ticket says:
`Lookback` loses `DurationText`'s title when it adds a check, so the start prints the whole pattern. The new title and
description fix both.

## How others do it

- **JSON Schema 2020-12 has no bounded duration.** `format: "duration"` is ISO 8601 and only an annotation unless a
  validator opts into format assertion; it has no maximum. The one exact tool for a bound on text is `pattern`. (From
  memory of the 2020-12 validation spec, not re-read this session.)
- **A number range as a pattern is a known trick.** `to-regex-range` (the micromatch family) writes `0..N` as one
  branch per digit position, the same shape as config's own `upTo` for SemVer's safe integers
  (`kalfa/config/src/internal/schema.ts:11`). (From memory of its README.) The repo already trusts the shape: config's
  law that SemVer's schema is exact holds it.
- **Elm and Erlang/OTP** have no settings schema to copy; the nearest is Elm's decoders, which check a bound after
  parsing, as today's bare filter does. JSON Schema cannot run a decoder, which is why decision 0089 asks for a pattern.
- **Effect 4.1.3, read.** `Schema.isPattern` writes `{ pattern }` exactly. A filter with no `toJsonSchema` makes
  config's `loose` refuse the whole group. `Duration.toNanosUnsafe("1 week")` reads a unit with the same parser the
  setting's reader (`GitHubBuildHost.ts:118`, `Schema.DurationFromString`) uses, so the bound and the reader cannot
  disagree about a unit's length.

## The shape

`kalfa/ci/src/github/Settings.ts` (a sketch; the probe ran this shape, with nanos written as `\d+` where the sketch
builds nanos like every other unit):

```ts
/** The longest look-back: 400 days, the longest GitHub keeps a workflow run's logs. ... (as today) */
const LONGEST_LOOKBACK = Duration.days(400);

// The units the duration text takes, one spelling each; `s?` adds the plural.
const UNITS = ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const;

/** Every whole number from 0 below `limit`, no leading zero: the shorter ones by length, the ones of the limit's length digit by digit. */
const below = (limit: bigint): string => ...; // as config's upTo, on `limit - 1`; `[0-d]` for one digit

/** Every fraction of one to three places up to `.digits`, three digits given: for "142", `.0` to `.142` and `.1`, `.14`. */
const fractionUpTo = (digits: string): string => ...;

/** The amounts of one unit within LONGEST_LOOKBACK, leading zeros allowed, as the duration text allows them. */
const within = (unit: (typeof UNITS)[number]): string => {
  // The most, in thousandths of the unit: a fraction has at most three places, so this is the largest amount written.
  const most = (Duration.toNanosUnsafe(LONGEST_LOOKBACK) * 1000n) / Duration.toNanosUnsafe(`1 ${unit}`);
  const whole = most / 1000n;
  const part = most % 1000n;
  const top = part === 0n ? String.raw`${whole}(?:\.0{1,3})?` : String.raw`${whole}(?:\.${fractionUpTo(`${part}`.padStart(3, "0"))})?`;

  return String.raw`0*(?:${below(whole)}(?:\.\d{1,3})?|${top})\s+${unit}s?`;
};

// 400 days is 57.142857 weeks, so weeks stop at 57.142; any 15-digit count of nanos (the duration text's most) is
// under 12 days, so the nanos branch never refuses what the duration text takes.
const BOUND = new RegExp(`^(?:${UNITS.map(within).join("|")})$`, "u");

/**
 * Schema for the look-back: a length of time above zero and at most 400 days, as `6 hours`, in config's duration text.
 *
 * **Details**
 *
 * Two patterns, so the editor's JSON Schema holds both: the duration text refuses `Infinity`, a negative length and
 * zero, and `BOUND` refuses each unit's amounts past 400 days, so `list` never looks forward and never reaches a date
 * out of range.
 */
export const Lookback = Setting.DurationText.check(Schema.isPattern(BOUND))
  .annotate({
    title: "a length of time above zero, at most 400 days",
    description:
      "Write it as text: a number above zero, white space and a unit from nanos to weeks, such as 6 hours. It is at most 400 days, the longest GitHub keeps a run, and a fraction has at most three places.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/Lookback"));
```

The `Option` import goes. `Duration` stays. Nothing else in the file changes; `Values`, `all`, the setting's own
description and default do not change. `GitHubBuildHost.ts:118` still decodes the text with
`Schema.DurationFromString`.

Probed (scratch file, this tree, the installed Effect): the probed `BOUND` is 1,293 characters. With
`DurationText`, it agreed with today's rule on 63,247 texts: every unit spelling, each limit and its neighbors, 0 to 2
leading zeros, 13 kinds of places, and 4,000 random amounts up to 1.3 times each limit. Zero differences. The group
wrote for both files, and ajv 8.20.0's 2020-12 validator compiled from each agreed with the setting on all 63,247.
`57.142 weeks`, `400 days`, `400.000 days` and `34560000000000 micros` taken; `57.143 weeks`, `400.001 days`,
`34560000000000.001 micros` refused, by both.

## One value traced: `lookback = "400.5 days"` in the repo file

```toml
[ci.github]
workflow = "check.yaml"
lookback = "400.5 days"
```

1. The editor reads the group's JSON Schema: `ci.github.lookback` is a string with two patterns. The duration text's
   takes `400.5 days`. In `BOUND`, the days branch takes 0 to 399 with up to three places, or `400` with only zero
   places; `400.5` is neither. The editor marks the line.
2. At start, the TOML reader gives `"400.5 days"`. `DurationText`'s pattern passes; `BOUND` fails.
3. Config's `wanted` (`kalfa/config/src/internal/check.ts:224`) finds the title and description: "ci.github.lookback
   is not a length of time above zero, at most 400 days. Write it as text: ... at most 400 days ...". Reason
   `invalid`, with the file and line. Today: "is not a valid value. Its schema names no rule."
4. Had the file said `57.142 weeks`: both patterns pass, the start gives `lookback: "57.142 weeks"`, and the host reads
   it as 399.994 days through `Schema.DurationFromString`, as today.

## Generators

Draws use `SEED`, `between`, `pick` from `kalfa/ci/src/BuildHost.test-support.ts`. The github test files already use
(c) and (d) for branch prefixes (an older plan's classes), so this plan's classes are (k), (l), (m).

- **(k)** the edges, the same list every run: each of the 16 unit spellings; amounts 1, half the unit's whole limit,
  the whole limit, one below and one above; each with no places, `.0`, `.000`, `.001`, `.1`, `.14`, `.142`, `.143`,
  `.15`, `.5`, `.999`; each with 0 to 2 leading zeros; parts of one (`0.5`, `0.001`, `00.9`); the limit with a tab and
  with two spaces in place of the space; `999999999999999 nanos` (the most digits the duration text takes). Almost all
  pass `DurationText`, so they reach `BOUND`. Built once, at module level.
- **(l)** drawn texts that reach `BOUND`: a unit spelling, an amount from 0 to 1.3 times the unit's limit (a bigint
  draw for micros and nanos, whose limits pass 2^53), 0 to 3 places, 0 to 2 leading zeros, and white space from a
  space, a tab and two spaces.
- **(m)** texts refused before `BOUND`, by the duration text: B2's seven (`six`, `Infinity`, `-6 hours`,
  `99999999999999999 weeks`, `999999999999999 weeks`, `401 days`, `0 seconds`; the last but one and `401 days` reach
  `BOUND`), plus `1.5 nanos` and `1.0001 days`.

The oracle is today's rule, moved into `kalfa/ci/src/github/Settings.test-support.ts` as `boundedRule`:
`Schema.is(Setting.DurationText)(text)` and `Schema.DurationFromString` decodes it to at most `Duration.days(400)`.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Kind           | Inputs            | Plant (wrong product code that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                            | File                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A14, lookback is one exact pattern: `Schema.is(Lookback)` takes each text of (k), (l) and (m) exactly when `boundedRule` does; for a group of `Settings.all`, `SettingGroup.jsonSchema` is written for both files, and ajv's 2020-12 validator compiled from it takes `{ ci: { github: { workflow, lookback } } }` (the repo file) and `{ ci: { github: { lookback } } }` (the user file) exactly when `boundedRule` takes the text                                                                                                                                                                                     | test, property | (k) (l) (m)       | keep today's bare filter: `jsonSchema` throws, red; weeks' fraction up to `.143`: `57.143 weeks` taken, red; days' top as `400(?:\.\d{1,3})?`: `400.001 days` taken, red; `below` on `limit` in place of `limit - 1`: `400.5 days` taken, red; bound from 401 days: `400.5 days` taken, red; drop `0*`: `0400 days` refused, red; ` ` in place of `\s+`: `400\tdays` refused, red; drop `s?`: `1 days` refused, red; leave nanos out of `UNITS`: `5 nanos` refused, red | kalfa/ci/src/github/Settings.test.ts |
| A15, every github refusal names its rule: for each setting of `Settings.all`, a refused value (each of (m) and the named edges `400.5 days`, `400.001 days`, `57.143 weeks`, `34560000000000.001 micros` for the look-back, so the start runs about a dozen times a draw, not once per text of (k); B2's refused workflow, page size and prefix values for the rest) stops the start, reason `invalid`, with a fault that holds the setting's name and not "Its schema names no rule."; each refused look-back's fault holds "ci.github.lookback is not a length of time above zero, at most 400 days" and not "RegExp" | test, property | (m), edges of (k) | drop `Lookback`'s `.annotate`: `401 days` says "names no rule" and `six` prints the RegExp, red; a title with no description: the fault's tail falls back to the issue and prints the RegExp, red                                                                                                                                                                                                                                                                       | kalfa/ci/src/github/Settings.test.ts |
| B2 (unchanged): the github settings read back; its seven refused look-backs still stop the start naming the key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test, property | as today          | as today: "drop the bound of 400 days, so `999999999999999 weeks` passes: red" now means drop `BOUND`                                                                                                                                                                                                                                                                                                                                                                   | kalfa/ci/src/github/Settings.test.ts |

Lint, type or test: each law reads what a schema takes, writes or says, which no lint rule sees, so each is a test.
The value type does not change: `Lookback` is still a branded string, and T1 (`GitHubBuildHost.types.test.ts:20`)
already holds that a plain string does not compile as one. No new type law.

A14 compiles with `new Ajv2020({ strict: false })` from `ajv/dist/2020.js`, as A11 does in the same package (ajv is a
2020-12 validator with `u` patterns by default; Effect's own reader would do too, but one validator per package reads
better). The group is `SettingGroup.make("demo", ...Settings.all)`, as the test support's `started` makes it.

## Files

| File                                         | Product lines expected | What                                                                                                                                                     |
| -------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ci/src/github/Settings.ts              | about +35, -10         | `UNITS`, `below`, `fractionUpTo`, `within`, `BOUND`; `Lookback` as two patterns with a title and description; `Lookback`'s doc; the `Option` import goes |
| kalfa/ci/src/github/Settings.test-support.ts | 0 (about 50 test)      | `boundedRule`; classes (k), (l) as an `Arbitrary`, (m); header comment names the classes                                                                 |
| kalfa/ci/src/github/Settings.test.ts         | 0 (about 70 test)      | A14, A15; header comment names them; B2's body untouched                                                                                                 |

Nothing in `kalfa/config`, `kalfa/ci/README.md` (line 165 already says "at most 400 days"), `GitHubBuildHost*`,
`CI*.ts`, `package.json` or the lockfile. No changeset (the repo has none).

## Size

1. **ci.github.lookback is one pattern.** The three files above. Lands whole: about 25 product lines net, 120 test
   lines, one agent hour. After it, every settings group in `@kalfa/ci` writes its JSON Schema.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/ci/src/github/Settings.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ci`, and at the end `--affected` and `pnpm check`. The
worktree's `node_modules` predates 2990's ajv link (the probe found `ajv` unresolved from `kalfa/ci`), so the builder
runs `pnpm install` first.

## New names

None for a glossary. **Look-back** is in `kalfa/ci/GLOSSARY.md` already. `UNITS`, `below`, `fractionUpTo`, `within`
and `BOUND` are private; `boundedRule` is test support.

## What this cannot tell us

- The probe compared 63,247 texts (the 2804 probe, 176,868), not every text. A14 holds the edges by name and draws the
  rest each run.
- ajv and config's start agree; other editors' validators were not run. The pattern is plain `u`-flag syntax, the same
  kind `DurationText` already ships.
- The nanos branch as the sketch builds it (like every other unit) was not probed; the probe wrote nanos as `\d+`.
  A14's `999999999999999 nanos` and `5 nanos` hold it.
- A setting given by an environment variable or a flag goes through the same schema; no law covers a variable for the
  look-back today, and none is added.

## Open questions

None for the owner. For the lead, with leans taken: A14 and A15 as the names (80%), B2 untouched (95%), the helper
written in ci (85%), ajv for A14 (90%), README untouched (90%).

## Findings

New-issue candidates, outside this ticket. None is fixed here.

1. **Workflow and branch-prefix refusals print the raw pattern.** `ci.github.workflow = "a.json"` stops the start with
   "ci.github.workflow is not a valid value. Expected a string matching the RegExp ^[A-Za-z0-9_.-]+\.ya?ml$."; a bad
   `ci.github.branch-prefix` prints `^[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$` the same way (probed). Neither says "names no
   rule", so A15 passes them, but a person reads a regex. A title and description on `Workflow`
   (`kalfa/ci/src/github/Settings.ts:19`) and `BranchPrefix` (`kalfa/ci/src/github/Branch.ts`) would fix it. Its own
   `@kalfa/ci/github` ticket.
2. **`DurationText`'s `message` is never read by config.** `DurationText` passes `{ message: "Expected ..." }` to
   `isPattern` (`kalfa/config/src/internal/duration.ts:22`), but config's `rule` reads only a filter's `expected`
   (`kalfa/config/src/internal/check.ts:201`). So any setting that adds a check to `DurationText` and loses its title
   prints the raw pattern, as today's `lookback = "six"` does (probed). A config ticket; ticket 2989 is in the same
   package, not the same bug.
3. **The number-range pattern is written twice.** Config's `upTo` (`kalfa/config/src/internal/schema.ts:11`) and this
   plan's `below` build the same shape. If a third bounded setting comes, config could export one helper (or a
   `Setting.DurationText` bound, such as `DurationText.atMost(Duration.days(400))`) so each package stops writing its
   own. A config ticket, weighed against keeping config small.
