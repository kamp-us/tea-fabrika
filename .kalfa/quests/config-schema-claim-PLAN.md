# Plan: a hand-written JSON Schema form can no longer lie (ticket 2989)

The kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2989. One pull request, `Closes #2989`, two slices, in `kalfa/config`,
with one-line moves in `kalfa/ci/src/Settings.ts` and `kalfa/secrets/src/Name.ts`. Nothing in `kalfa/ci/src/github/`.
Ticket 2988 (the empty-list message) is out.

```ts
// The whole idea. A rule Effect has no check for is written once, as JSON Schema. Ajv runs that same form as the
// start's check, and the writer writes it as the editor's. They are one value, so they cannot disagree.
const atLeastOneCounts = JsonSchema.rule<Readonly<Record<string, Entry>>>(
  "object",
  { not: { additionalProperties: { properties: { counts: { const: false } } } } },
  { expected: "at least one job that counts" },
);

// Any other hand-written form is a claim nobody checked, and the writer now refuses it (today it writes it):
Schema.makeFilter(uniqueByName, { toJsonSchema: () => ({ uniqueItems: true }) }); // jsonSchema throws
```

## Doubts, read first

- **An override of one of Effect's own checks still slips past the writer, 70% that a follow-up ticket is right.**
  `Schema.isMaxLength(9, { toJsonSchema: () => ({ maxLength: 9 }) })` keeps Effect's id
  (`effect/schema/isMaxLength`, probed), so the writer cannot tell it from Effect's own form. After this pull request
  no product file does this (the one case, `kalfa/secrets/src/Name.ts`, moves to `Schema.isMaxCodePoints`). The guard
  is a lint rule shaped like `no-hand-tag`: refuse an object key `toJsonSchema` outside
  `kalfa/config/src/JsonSchema.ts`. Oxlint has no built-in rule for an object key (`no-restricted-properties` reads a
  member access only), so it is a custom rule in `kalfa/quality`, with its O-law, its README row and `index.ts`. That
  is a different package and about 1 agent hour, so the lean is a follow-up ticket the lead files. The other way:
  slice 3 here.
- **`ajv` becomes a runtime dependency of `@kalfa/config`, 80%.** `catalog:` (8.20.0, already in the catalog, a dev
  dependency of `@kalfa/ci` and a dependency of libfabrika). It is the standard JSON Schema validator. Effect's own
  JSON Schema reader cannot stand in: it refuses `not` and `contains` (2804's plan, probed there), and ci's rule needs
  `not`.
- **A group of checks with no form of its own is now written by its members, 85%.** Today the writer refuses any
  `makeFilterGroup` without a group-level `toJsonSchema`, so Effect's own `isInt32` and `isUint32` throw (probed). That
  group-level form is exactly a hand claim, so it must be refused now, and a group must be judged some other way.
  Effect writes such a group as `allOf` of its members (`compileCheck`, read below), which is exact when each member
  is. The one test generator that relies on a group form (`"grouped"`, X1) drops it.

## Searched first

- The ticket (no comments) and its source plan `.kalfa/quests/settings-json-schema-2804-PLAN.md`, which found the
  bug while probing ci's jobs.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `kalfa/config/README.md`
  and `kalfa/config/GLOSSARY.md` for "json schema", "toJsonSchema|ajv", "editor's|editor schema",
  "single source|one tree". Hits: decision 1981 ("the editor's JSON Schema takes exactly what the start takes", the
  rule this ticket guards), 1914 (records' JSON Schema, not this), `.kalfa/patterns/settings.md` (`next/` only),
  config's README (sections "The schema and the reference" and on duration text). No glossary word covers this.
- Code read on main (`b20313e`, the branch base): `kalfa/config/src/JsonSchema.ts`, `src/internal/schema.ts`,
  `src/internal/check.ts` (`rule`, line 196), `src/SettingGroup.text.test.ts` (W1, X1, X1b, X2, X3),
  `src/SettingGroup.text.test-support.ts` (`"grouped"` at line 334, `LOOSE` at 942), `kalfa/ci/src/Settings.ts` and
  its A11 to A13, `kalfa/secrets/src/Name.ts` and V2, `kalfa/github/src/Settings.test.ts` A4,
  `kalfa/quality/src/oxlint/no-hand-tag.ts`, `.oxlintrc.json`.
- Every hand form in the repo, `rg "toJsonSchema\s*:"` outside `node_modules`: `kalfa/ci/src/Settings.ts:40`,
  `kalfa/secrets/src/Name.ts:23` and the `"grouped"` test generator. Nothing in `next/`, `packages/` or `fabrikalfa/`.
- Effect 4.1.3 with the repo's patch (`pnpm-lock.yaml`), read in the installed package: `Schema.ts` (`makeFilter`,
  `isUnique`, `isMaxLength`, `isMaxCodePoints`, `isPattern`, `isInt32`), `SchemaAST.ts` (`isPattern`),
  `internal/schema/toRepresentation.ts` (`fromCheck`, `fromAnnotations`) and `internal/schema/toJsonSchemaDocument.ts`
  (`compileCheck`, lines 339 to 381). Ajv 8.20.0, run.
- Law numbers on main: config's X series ends at X4 (`SettingGroup.types.test.ts`), so the new laws are X5 to X10.
  ci ends at A13 and secrets at V3; neither gets a new law.
- Open pull requests: none touches `kalfa/config`, `kalfa/ci/src/Settings.ts` or `kalfa/secrets/src/Name.ts`
  (checked 3022, 3004, 2797, the ones near these packages).

## The ticket still applies (hand probe)

Run from a scratch script against this tree, the installed Effect and ajv 8.20.0:

```
the ticket's lie (unique by name, annotated { uniqueItems: true })   JsonSchema.make WRITES it
toRepresentation keeps a filter's toJsonSchema function by identity  yes
check ids: isMaxCodePoints, isMaxLength with a hand override         effect/schema/isMaxCodePoints, effect/schema/isMaxLength
makeFilterGroup([isMinLength(1), isMaxLength(3)]), no own form       Effect writes allOf[{minItems:1},{maxItems:3}]; our writer THROWS
Schema.Number.check(Schema.isInt32())                                our writer THROWS
ajv 2020, strict, compile { type: "object", not: ... } (ci's form)   throws under strictTypes; fine with strictTypes off
ajv maxLength 2 on two emoji (JavaScript length 4)                   takes it: ajv counts code points
```

Every Effect check that has a form carries a `representation.id` starting `effect/schema/` (read: a script listed each
`export function is…` in `Schema.ts`; the only one with a form and no id in its own body is `isPattern`, whose
`SchemaAST.isPattern` sets `effect/schema/isPattern`).

## How others do it

- **Fastify (from memory of its docs).** A route's JSON Schema is compiled by ajv, and that compiled validator is what
  checks each request. The schema it publishes and the check it runs are one value, so they cannot drift. TypeBox is
  the same idea: the schema is a JSON Schema object, and its checker runs it.
- **Effect 4.1.3 (read).** A filter's `toJsonSchema` annotation is trusted as written: `compileCheck` calls it and
  uses the answer, and only an array answer `[fragment, true]` marks it approximate. Effect's own checks set an id and
  a form side by side. A group with no form of its own is written as `allOf` of its members' forms.
- **Pydantic (from memory).** A hand `__get_pydantic_json_schema__` is trusted too; agreement is left to the user's
  tests. Same gap as Effect's.
- **Elm and Erlang/OTP** publish no schema, so they have no answer to copy. The nearest idea is Elm's: one decoder is
  the only definition of what is valid.

## The options

| Option                                                                                                  | What holds                                                                | What is lost or open                                                                         | How it fails                                          |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A gotcha note in `JsonSchema.ts` (ticket's first)                                                       | nothing new                                                               | the lie is still written                                                                     | silently, at the next hand form                       |
| A shared law each package runs with ajv (ticket's second, as 2804's A11)                                | agreement where a package writes the law and its generators reach the lie | a package that forgets; a generator that misses the case (A11's needed a planned class)      | silently, where no law exists                         |
| **The form is the check (`JsonSchema.rule`), and the writer refuses any other hand form** (chosen, 80%) | a rule's check and form are one value; a bare claim cannot be written     | an override of an Effect check's form (doubt 1); a rule reads as JSON Schema, not TypeScript | loudly: `jsonSchema` throws, naming `JsonSchema.rule` |

The chosen way is Fastify's, and it closes the class of bug instead of testing for it one package at a time. It needs
no new law in ci or secrets: their A11 and V2 keep proving the result end to end.

## The shape

`kalfa/config/src/JsonSchema.ts` (a sketch):

```ts
import { Ajv2020 } from "ajv/dist/2020.js";

/** The JSON Schema type of the node a rule sits on, as the writer reads a node's checks (`written` above). */
export type Type = "string" | "number" | "array" | "object";

/** A rule's annotations: it names what it wants, and its form is its own, so no other form can be given. */
export type RuleAnnotations = Omit<Schema.Annotations.Filter, "toJsonSchema" | "representation"> & {
  readonly expected: string;
};

// One validator for every rule. strictTypes is off: a form is a fragment of a node whose type the writer already
// holds, such as ci's `properties` under `not`, which ajv's strictTypes refuses (probed). Every other strict check stays on.
const ajv = new Ajv2020({ strict: true, strictTypes: false });

/** The writers rules made. The writer trusts a hand form only when it is one of these. */
const made = new WeakSet<object>();

/**
 * A check written as JSON Schema: the start runs `form` with ajv, and the editor's JSON Schema holds `form`, so they
 * take exactly the same values.
 *
 * **Details**
 *
 * Use it for a rule none of Effect's checks says, such as "at least one job counts". `type` is the node it sits on.
 * The form is compiled when the rule is made, so a form ajv refuses throws at import.
 *
 * **Gotchas**
 *
 * On a node of another type the writer refuses it, since the form would be read against another type.
 */
export const rule = <T>(
  type: Type,
  form: JsonSchema.JsonSchema,
  annotations: RuleAnnotations,
): SchemaAST.Filter<T> => {
  const validate = ajv.compile({ type, ...form });
  const write = (at: { readonly type?: string | undefined }) =>
    at.type === type ? form : [form, true];

  made.add(write);

  return Schema.makeFilter((input: T) => validate(input), { ...annotations, toJsonSchema: write });
};
```

The writer's change, inside `loose` (a sketch):

```ts
// A check's form is trusted only when Effect wrote it beside its own check, or a rule made it. Any other form is a
// claim nobody checked. A group of checks is written by its members; a form of its own would be a claim too.
const trusted = (check: Check, type: string | undefined): boolean => {
  const write = Predicate.isObject(check.annotations) ? check.annotations.toJsonSchema : undefined;

  if (check._tag === "FilterGroup") {
    return write === undefined;
  }

  const own = made.has(write) || String(check.representation?.id).startsWith("effect/schema/");

  return Predicate.isFunction(write) && own && !Array.isArray(write({ type, schemas: [] }));
};
```

`make`'s error keeps its first sentence (X2 matches on it) and gains one: `A setting's schema cannot be written as JSON
Schema without loosening it. Write a rule Effect has no check for with JsonSchema.rule.`

The two moves:

```ts
// kalfa/ci/src/Settings.ts: the filter becomes a rule; the form is unchanged, so the written schema is unchanged.
const atLeastOneCounts = JsonSchema.rule<Readonly<Record<string, typeof JobEntry.Type>>>(
  "object",
  { not: { additionalProperties: { properties: { counts: { const: false } } } } },
  { expected: "at least one job that counts" },
);

// kalfa/secrets/src/Name.ts: Effect's own code-point check writes { maxLength: 256 } exactly. The pattern takes ASCII
// only, so it still counts what the old check counted.
Schema.isMaxCodePoints(256),
```

ci imports `* as JsonSchema from "@kalfa/config/JsonSchema"`, a new entry for it on a package it already imports.

Small calls, mine:

- The rule takes its type as an argument rather than reading it from the node: a filter does not know its node when
  it is made, and ajv needs a type to read the form the way the writer will. Only the four types `written` names, so
  `"integer"` does not compile (an Int is a number node with a check).
- The form is compiled when the rule is made, not on first use: a bad form fails at import, which every test of the
  package catches, as Fastify compiles at route registration.
- The trust test reads Effect's id prefix rather than a list of Effect's checks: every Effect check with a form has
  one (read above), and a list would go stale at the next Effect bump.

## One value traced: `ci.jobs` with no job that counts

The repo file holds `[ci.jobs]` with `lint = { counts = false }`.

1. ci's `Settings.ts` loads: `rule` compiles `{ type: "object", not: … }` with ajv and adds its writer to `made`.
2. The start decodes the table. The record's check is the rule's filter: ajv answers false for
   `{ lint: { counts: false } }`.
3. Effect raises a `Filter` issue whose annotations hold `expected`. `check.ts`'s `rule` turns it into "Expected at
   least one job that counts.", so the start stops `invalid`, naming `ci.jobs` (A13 holds).
4. The editor's side: `SettingGroup.jsonSchema` walks the group. At `ci.jobs` the check's writer is in `made`, and
   asked with type `"object"` it answers the form, so `loose` passes and Effect writes the `not` at that node.
5. Ajv reading the written file refuses the same table. A11 compares the two and stays green.

The lie, traced: a bare `makeFilter` with `{ uniqueItems: true }`. Its writer is not in `made` and it has no Effect id,
so `loose` answers true and `jsonSchema` throws, for both files.

## Laws

All in `kalfa/config`, a new `src/JsonSchema.test.ts` (with `src/JsonSchema.test-support.ts` for the generators) and a
new `src/JsonSchema.types.test.ts`. Each runs in memory on every pull request, with `it.effect.prop` and the package's
`runsFor`.

| Law | Kind                     | What it holds                                                                                                                                                                                                  | Plant that turns it red                                                                                                                                                                                                                                    |
| --- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| X5  | test, generated (a), (b) | For each rule of (a) in a group, `jsonSchema` is written for both files, and ajv compiled from the written file takes `{ <setting>: v }` exactly when the start's strict check takes it, for each value of (b) | Make `rule`'s check a hand predicate for the string class, `(s) => s.length <= n`: (b)'s astral strings split the two, red. Write `{}` in place of `form`: the editor takes (b)'s refused values, red                                                      |
| X6  | test, generated (c)      | Each hand claim of (c), at each place of (d), makes `jsonSchema` throw for both files, with the message's first sentence and `JsonSchema.rule` named                                                           | Trust any writer that answers an object, as today: the ticket's lie is written, red. Trust a group's own form: (c)'s hand group form is written, red                                                                                                       |
| X7  | test, generated (e), (b) | Each of Effect's own exact checks of (e), alone and inside a group with no form of its own, is written, and ajv over the written file agrees with the start for (b)'s values                                   | Refuse any form not in `made`: Effect's checks throw, red. Keep refusing a group with no form: `isInt32` throws, red. Write a group's members without recursing into them for `loose`: a group holding a bare filter is written, red (that case is in (c)) |
| X8  | test, generated (f)      | A rule on a node of another type than its own makes `jsonSchema` throw                                                                                                                                         | Let the rule's writer answer `form` for any type: written, red                                                                                                                                                                                             |
| X9  | test, generated (a)      | A value a rule refuses stops a start `invalid`, naming the setting and the rule's `expected`, never "Its schema names no rule."                                                                                | Drop `annotations` from the filter `rule` makes: "names no rule", red                                                                                                                                                                                      |
| X10 | type                     | `JsonSchema.rule`'s annotations take no `toJsonSchema` and no `representation`, need `expected`, and its type is one of the four (`"integer"` does not compile)                                                | Type the annotations as `Schema.Annotations.Filter`: each `@ts-expect-error` goes unused, red                                                                                                                                                              |

Two existing laws change only in their generators or plant notes:

- X1's `"grouped"` kind drops its hand `toJsonSchema`: the group is written by its members now, and X1 must stay
  green unchanged otherwise. Slice 2 makes that edit, since slice 2 is what refuses the hand form.
- ci's A11 and secrets' V2 header comments name their plants by today's code (`toJsonSchema` on the filter, Name's
  hand form). The build rewrites those plant lines for the new code (the rule's form; `isMaxCodePoints`), and runs
  each once. No law text changes.

A host-only law: none. Everything runs in memory.

## Generators

- **(a) rules, one class per type**: `"object"`: ci's "at least one counts" form over a record of structs;
  `"array"`: `{ contains: { const: <drawn word> } }`; `"string"`: `{ maxLength: n }` with n drawn from 1 to 6;
  `"number"`: `{ multipleOf: 0.5 }`. Each wrapped as a setting with a drawn name, description and file scope.
- **(b) values on both sides of each rule's line**: for (a)'s object class, tables of 0 to 4 jobs with drawn counts
  (none counts, one counts, all count); for the array class, arrays with and without the word, empty included; for the
  string class, strings of n and n + 1 code points built from astral characters (JavaScript length 2n), and from
  ASCII; for the number class, drawn halves and non-halves, negatives and zero. Plus a value of the wrong JSON type
  for each. This class reaches the rule check after every earlier check (the node's type and the struct's keys) passes.
- **(c) hand claims**: the ticket's lie (an array of `{ name, counts }`, unique by name, `{ uniqueItems: true }`); a
  bare `makeFilter` with a hand object form on a string, a number, an array and a record; a `makeFilterGroup` of
  Effect's checks with a group-level `toJsonSchema`; a group with no form holding one bare filter.
- **(d) places**: the setting's top node; inside a struct field; an array's items; a record's values; a live setting;
  beside a setting that has a form.
- **(e) Effect's exact checks**: `isMinLength(1)` on text, `isMaxCodePoints`, `isBetweenCodePoints`, `isPattern` with
  the `u` flag, `isUnique`, `isMinLength` and `isMaxLength` on arrays, `isMinProperties`, `isGreaterThan`,
  `isMultipleOf`, `isInt32`, and `makeFilterGroup([isMinLength(1), isMaxLength(3)])` with no form of its own.
- **(f) misplaced rules**: a `"string"` rule on a number, an array and a record node; an `"object"` rule on a string.

## Files

| File                                                                        | Change                                                                                                                                                             | Product lines expected   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `kalfa/config/src/JsonSchema.ts`                                            | `Type`, `RuleAnnotations`, `rule`, `made`; `loose`'s trust test and group rule; the error's second sentence; module doc and gotcha (the override in doubt 1)       | 45                       |
| `kalfa/config/package.json`, `pnpm-lock.yaml`                               | `ajv: catalog:` in `dependencies`                                                                                                                                  | 1                        |
| `kalfa/config/README.md`                                                    | "The schema and the reference": a check's own form is refused, use `JsonSchema.rule` or one of Effect's checks; a text's length is exact through `isMaxCodePoints` | 6                        |
| `kalfa/config/GLOSSARY.md`                                                  | the word below                                                                                                                                                     | 4                        |
| `kalfa/ci/src/Settings.ts`                                                  | `atLeastOneCounts` becomes a rule; one import                                                                                                                      | 4                        |
| `kalfa/secrets/src/Name.ts`                                                 | `Schema.isMaxCodePoints(256)`; its comment                                                                                                                         | 2                        |
| `kalfa/config/src/JsonSchema.test.ts`, `.test-support.ts`, `.types.test.ts` | X5 to X10                                                                                                                                                          | 0 (about 350 test lines) |
| `kalfa/config/src/SettingGroup.text.test-support.ts`                        | `"grouped"` drops its hand form                                                                                                                                    | 0                        |
| `kalfa/ci/src/Settings.test.ts`, `kalfa/secrets/src/Settings.test.ts`       | plant comments only                                                                                                                                                | 0                        |

## Size

1. **`JsonSchema.rule` and the two moves.** `rule`, the ajv dependency, ci's and secrets' moves, X5, X9, X10, the
   ci and secrets plant comments. The writer is unchanged, so everything stays green. About 1.5 agent hours.
2. **The writer refuses a claim.** `loose`'s trust test and group rule, the error's second sentence, X1's
   `"grouped"`, X6, X7, X8, README, GLOSSARY and the module doc. About 1.5 agent hours.

Checks at the end: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected` (config,
ci, secrets and every package that joins their groups), then `pnpm check`.

## Glossary

For `kalfa/config/GLOSSARY.md`:

**Rule**:
A check written as JSON Schema, which the start runs and the editor's schema holds, so both take the same values.
Only a check Effect does not have is written this way.
_Avoid_: claim, JSON Schema annotation, hint, override

## What this plan cannot tell us

- The real editor is not ajv. A person's editor (Taplo in the TOML extension, for one) runs its own JSON Schema
  validator. Every law here uses ajv as the editor, as A11 does. A form whose meaning differs between validators (a
  `pattern` regex dialect, `not`) could still split them there.
- Ajv compiles a form to code with `new Function`. Config runs in Node today; a page with a strict content security
  policy could not make a rule.
- Doubt 1's override stays open until its lint rule lands.
- A JSON Schema override on a node that is not a check (not a filter) is not read here; the writer already refuses a
  declaration, and no other node takes a form in Effect 4.1.3 as far as the reading went.

## Findings

None outside the ticket. (The writer refusing Effect's `isInt32` and `isUint32` is fixed inside it, doubt 3.)

## Open questions

None for the owner. The three doubts are lead calls.
