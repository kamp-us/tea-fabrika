# Plan: @kalfa/config, one schema for duration text above zero (ticket 2712)

## Amendment: the git slice is a follow-up ticket

The lead decided against the git edge for this pull request. `@kalfa/git` keeps no kalfa imports and ranks lowest, as
`kalfa/AGENTS.md` and law K1 say. This pull request is slices 1 and 2 only: `kalfa/config` and
`kalfa/codehost/src/Settings.ts`. Slice 3 (git's `Settings.ts`, G9, K1, `kalfa/git/package.json`, `pnpm-lock.yaml`,
`layer-rules.json`, `boundary-rules.json`, the git README, `kalfa/AGENTS.md`) moves to a follow-up ticket, so the
ticket's "two copies" stay until then: git keeps its own `TimeText`.

The body's fallback, "git keeps its copy, now held equal to config's by a law in codehost", is not built. Git's copy
reads a different rule today (it takes `1.5 nanos`, `0.0001 seconds` and 16-digit amounts, which config refuses), so a
law holding them equal is red until git itself changes, and that change is the follow-up's.

This is the kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2712, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2701 (merged). One pull request, `Closes #2712`, three slices. It touches
`kalfa/config`, `kalfa/codehost/src/Settings.ts` and `kalfa/git`, plus the import-order files the git edge needs (see
Doubts).

```ts
// The whole idea, a sketch. One schema, in @kalfa/config, that both packages use. It is one pattern, so it also has
// an exact JSON Schema form, which a bare `Schema.makeFilter` does not.
import { Setting } from "@kalfa/config";

export const grantLasts = Setting.make("codehost.grant.lasts", Setting.DurationText).pipe(
  Setting.withDefault("1 hour"),
);

// git's limits, a plain Struct (git declares no `Setting`):
const Limits = Schema.Struct({
  /* counts */ time: Setting.DurationText,
  remote: Setting.DurationText /* ... */,
});

Schema.is(Setting.DurationText)("1.5 hours"); // true
Schema.is(Setting.DurationText)("0 seconds"); // false: not above zero
Schema.is(Setting.DurationText)("Infinity"); // false: not finite
Schema.is(Setting.DurationText)("0.4 nanos"); // false: Effect reads it as zero (today's copies refuse it too)
Schema.is(Setting.DurationText)("1.5 nanos"); // false: nanos take a whole number (today's copies take it)
```

## Doubts, read first

Two calls are under 80%. Each lean is taken, so the build can start.

- **`@kalfa/git` imports `@kalfa/config`, 70%.** This is the lane's call, and the plan builds it. But it walks back
  three written things, and the lead should know before the build starts:
  1. `kalfa/AGENTS.md`: "Source control (`@kalfa/git`) imports no kalfa package and ranks lowest." That page says its
     rules are guidelines a reviewer may break "with a reason", and "each new edge needs a reason". The reason here: one
     rule for duration text, so a file that git and codehost both read is checked the same way.
  2. Law K1 in `kalfa/git/src/Package.test.ts`: "the manifest names no workspace package, has no dependencies". The
     `kalfa-git-kill-wait` plan kept git off `Setting.make` for this reason, citing decision 0047. K1 must change. That
     file is also changed by open PR https://github.com/kamp-us/tea-fabrika/pull/2702 (its K2), so one of the two
     rebases. The K1 edit is about 6 lines, in a different test from 2702's.
  3. The import order in `layer-rules.json` and `boundary-rules.json` (root files, another lane's): `kalfa-git` moves
     from layer 0 to 2 and imports `kalfa-config`; `kalfa-codehost` moves 2 to 3 and `kalfa-codehost-github` 3 to 4,
     since each must rank above what it imports. Plan L4 of `kalfa-git-read-PLAN.md` planted exactly this import as
     the break that must turn `lint:layers` red; that plant is now a wanted change.

  Decision 0047 itself still holds: "usable alone in any repo" is met, since `@kalfa/config` is a plain library any
  repo can install (decision 0049 rejected a named tier of packages that import nothing). Decision 0057 read 0047
  more strictly for Secrets and Permissions, but that was about knowing another domain's types, not a shared plain
  library. If the lead would rather keep git standalone, slice 3 drops out whole: git keeps its copy, now held equal to
  config's by a law in codehost (which imports both). The cost of that path: two copies stay, which is what the ticket
  set out to end.

- **The rule is a pattern, a little narrower than what Effect reads, 75%.** Today's copies run
  `Schema.DurationFromString` and test the result. That check has no JSON Schema form, so
  `SettingGroup.jsonSchema` throws for any group with such a setting (see Findings 1). The repo's way is an exact
  pattern (`internal/window.ts`, `internal/schema.ts`). An exact pattern for "Effect reads it as finite and above
  zero" is not readable: a fraction of a minute rounds to zero nanoseconds below 0.5/6e10, a repeating decimal. So the
  rule is a plain pattern whose every text Effect reads as finite and above zero, and which takes every text a person
  writes. It refuses three kinds of text that Effect would read: a fraction of a nano (`1.5 nanos`), more than three
  decimal places (`0.0001 seconds`), and more than 15 digits from the first nonzero one. Nothing in the repo writes
  any of these today (searched every duration text in `kalfa/git/src` and `kalfa/codehost/src`).

## What changes, in one paragraph

`@kalfa/config` exports `Setting.DurationText`: a `Schema.String` with one `Schema.isPattern` check and a title and
description, so a refusal names the rule in words. `kalfa/codehost/src/Settings.ts` and `kalfa/git/src/Settings.ts` use
it and lose their own `isDurationText` and its `makeFilter`. Git gains `@kalfa/config` as a dependency. Each value
stays plain text, decoded with `Schema.DurationFromString` where it is read, as decision 0089 says; no reader changes.
The config README's example, which teaches the bare `makeFilter` that `jsonSchema` refuses, uses the new schema.

## Searched first

- Ticket 2712 and its comments (none). The brief: PR 2701 merged (main `3796499`, merged into this branch).
- `rg -il "duration|length of time|DurationFromString"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
  `.kalfa/runbooks` and each `GLOSSARY.md`: decision 0089 (a duration is text, checked with
  `Schema.DurationFromString` when read and decoded where used); patterns `effect-reach-for-what-ships`,
  `effect-state-and-time` (neither rules on setting text). `rg -i "usable alone|alone"` in decisions: 0047, 0049, 0057. `kalfa/AGENTS.md` (import order). No glossary has "duration text".
- Earlier plans: `kalfa-config-command-PLAN.md` (W1: the quiet window is one pattern "so `jsonSchema` never throws"),
  `kalfa-git-kill-wait-PLAN.md` (git stays off `Setting.make` because of K1), `kalfa-git-read-PLAN.md` (L4).
- Installed versions from `pnpm-lock.yaml`: `effect` 4.1.3 (patched). Read in its source:
  - `src/Duration.ts:246`: `DURATION_REGEXP = /^(-?\d+(?:\.\d+)?)\s+(nanos?|micros?|millis?|seconds?|minutes?|hours?|days?|weeks?)$/`,
    plus `"Infinity"` and `"-Infinity"` by name (`fromInputUnsafe`, line 275).
  - `parseNanos` (line 58) rounds a fraction to whole nanoseconds, ties away from zero, with `BigInt`, so `0.4 nanos`
    is zero and a huge `nanos` amount stays finite. `fromMillisString` (line 77) multiplies `Number(text)` by the
    unit, so a millis-or-larger amount past about 1.8e308 milliseconds is `Infinity`.
  - `Duration.isPositive` (line 594) is true for `Infinity`, so "above zero" alone is not "finite".
  - `Schema.isPattern` (`src/Schema.ts:6932`) writes `{ pattern }` as JSON Schema only when the flags match
    `/^[dg]*uy?$/`: the `u` flag is required. Its annotations spread after `toJsonSchema`, so a `message` keeps it.
  - `Schema.makeFilter` (line 6804) carries no `toJsonSchema` unless given, and `JsonSchema.loose` in
    `kalfa/config/src/JsonSchema.ts:34` then makes `JsonSchema.make` throw.
  - Effect ships no check on a duration's text, and its duration checks act on the decoded `Duration`, which a setting
    may not hold (0089).
- Code read on main: `kalfa/config/src/{index,Declaration,JsonSchema,SettingGroup}.ts`, `internal/{window,schema,start}.ts`,
  `SettingGroup.text.test{,-support}.ts` (W1's `durations`, `reads`, `Reach`, `TextDraw`), `Package.integration.test.ts`,
  `README.md`, `GLOSSARY.md`; `kalfa/git/src/Settings.ts`, `Values.test.ts` (G5), `History.test-support.ts`
  (`durationTextArb`: 1 to 9,999 of millis to hours; `limitsArb`'s stale up to about 1e11 millis), `Package.test.ts`,
  `package.json`; `kalfa/codehost/src/Settings.ts`, `Settings.test.ts` (S2), `AccessGrant.test-support.ts`
  (`ACCEPTED_LASTS`, `REFUSED_LASTS`), `AccessGrant.ts:287` (where `lasts` is decoded); `layer-rules.json`,
  `boundary-rules.json`, `kalfa/AGENTS.md`.

## How others do it

- **Erlang/OTP** has no duration text: a timeout is `timeout() = non_neg_integer() | infinity`, in milliseconds (the
  `erlang` module's types; from memory, not re-read). Decision 0089 already rejected milliseconds as numbers for a
  person to write. Elm has no configuration files, so it has no answer here.
- **Effect** reads `"<number> <unit>"` with `Duration.fromInput` (read above). It accepts zero, negatives and
  `Infinity`; a "must be above zero" rule is the caller's. We keep Effect's grammar (same units, singular and plural,
  `\s+` between) and narrow it, so every accepted text decodes with Effect's own schema where it is read.
- **Kubernetes and Go** hold a duration as text (`metav1.Duration`, parsed by `time.ParseDuration`, `"1h30m"`) and
  check its range in the field's own validation, not in the text type (from memory, not re-read). Here the check and
  the text type are one schema, because a settings file is checked when it is read (0089).
- **JSON Schema** `pattern` is an ECMA-262 regular expression, and the spec advises a small portable subset (from
  memory, not re-read). The pattern below uses only groups, classes, `?`, `*`, `{m,n}` and anchors: no lookahead, so
  an editor whose regex engine lacks it (Rust's `regex`, used by TOML editors such as Taplo) reads it the same way.
- **In this repo** the quiet window (`kalfa/config/src/internal/window.ts`) and the repo version
  (`internal/schema.ts`) are exact patterns for the same reason. This plan follows them.

## The shape

New file `kalfa/config/src/internal/duration.ts`, re-exported from `Declaration.ts` (so it is `Setting.DurationText`
from `import { Setting } from "@kalfa/config"`; no new package entry, so `Package.integration.test.ts`'s export list
does not change). A sketch; the build may lay the strings out differently, the language must be this one:

```ts
// kalfa/config/src/internal/duration.ts (sketch)
import { Schema } from "effect";

// The units Effect reads (Duration.ts DURATION_REGEXP), but nanos, which take a whole number.
const UNITS = "micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// A whole number from 1, at most 15 digits from its first nonzero one. Leading zeros are allowed, as Effect allows them.
const WHOLE = String.raw`0*[1-9]\d{0,14}`;

// A number above zero and below one, with one to three places: 0.5, 0.05, 0.005.
const PART = String.raw`0+\.(?:[1-9]\d{0,2}|0[1-9]\d?|00[1-9])`;

const PATTERN = new RegExp(
  String.raw`^(?:(?:${WHOLE}(?:\.\d{1,3})?|${PART})\s+(?:${UNITS})|${WHOLE}\s+nanos?)$`,
  "u", // the u flag is what gives the pattern a JSON Schema form (Schema.ts isPattern)
);

const RULE =
  "a number above zero, a space and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and a number at most 15 digits";

/**
 * Schema for a length of time a setting holds as text, above zero and finite, such as `"10 seconds"`.
 * Decode it with `Schema.DurationFromString` where it is read. It is one pattern, so `SettingGroup.jsonSchema` writes it exactly.
 */
export const DurationText = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${RULE}` }),
).annotate({ title: "a length of time above zero", description: `Write it as text: ${RULE}.` });
```

Why every accepted text is finite and above zero, worked out from Effect's source:

- Above zero: the smallest accepted amounts are `1 nano` (1 ns) and `0.001 micros` (1 ns after Effect's rounding);
  every millis-or-larger unit's smallest, `0.001 millis`, is 1,000 ns.
- Finite: the largest accepted amount is just under 1e15 weeks, about 6.05e23 milliseconds, far under the 1.8e308 a
  `Number` holds. Nanos and micros go through `BigInt`, which never overflows.
- Every accepted text matches `DURATION_REGEXP`: same number grammar (digits, optional `.` and digits), same `\s+`,
  same units.

The calls on the type:

- **No brand.** The type stays `string`, as both copies are today, so `Settings.Type`, `GrantValues` and every test
  that builds settings by hand compile unchanged. A brand would not spare a reader the decode (0089 decodes where read).
  80%.
- **The two packages' own messages go.** Git's "Expected duration text above zero, such as 10 seconds" and codehost's
  "Expected a length of time above zero, such as 1 hour" become the one message. No test pins either text (searched).

In `kalfa/codehost/src/Settings.ts`: `export const Lasts = Setting.DurationText;` keeps the exported name (one line,
its doc comment kept), and `isDurationText`, its comment and the `Duration`, `Option` imports go. In
`kalfa/git/src/Settings.ts`: `TimeText` and `isDurationText` go; the four time fields use `Setting.DurationText`. The
`stale` floor check and its `millis` helper stay as they are: they compare decoded lengths, which is git's own rule.
`kalfa/git/package.json` gains `"dependencies": { "@kalfa/config": "workspace:*" }`, as codehost has it.

## One value traced: `"1.5 hours"`, then `"1.5 nanos"`

1. A person writes `[codehost.grant]` / `lasts = "1.5 hours"` in the repo file.
2. The group's start checks the key with `grantLasts.schema`, which is `Setting.DurationText`: `WHOLE` takes `1`,
   `\.\d{1,3}` takes `.5`, `\s+` the space, `UNITS` `hours`. The value is kept as the text `"1.5 hours"`, frozen.
3. `SettingGroup.jsonSchema(group, "repo")` writes the same key as `{ "type": "string", "pattern": "^(?:...)$",
   "title": ..., "description": ..., "default": "1 hour" }`. Today this call throws.
4. `AccessGrant.ts:287` decodes it: `Schema.decodeSync(Schema.DurationFromString)("1.5 hours")` is 5,400,000 millis.
   Unchanged.
5. `lasts = "1.5 nanos"` instead: the first branch refuses (nanos is not in `UNITS`), the nanos branch refuses (no
   fraction). The start stops with an `invalid` refusal naming the file and line, whose rule reads "a length of time
   above zero ... Nanos take a whole number ...", never the pattern's source. Today it starts, and Effect would round
   it to 2 ns.

## Generators

Every law draws with the config tests' `TextDraw` and its seeds (`SettingGroup.text.test-support.ts`), builds one
case per class, and ends with `Reach.done`. The new classes go in a new `kalfa/config/src/DurationText.test-support.ts`
beside W1's `durations`, which it reuses for (e).

- **(u) whole amounts:** a drawn whole number from 1, with 1 to 15 digits, in every unit, singular and plural, with
  and without leading zeros, with one space, a tab, and three spaces.
- **(d) fractions:** a whole part from 1 with one to three places, and a zero whole part with a nonzero digit in its
  first three places (`0.5`, `0.05`, `0.005`), in every unit but nanos.
- **(z) zero:** `0`, `000`, `0.0`, `0.000`, `-0`, `-0.0` in each unit.
- **(n) a fraction of a nano:** `0.4 nanos` (Effect: zero), `0.5 nanos` (Effect: 1 ns), `1.5 nano`. All refused;
  Effect reads the second and third as above zero.
- **(r) rounds to zero:** past three places, small enough that Effect reads it as zero: `0.0004 micros`,
  `0.0000000004 seconds`. Refused, and Effect's decode is zero (the class proves the narrowing guards a real fault).
- **(p) more places, still above zero:** `0.0001 seconds`, `1.2345 hours`. Refused; Effect reads them above zero.
- **(o) too many digits:** 16 digits from the first nonzero one in seconds (Effect: finite, refused here), and 310
  digits in millis (Effect: `Infinity`), and 310 digits in nanos (Effect: finite, `BigInt`).
- **(e) Effect's own near misses:** W1's `durations(draw)` classes: negative, `Infinity` and `-Infinity`, no space,
  an unknown or capital unit, a space before or after, an exponent, two numbers, empty, a bare number or unit, a sign,
  stray dots, a line break, 25 nines.
- **(t) not text:** a number, `true`, an array. Refused by `Schema.String` before the pattern.
- **(g) the git limits:** a valid `limitsArb` value with one of `time`, `remote`, `kill` replaced by a text of each class
  above, and `stale` raised to `9999 weeks` so the floor check passes; and `stale` replaced by a text of (n), (p) or (o),
  each large enough to pass the floor, so only the field check can refuse it.
- **(c) a codehost group:** `SettingGroup.make("demo", ...CodeHostSettings.all)`, both files.

## Laws

| Law                                           | Kind                                                   | Inputs                                                                                                       | Holds                                                                                                                                                                              | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 every accepted text is a length above zero | test, `DurationText.test.ts`                           | generated: (u) (d) (z) (n) (r) (p) (o) (e)                                                                   | when `Schema.is(Setting.DurationText)(t)`, `Schema.DurationFromString` decodes `t` to a finite length above zero                                                                   | (z) write `WHOLE` as `\d{1,15}`: `0 seconds` passes; (n) let nanos take `\.\d{1,3}`: `0.4 nanos` passes, Effect reads zero; (r) widen `PART` to `0+\.\d+`: `0.0004 micros` passes; (o) drop the 15-digit bound (`\d*`): 310 digits of millis pass as `Infinity`; drop the `^` anchor: `x1 seconds` passes |
| D2 the schema takes exactly its classes       | test, same file                                        | generated: all classes but (t)                                                                               | accepted exactly for (u) and (d), refused for the rest; for (n), (p) and the 16-digit (o) the law also checks Effect reads them above zero, so each narrowing is named, not a slip | drop `weeks?` from `UNITS`: `2 weeks` refused, (u) red; drop the `PART` branch: `0.5 seconds` refused, (d) red; write `\s` for `\s+`: three spaces refused, (u) red; add `\|Infinity`: (e) red                                                                                                            |
| D3 its JSON Schema form is exact              | test, same file                                        | generated: every class                                                                                       | `JsonSchema.make(Schema.toCodecJson(Setting.DurationText))` does not throw, and the editor read back with `editorFor` accepts `t` exactly when `Schema.is` does                    | (m) write the check as a bare `Schema.makeFilter` over `DurationFromString`, as today: `make` throws; drop the `u` flag: Effect writes no pattern, `make` throws                                                                                                                                          |
| D4 a refusal names the rule in words          | test, same file                                        | one case per refused class (z) (n) (p) (o) (e), not drawn: the message's form does not change with the input | a group with one `Setting.DurationText` setting, given the text in its repo file, fails with an `invalid` refusal whose message holds the title and not the pattern's source       | drop `.annotate(...)` and the `message`: the message holds the pattern                                                                                                                                                                                                                                    |
| D5 it is a setting's plain data               | type, `DurationText.types.test.ts`                     | none: a type has no inputs                                                                                   | `Setting.make("a.b", Setting.DurationText)` compiles, and its `Setting.Type` is `string`                                                                                           | decode to `Schema.Duration` in the schema: `Setting.make` does not compile (`NotPlainData`)                                                                                                                                                                                                               |
| C1 codehost's lasts is config's duration text | test, `kalfa/codehost/src/Settings.test.ts` (S2 grows) | generated: (n) (p) (o) and S2's own lists                                                                    | `grantLasts.schema` accepts `t` exactly when `Setting.DurationText` does; `SettingGroup.jsonSchema` of (c) does not throw for `repo` or `user`                                     | keep codehost's own `Lasts`: `1.5 nanos` accepted by codehost only, and `jsonSchema` throws                                                                                                                                                                                                               |
| G9 git's limits take config's duration text   | test, `kalfa/git/src/Values.test.ts`                   | generated: (g)                                                                                               | for each of `time`, `remote`, `kill`, `stale`, `Settings` accepts the limits exactly when `Setting.DurationText` accepts the text in that field                                    | keep git's own `TimeText`: `1.5 nanos` as `kill` accepted by git only                                                                                                                                                                                                                                     |
| K1 git's one dependency                       | test, `kalfa/git/src/Package.test.ts` (K1 changes)     | none: one manifest                                                                                           | `dependencies` is exactly `{ "@kalfa/config": "workspace:*" }`, and no other package of the repo is named in any dependency list                                                   | add `@kalfa/diagnostics` to `dependencies`: red; (the old plants stay)                                                                                                                                                                                                                                    |
| L1 git's place in the import order            | lint, `pnpm lint:layers` and `pnpm lint:boundaries`    | none: the import graph                                                                                       | `kalfa/git/src` imports only `kalfa-config` of the repo's packages, and ranks above it                                                                                             | import `@kalfa/diagnostics/Hidden` in `kalfa/git/src/Settings.ts`: both red                                                                                                                                                                                                                               |

G5, S2's present lines and W1 stay as they are and must stay green. G5's `NOT_A_TIME` list and S2's `REFUSED_LASTS`
are all refused by the new pattern; `durationTextArb`, `limitsArb`'s `stale` (at most about 12 digits) and
`ACCEPTED_LASTS` are all accepted (checked by hand against the pattern).

## Files

| File                                                                                                  | Change                                                                                                                 | Product lines expected |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/config/src/internal/duration.ts`                                                               | new: the pattern and `DurationText`                                                                                    | about 30               |
| `kalfa/config/src/Declaration.ts`                                                                     | re-export `DurationText` with its doc comment                                                                          | about 8                |
| `kalfa/config/src/DurationText.test.ts`, `DurationText.test-support.ts`, `DurationText.types.test.ts` | new: D1 to D5 and the generators                                                                                       | 0 (tests)              |
| `kalfa/config/README.md`                                                                              | the plain-data example uses `Setting.DurationText`; a line on why a bare `makeFilter` cannot be written as JSON Schema | about 15, prose        |
| `kalfa/config/GLOSSARY.md`                                                                            | the new word                                                                                                           | 4, prose               |
| `kalfa/codehost/src/Settings.ts`                                                                      | `Lasts` is `Setting.DurationText`; the copy and two imports go                                                         | about -15              |
| `kalfa/codehost/src/Settings.test.ts`                                                                 | C1 in S2                                                                                                               | 0 (tests)              |
| `kalfa/git/src/Settings.ts`                                                                           | the four time fields use `Setting.DurationText`; the copy goes; the module doc names the rule                          | about -12              |
| `kalfa/git/package.json`, `pnpm-lock.yaml`                                                            | the dependency (`pnpm install` writes the lock)                                                                        | 3, plus the lock       |
| `kalfa/git/src/Values.test.ts`                                                                        | G9                                                                                                                     | 0 (tests)              |
| `kalfa/git/src/Package.test.ts`                                                                       | K1 and its header comment (overlaps PR 2702's K2 file)                                                                 | 0 (tests), about 6     |
| `kalfa/git/README.md`                                                                                 | lines 8 and 543: imports `@kalfa/config` only; the settings paragraph names the rule                                   | about 4, prose         |
| `layer-rules.json`                                                                                    | `kalfa-git` layer 2, imports `kalfa-config`; `kalfa-codehost` 3; `kalfa-codehost-github` 4                             | 4                      |
| `boundary-rules.json`                                                                                 | `kalfa-git` imports `kalfa-config`                                                                                     | 1                      |
| `kalfa/AGENTS.md`                                                                                     | Source control imports Configuration and ranks above it                                                                | 2, prose               |

## Size

1. **Config.** `internal/duration.ts`, the re-export, D1 to D5, README and glossary. Lands whole: nothing uses it yet.
   About 1 agent hour.
2. **Codehost.** `Lasts` switches, C1, the README line if its wording changes. Lands whole on top of 1. About 0.5 hours.
3. **Git.** The dependency and lock, `Settings.ts`, G9, K1, the two rule files, the git README and `kalfa/AGENTS.md`.
   Lands whole on top of 1; it is the slice to drop if the lead reverses the git call. About 1 hour.

## New names

For `kalfa/config/GLOSSARY.md`:

**Duration text**:
A length of time a setting holds as text, such as `10 seconds`: a number above zero, a space and a unit from nanos to
weeks. A package decodes it where it reads it. Nanos take a whole number, a fraction has at most three places.
_Avoid_: duration string, time text, length, timeout

Is any new choice a setting? The bounds (15 digits, three places, whole nanos) are not: they are the format's rule,
fixed so every package and every editor reads the same text the same way.

## What this cannot tell us

- The laws prove soundness on drawn classes, not for every string; the worked argument under "The shape" carries the
  rest. A unit Effect adds later is refused until the pattern lists it.
- Whether a real editor (Taplo, VS Code's JSON support) reads the pattern as Effect's reader does is not tested; D3
  uses Effect's own JSON Schema reader, as X1 does.

## Open questions

None for the owner. For the lead: the git edge needs the root rule files, `kalfa/AGENTS.md` and K1 in a file PR 2702
also edits; the brief kept this PR to `kalfa/config` and `kalfa/git`. Say which PR rebases.

## Findings

1. **On main, `SettingGroup.jsonSchema` throws for any group that joins `CodeHostSettings.all`.** `Lasts` is a bare
   `Schema.makeFilter`; `JsonSchema.loose` (`kalfa/config/src/JsonSchema.ts:34`) marks a filter with no
   `toJsonSchema` as loose, and `JsonSchema.make` then throws, as `SettingGroup.jsonSchema`'s own Gotchas say
   (`kalfa/config/src/SettingGroup.ts:305`). No test calls it on codehost's group, so nothing is red. Slice 2 fixes it
   and C1 holds it.
2. **The same fault in `@kalfa/github`.** `PollInterval` (`kalfa/github/src/Settings.ts:47`) is a bare `makeFilter`,
   so `jsonSchema` throws for GitHub's group too, and it takes `0 seconds`, `-5 seconds` and `Infinity`. Out of scope
   (another lane); it could use `Setting.DurationText` once this lands.
3. **Config's README taught the faulty form.** Its plain-data example (`kalfa/config/README.md:88`) is a bare
   `makeFilter`, which is likely where both copies and `PollInterval` came from. Slice 1 changes it.
4. **The quiet window takes zero, negatives and infinity.** `config.watch.debounce`'s pattern
   (`kalfa/config/src/internal/window.ts:8`) matches `0 millis`, `-5 seconds`, `Infinity` and `-Infinity`, as W1 holds
   it to (it reads exactly what Effect reads). Whether a zero or endless window means something is a separate call;
   this plan leaves it.
