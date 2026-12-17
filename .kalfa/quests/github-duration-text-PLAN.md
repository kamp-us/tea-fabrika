# Plan: poll-interval and the quiet window use Setting.DurationText (ticket 2733)

The kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2733. One pull request, `Closes #2733`, two slices. It touches
`kalfa/github` and one file of `kalfa/config` (`src/internal/window.ts`) with its tests.

```ts
// The whole idea. Both settings take config's one rule for a length of time above zero. The brand stays, so
// `GitHubSettings.Values` and `GitHubLive.layer`'s input type do not change.
export const PollInterval = Setting.DurationText.pipe(Schema.brand("@kalfa/github/PollInterval"));

// kalfa/config/src/internal/window.ts
export const debounce = Setting.make("config.watch.debounce", DurationText).pipe(
  /* default and description as today */
);

Schema.is(PollInterval)("30 seconds"); // true
Schema.is(PollInterval)("0 seconds"); // false (today: true)
Schema.is(PollInterval)("-5 seconds"); // false (today: true)
Schema.is(PollInterval)("Infinity"); // false (today: true)
```

## Doubts, read first

One call is under 80%. The lean is taken, so the build can start.

- **`github.longest-wait` goes in this pull request, as slice 2, 70%.** The ticket's "done when" names only two
  settings. But `LongestWait` has the same faults the ticket is about, minus the zero it takes on purpose: it has no
  JSON Schema form (a bare `Schema.makeFilter`), and it takes texts Effect reads oddly (below). The fix is small, in the
  same file and test file, and slice 2 lands whole or drops out whole without touching slice 1. The other way: a
  follow-up ticket. Cost of waiting: one more PR through the pipeline for about 10 product lines.

## What changes, in one paragraph

`PollInterval` becomes `Setting.DurationText` with its brand, so `github.poll-interval` refuses zero, a negative length
and `Infinity`, and has an exact JSON Schema form. `config.watch.debounce` loses its own `Length` pattern and takes
`DurationText`, so it refuses zero, negatives and both infinities; its refusal now says "a length of time above zero"
and the rule in DurationText's words. `LongestWait` becomes a union: a whole zero with a unit (`0 seconds`, never wait)
or `DurationText`, branded as today. Each value stays plain text and is decoded with `Schema.DurationFromString` where
it is read, as decision 0089 says; no reader changes (`GitHubLive.ts:70,122`, `internal/start.ts:93`).

## Searched first

- The ticket (no comments). The brief: stay in `kalfa/github` plus `config.watch.debounce`; keep `PollInterval`
  branded; check `LongestWait` from https://github.com/kamp-us/tea-fabrika/pull/2730.
- `rg -il "duration|length of time|poll|debounce|quiet window"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks` and each `GLOSSARY.md`: decision 0089 (a duration is text, decoded where it is
  read); `kalfa/config/GLOSSARY.md` "Duration text" (the word this plan uses); patterns `effect-state-and-time`,
  `effect-reach-for-what-ships`, `doc-comments`, `effect-tests-run-in-it-effect` (none rules on setting text).
  `kalfa/github` has no glossary.
- Earlier plans: `kalfa-config-2712-PLAN.md` (Findings 2 and 4 are this ticket: PollInterval's fault, and "whether a
  zero or endless window means something is a separate call", which this ticket now makes);
  `github-wait-rate-limits-PLAN.md` (Finding 1: poll-interval takes `-5 seconds` and `Infinity`; `0 seconds` means
  never wait, by design); `kalfa-config-command-PLAN.md` (W1: the window is one pattern so `jsonSchema` never throws).
- Code read on main (`dd5fd49`): `kalfa/github/src/{Settings,Settings.test,GitHubLive,GitHubLive.types.test,
  GitHubLive.test-support,TestGitHub}.ts`, `kalfa/github/README.md`; `kalfa/config/src/internal/{duration,window,start,
  check,watch}.ts`, `Declaration.ts`, `JsonSchema.ts`, `SettingGroup.text.test{,-support}.ts`,
  `SettingGroup.disk.window.test.ts`, `SettingGroup.live.test.ts` (V17), `DurationText.test{,-support}.ts`;
  `kalfa/codehost/src/Settings{,.test}.ts` (C1, the model).
- Who uses the schemas: `PollInterval` and `LongestWait` are decoded only in `kalfa/github` tests and types tests;
  codehost passes `longestWait: "0 seconds"` to `GitHubTest.layer`, which takes a `Duration.Input`, not the schema.
  No `.toml` in the repo sets `config.watch.debounce` or a GitHub setting. Open PRs touching these files: none
  (checked the 12 open PRs' file lists that could reach them).
- Effect 4.1.3 (`pnpm-lock.yaml`), read in `node_modules/effect/src/Schema.ts`.

## How others do it

- **This repo, settled.** https://github.com/kamp-us/tea-fabrika/pull/2728 made `Setting.DurationText` the one rule,
  and codehost took it as `Lasts = Setting.DurationText`, held by law C1 (`kalfa/codehost/src/Settings.test.ts:125`):
  "takes a generated text exactly when Setting.DurationText does", plus `jsonSchema` does not throw. This plan copies
  that law's shape for each setting.
- **Effect.** `Schema.brand` in 4.1.3 is `make(schema.ast, { schema, identifier })` (`Schema.ts:5359`): it keeps the
  AST, so the brand keeps DurationText's pattern, title, description and JSON Schema form. Checked by hand for this
  plan: a branded DurationText resolves the title "a length of time above zero", `make("30 seconds")` works, and a
  group of it writes its JSON Schema. `Schema.Union` writes `anyOf`, one pattern per member, and
  `JsonSchema.make`'s loose check passes it (also checked by hand, for `LongestWait`'s shape below).
- **Erlang/OTP**, for `LongestWait`'s zero. A timeout is `non_neg_integer() | infinity`, and `receive ... after 0` is
  the idiom for "do not wait". So zero as "never wait" is the known way, and `infinity` is the one value a longest wait
  must refuse. Read from memory of the OTP reference manual, not re-read this session.
- **The industry**, for poll intervals and debounce windows: a parsed duration is then checked above zero (Kubernetes
  component configs validate each interval as positive after parsing; systemd's time spans give `0` and `infinity` a
  special meaning only where a unit's docs say so). Not re-read this session; the repo's own rule is what the build
  follows.

## The shape

### Slice 1: poll-interval and the quiet window

```ts
// kalfa/github/src/Settings.ts
/**
 * A length of time above zero, as `30 seconds`: config's duration text, branded.
 *
 * @category models
 */
export const PollInterval = Setting.DurationText.pipe(Schema.brand("@kalfa/github/PollInterval"));
```

`Setting` is already imported from `@kalfa/config`. `pollInterval`, its default `PollInterval.make("30 seconds")`, `all`
and `Values` stay as they are. `PollInterval.Type` stays `string & Brand<"@kalfa/github/PollInterval">`, so
`GitHubLive.layer`'s input type is the same type.

```ts
// kalfa/config/src/internal/window.ts: Pattern and Length go.
import * as Setting from "../Declaration.ts";
import { DurationText } from "./duration.ts";

/** The setting itself. A length of time is duration text, as decision 0089 says, and is decoded to a `Duration` where the follower builds its window. */
export const debounce = Setting.make("config.watch.debounce", DurationText).pipe(
  Setting.withDefault("100 millis"),
  Setting.withDescription(/* as today */),
);
```

Import `DurationText` from `./duration.ts`, not through `Declaration.ts`: it is a sibling in `internal/`, and
`duration.ts` imports only `effect`, so no cycle. `DurationText.Type` is `string`, so `typeof debounce` and `Watched`
keep their types. The refusal changes, from `check.ts`'s `wanted` (title, then description):

```text
before: config.watch.debounce is not a length of time. Write it as text, as 100 millis or 2 seconds.
after:  config.watch.debounce is not a length of time above zero. Write it as text: a number above zero, white space
        and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at
        most three places, and a number has a whole part of at most 15 digits.
```

### Slice 2: longest-wait

```ts
// kalfa/github/src/Settings.ts. A sketch: the names are the build's.
const UNITS = "nanos?|micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// Never wait: a whole zero and a unit, as `0 seconds`. One pattern, so it has a JSON Schema form.
const NoWait = Schema.String.check(
  Schema.isPattern(new RegExp(String.raw`^0+\s+(?:${UNITS})$`, "u")),
);

/**
 * A length of time from 0 up, as `15 minutes`: `0 seconds` never waits, and any other length is config's duration text.
 *
 * **Details**
 *
 * A request must never wait for ever, so `Infinity` and a negative length are refused, and so is a text Effect reads as
 * zero by rounding, as `0.4 nanos`: zero is written as zero. The refusal's message names the rule and holds no part of
 * the text.
 *
 * @category models
 */
export const LongestWait = Schema.Union([NoWait, Setting.DurationText])
  .annotate({
    title: "a length of time from 0 up",
    description:
      "Write it as text: 0 seconds to never wait, or a length above zero, such as 15 minutes.",
  })
  .pipe(Schema.brand("@kalfa/github/LongestWait"));
```

`Duration` and `Option` imports stay only if `isAddress` still needs them (`Option` yes, `Duration` no). The `longestWait`
setting, its default and description stay. `LongestWait.Type` stays `string & Brand<"@kalfa/github/LongestWait">`.
Whole zeros only: `0.0 seconds` is refused, as nobody writes it and the simpler pattern has no rounding case. That
picks how the code does what PR 2730 already decided ("0 seconds to never wait"), so it is not a question.

What `LongestWait` takes today that it will refuse, each checked by hand on main:

| Text                                | Effect reads it as | Today | After                      |
| ----------------------------------- | ------------------ | ----- | -------------------------- |
| `0.4 nanos`, `0.0000000004 seconds` | 0, so never wait   | taken | refused                    |
| `-0 seconds`, `-0.0 millis`         | 0                  | taken | refused                    |
| `1.5 nanos`                         | 2 nanos (rounded)  | taken | refused                    |
| 25 digits of seconds                | about 1e20 days    | taken | refused (16 digits and up) |
| 310 digits of nanos                 | about 1e296 days   | taken | refused                    |

## One value traced: `github.poll-interval = "0 seconds"` in the repo file

1. The app's group joins `GitHubSettings.all`; its start reads `.demo/demo.toml` and checks the file whole.
2. Today: `PollInterval`'s filter asks `Schema.DurationFromString`, which reads `0 seconds` as zero: taken. The Layer
   decodes it (`GitHubLive.ts:122`) and the login's watch polls every 0 seconds, asking GitHub as fast as it can.
3. After: the check reaches DurationText's pattern; `0 seconds` does not match `0*[1-9]...`. The start stops with one
   `SettingsError`, reason `invalid`, place `repo` at the key's line, message
   `.demo/demo.toml, line N: github.poll-interval is not a length of time above zero. Write it as text: ...`.
   The Layer is never built.
4. `"30 seconds"` passes the pattern, is branded, reaches `GitHubLive.layer`, and decodes to 30 seconds as today.

## Generators

Inputs for the github laws are drawn with `between` and `SEED` from `GitHub.test-support.ts`, as S1 does; config's
law uses `TextDraw` and `cases(draw)` from `DurationText.test-support.ts`. Each class is built once per draw, never the
cross product.

- **(u)** whole amounts above zero in every unit, singular and plural, a drawn amount: taken by both settings.
- **(d)** fractions with one to three places, and `0.00<digit> seconds`: taken.
- **(z)** zero in each unit, and `000`, `0.0`, `-0`: refused by poll-interval and the window.
- **(g)** a negative length, `-<drawn> <unit>`: refused by all three.
- **(i)** `Infinity` and `-Infinity`: refused by all three.
- **(n)** a fraction of a nano, `<drawn>.<digit> nanos`: refused.
- **(o)** more than 15 digits from the first nonzero one: refused.
- **(w)** a whole zero with a unit, `0 seconds`, `00 nanos`, `0 <drawn unit>`: taken by longest-wait only. It passes
  `NoWait` and fails `DurationText`, so it reaches the union's first member.
- **(q)** texts Effect reads as zero only by rounding or sign: `0.4 nanos`, `0.0000000004 seconds`, `-0 seconds`,
  `0.0 seconds`: refused by longest-wait. Each passes Effect's own reading and fails both members.
- **(e)** config's `cases(draw)` whole (classes u, d, z, n, r, p, o, e, t, where e is W1's near misses with negatives
  and infinities): the window's law only.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                        | Kind | Inputs                                            | Plant (wrong product code that turns it red)                                                                                                                                     | File                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| G1, poll-interval is config's duration text: `github.poll-interval` takes a generated text exactly when `Setting.DurationText` does; zero, a negative length and `Infinity` are refused by name; the JSON Schema of a group of `pollInterval` and `redirects` is written for both files                                                    | test | Effect Arbitrary: (u) (d) (z) (g) (i) (n) (o)     | keep today's bare `makeFilter` over `DurationFromString`: (z) (g) (i) taken, and `jsonSchema` throws, red; `Schema.String.check(Schema.isPattern(/^\d+ \w+$/u))`: (z) taken, red | kalfa/github/src/Settings.test.ts                  |
| S1 (edited), the settings: poll-interval's refused list gains `0 seconds`, `-<drawn> <unit>` and `Infinity`, each message holding no part of the text                                                                                                                                                                                      | test | Effect Arbitrary, as today                        | today's `PollInterval`: `0 seconds` taken, red                                                                                                                                   | kalfa/github/src/Settings.test.ts                  |
| T19 (unchanged), the type: `GitHubLive.layer` takes `pollInterval` only as a `PollInterval`; a plain text does not compile                                                                                                                                                                                                                 | type | none: types                                       | write `PollInterval = Setting.DurationText` with no brand: the `@ts-expect-error` line compiles, red                                                                             | kalfa/github/src/GitHubLive.types.test.ts          |
| W1 (rewritten), the window is config's duration text: for every generated case, the window's check holds exactly when `Setting.DurationText`'s does; `0 millis`, `-<n> <unit>`, `Infinity` and `-Infinity` are refused by name; the check has a JSON Schema form                                                                           | test | `TextDraw`, (e)                                   | keep today's `Length` pattern: (z), negatives and infinities taken, red; a pattern that drops `weeks?`: `2 weeks` refused, red                                                   | kalfa/config/src/SettingGroup.text.test.ts         |
| W3 (edited), the window's refusal says what it wants: `WINDOWS_REFUSED` gains `0 millis`, `-5 seconds`, `Infinity` and `-Infinity`, and the message is DurationText's title and description, by file, variable and flag                                                                                                                    | test | `TextDraw`, as today                              | keep today's `Length`: `0 millis` starts, and the message says "a length of time." without "above zero", red                                                                     | kalfa/config/src/SettingGroup.text.test.ts         |
| X1 (unchanged law, edited data), the editor agrees with the start: `WINDOWS_VALID` loses `-Infinity`, `Infinity` and `0 nanos` and gains `0.5 seconds`                                                                                                                                                                                     | test | `TextDraw`, as today                              | none new: the data change keeps X1 true after the build; with today's `Length` left in, X1 still passes, so W1 and W3 are the guards                                             | kalfa/config/src/SettingGroup.text.test-support.ts |
| G2 (slice 2), longest-wait is zero or duration text: `github.longest-wait` takes a generated text exactly when it is a whole zero with a unit or `Setting.DurationText` takes it; (q), negatives and infinities are refused by name; the JSON Schema of a group of `pollInterval`, `redirects` and `longestWait` is written for both files | test | Effect Arbitrary: (u) (d) (w) (q) (g) (i) (n) (o) | keep today's filter: (q) taken and `jsonSchema` throws, red; drop `NoWait` from the union: (w) refused, red; write `NoWait` as `^0+(?:\.\d+)?\s+...`: `0.4 nanos` taken, (q) red | kalfa/github/src/Settings.test.ts                  |
| S1 (edited, slice 2): longest-wait's refused list gains (q) and a 16-digit amount; its taken list keeps `0 seconds`                                                                                                                                                                                                                        | test | Effect Arbitrary, as today                        | today's `LongestWait`: `0.4 nanos` taken, red                                                                                                                                    | kalfa/github/src/Settings.test.ts                  |

Lint, type or test: each law reads what a schema takes, which no lint rule sees, so they are tests; the brand is a type
fact and stays in T19. G1 and G2 build their group without `apiUrl`, because `ApiUrl` alone makes `jsonSchema` throw
(Findings 1); a comment at the group says so. `S2` (the start) and `V17` (the live window, 20 to 1500 millis) need no
change: every value they use is duration text.

W3's `WANTS` is written out whole in the test, not read from the schema's annotations, so a change to DurationText's
words turns it red on purpose. After W1 changes, `reads` and `DURATION_CLASSES` in `SettingGroup.text.test-support.ts`
may have no reader: drop whatever `pnpm lint` (`lint:dead`) flags. `durations` and `DurationClass` stay, as
`DurationText.test-support.ts` reads them. Update the file headers of `SettingGroup.text.test.ts` ("reads exactly what
`Schema.DurationFromString` reads") and the S1 plant comment in `Settings.test.ts`.

## Files

| File                                               | Slice | Product lines expected             | What                                                                                                                                                                    |
| -------------------------------------------------- | ----- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/config/src/internal/window.ts                | 1     | -8 (net)                           | drop `Pattern` and `Length`; `debounce` takes `DurationText`; doc comment                                                                                               |
| kalfa/config/src/SettingGroup.text.test.ts         | 1     | 0 (about 30 test)                  | W1 rewritten; W3's `WANTS`; header                                                                                                                                      |
| kalfa/config/src/SettingGroup.text.test-support.ts | 1     | 0 (about 10 test)                  | `WINDOWS_VALID`, `WINDOWS_REFUSED`; dead helpers out                                                                                                                    |
| kalfa/github/src/Settings.ts                       | 1, 2  | slice 1: -7; slice 2: about +5 net | `PollInterval`; `LongestWait`, `NoWait`; imports                                                                                                                        |
| kalfa/github/src/Settings.test.ts                  | 1, 2  | 0 (about 70 test)                  | G1, G2; S1's lists and plant comment                                                                                                                                    |
| kalfa/github/README.md                             | 1, 2  | 0 (about 4 prose)                  | "The settings": poll-interval is a length of time above zero, so zero, a negative one and `Infinity` stop the start; longest-wait is `0 seconds` or a length above zero |

`kalfa/config/README.md` needs no change: it names no rule for the window. No changeset (the repo has none).

## Size

1. **Slice 1, poll-interval and the window.** `window.ts`, `PollInterval`, W1, W3, `WINDOWS_*`, G1, S1's poll lines,
   the README's poll line. Lands whole: about 15 product lines, 110 test lines, under an agent hour.
2. **Slice 2, longest-wait.** `LongestWait`, `NoWait`, G2, S1's longest lines, the README's longest line. Lands whole
   or drops out whole: about 10 product lines, 50 test lines, under half an agent hour.

## New names

None for a glossary. `NoWait` is a private constant in `Settings.ts`; "duration text" is config's word already.

## What this cannot tell us

- A person's own user file (`~/.<app>/<app>.toml`) that sets `debounce = "0 millis"` or `poll-interval = "0 seconds"`
  now stops the start. The repo holds no such file; machines outside it were not looked at.
- G1 and G2 prove the JSON Schema is written, not that an editor reads `anyOf` well; config's X1 proves Effect's own
  reader agrees for patterns, and no law here reads the union back.
- The probes in this plan ran on main by hand; the laws are what holds them.

## Open questions

None for the owner. One call for the lead, at the top: slice 2 (longest-wait) in this pull request, 70%.

## Findings

1. **`SettingGroup.jsonSchema` still throws for any group that joins `GitHubSettings.all`, after this PR.** `ApiUrl`
   (`kalfa/github/src/Settings.ts:35`) is a bare `Schema.makeFilter` over `Schema.URLFromString`, which
   `JsonSchema.make`'s loose check refuses. Proof, run by hand on main: a group of `apiUrl` alone throws "A setting's
   schema cannot be written as JSON Schema without loosening it"; a group of `redirects` alone does not. So the
   ticket's "no JSON Schema form" is fixed per setting here, but the package's group gets its schema only once
   `ApiUrl` has an exact form. Worth its own ticket.
2. **No law holds a package's whole settings group to a JSON Schema form.** Codehost's C1 does it for codehost; github
   cannot until Finding 1 is fixed. A shared law per package (`jsonSchema(group of all)` does not throw) would have
   caught `PollInterval`, `LongestWait` and `ApiUrl` when each was added.
3. **"A request must never wait for ever" holds in name only.** DurationText's 15-digit bound still takes
   `999999999999999 weeks`, about 2e13 years, for `github.longest-wait`. If a real upper bound is wanted (say a day),
   that is a design call for its own ticket.
