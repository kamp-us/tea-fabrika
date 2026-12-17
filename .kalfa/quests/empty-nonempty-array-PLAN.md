# Plan: an empty list for a non-empty array setting says it needs items

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2988. Today's tooling, `@kalfa/config`. One product file, one
test file.

## The bug, as built

`ci.classes = []` stops the start with `ci.classes is not a valid value. Expected a table with every key it needs.`
Probed on Effect 4.1.3 (the lockfile's version): `Schema.NonEmptyArray(x)` is
`new SchemaAST.Arrays(false, [x], [x])`, one required element then a rest. An empty list fails at
`stepArray` in `effect/src/SchemaAST.ts` with
`Composite(ast: Arrays, [Pointer([0], MissingKey)])`. Effect's own formatter says `Missing key at [0]`.

`rule` in `kalfa/config/src/internal/check.ts` walks `Composite` to its first issue, then `Pointer` to its inner issue,
and answers every `MissingKey` with the table sentence. It never looks at the parent: a missing index of a list and a
missing key of a table read the same.

The issue tree for `ci.classes = []`, as probed:

```
Composite ast=Objects
 Pointer ["ci"]
  Composite ast=Objects
   Pointer ["classes"]
    Composite ast=Arrays   (1 required element, 1 rest)
     Pointer [0]
      MissingKey
```

The same tree comes from `Schema.Tuple([a, b])` given one item (`MissingKey` at `[1]`) and from a tuple with a rest.

## How others do it

- Effect itself has no sentence for this: `MissingKey` at `[0]`. Its `Schema.isMinLength(n)` filter declares
  `expected: "a value with a length of at least ${n}"` (`effect/src/Schema.ts`, `isMinLength`), and config already
  says that as `Expected a value with a length of at least 1.` for `Schema.Array(x).check(Schema.isMinLength(1))`.
- Zod says `Too small: expected array to have >=1 items`; JSON Schema calls the rule `minItems`.
- Elm's `Json.Decode` has no non-empty list; Erlang has no schema layer. Nothing to borrow there.

So the known way here is Effect's own words for the same rule. The plan reuses them.

## The shape

The fix is in `rule`'s `Composite` arm: when the composite is an array and its first issue is a missing index, say
how many items the array needs, in `isMinLength`'s words. Sketch:

```ts
/** How many items an array schema needs at least: its elements that are not optional. */
const needed = (ast: SchemaAST.Arrays) => ast.elements.filter((element) => !SchemaAST.isOptional(element)).length;

case "Composite": {
  const first = issue.issues[0];

  // A list too short: Effect reports the first missing item as a missing key, which is not a table's.
  return SchemaAST.isArrays(issue.ast) && first._tag === "Pointer" && first.issue._tag === "MissingKey"
    ? Option.some(`Expected a value with a length of at least ${needed(issue.ast)}.`)
    : rule(first);
}
```

`SchemaAST.isArrays` and `SchemaAST.isOptional` are exported in 4.1.3 (`SchemaAST.ts` lines 376 and 4682). The
`MissingKey` arm keeps the table sentence: once the array case is caught above it, a `MissingKey` reached on its own is
a table's. The sentence is built from the schema only, never the input, as `rule`'s doc says.

Calls, each mine and decided by an existing note:

- Words: Effect's `isMinLength` sentence, so one rule reads one way whichever way the author wrote it. Sure at 70%:
  "a value with a length" is clunky for a person, and `Expected an array of at least 1 item.` reads better. But two
  sentences for one rule is worse, and the clunky one is already shipped. The owner can say no here; see the question.
- Count: the required elements, not 1, so a tuple says its own number. Sure at 90%.
- "At least", even for a fixed tuple with no rest: it is never false for a too-short list. A too-long tuple is a
  separate fault, in Findings. Sure at 85%.

## One value traced

`ci.classes = []` in `.kalfa/kalfa.toml`:

1. `check` decodes the file with `Schema.Struct(fields(own, 0))`; `stepArray` fails index 0 of `Classes`.
2. `explain` finds `ci.classes` as the holder (`reaches`), the line from `faultLine`, and calls `refused`.
3. `wanted` finds no title and no schema description (the setting's description is on the `Setting`, not the schema),
   so it calls `rule`.
4. `rule`: `Composite(Objects)` to `Pointer(["ci"])` to `Composite(Objects)` to `Pointer(["classes"])` to
   `Composite(Arrays)`: array, first issue a `Pointer` on `MissingKey`, so `needed` gives 1.
5. The message: `.kalfa/kalfa.toml, line <n>: ci.classes is not a valid value. Expected a value with a length of at least 1.`

## Laws

Highest law on main in this family: RF9 (`kalfa/config/src/Cli.refusals.test.ts`). The new one is RF10. The other
lane (https://github.com/kamp-us/tea-fabrika/pull/3035) touches no `Cli.refusals*` file and not `check.ts`.

| Law                                                | Kind                         | What holds                                                                                                                             | Inputs                                                                                        | Plant (product code, `check.ts`)                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF10 a list too short says how many items it needs | test, `Cli.refusals.test.ts` | Each class below, written into the repo file and started, fails `invalid` at the key's line with `<name> is not a valid value. <tail>` | Generated: `RuleDraw` for names, padding and line; `need` (1 to 4) and `spare` (0 to 2) drawn | (k) drop the array branch: the table sentence shows. (k2) write `1` in place of `needed(...)`: the count is wrong. (k3) count `ast.elements.length`: optional elements are counted. (k4) drop the `first.issue._tag === "MissingKey"` test: a list item missing a key says the length sentence |
| RF1 (n), (i4), kept                                | test, as is                  | A table missing a key still says `Expected a table with every key it needs.`                                                           | as is                                                                                         | Say the length sentence for every `MissingKey` (move the branch into the `MissingKey` arm with no parent): (n) and (i4) red                                                                                                                                                                    |

RF10 runs through `startOn`, the same start as RF1 and RF9, so it reaches `explain`, `refused`, `wanted` and `rule` as
a person does. It needs no flag or variable source: RF2 already proves every source passes its issue to the same
`wanted`, and this change is below that.

## Generators

Each class is one setting built with `Setting.make(settingName(draw), schema)` and `Setting.withDescription("A setting.")`,
written with `fileText(draw, raw)`. `need` and `spare` are drawn beside `RuleDraw` in the law's `it.effect.prop`
arbitraries.

- (k) the ticket's case: `Schema.NonEmptyArray(Schema.Finite)`, raw `[]`. Tail
  `a valid value. Expected a value with a length of at least 1.`
- (k2) a tuple with `need` required `Schema.Finite` and a `Schema.Finite` rest (`Schema.TupleWithRest`), raw a list of
  `need - 1` numbers. Tail `... at least ${need}.` Passes the array branch with `need` above 1 where drawn so.
- (k3) a tuple of `need` required then `spare` `Schema.optionalKey(Schema.Finite)` elements, raw `need - 1` numbers.
  Tail `... at least ${need}.` Reaches the count with optional elements present.
- (k4) the guard class: `Schema.Array(Schema.Struct({ [first]: Schema.Finite, [second]: Schema.Finite }))`, raw
  `[{ <first> = 1 }]`. Its composite is an array and its first issue is a `Pointer`, so it passes every earlier test
  and reaches the `MissingKey` one. Tail `a valid value. Expected a table with every key it needs.`

A `Reach` over `["k", "k2", "k3", "k4"]` fails a run that skips a class, as RF9 does. (k2) with `need = 1` gives an
empty list, same as (k); that is fine, both must hold.

## Files

| File                                    | Change                                                                                                                                  | Product lines expected  |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/config/src/internal/check.ts`    | `needed`, and the array branch in `rule`'s `Composite` arm                                                                              | about 10                |
| `kalfa/config/src/Cli.refusals.test.ts` | RF10 with its classes, built locally from the support's exports; `Setting` imported from `./index.ts`; the header's law list names RF10 | 0 (about 70 test lines) |

No change to `Cli.refusals.test-support.ts`, the glossary or the README: no new word, and the README does not list
messages.

## Size

1. RF10 written and red on today's code (the first commit), then the `rule` change green, each plant seen red once.
   One slice, lands whole. About one agent hour.

## Glossary

No new domain word.

## Findings

- A too-long fixed tuple says the table sentence too. `Schema.Tuple([Finite, Finite])` given `[1, 2, 3]` fails with
  `UnexpectedKey` at `[2]` (probed), and `rule` answers every `UnexpectedKey` with
  `Expected a table with no other keys.` No setting in `kalfa/` is a tuple today (`rg "Schema\.(Tuple|TupleWithRest)\("`
  finds none in a setting), so it is latent. Worth its own ticket, not this one.

## Open questions

None. Words: the lead's call is Effect's `isMinLength` sentence, since config already prints it for the same rule (sure at 70%).
