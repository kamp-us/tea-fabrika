Plancheck-Version: 3

# Plan: @kalfa/codehost, a generator for `Actions` and `RepositoryPath`, and one alphabet with a Permissions reference (ticket 2890)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2890, found in https://github.com/kamp-us/tea-fabrika/pull/2879. Version: the kalfa
packages (`kalfa/`), not `next/`, not today's frozen `packages/`. effect and `@effect/vitest` 4.1.3 as in `pnpm-lock.yaml` (effect carries
the repo's `patches/effect@4.1.3.patch`, which does not touch `Schema` or the Schema arbitrary compiler). Lane: `kalfa/codehost`, plus one
doc comment in `kalfa/permissions`. Other lanes touch codehost now (https://github.com/kamp-us/tea-fabrika/issues/2888 edits the `Ask`
class in `AccessGrant.ts`; https://github.com/kamp-us/tea-fabrika/issues/2889 is `@kalfa/github` and fabrikalfa), so this plan keeps its
`AccessGrant.ts` edit to one hunk away from `Ask`. No law gets looser: `RepositoryPath` accepts less, and no law names a character it
newly refuses as one it must accept. The pull request says `Closes #2890`.

```ts
// The whole idea, a sketch.
// 1. Actions becomes a declaration, as effect's own Rational and URL are: the check is the same, and it brings a generator
//    that draws a list of distinct actions and orders it, so every draw is valid and every size from 1 to 8 is reached.
export const Actions = Schema.declare(isActions, {
  expected: "actions: at least one, with no repeat, in the glossary's order",
  toCodecArbitrary: () =>
    Schema.linkDecoding<ReadonlyArray<Action>>()(DrawnActions, SchemaGetter.transform(ordered)),
  toCodecJson: () =>
    Schema.link<ReadonlyArray<Action>>()(Schema.Array(Action), {
      decode: passthrough(),
      encode: passthrough(),
    }),
});
// 2. RepositoryPath's part alphabet is one regular expression, used as the rule and as the generator's pattern. It refuses what a
//    Permissions reference id refuses (`\s`, `#`, `:`) plus `/` and every control character.
const PART = String.raw`[^\s/:#\x00-\x1F\x7F-\x9F]+`;
const SHAPE = new RegExp(`^${PART}(?:/${PART})+$`, "u");
```

## The calls

- **`Actions` becomes a `Schema.declare` with a `toCodecArbitrary` link, 80%.** effect 4.1.3's native arbitrary has no free-form override
  on a filter: a filter can only give `arbitraryConstraint` hints (bounds, `patterns`, `uniqueBy`), and none says "in this order". The one
  hook that lets a schema name its own generator is a declaration's `toCodecArbitrary`, which effect uses for its own `Rational`, `URL`,
  `RegExp` and `Date` (`effect/src/Schema.ts`, `Rational` near line 11058; `internal/arbitrary/schema.ts`, `compileDeclaration`). The
  generated value is decoded through the link and then checked by the declaration, so the check stays the authority. The type
  (`ReadonlyArray<Action>`), the encoded form and the JSON shape do not change; the probe below showed a `Given`-shaped struct round trip
  through `Schema.toCodecJson` with the same JSON. What changes: a refusal's message is one `expected` text, not two (empty, order). No
  law reads those messages (`rg "glossary's order"` finds only the filter itself). Doubt: the 20% is that `toCodecJson` may be needless;
  keep it only if V9 goes red without it.
- **`Actions` moves to `internal/action.ts`, beside `Action` and `ordered`, and `AccessGrant.ts` re-exports it, 85%.** The generator link
  needs `ordered`, which lives there, and the move keeps this lane's `AccessGrant.ts` edit to the top of the file (delete `inOrder` and
  `Actions`, add `Actions` to the existing `export { ACTIONS, Action, Answered }` line), clear of 2888's `Ask` edits. Every caller keeps
  `AccessGrant.Actions`.
- **`RepositoryPath` refuses `:`, `#` and every character `\s` matches under the `u` flag, 90%.** That is the ticket's own direction
  ("the permission reference" is the stricter side, and its law R2 (h) says an id with `#`, `:` or any `\s` character is no reference).
  The gap is three characters, not two: `:`, `#`, and U+FEFF. U+FEFF (the zero-width no-break space) is in ECMAScript's `\s` but not in
  Unicode White_Space, which is what `RepositoryPath` checks today, so `a/b﻿` is a path today and its reference is refused (probed,
  below). White_Space is inside `\s` plus Cc (U+0085 is the only White_Space character outside `\s`, and it is Cc), so writing the rule
  with `\s` and the Cc ranges refuses everything V1 refuses today and adds exactly `:`, `#` and U+FEFF. No host's names hold these: GitHub
  allows `[A-Za-z0-9._-]` in owner and repository names. Loosening the reference instead would contradict Permissions' R2 (h).
- **One regular expression is both the rule and the generator, 85%.** A filter's `arbitraryConstraint: { patterns }` makes effect generate
  strings from the pattern itself; `next/packages/libfabrika/src/ProcessId.ts` already does this ("The pattern is only a hint for
  generated values; the filter still decides"). The rule stays `SHAPE.test(text)`, no part `.` or `..`, and no lone surrogate (a `u`
  negated class matches a lone surrogate, so that check stays).
- **The agreement is held by a law in codehost that writes Permissions' id rule as Permissions' own law writes it, not by importing
  `@kalfa/permissions`, 80%.** The real-check law would need `@kalfa/permissions` as a codehost dev dependency, and codehost's K1 refuses
  that in any kind of dependency, on purpose ("An access grant takes the app's proof by its object, so the package needs neither
  Permissions nor the Ledger", decision 1796). Allowing it would loosen K1, so this plan does not. Instead V12 checks every drawn path's
  `repository:` object against `^[^\s#:]+$` under `u`, the same class Permissions' `SPACES` and R2 (h) use. The app that joins both
  packages (fabrikalfa, after https://github.com/kamp-us/tea-fabrika/pull/2879) is where a real check over drawn paths belongs; see
  Findings.
- **Permissions changes only a doc comment, 75%.** `Reference.ts` says the id holds "no whitespace"; that word is the reason the gap was
  missed. It says instead "nothing a regular expression's `\s` matches under the `u` flag (which holds U+FEFF), no `#` and no `:`". No
  code, no law. If the lead wants the permissions package untouched, drop it; nothing else depends on it.

## How others do it

- **Construct, do not filter.** effect's own `Arbitrary.filter` doc (read in `effect/src/Arbitrary.ts`, 4.1.3): "Rejected generated
  values count against `maxDiscards`. Prefer Schema checks when possible because the Schema compiler may generate matching values
  directly." QuickCheck's `suchThat`, PropEr's `?SUCHTHAT` and Hypothesis's `filter_too_much` health check give the same advice (from
  memory, not reread this session). fast-check's answer for exactly this shape is `fc.subarray(ACTIONS, { minLength: 1 })`, an ordered
  subset (from memory). effect has no `subarray`; drawing distinct actions and ordering them is the same set.
- **A schema names its generator through its declaration.** effect's `Rational`, `URL`, `RegExp` and `Date` each carry a
  `toCodecArbitrary` link from a generatable form (read in `Schema.ts` and `internal/arbitrary/schema.ts`). Elm has no schema layer; the
  Elm way is a `Fuzzer` built by `Fuzz.map` from simpler fuzzers, which is what the link does.
- **Two sides that must agree, without one importing the other, agree through a contract test.** Decision 1796 does this for Secrets
  with a real Permissions proof as a dev dependency; codehost's K1 forbids that edge, so V12 pins the shared class instead.
- **The reference alphabet.** Zanzibar's notation `object#relation@user` and SpiceDB's `type:id` use `:` and `#` as separators, which is
  why Permissions refuses them in an id (`kalfa/permissions/GLOSSARY.md`, "Reference").

## Searched first

- `rg -il "repository path|RepositoryPath"` over decisions, glossary, patterns, runbooks, quests: the 1967 plan
  (`.kalfa/quests/kalfa-codehost-1967-PLAN.md`, lines 344 to 346 and 569 to 571) names this exact gap for `:` and `#` and leaves it "its own
  small question". Nothing decides it either way.
- `rg -il "reference id|object reference|type:id"`: no decision. The rule lives in `kalfa/permissions/src/Reference.ts` and its law R2 (h)
  in `Permission.test.ts` over `badReferences` in `Permissions.test-support.ts`.
- `rg -il "arbitrary|generator"` over decisions and patterns: `.kalfa/patterns/effect-tests-run-in-it-effect.md` (`prefer-schema-arbitrary`
  blocks hand-built fast-check data). Nothing on declarations.
- Decisions read: 1712 (each kalfa package usable alone), 1796 (Secrets reads a proof by its `object`; why codehost has no Permissions
  edge). `layer-rules.json`: `kalfa-codehost` imports only git, config and diagnostics; test files are judged like any other.

## The code as built

- `kalfa/codehost/src/AccessGrant.ts:41-52`: `Actions = Schema.Array(Action).check(isMinLength(1), makeFilter(inOrder))`. Used by `Asked`
  (`repository`, `actions`) and `Given` (`gives`, `actions`), and by `github/Permissions.ts`, `AccessGrantTest.ts` and the laws through
  `Schema.decodeSync(AccessGrant.Actions)`.
- `kalfa/codehost/src/internal/action.ts`: `ACTIONS`, `Action`, `ordered`. Imports only effect, so `Errors.ts` can import it.
- `kalfa/codehost/src/RepositoryPath.ts`: a filter over parts split by `/`; a part is not empty, `.` or `..`, and holds no Cc and no
  White_Space character; no lone surrogate anywhere. No arbitrary hint.
- `kalfa/permissions/src/Reference.ts`: `isId = /^[^\s#:]+$/u`; `Permission.ts:114` dies with `refusal(...)` on a text that is no reference.
- `kalfa/codehost/README.md:209-210`: "A path that holds `:` or `#` is a repository path here but no Permissions reference, so a real check of
  it dies; GitHub's names hold neither."
- Laws: V1 (`Values.test.ts`) over `pathAccepted`, `pathRefused`, `pathRefusedWhole` (`CodeHost.test-support.ts:506-590`); V9
  (`AccessGrant.test.ts:453`) checks `Actions` refuses empty, repeats and another order, and the JSON round trip of `Asked`, `Given`,
  `GrantRefused`. K1 (`Package.test.ts`) refuses `@kalfa/permissions` in any dependency list.

Probed on this branch with a throwaway test (deleted), effect 4.1.3, fixed seeds:

| Schema                              | `Arbitrary.schema` result                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `Actions` today                     | draws, 138 discards per 100 runs; of 300 draws, lengths 1:240, 2:41, 3:17, 4:2, never 5 to 8 |
| `RepositoryPath` today              | `Exhausted`, 0 runs, 1001 discards                                                           |
| `Asked`, `Given` today              | `Exhausted`, 0 runs, 1001 discards                                                           |
| declared `Actions` (sketch above)   | 300 draws, lengths 1:84 and 27 to 35 for each of 2 to 8                                      |
| `SHAPE` as the rule and the pattern | 2000 draws, up to 5 parts, wide and ASCII characters, dots                                   |
| a `Given`-shaped struct with both   | 200 runs passed, 47 discards (none from `Actions`)                                           |

And: `RepositoryPath` accepts `a/b:c`, `a/b#c` and `a/b﻿c`; `/^[^\s#:]+$/u` refuses `b﻿c`.

## One value, traced

A law draws `Arbitrary.schema(AccessGrant.Given)`.

1. `Given`'s `repository` is `RepositoryPath`: a string with one filter whose `arbitraryConstraint.patterns` holds `SHAPE`. The compiler
   builds a string from the pattern, say `设a/Q.x`, and runs the filter: two parts, neither `.` nor `..`, no surrogate. Kept.
2. `gives` is `Actions`, a declaration. The compiler reads `toCodecArbitrary`, draws from `DrawnActions` (a non-empty `Array(Action)`,
   with `isUnique` only if V11's reach needs it), say `["comment", "read", "open"]`, decodes it through `SchemaGetter.transform(ordered)` to
   `["read", "open", "comment"]`, then runs the declaration's own check `isActions`: a list of actions, at least one, in order. Kept.
3. `actions` the same way, say `["push"]`; `account` and `expires` as today.
4. The class is built. `Schema.is(Given)` holds. `AccessGrant.object(given.repository)` is `repository:设a/Q.x`, which matches
   `^[^\s#:]+$` after `repository:`, so a Permissions check of it gives a proof or Denied, never a defect.
5. Encoding `Given` to JSON writes `gives: ["read","open","comment"]`, read back through `toCodecJson`'s passthrough link, then checked.

A path text `kamp-us/a:b` is refused at step 1's filter: `:` is outside `PART`. Today it is accepted and the app's check dies.

## Generators

- **(k) drawn paths:** `Arbitrary.schema(RepositoryPath)` itself, sampled 500 at a fixed seed. The sample must reach (k1) a character past
  ASCII, (k2) three parts or more, (k3) an ASCII letter, (k4) a `.`, `-` or `_` inside a part. Read off the sample, so a pattern that
  draws only `[a-z]` fails loudly.
- **(m) drawn actions:** `Arbitrary.schema(Actions)` itself, sampled 500. Must reach every length 1 to 8 and every one of the eight actions.
- **(g) drawn records:** `Arbitrary.schema(Asked)` and `Arbitrary.schema(Given)`, 200 each. Each draw passes `Schema.is` of its class.
- **(c) the reference-refused class:** every code unit `/\s/u` matches (computed as Permissions' `SPACES` is: walk U+0000 to U+FFFF), plus
  `#` and `:`. Put at each `placement` V1 already draws (inside, start, end) of a path built from V1's drawn word. Each member passes
  every earlier check of `RepositoryPath` (two good parts, no `.` part, no surrogate) and reaches only the alphabet check.

## Laws

| Law               | Kind                                            | Inputs                         | Says                                                                                                                                                                                                                                                                    | Plant (wrong product code that turns it red)                                                                                                                                                                            |
| ----------------- | ----------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 (extended)     | test, `it.prop`                                 | V1's drawn word and place, (c) | `RepositoryPath` refuses each of the named refused classes, now with "a colon", "a hash" and "U+FEFF" in `pathRefused`, and every member of the new whole class "a character a Permissions reference id refuses", (c). Accepted classes unchanged.                      | let `:` through (`a colon` red); let `#` through (`a hash` red); keep White_Space in place of `\s` (U+FEFF red, (c) red); refuse only ASCII `\s` (U+00A0 to U+3000 members of (c) red)                                  |
| V11               | test, `it.effect` over `Arbitrary.sampleEffect` | (m), (g)                       | `Arbitrary.schema(Actions)` samples 500 with no `SampleError`, each draw `Schema.is(Actions)`, every length 1 to 8 and every action reached; `Asked` and `Given` each sample 200 with no `SampleError`, each draw `Schema.is` of its class                              | `Actions` back to the filter (lengths 5 to 8 red; (g) `SampleError` while the path has no pattern); the link with no `ordered` transform (draws discarded, reach red); drop the pattern from `RepositoryPath` ((g) red) |
| V12               | test, `it.effect` over `Arbitrary.sampleEffect` | (k)                            | `Arbitrary.schema(RepositoryPath)` samples 500 with no `SampleError`; each draw decodes as written; each draw's `AccessGrant.object(path)` is `repository:` and an id matching `^[^\s#:]+$` under `u` (Permissions' rule, written out); the sample reaches (k1) to (k4) | drop the pattern (`SampleError` red); let `:` into both the rule and the pattern (an id red); a pattern of only `[a-z/]` ((k1) red)                                                                                     |
| V9 (as is)        | test                                            | today's                        | `Actions` refuses empty, repeats, another order; `Asked`, `Given`, `GrantRefused` round trip through JSON                                                                                                                                                               | drop `toCodecJson` from the declaration, if V9 goes red without it; else the link is needless and is dropped                                                                                                            |
| typecheck (as is) | type                                            | none                           | `AccessGrant.Actions` stays `ReadonlyArray<Action>`; `AccessGrant.types.test.ts:46` already pins `gives` to it                                                                                                                                                          | declare with `unknown` as the guard's type                                                                                                                                                                              |

Why V11 and V12 sample instead of `it.prop` per draw: the law is about the generator's reach, which no single draw shows. Each still uses
generated input. Both use fixed seeds, as the package's other laws do (`SEED` in `CodeHost.test-support.ts`). V11 goes at the end of
`AccessGrant.test.ts`; V12 at the end of `Values.test.ts`, beside V1.

## Files

| File                                          | Change                                                                                                  | Product lines expected |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/internal/action.ts`       | `Actions` as a declaration with `toCodecArbitrary` (and `toCodecJson` if V9 needs it), its doc          | +25                    |
| `kalfa/codehost/src/AccessGrant.ts`           | delete `inOrder` and `Actions` (lines 34 to 52), re-export `Actions` on the existing export line        | -18, +1                |
| `kalfa/codehost/src/RepositoryPath.ts`        | `PART`, `SHAPE`, the rule over them, the pattern hint, the doc says the alphabet and why                | about +12, -12         |
| `kalfa/codehost/README.md`                    | lines 209 to 210: every path is a Permissions reference id; the alphabet line under "A repository path" | 3 (prose)              |
| `kalfa/permissions/src/Reference.ts`          | doc comment: "no whitespace" becomes the exact `\s` class, naming U+FEFF                                | 1 to 2 (doc)           |
| `kalfa/codehost/src/CodeHost.test-support.ts` | three `pathRefused` rows; a fourth whole class (c)                                                      | test support           |
| `kalfa/codehost/src/Values.test.ts`           | V1 plant comment; V12                                                                                   | test                   |
| `kalfa/codehost/src/AccessGrant.test.ts`      | V11                                                                                                     | test                   |

No new dependency, no lockfile change, no `layer-rules.json` change. No new domain word: "repository path", "action" and "reference" are
in the glossaries already.

## Size

1. Laws first: V1 extended, V11, V12, committed red against main (V1 red on `:`, `#`, U+FEFF; V11 and V12 red on `SampleError`).
2. `RepositoryPath`'s alphabet and pattern, README lines: V1 and V12 green.
3. `Actions` declared in `internal/action.ts`, re-exported: V11 green, V9 still green.
4. The Permissions doc line.

About 40 product lines, 150 test lines; one agent, two to three hours. Then `pnpm format`, `pnpm lint`, the codehost and permissions
package tests, `turbo run test typecheck --affected`.

## What this plan cannot tell

- Whether the probe's spread holds under other seeds; V11's reach check answers it, and if length 8 is rare the link adds `isUnique`.
- Whether `toCodecArbitrary` stays as named: effect marks it experimental ("may change while native arbitrary generation remains
  unstable"). A rename shows as a type error at the bump.
- V12 copies Permissions' id rule instead of calling it. If Permissions' rule changes and codehost's does not, V12 stays green and only a
  check in the joining app would catch it (Findings 2).

## Open questions

None for the owner. No law gets looser: `RepositoryPath` accepts less, and V1's accepted classes hold no `:`, `#` or U+FEFF. K1, which
forbids a Permissions dependency, is kept by the codehost-side law in place of a real check.

## Findings

1. **The ticket's account is a little off, which changes the fix.** `Arbitrary.schema(Actions)` alone does draw (138 discards per 100,
   but only lengths 1 to 4). What draws nothing is `RepositoryPath`: `Exhausted` with 0 runs, and that is why `Asked` and `Given` draw
   nothing. Also, `@effect/vitest`'s `it.prop` does not pass empty on `Exhausted`: `runCheck` turns any `formatCheckFailure` into a die
   (`@effect/vitest/src/internal/internal.ts:125-133`), so such a law fails loudly. Both are probed above.
2. **No law runs a real Permissions check over drawn repository paths.** Codehost cannot (K1), Permissions does not know codehost. fabrikalfa,
   once https://github.com/kamp-us/tea-fabrika/pull/2879 lands, imports both and checks `ask.object`; a law there that draws
   `Arbitrary.schema(RepositoryPath)` and asserts the check never dies would close the gap V12 leaves. Its R1 also hand-writes its own
   action and repository generators (`laws.test-support.ts`, `REPOSITORIES`, `ACTIONS`); after this lands it can use the schemas' own.
