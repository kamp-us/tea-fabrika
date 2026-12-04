# Plan: refuse hand forms on Effect checks (#3045)

**Blocked on a fact Effect does not expose.** At `e0744e3fd4162f92f8afb9444d93d55ea0a70e09`, the installed Effect 4.1.3 cannot tell `@kalfa/config` whether a filter's current JSON Schema callback came from the same Effect check as its validator. The writer must refuse a hand form even when it returns the same fragment. It must still write Effect's own exact checks, including checks built directly by callers. There is no supported runtime check inside `@kalfa/config` that can do both on this pin. Confidence: 95%. Do not build an approximation of this guard or change which annotation wins.

```text
native exact check on an array, length at most 3     -> write the form
same check with a hand form, even { maxItems: 3 }  -> refuse the schema
native approximate check on text                   -> refuse the schema
```

Ticket: [#3045](https://github.com/kamp-us/tea-fabrika/issues/3045). Scope: `@kalfa/config` in `kalfa/`, not `next/` or the frozen product. No PR is open for this work. [#3044 / PR 3098](https://github.com/kamp-us/tea-fabrika/pull/3098) is already in the base; tuple refusal messages are not part of this work.

## Known way and settled policy

- [Elm's `Json.Decode`](https://github.com/elm/json/blob/1.1.3/src/Json/Decode.elm) makes a decoder the one check. [Erlang/OTP's `json`](https://www.erlang.org/doc/apps/stdlib/json.html) parses JSON and lets the caller supply decoder functions. Neither gives us a way to attest an editor schema derived from arbitrary validation functions.
- Effect's `SchemaRepresentation.toJsonSchemaDocument` documents preliminary validation, not decoder equivalence. Its compiler uses a check's `toJsonSchema` result directly. A tuple result `[fragment, true]` marks the result approximate. A filter without a callback is approximate; a group without one compiles through its members. This is correct for Effect's contract, not sufficient for ours.
- [Fastify](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/) compiles the declared JSON Schema with Ajv for validation instead of trying to compare an arbitrary predicate with an independently authored form. PR [3035](https://github.com/kamp-us/tea-fabrika/pull/3035) already took that route for custom rules: `JsonSchema.rule` uses the form as the check. The writer owns the callback and remembers it; no second form wins. This does not make it the owner of Effect's callbacks.
- [ADR 0089](../decisions/0089-a-settings-value-is-plain-data.md) requires the editor and start to take the same values. The [landed plan](config-schema-claim-PLAN.md), X6/X7, [`kalfa/config/README.md`](../../kalfa/config/README.md#the-schema-and-the-reference), and [`JsonSchema.ts`](../../kalfa/config/src/JsonSchema.ts) set the tighter rule: write the form of an exact Effect check or `JsonSchema.rule`; refuse any other hand form. X6 already refuses a group form that restates its own members. The module's override gotcha is the one deferred gap, not a supported override mode. Keep ordinary metadata and groups without their own form.
- Searched decisions, patterns, runbooks and glossary for `json schema`, `toJsonSchema`, `editor schema`, `setting.*plain data` and `single source`. The other JSON Schema decision, [0087](../decisions/0087-a-record-is-data-on-top-and-free-text-below.md), is about records. The [settings pattern](../patterns/settings.md) and [Effect differences pattern](../patterns/effect-differences-say-why.md) describe `next/`. The [config glossary](../../kalfa/config/GLOSSARY.md) already has `Rule`; no new caller word.

## Proof on the installed pin

The [catalog](../../pnpm-workspace.yaml) and [lockfile](../../pnpm-lock.yaml) select Effect 4.1.3; the installed package's patch hash is `0bca9e617b753d0b6f5e035eda46ff2b33228477424c311c425f5097f4212b0c`. The [patch](../../patches/effect@4.1.3.patch) touches arbitrary generation and TestConsole, not these Schema files. Read the installed package's `AGENTS.md`, source, and runtime exports. Source locations below are relative to that installed `effect` package.

1. `src/Schema.ts`, `isMaxLength`: the predicate closes over the normalized bound. The check's defaults include an ID, payload, and a JSON Schema callback. The constructor spreads caller annotations last. A caller supplying just `toJsonSchema` replaces the callback and leaves the ID, payload and predicate as before. The canonical callback is a fresh closure per call, not a stable function the writer can look up by identity. `isPattern` also accepts constructor annotations; its defaults come from both `Schema.isPattern` and `SchemaAST.isPattern`, so the presence of a particular key is not an origin test.
2. `src/SchemaAST.ts`, `Filter`, `makeFilter` and `annotate`: an ordinary `Filter` holds `run`, final `annotations` and `aborted`. `Filter.annotate` allocates another `Filter` with the same `run` and spreads the new annotations over the old. It does not retain the original callback or parent check. `Filter.abort` also allocates a `Filter` but keeps both functions. `Schema.annotate` on an AST with checks delegates to the last check's `annotate`. Neither the AST tag nor `instanceof Filter` identifies an Effect-owned pair.
3. `src/internal/schema/toRepresentation.ts`, `fromCheck` and `fromAnnotations`: a filter is lowered to `_tag`, `aborted`, `representation` and ordinary `annotations`; its `run` is not lowered. The representation stores the final callback by reference, not a record of who supplied it. The representation ID and payload are annotations, not runtime proof. The public reviver API in `src/SchemaRepresentation.ts` resolves supplied revivers by ID to rebuild checks; it does not authenticate the source of an existing check.
4. [`kalfa/config/src/internal/schema.ts`](../../kalfa/config/src/internal/schema.ts) builds the scoped file schema and hands it to `JsonSchema.make`. In [`JsonSchema.ts`](../../kalfa/config/src/JsonSchema.ts), `loose` reads the canonical JSON codec's representation. `trusted` accepts a rule-owned callback or a filter with an `effect/schema/` ID, then checks that its result is not an approximation. `misread` checks rule encodings separately on the AST. The final `Schema.toJsonSchemaDocument` lowers the JSON codec and compiles checks again. In `src/internal/schema/toJsonSchemaDocument.ts`, `compileCheck` invokes the final callback and does not consult predicate origin. No later compiler step can recover it.

### In-memory witness

The probe used an array of integers, a bound of `3`, and matching, not differing, JSON Schema forms. No file was loaded. All lines below are ordinary public APIs. The check callback is shown only to make the same-form control explicit.

```ts
// Probe sketch, not product code.
const own = Schema.isMaxLength(3);
const fresh = Schema.isMaxLength(3);
const write = () => ({ maxItems: 3 });
const atFactory = Schema.isMaxLength(3, { toJsonSchema: write });
const afterFactory = own.annotate({ toJsonSchema: write });
```

Each check was attached to `Schema.Array(Schema.Int)`. For each, the live representation kept the current callback by identity, exposed the same four filter fields, and reported ID `effect/schema/isMaxLength` and payload `{ maxLength: 3 }`. `JsonSchema.make` wrote `maxItems: 3` in every case.

| Construction | `run` is `own.run` in AST | Projected callback is `own`'s | Current output | Required outcome |
| --- | --- | --- | --- | --- |
| `own` | yes | yes | `maxItems: 3` | write |
| `fresh` | no | no | `maxItems: 3` | write |
| `atFactory` | no | no | `maxItems: 3` | refuse |
| `afterFactory` | yes | no | `maxItems: 3` | refuse |
| `own` with only `expected` annotated | yes | yes | `maxItems: 3` | write |
| `own.abort()` | yes | yes | `maxItems: 3` | write |

The unmodified `own` on `Schema.String` was refused, as expected: the nonzero bound counts UTF-16 units and the default string form is approximate. This separates exactness from who supplied the callback. For one exact value, `[1, 2, 3]` passes the native check and the native `maxItems: 3` form. With the hand callback on that same check, the start still accepts the value, but the writer must refuse to publish the schema. This law holds even where one value, or every value, agrees.

## Tradeoffs and unblock condition

| Direction | What holds | Why it is not a build plan on this pin |
| --- | --- | --- |
| ID or exact ID allowlist, with or without payload checks | Can name known check families | Both hand annotation paths keep the actual built-in ID and payload. An exact allowlist cannot distinguish them. |
| Rebuild and compare fragments | Can check one returned fragment against an expected fragment | The same-form witness passes the comparison. Running a callback or sampling a predicate is not evidence of origin. Using the rebuilt form instead would silently discard an annotation the contract says to refuse. |
| Match functions, AST classes or ordinary metadata | Can recognize a known instance if the writer already holds it | Fresh native calls do not share function identity; metadata and class do not certify an instance. Function text is not an Effect API for provenance and does not attest the captured values or constructor history. |
| Require local registration or refuse every unrecognized callback | Can prove ownership of forms the library makes | Rejects unchanged raw Effect checks; this would change the supported input API. |
| Source-only prevention | Can flag visible source syntax | PR 3035 mentioned it as a follow-up. It is not runtime recognition of imported or composed schemas and is outside this plan's package scope. |

The prerequisite is a supported public fact from Effect: whether the current validation function and JSON Schema callback belong together as Effect's default pair for this check. It must still distinguish an override at factory construction or after `Filter.annotate`, preserve ordinary metadata-only copies and `abort`, and be available on the encoded check the writer will actually compile (or verifiably tied to it). A callback label, an ID, and an exactness flag are not that fact. No new API, patch, pin, source lint, or precedence has been selected by this plan.

`effect` is both a dev dependency and a peer dependency of [`@kalfa/config`](../../kalfa/config/package.json). Workspace-patched behavior is not a promise that a package consumer has that patch. Any future design relying on a new fact needs a peer contract where ordinary consumer-created Effect checks expose it to the writer, not just a workspace-only success. This is not a setting: accepting unchecked forms cannot depend on settings values.

## Laws after the prerequisite is met

These are build acceptance conditions, not tests added by this plan. Use the current in-memory fixtures in `JsonSchema.test.ts` and `JsonSchema.test-support.ts`; no machine or editor integration is required. Keep X5–X12 and the existing refusal message. In particular, X5/X9/X10 hold `rule` validation, messages and types; X6/X8 hold form and encoding refusals, including through `Suspend`; X7 holds native exact checks and grouping; X11 holds the no-pointer rule; X12 holds termination through a recursive `Suspend`.

| Law | Kind | What it holds | Plant that turns it red |
| --- | --- | --- | --- |
| X6, extend hand-form refusals | Generated test, (h) | For each origin path, the public writer throws the existing error naming `JsonSchema.rule`, including the same-form case on an otherwise exact array node. Check both file scopes, on a leaf and inside a group with no form. | Keep the existing ID fallback for either path; that path writes. Accept a callback after matching its returned form; the same-form case writes. Recurse into a group without checking the child's origin; the grouped case writes. |
| X7, preserve native exact forms | Generated test, (i) | Native exact checks still write and the start and Ajv agree. An unmodified native approximate check is still refused. | Refuse native forms by default or require identity with a sample instance; a fresh native check stops writing. Treat origin as exactness; the native approximate control writes. Requiring original Filter object identity rejects a metadata-only copy or an aborted filter. |

## Generators

- **(h) Hand forms with a real native ID.** Draw a small positive bound `n`. In each draw use both public paths, the factory annotation and `Filter.annotate`, with a callback that returns `{ maxItems: n }` on an array of integers. Cross both paths with the leaf and group cases and both scopes. This reaches the origin decision after the Effect check, node type, and callback output would already satisfy the old writer. A same-form case is needed: a difference in form cannot stand in for proving who supplied it.
- **(i) Native controls.** Use the same drawn `n` and the existing X7 cases. Add fresh equal-bound checks, metadata-only copies and aborted filters, with arrays of length `n` and `n + 1`; include the unmodified nonzero text length as the approximate control. Keep a group with no custom callback to reach the existing member walk. Mark each class every draw; values, not class reach, are random.

## Files

| File | Change in this step | Product lines expected |
| --- | --- | ---: |
| `.kalfa/quests/config-effect-check-forms-PLAN.md` | Record the blocked plan, pin evidence and acceptance conditions | 0 |

## Size

1. **Record the blocker.** One plan file, about 100 lines, about 0.3 agent hours. No commit in the plan step. There is no product slice to hand to the builder until the prerequisite has a supported answer within the approved scope.

## What this plan cannot tell us

The witness proves the current writer accepts two same-form hand annotations. Source reading explains why the public seam cannot prove the required origin on this pin. It is not a proof of equivalence between arbitrary predicates and JSON Schema, or of how a real editor interprets a document. It does not assess future Effect versions. No real settings, host reads, CI configuration, or production checks were used.

## Findings

None outside #3045. #3044 is already landed and is not reopened.
