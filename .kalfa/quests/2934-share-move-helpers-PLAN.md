# Plan: V13 uses the shared `tampered`, with the expected prototype as an argument (ticket 2934)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2934, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2926 (ticket 2911). Version: today's tooling, `kalfa/codehost` only, test
code only. Checked against main at `8e5a4bb`. Installed: vitest 5.1.2, `@effect/vitest` 4.1.3, effect 4.1.3
(`pnpm-lock.yaml`). One pull request; it says `Closes #2934`.

The ticket names `AccessGrant.test.ts` and law V11. Since #2942 the law is **V13** in `kalfa/codehost/src/Frozen.test.ts`,
and its copies there are `Held`, `heldOf`, `putBack` and `kept`.

**No call is under 80%.** Each call below says how sure it is.

## The answer

- `tampered` in `kalfa/codehost/src/Moves.test-support.ts` gains a last argument, `prototype: object | null`, defaulting
  to `Object.prototype`. Its prototype check compares against that argument instead of the fixed `Object.prototype`.
- V13 drops its four copies (`Held`, `heldOf`, `putBack`, `kept`) and calls `tampered` for every class that used `kept`:
  (k1) to (k4), (i1) to (i4), (o1) and (o2). (n) and (x) never used `kept` and do not change.
- V13 passes a fixed prototype per target, never the one it read before the move. That is at least as strong as `kept`,
  which only checked "same as before" (see "Why the law stays as strong").
- `heldOf` and `restore` stay private. Once V13 uses `tampered`, nothing outside the file needs them, and an export no
  one imports fails `lint:dead`. The ticket's "exports these" is met by its intent: "V11 uses them with no copy".
- No other caller changes. Write.test.ts (F9), github/Frozen.test.ts (F10), HostCommitTest.ts (H11) and CodeHostTest.ts
  (W7) keep their calls as they are, so this pull request touches neither `CodeHostTest.ts` (PR
  https://github.com/kamp-us/tea-fabrika/pull/2945) nor any `AccessGrant*` file (PRs 2945 and
  https://github.com/kamp-us/tea-fabrika/pull/2956).
- Proof: each of the seven freeze-law runs makes the same number of `expect` calls before and after, counted the way
  "Counting expect calls" says. Baseline on `8e5a4bb` is in that section.

## Calls

1. **Default `Object.prototype` on a trailing argument, not a required one.** 85% sure. Why: four of five callers check
   a plain object, so the default names the common case, and it keeps `CodeHostTest.ts` (held by PR 2945) untouched.
   Cost: a caller with a non-plain target could forget to pass it; it would then go red, never silently green, because
   the default is a fixed value that a class instance's prototype never equals. A required argument would touch six
   call sites in four files, one of them `CodeHostTest.ts`.
2. **Do not export `heldOf` or `restore`.** 90% sure. Why: V13 needs only `tampered`; an unused export fails
   `lint:dead` (`code-graph . --unreachable`, root `package.json`). The ticket's wording assumed V13 would call them.
3. **Expected prototype is a constant per target, not `held.prototype`.** 95% sure. Why: `kept` passes for any prototype
   as long as the move did not change it; a constant also catches an ask born with the wrong prototype. Values, read from
   `kalfa/codehost/src/AccessGrant.ts:73` to `:107`: an ask is `AccessGrant.Ask.prototype`; `ask.actions` is an array
   (`Schema.decodeSync(Actions)`), `Array.prototype`; `ask.attributes` is an object literal, `Object.prototype`; the
   class `Ask` extends nothing, `Function.prototype`; `Ask.prototype`, `Object.prototype`. If one of these is wrong, V13
   goes red at its first run with the message naming the target, and the builder fixes the constant after reading why.
4. **The PR writes no new law.** 90% sure. The change is test-only; the expect-count match and two test-code plants
   (below) are the proof. A law about the test helper itself would be a test of a test.

## What I read

- `kalfa/codehost/src/Frozen.test.ts` whole: V13, its `PUSH` move, `Held`, `heldOf`, `putBack`, `kept`, `asMade`,
  `grantChecked`, `grantsChecked`.
- `kalfa/codehost/src/Moves.test-support.ts` whole: `MOVES`, `Held`, `heldOf`, `restore`, `tampered`.
- Every `tampered` call: `Write.test.ts:205`, `:240`, `:260` (F9); `github/Frozen.test.ts:69`, `:92` (F10);
  `HostCommitTest.ts:569` (H11); `CodeHostTest.ts:939` (W7). `Write.test-support.ts` only names the file in its header.
- `kalfa/codehost/src/AccessGrant.ts:60` to `:110` (`Ask`).
- `.kalfa/quests/ask-frozen-PLAN.md` (why V13 copied the helpers: line 43) and `.kalfa/quests/github-writers-frozen-PLAN.md`
  (where `tampered` came from).
- PR 2945's file list and PR 2956's title, to stay out of their files.

## How others do it

- xUnit Test Patterns (Meszaros, "Custom Assertion" and "Test Utility Method"): one shared assertion, with what varies
  between tests passed in as an argument, instead of a copy per test file. Here what varies is the expected prototype.
- Vitest's own answer for shared checks is a plain helper function or `expect.extend`. A plain helper is what the
  package already uses (`tampered`), so this plan keeps it.
- Elm's `elm-test` builds checks the same way: `Expect` helpers take the expected value as an argument
  (`Expect.equal expected actual`); none hard-codes it.

## The shape

```ts
// Moves.test-support.ts, the only signature change (sketch).
export const tampered = <E, R>(
  label: string,
  target: object,
  forged: Readonly<Record<string, unknown>>,
  move: Move,
  after: Effect.Effect<void, E, R>,
  /** The prototype the target must have after the move. A plain object's unless the target is something else. */
  prototype: object | null = Object.prototype,
) => /* as today */;

// inside, the one changed check:
expect(Reflect.getPrototypeOf(target), `${label}, ${move.label}: its prototype is the expected one`).toBe(prototype);
```

```ts
// Frozen.test.ts, (k) after (sketch). The label no longer carries move.label: tampered appends it, so messages read the same.
for (const [key, forged] of keys) {
  for (const move of MOVES) {
    const ask = askOf(world, each);
    const label = `${each.label} ${key}`;

    yield *
      tampered(
        label,
        ask,
        forged,
        move,
        Effect.gen(function* () {
          asMade(`${label}, ${move.label}`, world, each, ask);
          yield* grantsChecked(`${label}, ${move.label}`, world, each, ask);
        }),
        AccessGrant.Ask.prototype,
      );
  }
}
```

- (i1) to (i4): the same, `target = targetOf(ask)`, prototype `Array.prototype` for (i1), (i2) and `Object.prototype`
  for (i3), (i4). `PUSH` keeps its type `(typeof MOVES)[number]`; `tampered` takes it as a `Move`.
- (o1): `tampered(label, AccessGrant.Ask, { make: forger }, move, after, Function.prototype)`; the hand-written
  `Effect.acquireUseRelease` and `putBack` go, since `tampered` acquires and restores itself.
- (o2): `tampered(label, AccessGrant.Ask.prototype, { constructor: Liar }, move, after, Object.prototype)`; the `after`
  keeps its two `expect`s on the fresh ask's prototype keys and constructor, then `asMade` and `grantsChecked`.
- The V13 header comment and `Moves.test-support.ts`'s header add V13 to the list of `tampered` users.
- The `tampered` doc comment drops "is as it was, frozen" wording about `Object.prototype` and says "its prototype is
  `prototype`, a plain object's by default".

## One value traced through

Run 1 of V13, ask (a), class (k1), move (r5) `Reflect.setPrototypeOf`:

1. `askOf` makes a fresh ask; label `"(a) (k1)"`.
2. `tampered` reads `heldOf(ask)`: keys `repository, actions, object, attributes`, prototype `Ask.prototype`.
3. `move.run` answers `[false]`: the ask is frozen.
4. Checks: `[false]` equals `[refused]`; frozen; keys equal; four keys times value, writable, configurable; prototype
   `toBe(AccessGrant.Ask.prototype)`. That is 1 + 1 + 1 + 12 + 1 = 16 `expect` calls, the same 16 `kept` made.
5. `after`: `asMade` (7 `expect`s) and `grantsChecked` (3), labels `"(a) (k1), (r5) Reflect.setPrototypeOf ..."`, the
   same strings as today.
6. Release: `restore` defines each held descriptor again on the frozen ask (an identical descriptor is allowed) and sets
   the same prototype (allowed on a non-extensible object). No `expect`, no change.

## Why the law stays as strong

- Same checks: `tampered`'s body is `kept`'s body line for line, apart from the prototype target. Same count per call.
- Prototype: `kept` checked `held.prototype`; V13 now checks a constant that equals `held.prototype` on every green run
  (call 3). Every case red under `kept` is red under the constant; an ask with the wrong prototype from birth is now red
  too (it already was, through `asMade`).
- Order: the move's checks, then `asMade`, then `grantsChecked`, as today.
- Release: (k) and (i) gain an acquire and restore they did not have. On a green run it changes nothing (step 6 above).
  On a red run it puts the fresh ask back, which no later check reads.
- Runs: `RUNS` (100 runs, `SEED`) is not touched in any file.

## Counting expect calls

Vitest keeps a per-test count in `expect.getState().assertionCalls`. A setup file kept out of the repo prints it after
each test; a config kept out of the repo adds that file to the package's own config. Nothing in the repo changes.

```ts
// <scratch>/count.setup.ts
import { afterEach, expect } from "vitest";
afterEach((ctx) => {
  console.log(
    `EXPECTS\t${ctx.task.file.name}\t${ctx.task.name.split(" ")[0]}\t${expect.getState().assertionCalls}`,
  );
});

import base from "<repo>/kalfa/codehost/vitest.config.ts";
// <scratch>/count.config.ts (put the repo's absolute path where <repo> is)
import { mergeConfig } from "vitest/config";
export default mergeConfig(base, {
  root: "<repo>/kalfa/codehost",
  test: { setupFiles: [new URL("./count.setup.ts", import.meta.url).pathname] },
});
```

From `kalfa/codehost`:
`nice -n 15 pnpm exec vitest run --config <scratch>/count.config.ts --exclude '**/*.{integration,visual,repo}.test.*' | grep -E 'EXPECTS.*\s(V13|F9|F10|H11|W7)\s' | sort`

Baseline on `8e5a4bb`, run twice with the same result (the seed is fixed):

| File                                | Law | `expect` calls |
| ----------------------------------- | --- | -------------- |
| `src/Frozen.test.ts`                | V13 | 303544         |
| `src/Write.test.ts`                 | F9  | 123800         |
| `src/github/Frozen.test.ts`         | F10 | 11000          |
| `src/MemoryHost.test.ts`            | H11 | 63100          |
| `src/github/Commit.test.ts`         | H11 | 63100          |
| `src/MemoryHost.test.ts`            | W7  | 37900          |
| `src/github/CodeHostGitHub.test.ts` | W7  | 37900          |

After the change, all seven numbers must be the same. A lower one means a check was lost; stop and find it. Run counts
need no separate check: every law keeps `RUNS`, and the count above already multiplies by them. Put the after-table in
the pull request body.

## Laws

No new law. The existing ones are the contract; each must stay green with the same count.

| Law                                | Kind | Generated inputs                              | Plant that turns it red (run once, then revert)                                                                                                                                                                                                                                                                       |
| ---------------------------------- | ---- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V13 (changed, `Frozen.test.ts`)    | test | Yes, as today: `grantScene`, 100 runs, `SEED` | Product plants, as the V13 header lists, rerun two: drop `Object.freeze(this.prototype)` in `AccessGrant.ts`, (o2) red; drop the freeze of `attributes`, (i3), (i4) red. Test-code plant (t1): in `tampered`, compare to `Object.prototype` and ignore the argument: V13 (k) red on the first ask, (i1) red, (o1) red |
| F9, F10, H11, W7 (unchanged calls) | test | Yes, as today                                 | Test-code plant (t2): change the default to `null`: all four red ("its prototype is the expected one"). Proves the default is what they check                                                                                                                                                                         |

Plants (t1) and (t2) are in test code because the change is in test code: they prove the new argument is read, and the
default is what the old callers get. Neither is committed.

## Files

| File                                       | Change                                                                                                  | Product lines expected     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------------- |
| `kalfa/codehost/src/Moves.test-support.ts` | `tampered` takes `prototype = Object.prototype` last and checks it; doc and header name V13             | 0 (test support, about +4) |
| `kalfa/codehost/src/Frozen.test.ts`        | drop `Held`, `heldOf`, `putBack`, `kept`; (k), (i), (o1), (o2) call `tampered`; header names `tampered` | 0 (test, about -60)        |

Not touched: `CodeHostTest.ts`, `HostCommitTest.ts`, `Write.test.ts`, `github/Frozen.test.ts`, every `AccessGrant*` file.

## Size

One slice, about 1 agent hour:

1. `tampered` gains `prototype`; V13 calls it for (k), (i), (o1), (o2) and drops its copies; the count table matches;
   plants (t1), (t2) and the two product plants go red and are reverted. Then `pnpm format`, `pnpm lint` (it runs
   `lint:dead`), `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`.

## Glossary

No new domain word. "Expected prototype" is a test helper's argument, not a word a caller of `@kalfa/codehost` sees.

## What this plan cannot tell

- The expected prototypes in call 3 are read from source, not run. V13's first green run confirms them.
- The count proves no `expect` was lost, not that each still checks the same value. The line-for-line match of
  `tampered` and `kept`, and the plants, cover that.
- If PR 2945 or 2956 lands first and reshapes `AccessGrant.test-support.ts` (`askOf`, `grantWorld`), V13's imports may
  need a rebase fix. That does not change this plan.

## Open questions

None for the owner.

## Findings

- `kalfa/codehost/src/github/ByHand.test.ts:188` and `kalfa/transport/src/cloudflare/GatewayLaws.test-support.ts:135`
  each define a function named `tampered` that has nothing to do with the moves. Not a bug; a reader searching for the
  shared helper hits them. No fix proposed here.
