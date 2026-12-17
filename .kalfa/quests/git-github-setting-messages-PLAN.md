# Plan: finish the git duration and GitHub API address messages

Add one full stop to each of two setting check messages. Keep git's own duration schema. Test the emitted sentences,
not the source text. This is one pull request for [#3051](https://github.com/kamp-us/tea-fabrika/issues/3051), in
`kalfa/`, based on main at `53a4f4449`.

## How others do it

- Elm's [JSON decoder](https://package.elm-lang.org/packages/elm/json/latest/Json-Decode#fail) lets the author supply
  a message. Erlang/OTP's [`io_lib:format/2`](https://www.erlang.org/doc/apps/stdlib/io_lib.html#format/2) formats text
  supplied by its caller. Neither is the schema annotation path here. Keep the sentence at its existing source.
- Effect 4.1.3 (`pnpm-lock.yaml`, including `@effect/vitest` 4.1.3 and Vitest 5.1.2) is the direct precedent. In the
  installed Effect source, `Schema.isPattern` delegates to `SchemaAST.isPattern`, which keeps the caller's filter
  annotations. `SchemaIssue.ts`'s `defaultCheckHook` and `getFilterMessage` use the declared message before falling back
  to the expected form. `makeFormatterStandardSchemaV1()` exposes each rendered message without an error stack.
- The repository's [product rules](../guidelines/practice/changing-the-product.md) apply to what a
  person sees. The [diagnostic writing guidance](../../kalfa/diagnostics/README.md#write-a-message-and-a-hint) says the
  message states the fact without quoting private input. Keep the existing wording and examples and finish each
  sentence. No screen, new hint, or new diagnostic code is needed.

## What main does

[PR #3050](https://github.com/kamp-us/tea-fabrika/pull/3050), merged as `f338bed8d`, made config's `rule` in
[`internal/check.ts`](../../kalfa/config/src/internal/check.ts) return a filter's declared `message` as written. It
also added the full stop to config's own `Setting.DurationText`. `wanted` still prefers the resolved title and
description when reporting a setting refusal. An added `.check(...)` with no title or description can take those
out of view and expose the filter sentence instead, as RF11 in
[`Cli.refusals.test.ts`](../../kalfa/config/src/Cli.refusals.test.ts) shows. Both target filter messages still lack
that stop on main. Effect's formatter can already show them directly; neither needs a new production `.check(...)`.

## Calls and shape

```ts
// Sketch: these are the only changed filter annotations, in their existing order.
// kalfa/git/src/Settings.ts, local DurationText
{
  message: `Expected ${RULE}.`;
}
// kalfa/github/src/Settings.ts, ApiUrl
{
  message: `Expected ${ADDRESS}.`;
}
```

- **Keep git's local `DurationText` (99%).** The [chief of staff ruling](https://github.com/kamp-us/tea-fabrika/issues/3051#issuecomment-7310515807)
  overrides the import suggested in the issue body. [ADR 1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md)
  and [ADR 1724](../decisions/1724-kalfa-has-no-fixed-bottom.md) put package independence and ranked imports first.
  [`kalfa/AGENTS.md`](../../kalfa/AGENTS.md) places git lowest, with no kalfa imports. K1 in
  [`Package.test.ts`](../../kalfa/git/src/Package.test.ts) rejects declaring the dependency. C2 in
  [`DurationText.test.ts`](../../kalfa/codehost/src/DurationText.test.ts) can see both packages and already checks
  acceptance and JSON Schema parity for `time`, `remote`, `kill`, and `stale`. C2 does not assert the emitted sentence.
- **Edit only the two messages and add output laws (99%).** [ADR 1981](../decisions/1981-a-settings-value-is-plain-data.md)
  keeps both values as text with a single pattern. Keep both patterns, titles, descriptions, the URL brand, defaults,
  types, exports, and all acceptance and refusal decisions unchanged. No new setting: punctuation is copy, not a
  caller choice. Keep the laws with their packages per [ADR 2563](../decisions/2563-each-package-owns-its-own-parts.md).
  No new helper, import edge, manifest or lockfile edit, or change to any existing law, including K1, C2, S4 and RF11.
- No [#3040](https://github.com/kamp-us/tea-fabrika/issues/3040) CI changes or
  [#3044](https://github.com/kamp-us/tea-fabrika/issues/3044) config tuple changes. Validation uses no credentials,
  live services, or remote writes. That limit does not change normal branch, pull request, and merge queue delivery.

## One value traced

1. Decode `http://example.test` using `apiUrl.schema`, the branded `ApiUrl` schema the setting actually uses. It is a
   string, so it reaches the pattern; `http:` fails the existing `https:` rule. No URL is contacted.
2. `Schema.decodeUnknownResult` returns a failure. `SchemaIssue.makeFormatterStandardSchemaV1()` on its `.issue`
   uses the filter's message rather than the pattern or the rejected value.
3. The one message is `Expected an https address with no user, password, query or fragment, as https://api.github.com.`
   On main the same decode fails but the rendered message stops at `com`. An annotated settings refusal still uses
   its title and description, as S4 checks. When config falls back to the filter message, RF11 covers that it uses
   the same declared text as written.

## Laws

Use `Schema.decodeUnknownResult`, require `Result.isFailure`, and compare the complete list of rendered messages to
one literal expected sentence. Do not read the expected text from a product constant or annotate a test-only copy.
These are output tests, not lint or type checks. Use fixed vectors: each is a string that reaches the pattern under
review, and that pattern uses the same declared sentence for every refusal. C2 and GitHub's S1 and A1 to A4 already
exercise classes of accepted and refused values. Neither output law needs a generator or a host-only test.

| Law                                                     | Kind | Input and expected output                                                                                                                                                                                                                                      | Plant that turns it red                                                                                                                               | File                                |
| ------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| GDM1: git's duration check says the complete rule       | test | Decode `"0 seconds"` separately through each of `Limits.fields.time`, `.remote`, `.kill`, and `.stale`. Each fails with exactly the duration message below. Reading the fields directly isolates the shared pattern from the limit checks on the whole record. | Remove the stop from `Expected ${RULE}.`; all four messages end at `digits`. Remove the declared message and the formatter uses its fallback instead. | `kalfa/git/src/Settings.test.ts`    |
| GAM1: GitHub's API address check says the complete rule | test | Decode `"http://example.test"` through `GitHubSettings.apiUrl.schema`. It fails with exactly the URL message traced above.                                                                                                                                     | Remove the stop from `Expected ${ADDRESS}.`; the message ends at `com`. Remove the declared message and the formatter uses its fallback instead.      | `kalfa/github/src/Settings.test.ts` |

GDM1's expected message (one line):

```text
Expected a number above zero, white space and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most 15 digits.
```

Exact equality catches both missing and doubled stops, and excludes the input and the raw pattern. Write both laws
first and show that both fail against the base messages. Add the stops, then run the focused files and the existing
C2 and RF11 regression coverage with:

```sh
nice -n 15 pnpm exec vitest run kalfa/git/src/Settings.test.ts kalfa/github/src/Settings.test.ts kalfa/codehost/src/DurationText.test.ts kalfa/config/src/Cli.refusals.test.ts
```

Keep K1 unchanged and green in `kalfa/git/src/Package.test.ts`. No new package config or integration test.

## Files

| File                                | Change                                        | Product lines expected |
| ----------------------------------- | --------------------------------------------- | ---------------------- |
| `kalfa/git/src/Settings.ts`         | Finish local `DurationText`'s filter message. | 1                      |
| `kalfa/github/src/Settings.ts`      | Finish `ApiUrl`'s filter message.             | 1                      |
| `kalfa/git/src/Settings.test.ts`    | Add GDM1, about 20 test lines.                | 0                      |
| `kalfa/github/src/Settings.test.ts` | Add GAM1, about 12 test lines.                | 0                      |

## Size

1. One slice: both output laws red on main, then both stops, then the focused checks. Four build files, two changed
   product lines, about 32 test lines and half an agent hour.

No new domain words. No open owner questions; the two strings and the import boundary are settled. The plan still
needs review before the laws are written.

## Findings

None outside the ticket in the inspected paths. This plan does not audit other setting messages or test a live start.
