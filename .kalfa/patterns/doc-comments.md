---
where: "Public exports of libraries"
when: "Adding or changing a public export of a library, or its module file"
---

# A public export carries an Effect-shaped doc comment

[The Ledger's public service gives each call a contract and describes its errors and limits](../../kalfa/ledger/src/Ledger.ts). The Fabrika examples and audit findings below describe the [retired sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```mermaid
flowchart TD
  file["a library module file, such as Deferred.ts"] --> moduleBlock["module block: prose, @since"]
  file --> exports["each public export"]
  exports --> pair["a type right under its same-name schema: its own block"]
  exports --> desc["one description paragraph"]
  desc --> sections["optional, in order: When to use, Details, Gotchas"]
  sections --> example["optional: Example (title), one ts fence"]
  example --> tags["tags, in order: @deprecated, @default, @see, @category, @since"]
  file --> internal["internal/ file: /** @internal */, no public doc"]
  barrel["index.ts"] --> reexport["export * as Deferred, with a tag-only block"]
```

````ts
// node_modules/effect/src/Deferred.ts:153-178 (effect@4.1.3), its `@stability` line cut
/**
 * Creates a new `Deferred`.
 *
 * **When to use**
 *
 * Use to allocate an empty `Deferred` inside an `Effect` workflow.
 *
 * **Example** (Creating a Deferred)
 *
 * ```ts import.meta.vitest
 * import { Deferred, Effect } from "effect"
 *
 * const program = Effect.gen(function*() {
 *   const deferred = yield* Deferred.make<number>()
 *   yield* Deferred.succeed(deferred, 42)
 *   return yield* Deferred.await(deferred)
 * })
 *
 * await Effect.runPromise(program) // => 42
 * ```
 *
 * @category constructors
 * @since 2.0.0
 */
export const make = <A, E = never>(): Effect<Deferred<A, E>> =>
  internalEffect.sync(() => makeUnsafe());
````

Use this order for an Effect-shaped doc comment on a public export. No lint rule asks for it
today (see "What holds it"). The rules come from
Effect's own doc skill at the tag (`.agents/skills/jsdocs/declarations.md`, `categories.md`,
`examples.md` in [Effect-TS/effect at effect@4.1.3](https://github.com/Effect-TS/effect/tree/effect%404.1.3/.agents/skills/jsdocs)),
and each one is visible in the installed source:

- **The module block comes first, above the imports.** Prose about the whole module, then
  `@since`, no `@category` (`node_modules/effect/src/Deferred.ts:1-10`).
  When a file's first statement is not an import (an `export { a }` list, a `const`), one block
  above it reads as that statement's own, so such a file puts two blocks there and the first is
  the module's.
- **The description is one paragraph.** A function starts with a present-tense verb: `Creates`,
  `Returns`, `Converts` (`node_modules/effect/src/Deferred.ts:154`). A value starts with its noun
  family: `Schema for`, `Layer that`, `Service that`.
- **Three optional sections, each at most once, in this order:** `**When to use**`,
  `**Details**`, `**Gotchas**`. `**When to use**` begins `Use to`, `Use when`, `Use as` or
  `Use with` (`node_modules/effect/src/Deferred.ts:156-158`). `**Gotchas**` holds only concrete
  caveats (`node_modules/effect/src/BigInt.ts:30-33`). No other headings.
- **Examples are `**Example** (Title)` sections, never `@example` tags.** One `ts` fence each, with
  a title unique in the block (`node_modules/effect/src/Deferred.ts:160`). A runnable fence says
  `ts import.meta.vitest` and asserts with `// =>`. An example is kept only when the signature does
  not already say it.
- **Tags close the block, in this order:** `@deprecated`, `@default`, `@see`,
  `@category`, `@since`. `@see {@link name}` only for a real neighbour API, with a reason
  (`node_modules/effect/src/Deferred.ts:224-229`).
- **There is no `@stability` tag here.** Effect's own checker tags it, but the Effect language
  service reads `@stability unstable` as a use of an unstable API. No file under `fabrika/packages/`
  carried one at the time of the audit; no lint rule refuses one.
- **`@category` is a lowercase plural or gerund** reused from nearby: `constructors`, `models`,
  `guards`, `getters`, `services`, `layers`, `errors`, `error handling`, `combinators`
  (`node_modules/effect/src/Deferred.ts:57`, `:74`, `:175`).
- **Exactly one blank line** between the description, each section, each example and the tag group.
- **Internal code gets `/** @internal */` and no public doc.** It lives in `src/internal/`
  (`node_modules/effect/src/internal/core.ts:18`), and the checker skips it.
- **A barrel re-export gets a tag-only block:** `@since` above
  `export * as Duration from "./Duration.ts"` (`node_modules/effect/src/index.ts:191-195`).
- **A member's doc is optional.** When present it takes `@since` and `@default`, never
  `@category`.
- **A type directly under its same-name schema gets its own block,** as Effect gives it:

  ```ts
  // fabrika/packages/libfabrika/src/mcp/Tools.ts:27-32
  /**
   * One tool as an agent sees it, the type of {@link Tool}.
   *
   * @category models
   */
  export type Tool = typeof Tool.Type;
  ```

- **One doc block per export.** Put the description and `@internal` in one block:

  ```ts
  // fabrika/packages/libfabrika/src/processes/internal/processTable.ts:100-105
  /**
   * The canonical (recipient, ref) key a watch is held under.
   *
   * @internal
   */
  export const watchKey = (to: To, ref: string): string => JSON.stringify([canonical(to), ref]);
  ```

- **No plan codes, no history.** A comment never cites a plan row, a law number or a flag (`P6`,
  `law p92`, `flag 13`, `Tier 1`), and never points at a past version ("as before"). A stranger
  cannot read them, and they rot when the plan moves. Keep the reason in words; a decision number
  such as `0095` may stay, since the record lasts. Effect's source cites no ticket.

## Where it applies

Public library exports and module comments. The original scope covered libfabrika and Tuval. Review holds the shape; no lint rule does (see "What holds it").

It stops at what is not public: `internal/`, tests, test support (`*.test-support.ts`), shared
suites (`*Test.ts`), fixtures and declaration files. The original scope left app code outside the pattern.
`@since` carries the library's own version, `0.0.0` while it is unpublished, so a block leaves the
tag out until a first release.

## Findings in the retired tree

- Doubled blocks: `ledger/internal/ledgerPages.ts:7-8`, `ledger/internal/ledgerTrace.ts:3-4` and
  `processes/internal/processMail.ts:10-15`, each a description block followed by a second
  `/** @internal */` block.
- Plan codes: a regex count on main `a673f0589` found 31 comment lines in 16 files outside tests,
  test support and shared suites, for example `Testing.ts:1` ("Tier 1, P11") and
  `transport/Link.ts:1` ("Tier 1, P14, law p5"). A count, not a list.
- Shared blocks: 15 types under their same-name schema still share the schema's block, the shape
  this doc used to ask for, for example `Rev.ts:7-9`.
- History: `processes/internal/processMail.ts:11` ("Historical mailbox replay stays unchanged").

## What holds it

- **No lint rule holds this doc today.** The `fabrika/jsdocs` and `fabrika/no-stability-tag` rules
  and their `oxlint-plugins/` folder are gone, and the root `.oxlintrc.json` loads no JS plugin.
  `@kalfa/quality`'s oxlint rules (`kalfa/quality/src/oxlint/index.ts`) hold none of this shape.
  A block with no `@category`, an `@example` tag or a missing module block passes `pnpm lint`.
- **The rules come back with the Effect rules:**
  [#2244](https://github.com/kamp-us/tea-fabrika/issues/2244) moves `jsdocs` into
  `@kalfa/quality/oxlint` and [#2245](https://github.com/kamp-us/tea-fabrika/issues/2245) moves
  `no-stability-tag`, in the same move as [#2242](https://github.com/kamp-us/tea-fabrika/issues/2242)
  and [#2243](https://github.com/kamp-us/tea-fabrika/issues/2243).
- **Until then, a review reads each block,** against this doc and the code: whether the description
  is true, whether `@see {@link x}` names a real thing, and whether an example compiles.

## Why it is not obvious

An agent writes the JSDoc it knows: `@param`, `@returns` and `@example` tags, or one line with no
tags. Both read as documented, and neither is Effect's shape. A reader who knows Effect then meets a
second dialect in the one library that should feel like Effect's, and a `@since` added later
cannot recover when an export first shipped.

> Derived from `effect@4.1.3`; re-verify on pin bump.
