# Plan: a check's own message is what a refusal says

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3041. Today's tooling, `@kalfa/config`. Two product files, one
test file. Builds on https://github.com/kamp-us/tea-fabrika/pull/3043 (RF10, the `Composite` branch of `rule`).

## The bug, as built

`DurationText` in `kalfa/config/src/internal/duration.ts` is
`Schema.String.check(Schema.isPattern(PATTERN, { message: "Expected <RULE>" })).annotate({ title, description })`.

On Effect 4.1.3 (the lockfile's version), `Schema.isPattern` spreads the caller's annotations over its own, so the
filter carries both `expected: "a string matching the RegExp <source>"` and our `message`
(`effect/src/SchemaAST.ts`, `isPattern`).

`rule` in `kalfa/config/src/internal/check.ts` answers a `Filter` issue from `filter.annotations.expected` only. It
never reads `message`. While the setting's own title and description are found, `wanted` says those and `rule` is not
asked. But `SchemaAST.resolveTitle` reads the last check's annotations when a schema has checks
(`effect/src/internal/schema/annotations.ts`, `resolve`). So a setting over `DurationText.check(more)` has no title and
no description, `rule` is asked, and it prints `Expected a string matching the RegExp ^(?:(?:0*[1-9]...`.

## How others do it

- Effect's own formatter reads a filter's `message` first, then `expected`, then `<filter>` (the `Annotations.Filter`
  docs in `effect/src/Schema.ts`, and `getFilterMessage` in `effect/src/SchemaIssue.ts`). The plan takes the same
  order.
- config already does this one level up: `expected(ast)` in `check.ts` says an author's `message` on a type as written,
  and RF1's (m1) to (m3) hold it. A filter's `message` is the same kind of declared text, so it is said the same way.
- Elm and Erlang have no schema layer with declared messages. Nothing to borrow there.

Call (90%): config reads the filter's `message` (the ticket's first fix), not only patch `DurationText`. Why: it fixes
every check with a message, and `kalfa/git` has its own copy of `DurationText` with the same `message`. Cost: three
lines.

## The shape

```ts
// internal/check.ts, the Filter branch of rule (sketch)
case "Filter": {
  const { message, expected } = issue.filter.annotations ?? {};

  return Predicate.isString(message)
    ? Option.some(message) // the author's sentence, as written, as `expected(ast)` says one
    : Option.map(Option.fromNullishOr(expected), (declared) => `Expected ${declared}.`);
}
```

A declared `message` is a string fixed when the schema is built, so `rule`'s promise ("never a message a check wrote at
run time") still holds: a message a check writes at run time is in `issue.issue`, which `rule` does not read.

`DurationText`'s message gains its full stop, since it is now said as written:
`{ message: \`Expected ${RULE}.\` }`. Effect's own formatter keeps saying it the same way.

## One value traced

A setting `demo.wait` over `Setting.DurationText.check(Schema.makeFilter(() => true))`, file `wait = "0 seconds"`:

1. The pattern filter refuses: `Filter(isPattern, InvalidValue)`, under `Pointer`s and `Composite`s.
2. `wanted`: `resolveTitle` and `resolveDescription` read the last check, which has none.
3. `rule` walks to the `Filter`, finds `message`, says it.
4. Message: `<repo>, line 2: demo.wait is not a valid value. Expected a number above zero, white space and a unit from
   nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and
   a number has a whole part of at most 15 digits.` Today it ends with the raw pattern.

## Laws

| Law                                           | Kind                                          | Inputs                                                  | Plant that turns it red                                                                                                                                                                                                |
| --------------------------------------------- | --------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF11 a check's own message is said as written | test, `kalfa/config/src/Cli.refusals.test.ts` | generated: `RuleDraw` words, classes (s1) to (s3), (dt) | (s) drop the `message` branch: says `Expected <declared>.`; read `expected` before `message`; add a full stop to the message; (dt) drop the full stop from `DurationText`'s message, or revert `rule`: the raw pattern |

RF11 builds one group per class, starts it on the repo file, and expects reason `invalid`, the key's line, and the exact
message `<repo>, line <n>: <name> is not <tail>\n  <app> did not start.`, as RF10 does. An exact message also proves the
value and the pattern are absent. Existing laws stay green: RF1's (j) declares only `expected`, and D4 checks words that
do not change.

## Generators

- (s1), (s2), (s3): a string setting checked by a filter that refuses the value and declares both
  `expected: declared(draw)` and `message: said(draw, n)`, with "Expected" at the start, middle and end (the same
  `said` as RF1's (m) classes; export it from `Cli.refusals.test-support.ts`). Tail: `a valid value. <said>`.
- (dt): `Setting.DurationText.check(Schema.makeFilter(() => true))` given `"0 seconds"`, the ticket's case. Tail:
  `a valid value. Expected <RULE>.`, written out in the test, never read from the code.

## Files

| File                                            | Change                                    | Product lines expected  |
| ----------------------------------------------- | ----------------------------------------- | ----------------------- |
| `kalfa/config/src/internal/check.ts`            | the `Filter` branch reads `message` first | 4                       |
| `kalfa/config/src/internal/duration.ts`         | the message ends with a full stop         | 1                       |
| `kalfa/config/src/Cli.refusals.test.ts`         | RF11 and its cases                        | 0 (about 50 test lines) |
| `kalfa/config/src/Cli.refusals.test-support.ts` | export `said`                             | 0                       |

## Size

1. RF11 red, then the two product changes, in one pull request. About one agent hour.

No new domain words.

## Findings

1. `kalfa/git/src/Settings.ts` line 33 keeps its own copy of `DurationText` (pattern, rule and message), not
   `Setting.DurationText` from config. The two can drift. This fix reaches its refusals through config's `rule`, but
   its message has no full stop, so a checked copy would print one sentence without its stop. Not fixed here.

## Unresolved questions

None.
