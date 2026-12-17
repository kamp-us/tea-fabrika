# Plan: oxlint refuses `.mapUnsafe` outside test files (ticket 2806)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2806. Version: neither `next/` nor today's code. The rule lives in
the root `.oxlintrc.json` and reaches both, as every oxlint rule there does. oxlint is `1.90.0` and effect is `4.1.3`
in `pnpm-lock.yaml` (read from `node_modules`).

```jsonc
// The whole change to .oxlintrc.json. The max-lines rule and its list stay as they are.
{
  "rules": {
    "max-lines": ["error", 1000],
    "no-restricted-properties": [
      "error",
      {
        "property": "mapUnsafe",
        "message": "An Effect context's mapUnsafe is its live map. Read a service with Context.get, getOption or getOrUndefined.",
      },
    ],
  },
  "overrides": [
    // ... every max-lines entry, unchanged ...
    // Not a max-lines entry. Tests walk a whole context with no key, to prove a forger finds nothing; Effect 4.1.3
    // has no public way to list a context's entries. Product code never needs that walk.
    {
      "files": ["**/*.test.ts", "**/*.test-support.ts"],
      "rules": { "no-restricted-properties": "off" },
    },
  ],
}
```

```ts
// kalfa/program/src/internal/step.ts, bufferIn: the one product read, on Effect's public getter.
const found: unknown = Context.getOrUndefined(context, BufferKey);
```

## How others do it

- ESLint's `no-restricted-properties` exists for exactly this: ban one property name, with or without an object, and
  say what to use instead (https://eslint.org/docs/latest/rules/no-restricted-properties). oxlint 1.90 ports it.
- Effect 4.1.3 marks the map as low level: `makeUnsafe` says "from a trusted map whose lifecycle you control", and
  `Context.getOrUndefined` is the documented "raw lookup" for one key (`node_modules/effect/src/Context.ts`, lines
  1350 to 1420). The `mapUnsafe` getter itself calls `flatten`, so it also builds a whole map on each read; the getter
  reads the one key and builds nothing.
- Elm and OTP have no answer to borrow here: Elm has no mutable map at all, which is the property this rule buys back.

## What I checked by running it

Scratch files in the session's scratch folder, never in the repo:

- `no-restricted-properties` with only `property: "mapUnsafe"` works in 1.90.0. It refuses `c.mapUnsafe.get(k)`,
  `c["mapUnsafe"]`, `const { mapUnsafe } = c` and `(c as any)?.mapUnsafe`.
- `no-restricted-syntax` does not exist in oxlint 1.90.0 ("Rule 'no-restricted-syntax' not found"), so it is not an
  option.
- An override that only turns this rule off keeps a file's own `max-lines` cap: in a small tree, a `*.test.ts` file
  with a `max-lines` 1 entry and the test-glob override was still red on `max-lines`, and green on `mapUnsafe`.
- The rule alone over the whole repo finds 10 hits: `kalfa/program/src/internal/step.ts:114` and 9 in test files
  (`kalfa/codehost/src/MemoryHost.test.ts`, `kalfa/codehost/src/Write.test-support.ts` x3, 4 dev laws under
  `next/packages/libfabrika/src/node/dev/`, `next/apps/fabrika/src/local-instance.integration.test.ts`). The comment
  at `local-instance.integration.test.ts:34` is not a hit.

## Calls (mine)

- **Swap the step.ts read, no per-file override (95%).** `Context.getOrUndefined(context, BufferKey)` reads the same
  key the same way: `lookup` walks the overlay then the base, which is what the flattened map holds. `BufferKey` is a
  `Context.Service`, not a `Reference`, so no default can sneak in. An override would leave a hole in the one package
  the ticket is about.
- **Test globs, not exact paths (85%).** The 9 test hits are deliberate keyless walks (the forge laws need them) and
  the alchemy deploy mocks, which find a plugin with no key. Effect has no public way to list entries. The glob covers
  `*.integration.test.ts` and `*.laws.test.ts` too. It does not cover test layers shipped in product code such as
  `MemoryHostTest.ts` or `CodeHostTest.ts`: those stay under the rule, on purpose.
- **Root config, not per package (90%).** 0098 puts a package's own config in its folder; this rule is the same for
  every package, and lint runs with `--disable-nested-config`. Same reading as `max-lines-PLAN.md`.
- **False alarms (design reference, "measured first"):** after the swap, 0 product hits out of 1 today. Blocking is fine.

## One value traced

`yield* state` in a step calls `readState` → `call` → `bufferIn(context)`. Before: `context.mapUnsafe` flattens the
context into a new `Map`, then `.get("@kalfa/program/StepBuffer")`. After: `getOrUndefined` walks the overlay, then
`base.get` of the same key, and answers the same `StepBuffer` or `undefined`. The `instanceof StepBuffer` check and
the throw stay.

## Laws

| Law                                                                                                 | Kind                  | Inputs                                                                       | Plant (turns it red)                                                                                       |
| --------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| L1. A product file that names `mapUnsafe` fails lint                                                | lint, planted by hand | (a) to (d) below, one line each in `kalfa/program/src/internal/step.ts`      | Delete the `no-restricted-properties` entry: the planted line passes. Seen red, then removed before commit |
| L2. A test file may walk a context                                                                  | lint                  | (e)                                                                          | Remove the test-glob override: the 9 test hits go red                                                      |
| L3. A test layer in product code stays under the rule                                               | lint, planted by hand | (f)                                                                          | Widen the override to `**/*Test.ts` or `**/*.ts`: the plant passes                                         |
| L4. `max-lines` caps are untouched                                                                  | lint                  | the existing list                                                            | Drop or reorder a max-lines entry: `git diff` shows it; the existing caps still pass                       |
| L5. A state used outside a step still dies with "a state was used outside a step or an outputs run" | test, existing        | generated, `check(100)` in `kalfa/program/src/Program.test.ts` near line 505 | Make `bufferIn` read a wrong key: R-law red                                                                |
| L6. Every step and outputs read still finds its buffer                                              | test, existing        | `kalfa/program` suite                                                        | Swap `getOrUndefined` for one that always answers `undefined`: the suite goes red                          |

No generated inputs for L1 to L4: oxlint takes source text, and the four syntax forms below are the whole class the
rule matches by name.

## Generators

- (a) dot read: `context.mapUnsafe.get(k)`
- (b) computed string: `context["mapUnsafe"]`
- (c) destructuring: `const { mapUnsafe } = context`
- (d) optional chain through a cast: `(context as any)?.mapUnsafe`
- (e) the 9 real test-file hits listed above
- (f) the same line as (a) in `kalfa/codehost/src/CodeHostTest.ts`

## Files

| File                                 | Change                                  | Product lines expected |
| ------------------------------------ | --------------------------------------- | ---------------------- |
| `.oxlintrc.json`                     | one rule, one override with its comment | about 12               |
| `kalfa/program/src/internal/step.ts` | line 114 on `Context.getOrUndefined`    | 1                      |

## Size

1. One commit, both files: the rule and the swap must land together, or lint is red. Proof in the PR body: plants
   (a) to (d) and (f) seen red, then removed; `pnpm exec oxlint --deny-warnings --disable-nested-config` clean;
   `nice -n 15 pnpm exec turbo run test --filter=@kalfa/program` green; `pnpm lint`.
   About half an agent hour.

No new domain words.

## What this cannot tell us

- The rule matches the name, not the type. Any object with a `mapUnsafe` property is refused too. Today there is no
  such object in the repo.
- A write that never names `mapUnsafe` (holding the `Map` handed to `Context.makeUnsafe`, as `bufferContext` does at
  step.ts line 162) is not caught. That map is built fresh per step and kept by nothing else.
- Test files can still write through it. They run in their own process per file, so the upstream `Context.empty()`
  sharing bug named on the ticket stays its own ticket.

## Findings

None outside the ticket.

## Open questions

None for the owner.
