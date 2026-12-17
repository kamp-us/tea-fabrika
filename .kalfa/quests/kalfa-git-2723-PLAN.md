# Plan: @kalfa/git keeps its own duration text, held equal to config's (ticket 2723)

This is the kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2723, split from https://github.com/kamp-us/tea-fabrika/issues/2712. One
pull request, `Closes #2723`, one slice.

The lead took the ticket's second outcome: git keeps its own copy. So `kalfa/git/package.json`, `pnpm-lock.yaml`, K1 in
`kalfa/git/src/Package.test.ts`, `layer-rules.json`, `boundary-rules.json` and `kalfa/AGENTS.md` do not change.

```ts
// The whole idea, a sketch. Git's copy becomes the same one pattern as config's, and one law in codehost, the one
// package that imports both, holds them equal.

// kalfa/git/src/Settings.ts: no kalfa import, same pattern, same words.
const DurationText = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${RULE}` }),
).annotate({/* ... */});
export const Limits = Schema.Struct({
  /* counts */ time: DurationText,
  remote: DurationText,
  kill: DurationText,
  stale: DurationText,
});

// kalfa/codehost/src/DurationText.test.ts: C2.
for (const field of [
  Limits.fields.time,
  Limits.fields.remote,
  Limits.fields.kill,
  Limits.fields.stale,
]) {
  JsonSchema.make(field); // no throw (today it throws)
  // deep-equals JsonSchema.make(Setting.DurationText)
  // and Schema.is(field)(text) === Schema.is(Setting.DurationText)(text), for every drawn text
}

Schema.is(Limits.fields.kill)("10 seconds"); // true, as today
Schema.is(Limits.fields.kill)("1.5 nanos"); // false: nanos take a whole number (today: true)
```

## Doubts, read first

None under 80%. The two calls closest to the line:

- **C2 compares the whole JSON Schema document, words included, 80%.** Equal patterns alone already prove the same
  accepted texts, since each schema is one `isPattern` check with the same flags. Equal `title` and `description` too
  means git's copy is a literal copy, so a reader never wonders whether a difference is meant. Cost: a wording change in
  config turns C2 red until git's copy follows. That is the point of the law, so I take it.
- **Git's private name moves from `TimeText` to `DurationText`, 85%.** `kalfa/config/GLOSSARY.md` lists "time text"
  under _Avoid_ for this exact word. It is a private const, so only three plant comments in
  `kalfa/git/src/Values.types.test.ts` change with it.

## What changes, in one paragraph

`kalfa/git/src/Settings.ts` loses `isDurationText` and its `makeFilter`. In their place it holds a copy of
`kalfa/config/src/internal/duration.ts`: the same `UNITS`, `WHOLE`, `PART`, `PATTERN` with the `u` flag, `RULE`, message,
title and description, as a private `DurationText`. A short comment says why git keeps a copy and which law holds it
equal. The four time fields use it. The `stale` floor check and its `millis` helper stay: they compare decoded lengths,
git's own rule. No export changes: C2 reads the fields through the exported `Limits.fields`. A new test file in
`kalfa/codehost` holds C2. The git README's settings paragraph names the rule in one sentence.

## Searched first

- Ticket 2723 and its one comment (the lead's call). The brief.
- `.kalfa/quests/kalfa-config-2712-PLAN.md`, its amendment: the equality law could not be built in 2712 because git's
  copy read a wider rule (`1.5 nanos`, `0.0001 seconds`, 16-digit amounts), so the law would have been red until git
  changed. This ticket is that change.
- `rg -il "duration text|DurationFromString|imports no kalfa"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`, each `kalfa/*/GLOSSARY.md` and `kalfa/AGENTS.md`. Read:
  - Decision 1981: a duration is text, "checked when the file is read by one pattern, so the editor's JSON Schema takes
    exactly what the start takes", and "a length of time is `@kalfa/config`'s `Setting.DurationText`". Git's copy now
    meets the first part; C2 makes the second true in effect (see Findings 1).
  - Decision 1712: each kalfa package usable alone. `kalfa/AGENTS.md` line 19: "Source control (`@kalfa/git`) imports
    no kalfa package". K1 in `kalfa/git/src/Package.test.ts` checks it. All unchanged.
  - `kalfa/config/GLOSSARY.md`, "Duration text", _Avoid_: "time text".
  - 1882, 1906, 0091, 2775 matched on "imports"; none rules on git or durations.
- Code read on this branch (main at `a03d07f`): `kalfa/git/src/Settings.ts`; `kalfa/config/src/internal/duration.ts`,
  `Declaration.ts` re-export, `JsonSchema.ts` (`make` throws on a bare `makeFilter`), `DurationText.test.ts` (D1 to D4)
  and `DurationText.test-support.ts` (the classes); `kalfa/codehost/src/Settings.ts` and `Settings.test.ts` (C1, the
  model for C2), `AccessGrant.test-support.ts`, `CodeHost.test-support.ts` (`between`, `SEED`), `Package.test.ts`;
  `kalfa/git/src/Values.test.ts` (G5), `History.values.test-support.ts` (`durationTextArb`, `limitsArb`),
  `Values.types.test.ts`; `boundary-rules.json` (codehost may import git and config).
- Installed `effect` 4.1.3 (patched), from `pnpm-lock.yaml`. Read in its source: `Schema.ts:213`, `check` returns
  `this["Rebuild"]`, which for a `Struct` is `Struct<Fields>`, so `Limits.fields.time` stays reachable after Limits'
  `.check(...)`; `Schema.ts:6943`, `isPattern` writes `{ pattern }` only when the flags match `/^[dg]*uy?$/`;
  `toJsonSchemaDocument` (line 18412).
- Is git's duration schema exported? No: `TimeText` is a private const, and `package.json` exports `./Settings`, whose
  `Limits` and `Settings` are exported. `Settings.Limits.fields.{time,remote,kill,stale}` reaches each field's schema,
  so **no new export is needed**. Reading the fields is also the stronger check: a field swapped to another schema
  shows, which an exported const would not catch.

### Every duration text written in git, codehost, ci and their users

Who uses them: `@kalfa/git` is a dependency of `kalfa/ci` and `kalfa/codehost` only. `kalfa/ci` imports only
`@kalfa/git/CommitId`; nothing outside `kalfa/git` imports `@kalfa/git/Settings` (searched every `.ts` in `kalfa`,
`programs`, `apps`, `fabrikalfa`, `next`, `.github`). `@kalfa/ci`'s one user is `.github/ci`. `@kalfa/codehost` has no
user in the repo. Codehost's `lasts` already uses config's schema, so it cannot break.

Literal texts, by `rg` over `kalfa/git`, `kalfa/codehost`, `kalfa/ci`, `.github/ci` (`.ts`, `.toml`, `.json`, `.md`):
`"1 second"`, `"5 seconds"`, `"10 seconds"`, `"30 seconds"`, `"1 minute"`, `"3 minutes"`, `"10 minutes"`, `"1 hour"`,
`"2 hours"`, `"500 millis"`, `"90 seconds"`, `"1 day"`, `"2 days"`, `"30 days"`, `"1 week"`: all whole amounts, all
taken. The refused ones (`"0 seconds"`, `"0 millis"`, `"-5 seconds"`, `"-1 hour"`, `` `1.5 nanos` `` in C1) are tests
that want a refusal, and still get it.

Built texts in git's tests, each a whole number from a drawn range: `TimeLimits.test.ts` (`int(1, 1800)` sums),
`ProcessRepository.test.ts` (`int(1, 3600)`, `int(2, 4999)` millis, `int(6, 3600)` seconds, `int(1, 60)` minutes),
`FetchSweep.test.ts` (`staleMs` `int(1_900_000, 400_000_000)`, `killSeconds` `int(1, 600)`), `ProcessFetch.test.ts`
and `FetchStow.test.ts` and `Fetch.holds.test-support.ts` (`int(2, 3600)` and sums under 8,000), and `limitsArb`
(1 to 9,999 of millis to hours; `stale` a whole number of millis, at most about 1.1e11, 12 digits). All taken by the
new rule. G5's `NOT_A_TIME` list is all refused by it, as it is today.

`kalfa/ci` and `.github/ci` wrote no duration text at `a03d07f`. https://github.com/kamp-us/tea-fabrika/pull/2795,
merged to main after this branch was cut (main `e56f8f3`), adds `ci.github.lookback` and poll texts in `kalfa/ci/src/github`
(`"6 hours"`, `"30 seconds"`, `"10 seconds"`, `"1 millis"`, whole `millis`). They use config's `Setting.DurationText` or
`@kalfa/github`'s settings, never git's, and all are whole amounts. Main's other changes since (`kalfa/codehost`'s
`AccessGrant`) touch no duration rule; the build merges main first.

So the stricter rule breaks no existing value.

## How others do it

- **Elm** has no settings files and **Erlang/OTP** has no duration text (a timeout is a whole number of milliseconds or
  `infinity`; from memory, not re-read). Neither has an answer for two copies of a text rule.
- **Go's proverb "a little copying is better than a little dependency"** (Rob Pike, Go Proverbs, 2015; from memory, not
  re-read) is the same trade the lead made: git stays free of kalfa imports for one 15-line rule.
- **A contract test at the place that sees both sides** is the industry's way to keep a copy honest: consumer-driven
  contract tests (Pact) run where both the producer's and consumer's view meet (from memory, not re-read). Here that
  place is `kalfa/codehost`, the one package that imports both git and config.
- **In this repo** the copy follows `kalfa/config/src/internal/duration.ts` line for line, so the worked argument in the
  2712 plan ("every accepted text is finite and above zero") holds for git's copy as written.

## The shape

`kalfa/git/src/Settings.ts`, a sketch. The constants are config's, copied as they are; the build copies them from
`kalfa/config/src/internal/duration.ts` at build time, not from this sketch:

```ts
import { Duration, Option, Schema } from "effect";

import * as Commit from "./Commit.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

// Duration text, by the same rule as `@kalfa/config`'s `Setting.DurationText`, copied as it is: one pattern, so it
// has a JSON Schema form, and every text it takes Effect reads as finite and above zero. Git keeps its own copy
// because it imports no kalfa package (`kalfa/AGENTS.md`; K1 in `Package.test.ts`). C2 in
// `kalfa/codehost/src/DurationText.test.ts`, which imports both, holds the two equal: change both together.
const UNITS = "micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";
const WHOLE = String.raw`0*[1-9]\d{0,14}`;
const PART = String.raw`0+\.(?:[1-9]\d{0,2}|0[1-9]\d?|00[1-9])`;
const PATTERN = new RegExp(
  String.raw`^(?:(?:${WHOLE}(?:\.\d{1,3})?|${PART})\s+(?:${UNITS})|${WHOLE}\s+nanos?)$`,
  "u",
);
const RULE = "a number above zero, white space and a unit from nanos to weeks, ...";

const DurationText = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${RULE}` }),
).annotate({
  title: "a length of time above zero",
  description: `Write it as text: ${RULE}.`,
});

export const Limits = Schema.Struct({
  /* six counts */
  time: DurationText,
  remote: DurationText,
  kill: DurationText,
  stale: DurationText,
}).check(/* the stale floor, unchanged */);
```

The calls:

- **Inline in `Settings.ts`, not a new `internal/duration.ts`.** The brief names `Settings.ts`, it is about 15 lines, and
  its only reader is `Limits` beside it. 85%.
- **No brand, type stays `string`.** As config's and as today, so `Settings.Type` and every hand-built settings value in
  git's tests compile unchanged (2712 plan, "No brand").
- **The old message "Expected duration text above zero, such as 10 seconds" goes.** No test pins it (searched
  `kalfa/git/src`).
- **The module doc comment** keeps "a time limit is duration text such as `"10 seconds"`" and adds "by the same rule as
  `@kalfa/config`'s `Setting.DurationText`".

No git-only copy of D1 to D4: C2 holds git's copy equal to config's, and D1 to D4 hold config's. A second copy of the
laws in git would be the same drift this ticket ends.

## One value traced: `"1.5 nanos"` as `kill`

1. An app builds git's layer with `{ limits: { ..., kill: "1.5 nanos" }, committer }`.
2. Today: `isDurationText` decodes it with `Schema.DurationFromString`, which rounds it to 2 ns, finite and above zero,
   so it is taken. Config's rule refuses it, so the two copies disagree.
3. After: `DurationText`'s pattern tries the first branch (`nanos` is not in `UNITS`: no), then the nanos branch
   (`WHOLE` takes `1`, then `.5` is left over: no). The decode fails at `limits.kill` with "Expected a number above zero,
   white space and a unit from nanos to weeks, ... Nanos take a whole number, ...".
4. C2 draws `"1.5 nanos"` in class (n): `Schema.is(Limits.fields.kill)` is false, `Schema.is(Setting.DurationText)` is
   false. Equal. `JsonSchema.make(Limits.fields.kill)` writes `{ type: "string", pattern: "^(?:...)$", title,
   description }`, the same document as config's. Today it throws.

`"10 seconds"` takes the first branch in both and decodes to 10,000 millis in `killWait`, unchanged.

## Generators

C2 draws with Effect's `Arbitrary` and codehost's `between` and `SEED` (`CodeHost.test-support.ts`), as C1 does. Each
run builds one case per class from the drawn numbers, never the cross product, and checks every class was reached. The
classes are config's (`kalfa/config/src/DurationText.test-support.ts`), rebuilt small in a new
`kalfa/codehost/src/DurationText.test-support.ts`: config's test support is not exported, and exporting it would grow
config's entry list (pinned by its `Package.integration.test.ts`) for one test.

Each case carries the class's expected verdict, and the law also checks config's schema gives it, so a class that
drifts (say every "(o)" text is taken) shows instead of making the equality empty.

- **(u) whole amounts, taken:** a drawn whole number with 1 to 15 digits, in every unit, singular and plural; 15 nines in
  weeks; leading zeros; one space, a tab, three spaces.
- **(d) fractions, taken:** a whole part from 1 with one to three places, and `0.x`, `0.0x`, `0.00x` with a drawn
  nonzero digit, in every unit but nanos.
- **(z) zero, refused:** `0`, `000`, `0.0`, `0.000`, `-0` in a drawn unit.
- **(n) a fraction of a nano, refused:** `0.4 nanos`, `1.5 nano`, a drawn `n.d nanos`. Today's git takes the last two.
- **(r) rounds to zero, refused:** `0.0004 micros`, `0.0000000004 seconds`.
- **(p) more than three places, refused:** `0.0001 seconds`, a drawn `n.dddd hours`. Today's git takes both.
- **(o) too many digits, refused:** 16 digits in seconds (today's git takes it), 310 digits in millis (Effect reads
  `Infinity`), 310 digits in nanos.
- **(e) Effect's near misses, refused:** `-5 seconds`, `Infinity`, `-Infinity`, `5seconds`, `5 Seconds`, `5 fortnights`,
  ` 5 seconds`, `5 seconds `, `1e3 seconds`, `5 5 seconds`, `""`, `5`, `seconds`, `+5 seconds`, `.5 seconds`,
  `5. seconds`.
- **(t) not text, refused:** a drawn number, `true`, an array holding a good text.
- **(f) each of git's four fields:** every case above runs against `time`, `remote`, `kill` and `stale` in turn, so a
  field that keeps the old schema or another one is reached on its own.

## Laws

| Law                                | Kind                                                                                | Inputs                                                           | Holds                                                                                                                                                                                                                                                                                                              | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2 git's duration text is config's | test, new `kalfa/codehost/src/DurationText.test.ts`                                 | generated: (u) (d) (z) (n) (r) (p) (o) (e) (t), each through (f) | for each of git's `Limits.fields.time`, `.remote`, `.kill`, `.stale`: `JsonSchema.make` (from `@kalfa/config/JsonSchema`) does not throw and deep-equals `JsonSchema.make(Setting.DurationText)`; for every case, `Schema.is(field)` equals `Schema.is(Setting.DurationText)`, and config's verdict is the class's | (m) keep today's `isDurationText` `makeFilter`: `make` throws, and (n) `1.5 nanos` and (p) `0.0001 seconds` are taken by git only; (o) write `WHOLE` as `0*[1-9]\d{0,15}`: 16 digits taken by git only, and the pattern differs; (n) let the nanos branch take `(?:\.\d{1,3})?`; (d) drop the `PART` branch; (r) widen `PART` to `0+\.\d+`; (u) write `\s` for `\s+`; drop the `u` flag: `make` throws; (f) put `stale` back on the old `TimeText` alone: red only for `stale`; reword `title`: documents differ |
| G5 (unchanged)                     | test, `kalfa/git/src/Values.test.ts`                                                | generated: `limitsArb`                                           | must stay green: every drawn limit is taken, `NOT_A_TIME` is refused, the stale floor holds                                                                                                                                                                                                                        | its existing plants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D1 to D5 (unchanged)               | test and type, `kalfa/config/src/DurationText*.test.ts`                             | generated                                                        | must stay green: they hold config's copy, which C2 holds git's to                                                                                                                                                                                                                                                  | their existing plants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| K1 and L-rules (unchanged)         | test `kalfa/git/src/Package.test.ts`, lint `pnpm lint:layers` and `lint:boundaries` | none: one manifest, the import graph                             | git still names no workspace package and imports none                                                                                                                                                                                                                                                              | import `@kalfa/config` in `kalfa/git/src/Settings.ts` to take the shortcut: K1 and both lint passes red                                                                                                                                                                                                                                                                                                                                                                                                          |

Why C2 is a test, not lint or type: it compares what two schemas accept, which only running them shows. Why it lives in
codehost: it is the one package whose manifest names both git and config, so the law needs no new edge anywhere.

## Files

| File                                              | Change                                                                                                                                             | Product lines expected |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/git/src/Settings.ts`                       | `isDurationText` and `TimeText` go; the copied `DurationText` and its why-comment come in; module doc names the rule                               | about +20, -12         |
| `kalfa/git/src/Values.types.test.ts`              | three plant comments say `DurationText` for `TimeText`                                                                                             | 0 (tests), 3           |
| `kalfa/git/README.md`                             | line 532: duration text "by the same rule as `@kalfa/config`'s `Setting.DurationText`; git keeps an equal copy, since it imports no kalfa package" | about 2, prose         |
| `kalfa/codehost/src/DurationText.test.ts`         | new: C2                                                                                                                                            | 0 (tests), about 70    |
| `kalfa/codehost/src/DurationText.test-support.ts` | new: the classes (u) to (t)                                                                                                                        | 0 (tests), about 70    |

Not touched, by the lead's call: `kalfa/git/package.json`, `pnpm-lock.yaml`, `kalfa/git/src/Package.test.ts`,
`layer-rules.json`, `boundary-rules.json`, `kalfa/AGENTS.md`. Not touched, another lane's (ticket 2789):
`kalfa/git/src/Ref.ts` and its tests.

## Size

1. **The one slice.** Git's `Settings.ts`, the three comments, the README line, and C2 with its generators. It lands
   whole: C2 is red on main (today's copy has no JSON Schema form and takes `1.5 nanos`), green after. About 1 agent
   hour. Checks: `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git --filter=@kalfa/codehost`, then
   `pnpm lint` (K1 and the layer passes must stay green).

## New names

None. Git's private const takes the glossary's existing word, "duration text" (`kalfa/config/GLOSSARY.md`).

Is any new choice a setting? No: the rule is the format both packages read, not a value a repo picks.

## What this cannot tell us

- C2 proves equality on drawn classes and on the JSON Schema documents. Equal documents mean equal patterns, and each
  schema is one pattern check, so the accepted texts are equal for every string, not only drawn ones. A second check
  added to git's copy beside the pattern would change the document (or make `make` throw), so C2 sees it too.
- Nothing proves a person reads a refusal well: the message is config's, which D4 holds for config only.
- If config's rule later grows (a new unit Effect adds), C2 turns red until git's copy follows. That is wanted.

## Open questions

None for the owner. None for the lead: the brief's scope is met with no new export and no new edge.

## Findings

1. **Decision 1981 reads as if there is one schema.** Its Consequences say "A length of time is `@kalfa/config`'s
   `Setting.DurationText`". After this ticket, git holds an equal copy of it, held by C2, and the comment in
   `Settings.ts` says why. A decision changes only by a new decision (`.kalfa/kalfa.toml`, decisions), and this is a
   detail of how the rule is held, not a new choice, so no ADR. Left as it is.
2. **Git's `Limits` as a whole still has no JSON Schema form.** The `stale` floor is a struct-level `makeFilter`
   (`kalfa/git/src/Settings.ts`, the `.check` on `Limits`), so `JsonSchema.make(Limits)` would still throw after this
   change. Nothing writes git's settings as JSON Schema today (git declares no `Setting`, and nothing outside git imports
   `@kalfa/git/Settings`), so it is not a fault now. It becomes one the day an app writes git's limits into a settings
   file.
