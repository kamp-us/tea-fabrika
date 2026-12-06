---
summary: Which of the 11 oxlint rules in kalfa/quality an existing tool already does with config alone; one official plugin (oxlint-plugin-eslint, ESLint's no-restricted-syntax) matched our rules on 10 of 11 over 3,070 real files, tsc already catches one, and what each swap loses
---

# Which of kalfa/quality's 11 oxlint rules an existing rule already covers

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3445 (child of the map https://github.com/kamp-us/tea-fabrika/issues/3442).
Standing rule from the map: a hand-built lint rule is the last resort.

Sources are official docs and source code, plus my own runs. I mark each claim as **tested** (I ran it and read the
output) or **read** (I read it in the owner's docs or code and did not run it). A claim I could not settle is marked
**guess**.

## The answer

Yes for 10 of the 11 rules, with config alone. For `effect-functions` there is no existing rule, only a long selector
that matched on real code but is a close match, not an exact one.

- **One tool does most of it.** ESLint's `no-restricted-syntax` (a rule that bans any code shape you describe with a
  selector) is not built into oxlint. The oxc team ships it anyway, as the package `oxlint-plugin-eslint`, which loads
  ESLint's own rules as an oxlint JS plugin. I ran it on oxlint 1.90.0, the version this repo has.
- **Tested on real code.** I ran our plugin and a `no-restricted-syntax` config over the same 3,070 `.ts` files under
  `next/`, `packages/`, `apps/`, `programs/` and `kalfa/`. For `no-hand-tag`, `no-promises`, `no-raw-try-catch`,
  `no-throw-in-effect-gen`, `no-cause-squash`, `no-effect-run-outside-edge` and `effect-functions` the two reported
  the same lines. For `no-type-assertions` and `no-effect-promise` they reported the same sites, with a multi-line
  site starting on a different line. `no-context-tag` and `no-data-taggederror` found nothing in this repo, so only
  the fixtures test them.
- **`no-context-tag` needs no lint at all on Effect 4.** `Context.Tag`, `Context.GenericTag` and `Effect.Service` do not
  exist in `effect` 4.1.3, so `tsc` already fails on each fixture line (tested).
- **Built-in rules alone do not get there.** `no-restricted-properties`, `no-restricted-imports`,
  `typescript/no-restricted-types`, `typescript/no-explicit-any` and the `promise/*` rules each cover a slice. They
  cannot ban `async`, `await`, `import()`, a type position such as `typeof Data.TaggedError`, or a double cast.
- **A swap loses three things** (see "What a swap costs"): one shared rule id, so a disable comment cannot name the
  policy; no import-aware matching (a renamed import slips by); and no speed gain, since it is still a JS plugin.

## How I tested

- Fixtures: one file per rule, built from the cases in that rule's `*.test.ts` under `kalfa/quality/src/oxlint/`, each
  line that must fire marked. First I ran our own plugin over them: it hit every marked line and nothing else (a
  check that the fixtures are right).
- Each candidate config ran on the same fixtures with `oxlint -c <config> -f unix`, and I diffed the flagged lines
  against the marked ones.
- Real code: our plugin and each candidate over 3,070 files, comparing reported lines, and per-file counts where a
  report starts on another line.
- Versions: oxlint 1.90.0 and `oxlint-plugin-eslint` 1.90.0 for everything; oxlint 1.96.0 (the latest on npm today)
  with `oxlint-tsgolint` 7.0.2009 for the type-aware rule; `@effect/language-service` 0.87.5 with `typescript` 5.9.3
  and `effect` 4.1.3 for the language-service checks; `tsc` from this repo's own install for the Effect 4 check.
- Only in scratch space, nothing in the repo changed. The fixtures and configs are not kept; the config lines below are
  the ones I ran.

## The table

"Fixture" is lines hit out of lines that must fire. "Repo" is the comparison over the 3,070 real files.

| Our rule | Existing rule that does the job | Fixture | Repo | What it misses next to ours |
|---|---|---|---|---|
| `no-type-assertions` | `no-restricted-syntax` (3 selectors) | 6 of 6, flags 2 more | 85 of 85 sites | Nothing. Flags `as (any)` and a double cast with 2 pairs of parentheses, which ours lets pass on purpose. |
| `no-context-tag` | `tsc` on Effect 4 (no config); fallback `no-restricted-syntax` | 8 of 8 (both) | 0 found | tsc: only where the file is type-checked and Effect is 4.x. Selectors: also flag a write such as `Context.Tag = f`. |
| `no-data-taggederror` | `no-restricted-syntax` (2 selectors) | 5 of 5 | 0 found | Flags a write `Data.TaggedError = f`. Nothing else. |
| `no-effect-promise` | `no-restricted-syntax` (2 selectors) | 5 of 6 | 586 of 586 sites | A parenthesized object `tryPromise(({ try, catch }))`, which ours flags and is harmless. Neither checks the object has a `catch` key. |
| `no-effect-run-outside-edge` | `no-restricted-syntax` (2 selectors) | 10 of 10 | 2,054 of 2,054 | Nothing. |
| `no-hand-tag` | `no-restricted-syntax` (8 selectors); `allow` list becomes `overrides` | 8 of 11 | 4,720 of 4,720 | A computed key through a same-file constant (`[TAG]`). Its `allow` option is per-file glob in `overrides` instead. |
| `no-promises` | `no-restricted-syntax` (12 selectors) | 14 of 15 | 12,181 of 12,181 | A renamed Effect import (`E.promise`) unless you list the name. A bare `tryPromise(...)` call shows up at its import line, not its call. |
| `no-raw-try-catch` | `no-restricted-syntax` (1 selector, `Program:has(...)`) | 2 of 2, 0 in a plain file | 127 of 127 | Nothing. |
| `no-throw-in-effect-gen` | `no-restricted-syntax` (2 selectors) | 5 of 5 | 38 of 38 | Nothing. |
| `no-cause-squash` | `no-restricted-syntax` (6 selectors) | 8 of 10 | 125 of 125 | A renamed import (`import * as K from "effect/Cause"; K.squash`, 2 lines). Flags a local parameter named `Cause`. |
| `effect-functions` | none exact; `no-restricted-syntax` (4 selectors) gets close | 8 of 9 | 21 of 21 | A pipe chained after a pipe, and anything but the written name `Effect`. Language service `effectFnOpportunity` covers only a body that is `Effect.gen`. |

## The config lines I ran

All of the `no-restricted-syntax` lines go in one rule, in one array, because oxlint takes one rule id per config
scope (see below). The plugin is loaded once:

```jsonc
{
  "jsPlugins": [{ "name": "eslint-js", "specifier": "oxlint-plugin-eslint" }],
  "rules": {
    "eslint-js/no-restricted-syntax": ["error", /* the selectors below, each { "selector": "...", "message": "..." } */]
  }
}
```

The package README gives exactly this shape: https://github.com/oxc-project/oxc/blob/main/npm/oxlint-plugin-eslint/README.md.
Selector syntax is ESLint's: https://eslint.org/docs/latest/extend/selectors and the rule page
https://eslint.org/docs/latest/rules/no-restricted-syntax. Oxlint says its JS plugin API follows ESLint's, with
selectors supported (https://oxc.rs/docs/guide/usage/linter/js-plugins.html).

**`no-type-assertions`** (tested, 6 of 6):

```text
TSAsExpression > TSAnyKeyword.typeAnnotation
TSAsExpression[expression.type='TSAsExpression'] > TSAsExpression.expression > :matches(TSUnknownKeyword, TSNeverKeyword).typeAnnotation
TSTypeAssertion
```

Built-in only (tested, 2 of 6: `as any` and `<T>x`, nothing for the double casts):
`"typescript/no-explicit-any": "error"` and `"typescript/consistent-type-assertions": ["error", { "assertionStyle": "as" }]`.
With `"assertionStyle": "never"` it also flags every `x as number` (tested), which ours leaves to review.
Type-aware (tested on oxlint 1.96.0 with `oxlint-tsgolint`, 6 of 6 plus the two extras above):
`"typescript/no-unsafe-type-assertion": "error"`, run with `--type-aware`. It flags any assertion that narrows, not only
the two top and bottom types, so it is stricter than ours.

**`no-context-tag`** (tested): no config on Effect 4. `tsc` reports `TS2339` or `TS2694` or `TS2724` on all 8 fixture lines,
because `Context.Tag`, `Context.GenericTag` and `Effect.Service` are not exports of `effect` 4.1.3 (I also read the
module's exports at run time: `Tag`, `GenericTag` and `Service` absent from `Effect`, and `Context.Service` present).
The language service's `outdatedApi` also reports `Effect.Service` (tested) but not `Context.Tag` (read:
`outdatedApi.ts` checks the Effect module only). If a lint line is wanted anyway:

```text
MemberExpression[computed=false][object.name='Context'][property.name=/^(Tag|GenericTag)$/]
MemberExpression[computed=false][object.name='Effect'][property.name='Service']
TSQualifiedName[left.name='Context'][right.name=/^(Tag|GenericTag)$/]
TSQualifiedName[left.name='Effect'][right.name='Service']
```

Built-in only (tested, 6 of 8): `no-restricted-properties` with `{ "object": "Context", "property": "Tag" }` and the other
two, plus `typescript/no-restricted-types` with `"Context.Tag"`, `"Context.GenericTag"` and `"Effect.Service"`. It
misses `interface I extends Context.Tag<X, Y> {}` and `typeof Context.GenericTag`.

**`no-data-taggederror`** (tested, 5 of 5):

```text
MemberExpression[computed=false][object.name='Data'][property.name='TaggedError']
TSQualifiedName[left.name='Data'][right.name='TaggedError']
```

Built-in only (tested, 3 of 5): `no-restricted-properties` `{ "object": "Data", "property": "TaggedError" }` plus
`typescript/no-restricted-types` `"Data.TaggedError"`. It misses both `typeof Data.TaggedError` lines, the same gap our
test file notes for `no-restricted-properties`.

**`no-effect-promise`** (tested, 5 of 6):

```text
CallExpression[callee.object.name='Effect'][callee.property.name='promise']
CallExpression[callee.object.name='Effect'][callee.property.name='tryPromise']:not([arguments.length=1][arguments.0.type='ObjectExpression'])
```

Built-in only (tested, 1 of 6): `no-restricted-properties` `{ "object": "Effect", "property": "promise" }`. Banning
`tryPromise` that way would also ban the object form we want, so the single-argument test needs the selector.

**`no-effect-run-outside-edge`** (tested, 10 of 10; 2,054 of 2,054 on real code). `RUN` is
`runCallback|runCallbackWith|runFork|runForkWith|runPromise|runPromiseExit|runPromiseExitWith|runPromiseWith|runSync|runSyncExit|runSyncExitWith|runSyncWith|runtimePromise|makeRuntimePromise`:

```text
CallExpression[callee.type='Identifier'][callee.name=/^(RUN)$/]
CallExpression[callee.type='MemberExpression'][callee.computed=false][callee.property.type='Identifier'][callee.property.name=/^(RUN)$/]
```

Built-in only (tested, 9 of 10 and noisy): `no-restricted-properties` with one `{ "property": "<name>" }` per run name
catches every member call. `no-restricted-imports` with `importNames` catches a bare `runFork(e)` at its import line, but
it also flags `import * as Effect from "effect/Effect"`, which gave 332 extra lines on real code, and it misses a bare call imported from anywhere else (12 real lines). Do not use `importNames` for a module that is also
imported whole.

The language service has `runEffectInsideEffect`, but it fires only inside an Effect generator (tested: lines in
`Effect.gen` fired, the same call in a plain function did not), so it is the inside half of our rule, not the outside.

**`no-hand-tag`** (tested, 8 of 11; the 3 missed need same-file constant lookup; 4,720 of 4,720 on real code):

```text
ObjectExpression > Property[computed=false][key.name='_tag']
ObjectExpression > Property[computed=false][key.value='_tag']
ObjectExpression > Property[computed=true][key.value='_tag']
ObjectExpression > Property[computed=true][key.type='TemplateLiteral'][key.quasis.0.value.cooked='_tag']
PropertyDefinition[computed=false][key.name='_tag']
PropertyDefinition[computed=true][key.value='_tag']
TSPropertySignature[computed=false][key.name='_tag']
TSPropertySignature[computed=true][key.value='_tag']
```

The `ObjectExpression >` prefix keeps `const { _tag } = x` and reads passing. The `allow` list becomes oxlint's
`overrides` (tested: `{ "files": ["<path>"], "rules": { "eslint-js/no-restricted-syntax": "off" } }` silenced the file).
That turns off every selector for the file, not just this one. The language service's `schemaStructWithTag` flags only
`Schema.Struct({ _tag: ... })` (tested), a small slice.

**`no-promises`** (tested, 14 of 15; 12,181 of 12,181 on real code). The last line, a bare `tryPromise(...)` call, is
reported at its `import { tryPromise } from "effect/Effect"` line by the import selector instead:

```text
:function[async=true]
AwaitExpression
ForOfStatement[await=true]
ImportExpression
NewExpression[callee.name='Promise']
CallExpression[callee.object.name='Promise']
CallExpression[callee.type='MemberExpression'][callee.property.name='then']
CallExpression[callee.type='MemberExpression'][callee.property.name='catch']:not([callee.object.name=/^(Effect|Stream)$/])
CallExpression[callee.type='MemberExpression'][callee.object.name='Effect'][callee.property.name=/^(promise|tryPromise)$/]
CallExpression[callee.type='MemberExpression'][callee.object.name='Schema'][callee.property.name=/Promise$/]
CallExpression[callee.type='MemberExpression'][callee.object.name='Stream'][callee.property.name=/AsyncIterable/]
ImportDeclaration[source.value='effect/Effect'][importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name=/^(promise|tryPromise)$/]
```

A renamed module (`import { Effect as E }`) is not seen: ours resolves the file's imports, a selector only sees names as
written. I put `Eff` and `Str` in the regexes only to match the fixture, which is not a real fix.

Built-in only (tested, 9 of 15, plus 3 false hits on `Eff.catch` and `Str.catch`): `promise/avoid-new`,
`promise/prefer-await-to-then`, `no-restricted-properties` with `{ "object": "Promise" }`. No built-in bans `async`,
`await`, `for await` or `import()`. The language service has `asyncFunction` (flags `async`, 4 of 4 fixture lines) and
`newPromise` (flags `new Promise`), both off by default (tested; read in the README's diagnostics table). Neither
covers `await`, `.then` or the Effect Promise calls.

**`no-raw-try-catch`** (tested, 2 of 2 and 0 in a file with no Effect import; 127 of 127 on real code):

```text
Program:has(ImportDeclaration[source.value=/^effect(\/|$)/]) TryStatement[handler][finalizer=null]
```

No built-in rule bans `try/catch`. The language service's `tryCatchInEffectGen` fires only inside `Effect.gen` or
`Effect.fn` (tested), a subset.

**`no-throw-in-effect-gen`** (tested, 5 of 5; 38 of 38 on real code):

```text
CallExpression[callee.type='MemberExpression'][callee.object.name='Effect'][callee.property.name=/^(gen|fn)$/] ThrowStatement
CallExpression[callee.type='CallExpression'][callee.callee.object.name='Effect'][callee.callee.property.name='fn'] ThrowStatement
```

The language service has nothing for it (tested: a `throw` in `Effect.gen` gave no diagnostic).

**`no-cause-squash`** (tested, 8 of 10; 125 of 125 on real code):

```text
MemberExpression[property.name='squash'][object.name='Cause']
MemberExpression[property.value='squash'][object.name='Cause']
MemberExpression[property.name='squash'][object.type='MemberExpression'][object.property.name='Cause']
ChainExpression > MemberExpression[property.name='squash'][object.name='Cause']
VariableDeclarator[init.name='Cause'] > ObjectPattern > Property[key.name='squash']
ImportDeclaration[source.value='effect/Cause'][importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name='squash']
```

Do not use `no-restricted-imports` with `importNames: ["squash"]` here: it also flags `import * as Cause from "effect/Cause"`
(51 extra lines on real code, tested), the usual spelling. Built-in `no-restricted-properties`
`{ "object": "Cause", "property": "squash" }` works for the plain call (tested), and misses the renamed import and the
destructured form.

**`effect-functions`** (tested, 8 of 9; 21 of 21 on real code). `NAMED` is
`:matches(VariableDeclarator[id.type='Identifier'] > :function, Property > :function, PropertyDefinition > :function, MethodDefinition > FunctionExpression, FunctionDeclaration, ArrowFunctionExpression > ArrowFunctionExpression.body)`
and `SPAN` is `[callee.object.name='Effect'][callee.property.name='withSpan']` (`{SPAN}` means that text goes there):

```text
NAMED > CallExpression.body{SPAN}
NAMED > CallExpression.body[callee.property.name='pipe'] > CallExpression.arguments{SPAN}
NAMED > BlockStatement.body[body.length=1] > ReturnStatement > CallExpression.argument{SPAN}
NAMED > BlockStatement.body[body.length=1] > ReturnStatement > CallExpression.argument[callee.property.name='pipe'] > CallExpression.arguments{SPAN}
```

Without the `NAMED` part the selectors also flagged
`[1].map(() => x.pipe(Effect.withSpan("i")))`, an unnamed callback (tested). The one miss is
`x.pipe(Effect.withSpan("s")).pipe(Effect.asVoid)`. This is the one rule I would call a close match, not an exact one:
the selector is long and reads like code that wants a test. The language service's `effectFnOpportunity` is not a
substitute: it flagged `Effect.gen(...).pipe(Effect.withSpan("g2"))` only, and stayed silent on the pipe-only bodies
that ours flags (tested).

## What a swap costs

- **One rule id for all selectors (tested).** Every selector reports as `eslint-js/no-restricted-syntax`. A disable
  comment `// oxlint-disable-next-line eslint-js/no-restricted-syntax -- edge: <why>` silenced every selector on the
  next line, including an unrelated one. Our rules each have their own id, so `edge: <why>` names the one policy. I
  tried loading the plugin twice under two names to get two ids; oxlint 1.90.0 and 1.96.0 both refused
  (`Plugin '<name>' not found`).
- **The message is per selector, but it cannot name the disable comment.** Ours prints the rule's own id in the
  message through `context.id`. A selector's message is a fixed string.
- **No import resolution.** Ours reads the file's imports, so a renamed import is seen and a local of the same name is
  not. A selector sees only the name as written (see `no-promises`, `no-cause-squash`, `effect-functions`).
- **No speed gain over ours (tested).** On 3,070 files, three runs each: no rules 0.13 s, our plugin 2.8 s, all
  selectors in one `no-restricted-syntax` 3.2 s, and a config of only built-in rules (the partial set above) 0.17 s.
  Both plugin runs pay the JS plugin cost. Only dropping the JS plugin entirely is fast, and the built-ins alone do
  not hold the line.
- **JS plugins are alpha.** Oxlint's page says "JS plugins are currently in alpha, and remain under active development"
  (https://oxc.rs/docs/guide/usage/linter/js-plugins.html). Ours is already a JS plugin, so this is no new risk class.
- **Type-aware rules are a second dependency.** `typescript/no-unsafe-type-assertion` needs `oxlint-tsgolint`. Oxlint's
  page says "Rule coverage is incomplete (but very close)" (https://oxc.rs/docs/guide/usage/linter/type-aware.html).
  JS plugins cannot use type information: the JS plugins page lists "Lint rules that rely on TypeScript
  type-awareness" as unsupported.
- **Native `no-restricted-syntax` is not coming soon (read).** Oxlint's rule list has no `no-restricted-syntax`
  (https://oxc.rs/docs/guide/usage/linter/rules.html), and the tracking list for ESLint core rules shows it unchecked
  (https://github.com/oxc-project/oxc/issues/479). I found no issue promising a date.

## Other tools I checked and ruled out

- **`@effect/eslint-plugin` 0.3.2** (https://github.com/Effect-TS/eslint-plugin, `src/rules/`): two rules, `dprint` (a
  formatter) and `no-import-from-barrel-package`. Neither is one of ours. Read, not run.
- **`@effect/language-service` 0.87.5** (https://github.com/Effect-TS/language-service): type-aware diagnostics that run
  through `tsc` (patched) or the `effect-language-service diagnostics` command, not through oxlint. The ones I ran are
  named in the sections above: `asyncFunction`, `newPromise`, `tryCatchInEffectGen`, `runEffectInsideEffect`,
  `schemaStructWithTag`, `effectFnOpportunity`, `outdatedApi`. Each covers a subset of one of our rules. Its README
  lists which are on by default; the ones that matter here are off (`➖`) or a suggestion (`💡`), so they need
  `diagnosticSeverity` set in `tsconfig.json` (I set them to `warning`). Disabling one line uses its own comment
  (`// @effect-diagnostics`), a second comment style next to oxlint's.
- **`promise/*`, `typescript/*` and core rules built into oxlint** are in the sections above.

## What this cannot tell us

- **The fixtures are mine.** They come from our own tests, so they cannot find a case our tests never thought of. The
  3,070-file comparison is the check against that, and it can only find differences in code that exists today.
- **`no-context-tag`, `no-data-taggederror`: no real hits.** The repo has none of these forms, so only the fixtures
  tested them.
- **`no-hand-tag` and the `allow` option.** I tested that `overrides` can turn the rule off for one file. I did not
  rebuild the actual `allow` list from the repo's config, and I did not test the JSX form `<Context.Tag />` (our test
  covers it; the selectors above do not).
- **Not run:** `typescript/no-unsafe-type-assertion` on oxlint 1.90.0 (I ran it only on 1.96.0), and the language
  service's patched `tsc` mode (I used its `diagnostics` command, which reads the same diagnostics).
- **Selectors split for reading.** In the runs, the first two `no-cause-squash` lines were one `:matches(...)` selector,
  and the `effect-functions` lines had `NAMED` and `SPAN` written out in full. Same meaning, not a copy of the run.
- **Edge comments.** I tested one disable comment on a `no-restricted-syntax` line. Our 11 rules' existing `edge:`
  comments across the repo were not scanned, so I do not know how many would now silence more than they say.
- **A "better than before" call is not made here.** This file says what matches. Whether to swap, and which rules to keep
  for their own ids and messages, is for the map's later tickets.
- **Whether a published plugin is worth it.** The map asks that a surviving custom rule be good enough to publish. I did
  not look at whether any of our 11 would be.
