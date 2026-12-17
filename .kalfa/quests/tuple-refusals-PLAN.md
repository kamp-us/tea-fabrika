# Plan: tuple refusals say how many items the list can hold

Ticket: [#3044](https://github.com/kamp-us/tea-fabrika/issues/3044). Today's `@kalfa/config`. The build changes two
sentences and no accepted values. [Review of PR #3098](https://github.com/kamp-us/tea-fabrika/pull/3098#issuecomment-7310560766)
at `a4ca2561` confirmed the production fix; the recheck changes only the plan and, in the renewed build, the laws.

```ts
// Sketch: two synthetic declarations and the sentence each refused value adds.
Schema.Tuple([Schema.Finite, Schema.Finite]); // [1, 2, 3] → Expected a value with a length of at most 2.
Schema.TupleWithRest(Schema.Tuple([]), [Schema.String, Schema.Finite]); // [] → Expected a value with a length of at least 1.
```

## The bug, as built

Checked main at `e7fc8ee1126b016ecac1ea875a9282a7d949eccd`. [PR #3043](https://github.com/kamp-us/tea-fabrika/pull/3043)
landed [the non-empty array plan](empty-nonempty-array-PLAN.md), including its RF10. The later
[PR #3050](https://github.com/kamp-us/tea-fabrika/pull/3050) added RF11 for a filter's own message.

- In [`check.ts`](../../kalfa/config/src/internal/check.ts), `rule` follows the first `Composite` issue and unwraps
  the `Pointer`. For `[1, 2, 3]` and a two-item fixed tuple, the value's issue is
  `Composite(Arrays) → Pointer([2]) → UnexpectedKey(ast: Arrays)`. `UnexpectedKey` always says
  `Expected a table with no other keys.`
- `rule` already recognizes `Composite(Arrays) → Pointer → MissingKey` as a too-short list. But `needed` only counts
  required items before the rest. A tuple of zero or more strings followed by one required number, given `[]`, has
  that issue at index zero and currently says `Expected a value with a length of at least 0.` A head with one number
  and two required numbers after the rest, given `[1, 2]`, currently says `at least 1` instead of `at least 3`.

Both faults were reproduced through `SettingGroup.layer` with synthetic TOML and `MemoryFiles`. The same probe
confirmed that complete tuples still start, an excess key inside a list item's table still gives the table sentence,
and a bad item before an extra item still gives the item type sentence. No product setting is needed to reach a fault.

## How others do it

- [Elm `Json.Decode`](https://github.com/elm/json/blob/1.1.3/src/Json/Decode.elm) decodes JSON lists or arrays with
  an item decoder. `index` accesses a position, not a length bound. Its `andThen` and `fail` let a caller give a
  cardinality failure without changing the item decoder. There is no built-in tuple length sentence to borrow.
- [Erlang/OTP](https://www.erlang.org/doc/system/data_types.html#tuple) defines a tuple by its fixed number of terms.
  That distinguishes tuple size from the shape of its members; it does not choose words for a settings refusal.
- `pnpm-lock.yaml` (`kalfa/config` importer) pins Effect and `@effect/vitest` to 4.1.3 and Vitest to 5.1.2. In the
  installed `effect/src/Schema.ts`, `TupleWithRest` declares the first rest schema as repeatable and the others as
  required after it. `SchemaAST.ts` (`Arrays.getParser`, `stepArray`) uses that layout and makes an array
  `UnexpectedKey` only when there is no rest and the input exceeds `elements.length`. `SchemaIssue.ts` exposes
  the failing schema as `UnexpectedKey.ast`; its default formatter says `Expected no excess property` or can
  quote input. Its `MissingKey` has no AST, so the existing array composite check is still needed for that case.
- Effect already declares the matching sentences in `Schema.isMinLength` and `Schema.isMaxLength`. The analogous
  [JSON Schema bounds](https://json-schema.org/draft/2020-12/draft-bhutton-json-schema-validation-01#section-6.4) are
  `minItems` and `maxItems`, both inclusive. Reuse Effect's length wording as RF10 does, not its issue formatter and
  not a new check on the input.

## Shape and calls

Sketch in `kalfa/config/src/internal/check.ts`; everything else in `rule` and `wanted` stays as it is:

```ts
const needed = (ast: SchemaAST.Arrays) =>
  ast.elements.filter((element) => !SchemaAST.isOptional(element)).length + Math.max(0, ast.rest.length - 1);

// In rule(issue: SchemaIssue.Issue): Option.Option<string>
case "UnexpectedKey":
  return SchemaAST.isArrays(issue.ast)
    ? Option.some(`Expected a value with a length of at most ${issue.ast.elements.length}.`)
    : Option.some("Expected a table with no other keys.");
```

- **Upper bound, 95%:** read `UnexpectedKey.ast` at the leaf, using the installed `SchemaAST.isArrays` guard. It is
  the container that rejected the key, not an enclosing list containing a table or another list. Count every fixed position, optional or
  not, because every position may be filled. No rest guard is needed: Effect produces this array issue only for
  no-rest tuples. Do not use an input length, pointer index, or the production helper to compute the test answer.
- **Lower bound, 99%:** keep the RF10 composite and direct `MissingKey` guard. Add the trailing required count,
  excluding the zero-or-more slot, and add zero when there is no rest. Effect forbids optional elements after a rest
  and forbids a required element after an optional one, including across a rest; no second optionality scan is needed.
  Update `needed`'s comment to explain the repeatable slot is not required.
- **Words and boundary, 95%:** the [refusal plan](kalfa-config-refusals-PLAN.md) says to name the declared rule, never
  the rejected value or a path inside it. [RF10's plan](empty-nonempty-array-PLAN.md) settled the lower-bound wording;
  use the matching Effect `at most` wording for the upper bound. Keep description/title precedence, first-issue
  traversal, reason `invalid`, typed repo place and closing. [ADR 0088](../decisions/0088-a-diagnostics-place-says-what-kind-of-place-it-is.md)
  holds the place as data. The test tuples are plain data as required by
  [ADR 0089](../decisions/0089-a-settings-value-is-plain-data.md).

Neither choice is a setting. Both report what the setting's existing schema already requires; neither changes a
schema, source, decode option, JSON Schema export, edit, or diagnostic type. No new inputs, dependencies, or API.

## One value traced

For the synthetic `demo` app, declare `sample.items` as `Schema.Tuple([Schema.Finite, Schema.Finite])`. The memory
repo file `.demo/demo.toml` has `[sample]` on line 1 and `items = [1, 2, 3]` on line 2.

1. `check` builds the same group schema with `fields` and decodes the file as before. The first two numbers pass;
   Effect refuses index 2 as `UnexpectedKey` with the tuple's `Arrays` AST.
2. `explain` finds `sample.items` as the holder, and `faultLine` falls back from the index to the key's line.
3. `refused` keeps reason `invalid`. With no schema title or description, `wanted` asks `rule` for its sentence.
   The setting's required declaration description is not a schema description for `wanted`.
4. `rule` follows the existing pointers to `UnexpectedKey`. Its `Arrays` AST has two fixed positions, so the error
   is `.demo/demo.toml, line 2: sample.items is not a valid value. Expected a value with a length of at most 2.`
   followed by `\n  demo did not start.` Neither the extra item, its index nor an internal path is printed.

## Laws

Put RF12 and RF13 in `kalfa/config/src/SettingGroup.tuple-refusals.test.ts`. These laws only start a setting group,
so [ADR 0098](../decisions/0098-each-package-owns-its-own-parts.md) places them with `SettingGroup`, not the CLI.
Reuse `startOn(group, app, { repo: text })`, `Reach` and `filePlace` from `SettingGroup.edit.test-support.ts`: that
runner uses `SettingGroup.layer` and `MemoryFiles` and returns the start's `Exit`. Both files are in the
`kalfa-config` layer; do not import `Cli.refusals.test-support.ts` from the higher `kalfa-config-cli` layer.
Use `it.effect.prop` and the existing refusal suite's run counts. Run each listed class once per draw, not a cross
product. For every rejected class, assert the `Exit` has one typed `SettingsError` failure and no defect. Assert
reason `invalid`, the typed place equal to `filePlace("repo", repoName, keyLine)`, and the full message exactly:

```text
<repoName>, line <keyLine>: <settingName> is not a valid value. <sentence>
  <app> did not start.
```

Assert the accepted companions start successfully through the same path. Names, padding, counts and excess item
count are generated where they matter. Sentence text and counts come from the case, not the produced issue. No host
law: memory TOML runs through the same parser and formatter. These are runtime behavior laws, not lint or type laws.

| Law                                                              | Kind and inputs           | Holds                                                                                                                                                                                                                                                        | Plant in `internal/check.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF12, a tuple with extra items gives its upper bound             | Test, (x0) to (x5)        | The four overflows say `Expected a value with a length of at most N.` with the failing tuple's declared upper bound, including the inner tuple in (x5); (x3) and (x4) keep their own sentences. The full optional tuple still starts.                        | (x1) leave `UnexpectedKey` at the table sentence (main) or say `input length - 1`; (x0), (x2) hard-code a maximum; (x0) treat zero as no bound; (x2) use `needed` instead of the fixed position count; (x3) apply the list limit to any `UnexpectedKey` reached under an array; (x4) replace first-issue traversal with a length diagnosis on every fixed-tuple composite; (x5) keep `SchemaAST.isArrays(issue.ast)` at the leaf but count positions on the first enclosing `Arrays` AST, whose `elements.length` is `0`. |
| RF13, a tuple too short counts the required items after its rest | Test, (t1) and (t2)       | The too-short values say `Expected a value with a length of at least N.` for required head plus required tail. A full head and tail still start both with and without repeated items.                                                                        | (t1) leave out the tail (main gives `at least 0`), or count the repeatable slot as required; (t2) count only the tail or count only one trailing item, or infer the minimum from the first missing index plus one.                                                                                                                                                                                                                                                                                                        |
| RF1 (n), (i4); RF9 (u); RF10 (k) to (k4)                         | Existing tests, unchanged | Table missing and extra keys still use table words; non-empty arrays, tuples with a repeatable slot and no required trailing items, and fixed tuples with optional items keep the RF10 behavior. A missing key in a list item's table stays a table failure. | RF1/RF9: change the table fallback. RF10 (k), (k2): count the repeated slot. (k3): use an unclamped `rest.length - 1` or count optional positions in the minimum. (k4): treat every array-child fault as length.                                                                                                                                                                                                                                                                                                          |

RF2 already proves each source carries its issue into `wanted`. RF1, RF5, RF6 and RF11 keep their declared text,
privacy and tracing checks. Leave every existing `Cli.refusals` law untouched; remove only the RF12/RF13 additions
from the reviewed diff. Do not duplicate the new laws for other sources.

The review's scratch plant kept the leaf guard but counted the outer array's fixed positions. The original RF12
stayed green even though `[[1, 2, 3]]` against an array of two-item tuples said `at most 0`; the exact reviewed
head said `at most 2`. The renewed build must show RF12 (x5) red under that plant and green again after restoration.

## Generators

Keep schema draws and one-key TOML construction local to the new test. Draw a synthetic app and setting name,
comment padding and the counts below. Each case declares one setting with
`Setting.make(name, schema).pipe(Setting.withDescription("A setting."))`, no schema title, description, filter or
default. Put the declared key after the drawn comments and table header; `keyLine` is padding plus two. Pass the
repo text to `startOn`; the runner supplies the in-memory file and a synthetic `HOME`.
The short arrays use homogeneous numeric items where an item must pass; the rest has a distinct string type.

- **(x0)** Empty fixed tuple, one number. Bound `0`. The only possible issue is an extra item after zero positions.
- **(x1)** Draw `max` from 2 to 4 and `extra` from 2 to 3. Declare `max` fixed `Schema.Finite` positions. Feed
  `max` valid numbers followed by `extra` sample strings, so every declared item passes and the first extra index
  reaches `UnexpectedKey`. Bound `max`, not `max + extra - 1`. Overlong values must not disclose the sample strings.
- **(x2)** `Schema.Tuple([Schema.Finite, Schema.optionalKey(Schema.Finite)])`. Feed `[1, 2, 3]`, bound `2` rather
  than `1`. Start `[1, 2]` as the accepted companion. Both declared positions pass before the extra index fails.
- **(x3)** `Schema.Array(Schema.Struct({ alpha: Schema.Finite }))` with `[{ alpha = 1, beta = 2 }]`. `alpha` passes
  and the first fault is `UnexpectedKey(ast: Objects)` inside the item. Expect `Expected a table with no other keys.`
- **(x4)** `Schema.Tuple([Schema.Finite])` with `["sample", 2]`. The first issue is `InvalidType` at the declared
  position, even though the tuple is also too long. Expect `Expected number.`
- **(x5)** Draw an inner width `n` from 2 to 4. Use `Schema.Array(Schema.Tuple(...))` with `n` fixed
  `Schema.Finite` positions in the inner tuple. Feed an outer list with one inner list of `n + 1` numbers, all
  valid through the declared prefix. The first fault is the inner extra index, with the inner `Arrays` AST at the
  leaf. Assert the exact sentence `Expected a value with a length of at most N.` with `N = n`, not `0` from
  the outer array or `n + 1` from the input.
- **(t1)** `Schema.TupleWithRest(Schema.Tuple([]), [Schema.String, Schema.Finite])` with `[]`. The repeatable slot
  takes zero items, the required final number is missing. Bound `1`.
- **(t2)** Draw `head` from 1 to 3 and `tail` from 2 to 4. Use `head` fixed `Schema.Finite` items, then
  `[Schema.String, ...tailItems]` as the rest argument, with `tail` required `Schema.Finite` items in `tailItems`.
  Feed `head + tail - 2` valid numbers: all head items and any supplied tail items pass, the rest takes zero,
  and the first fault is a missing trailing position. Bound `head + tail`. Accept `head + tail` valid numbers
  and, separately, that same input with two sample strings between the head and tail.

The structural edge and guard classes are fixed on purpose so they reach the named branch on every draw. Use
separate `Reach` sets for RF12 and RF13 and mark a class only after its refusal and any accepted companion pass.

## Files

| File                                                   | Build change                                                                                                                       | Product lines expected                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `kalfa/config/src/internal/check.ts`                   | Keep the reviewed fix: count required items after rest in `needed` and use the failing array AST for the `UnexpectedKey` sentence. | About 8 changed lines versus main; 0 in the recheck |
| `kalfa/config/src/SettingGroup.tuple-refusals.test.ts` | Add RF12 and RF13 with local draws and cases, including (x5), using the memory-backed SettingGroup runner.                         | 0 (about 150 test lines)                            |
| `kalfa/config/src/Cli.refusals.test.ts`                | Restore the file to its pre-ticket state by removing the reviewed RF12/RF13 additions; leave existing laws untouched.              | 0                                                   |

No support file, product settings, docs, or lockfile changes in the build. No new domain word in Configuration's
[glossary](../../kalfa/config/GLOSSARY.md).

## Size

1. One slice, about one agent hour. Write the two laws first. Run the narrow file and see **both** new laws red on
   unchanged main: RF12 gets the table sentence on overflow; RF13 gets a minimum of `0` for (t1) and only `head`
   for (t2). Check the two baseline red branches independently so an earlier failing class cannot hide another.
   Then run the revised laws with the reviewed production fix unchanged. Plant the wrong rules one at a time,
   including the first-enclosing-array count in RF12 (x5), and restore the fix each time. Run
   `nice -n 15 pnpm exec vitest run kalfa/config/src/SettingGroup.tuple-refusals.test.ts kalfa/config/src/Cli.refusals.test.ts`,
   then the `@kalfa/config` package tests and typecheck and the repo's format and whole lint checks in the renewed
   build. The unchanged CLI refusal file passed all 10 baseline tests at plan time.

## Open questions

None. The ticket and existing refusal conventions decide the two messages. This plan does not add a setting,
change what a start accepts, or introduce a new UI choice.

## Findings

No separate issue found in the branches and adjacent refusal cases checked. The probes cover today's decoder and
memory-backed start, not other Effect versions or every tuple shape.
