# Plan: `GitHub.pages` refuses a widened route, and T21's POST line fails for the right reason (tickets 2454, 2455)

This is the kalfa packages (`kalfa/`), today's tooling. It is not `next/`. The tickets are
https://github.com/kamp-us/tea-fabrika/issues/2454 and https://github.com/kamp-us/tea-fabrika/issues/2455, both found in
the review of https://github.com/kamp-us/tea-fabrika/pull/2407 (ticket 1946, plan `.kalfa/quests/kalfa-github-pages-PLAN.md`).
Branch `fabrikalfa/github-pageable-wide`. The pull request says `Closes #2454` and `Closes #2455`. One pull request, two
slices. Everything stays inside `kalfa/github`.

**Said plainly first.** `GitHub.pages(op, input)` is meant to compile only for one GET route with a declared answer. A route
typed as the wide `GitHub.AnyRoute` (any route name at all) gets through today, as long as its input is typed just as wide. The
law that should catch it (T20) is red only because its input is the wrong shape. Separately, one line of T21 passes three
arguments to a function that takes two, so it is red for the wrong reason. The fix is one new branch in `Check.Pageable` (about
3 lines), plus the two laws made honest.

## Both tickets still apply on origin/main (dd5fd49)

`Pageable` in `kalfa/github/src/GitHub.ts` changed after the tickets were written: it now reads a union of routes member by
member and puts the results together by intersection. That fixed unions of routes, but not one route whose name is a union.
Each claim below was run with `tsc --noEmit -p .` in `kalfa/github`, on a throwaway file that was deleted after.

**2454 applies.** `GitHub.AnyRoute` is one `Route` whose name `R` is all of `RouteName`. `GitHub.Pageable` infers that `R`
and hands it to `Check.Pageable<R, S>`, which distributes over `R`: the GET-with-answer names give `unknown`, the rest give
`Refused<...>`, and a union with `unknown` is `unknown`. Proof, compiled clean (exit 0):

```ts
declare const widened: GitHub.AnyRoute;
declare const input: GitHub.Input<GitHub.AnyRoute>;
export const p1 = GitHub.pages(widened, input); // compiles today
expectTypeOf<GitHub.Pageable<GitHub.AnyRoute>>().toEqualTypeOf<unknown>(); // holds today
```

And T20's line `GitHub.pages(widened, { params })` (`kalfa/github/src/GitHub.types.test.ts:791`) is red only on the input:
`error TS2740: Type '{ owner: string; repo: string; ref: string; }' is missing the following properties from type
'Params<RouteName>': account_id, actor_id, ...`. Nothing about the route.

**2455 applies.** The line is now `kalfa/github/src/TestGitHub.types.test.ts:212`. Plant: `op: Op` in place of
`op: Op & GitHub.Pageable<Op>` in `GitHubTest.pages` (`kalfa/github/src/TestGitHub.ts:248`). Result: only line 213's
directive (the `RunLogs` line) is unused; the POST line stays red, on argument count. With `{ status: 201 }` dropped and the
same plant, both lines 211 and 213 report `Unused '@ts-expect-error'`. With the argument dropped and no plant, the package
compiles clean. So dropping the argument is the whole fix, as the ticket says.

**The other lane.** `kalfa/codehost` is the only other package that depends on `@kalfa/github`. It calls `GitHub.pages` with
`ListPulls` (`kalfa/codehost/src/github/Routes.ts:50`) and `GitHubTest.pages` with `ManyPulls`
(`kalfa/codehost/src/github/CodeHostGitHub.test-support.ts:35`), both one concrete GET route. It types a value as
`GitHub.AnyRoute` once, at `kalfa/codehost/src/github/CodeHostGitHub.test-support.ts:791`, and hands it only to
`GitHubTest.refuse`, which this plan does not touch. No exported name or signature changes; `GitHub.Pageable` only gives a
refusal where it gave `unknown`.

## How others do it

- **Effect ships the check.** `Types.IsUnion<T>` in effect 4.1.3 (the lockfile's version), at
  `node_modules/effect/dist/Types.d.ts:932`: `[T] extends [UnionToIntersection<T>] ? false : true`. Its own doc example is
  `IsUnion<"a" | "b">` is `true`, `IsUnion<string>` is `false`. The repo already uses it the same way, to say a name must be
  one literal: `kalfa/program/src/State.ts:58` and `kalfa/program/src/Program.ts:69`. No new helper is needed.
- **TypeScript's own rule** is why the bug exists: a conditional type on a naked type parameter distributes over a union
  (TypeScript handbook, "Distributive Conditional Types"), and `unknown | X` is `unknown`. `GitHub.Pageable` already guards
  the `Op` level against this with the intersection trick; the `R` level had no guard.
- **Elm and OTP** have no say here: this is a compile-time check of a TypeScript signature, not a state machine or a process.

## What is settled, and what it decides here

`rg -il "pageable|widened route|AnyRoute"` and `rg -il "refused|ts-expect-error|type law"` over `.kalfa/decisions`,
`.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` find nothing on this check; the hits are about unrelated paging (1883)
or general Effect shapes. The rule comes from the 1946 plan, `.kalfa/quests/kalfa-github-pages-PLAN.md:362`: "a widened
`GitHub.AnyRoute` does not" compile. This plan makes the code meet it.

## The shape

### `kalfa/github/src/internal/Check.ts` (the one product change)

```ts
import type { Option, Schema, Types } from "effect";

/**
 * `unknown` when `pages` may read the route: one route name, a GET, with a declared success and no 2xx without a body.
 * Otherwise a readable refusal, so an argument typed `Op & Pageable<Op>` stops compiling. A route typed over several route
 * names (a widened `AnyRoute`) is refused as a whole: read name by name, the GETs it holds would let it through.
 */
export type Pageable<R extends RouteName, S extends Schema.Constraint> =
  Types.IsUnion<R> extends true
    ? Refused<"pages reads one route, and a route typed over several route names says nothing of its method or its answer">
    : R extends `GET ${string}`
      ? [S] extends [never]
        ? Refused<"pages reads an answer, so the route must declare a success">
        : [Bodiless<R>] extends [never]
          ? unknown
          : Refused<"pages reads a body on every page, and this route has a 2xx with none">
      : Refused<"pages sends the same request once per page, so only a GET can be read as pages">;
```

`R` is not the checked type in `Types.IsUnion<R> extends true`, so that branch does not distribute; the old body below it
does, but by then `R` is one name. This was run as a temporary edit: the whole package still compiles (every existing
`@ts-expect-error` still used, the two-GET union `both` still compiles), and `tsc` took 6.4 s against 6.2 s before, so the big
`RouteName` union costs nothing measurable. The refusal reads:

```text
Argument of type 'AnyRoute' is not assignable to parameter of type 'AnyRoute & Refused<"pages reads one route, and a route
typed over several route names says nothing of its method or its answer">' ...
```

Why "several names" and not the ticket's `RouteName extends R` (only the full union): a route typed over two GET names with
an answer passes the method and answer checks name by name and would get through the narrower check. Both are a type with
nothing to say which request is sent. Refusing every union of names is the same rule `GitHub.Pageable` already applies to a
union of routes, one level down. The two-GET union of _routes_ (`either ? ListCheckRuns : ListBranches`) stays allowed: each
member has one name.

Why in `Check.Pageable` and not `GitHub.Pageable`: `Refused` lives in `Check.ts` and is not exported, and every other
refusal text is there. `GitHubTest.pages` reads `GitHub.Pageable`, so the fake gets the fix too.

### `kalfa/github/src/GitHub.ts` (docs only)

`Pageable`'s doc block: "nothing for one GET route with a declared answer and no 2xx without a body". Its **Details** gains one
sentence: "A route typed over several route names, such as a widened `AnyRoute`, is refused as a whole." `pages`'s
**Details**: "Only a GET with a declared success and no 2xx without a body compiles" becomes "Only one GET route with ...".

### `kalfa/github/src/TestGitHub.ts` (docs only)

`pages`'s **Details**: "A route that is not a GET with a declared answer does not compile" becomes "A route that is not one GET
route with a declared answer, a widened one included, does not compile".

### `kalfa/github/README.md`

"Which routes." bullet (line 121): add "A route typed over several route names, such as `GitHub.AnyRoute`, does not compile
either." The fake's `pages(op, list)` bullet (line 353) needs no change: "only a GET with a declared answer compiles" stays true.

### The laws, as written (sketch)

T20, in `pagesType` of `kalfa/github/src/GitHub.types.test.ts`:

```ts
const pagesType = (
  either: boolean,
  widened: GitHub.AnyRoute,
  wideInput: GitHub.Input<GitHub.AnyRoute>,
  twoNames: GitHub.Route<
    typeof GET_BRANCH | typeof CHECK_RUNS, // two GET names, each with an answer: any two GET routes the vectors hold
    Schema.Array<Schema.Unknown>,         // the builder picks a real answer Schema both names accept
    Schema.Struct<Record<never, never>>,
    never,
    "json",
    "login"
  >,
  twoInput: GitHub.Input<typeof twoNames>,
) => {
  // ...
  // @ts-expect-error a widened route says nothing of its method or its answer, even with an input as wide as it
  const loose = GitHub.pages(widened, wideInput);
  // @ts-expect-error a route typed over two GET names says nothing of which is sent
  const twoGets = GitHub.pages(twoNames, twoInput);
```

The old `GitHub.pages(widened, { params })` line goes: its only error is the input. The builder picks `twoNames`'s two names
and Schemas from `kalfa/github/src/Octokit.test-support.ts` so that, with the new branch planted out, the line compiles
(it is red then only through `Pageable`); the vectors' constants are `as const` texts, so `typeof` gives the literal.

T21, in `pagesFake` of `kalfa/github/src/TestGitHub.types.test.ts`:

```ts
const pagesFake = (widened: GitHub.AnyRoute, wideList: readonly [GitHubTest.Answered<GitHub.AnyRoute>]) => {
  // ...
  // @ts-expect-error a POST route has no pages
  const post = GitHubTest.pages(CreatedIssue, [{ number: 1 }]);
  // @ts-expect-error a widened route has no pages either
  const loose = GitHubTest.pages(widened, wideList);
```

A temporary run showed `GitHubTest.pages(widened, wideList)` red only on the route, so `wideList` is a fair input.

Each law's plant comment at the top of its helper names the new plants (below).

## One value traced: `GitHub.pages(widened, wideInput)`

1. `Op` is inferred as `GitHub.AnyRoute`, `Route<RouteName, Schema.Constraint, ...>`. Not a union of routes.
2. `GitHub.Pageable<AnyRoute>`: the outer conditional matches once, `R = RouteName`, `S = Schema.Constraint`.
3. Today: `Check.Pageable<RouteName, Constraint>` distributes over about a thousand names; GET names with a success give
   `unknown`, so the union is `unknown`, the parameter is `AnyRoute & unknown`, which is `AnyRoute`, and the call compiles.
4. After: `Types.IsUnion<RouteName>` is `true`, so `Check.Pageable` is the one `Refused<"pages reads one route, ...">`. The
   parameter is `AnyRoute & Refused<...>`, `widened` lacks the refusal's key, and the call is a compile error naming why.
5. For `ListCheckRuns`, `R` is one literal, `IsUnion` is `false`, and steps run as before: `unknown`, compiles.

## Generators

These are compile-time laws, checked by `tsc` over fixed lines; generated inputs do not apply to types. Each class is one line.

- (a) a fully widened route, `GitHub.AnyRoute`, with an input typed `GitHub.Input<GitHub.AnyRoute>`, so nothing but the route
  can be refused.
- (b) a route typed over two GET names that each declare an answer and have no 2xx without a body: it passes the method,
  answer and body checks name by name, and reaches only the new one-name check.
- (c) the fake's pages on a widened route, with a list typed `readonly [GitHubTest.Answered<GitHub.AnyRoute>]`.
- (d) the fake's pages on a POST route, with exactly two arguments, so only `Pageable` can refuse it.

## Laws

| Law                                                                                                                                                                                    | Kind | Generated inputs              | Plant (product code), and what goes red                                                                                                                                                | File                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| T20, amended: `GitHub.pages` does not compile on a widened `GitHub.AnyRoute` even with an input as wide (a), nor on a route typed over two GET names (b); every earlier T20 line holds | type | no, type law over fixed lines | drop the `Types.IsUnion<R>` branch from `Check.Pageable`: (a) and (b) compile, red (proven for (a) on main); refuse only the full union (`[RouteName] extends [R]`): (b) compiles, red | kalfa/github/src/GitHub.types.test.ts     |
| T21, amended: `GitHubTest.pages` does not compile on a POST route given two arguments (d), nor on a widened route (c); every earlier T21 line holds                                    | type | no, type law over fixed lines | `op: Op` in place of `op: Op & GitHub.Pageable<Op>` in `GitHubTest.pages`: (d) and (c) compile, red (proven for (d)); drop the `Types.IsUnion<R>` branch: (c) compiles, red            | kalfa/github/src/TestGitHub.types.test.ts |

Both are type laws, not lint or test: they guard a signature, and only the compiler reads it. They run under the package's
`typecheck` (`tsc --noEmit -p .`), which `turbo run typecheck --affected` and CI run.

## Files

| File                                      | Slice | Product lines expected | What changes                                                                               |
| ----------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------ |
| kalfa/github/src/GitHub.types.test.ts     | laws  | tests                  | T20: two parameters and two lines in `pagesType`, the old widened line goes, plant comment |
| kalfa/github/src/TestGitHub.types.test.ts | laws  | tests                  | T21: drop `{ status: 201 }`, two parameters and one line in `pagesFake`, plant comment     |
| kalfa/github/src/internal/Check.ts        | build | 4                      | `Types` import, the one-name branch, doc block                                             |
| kalfa/github/src/GitHub.ts                | build | 3                      | `Pageable` and `pages` doc blocks                                                          |
| kalfa/github/src/TestGitHub.ts            | build | 1                      | `pages` doc block                                                                          |
| kalfa/github/README.md                    | build | 1                      | "Which routes." bullet                                                                     |

No file in `kalfa/codehost` changes.

## Size

1. **Laws.** T20 and T21 as above. Red on main: T20's `loose` and `twoGets` and T21's `loose` directives are unused (the calls
   compile). T21's `post` line is green on main and stays green. About 20 test lines. Lands whole as the laws commit.
2. **Build.** `Check.Pageable`'s branch, then the doc blocks and README. About 9 product lines. Green: the package's
   `typecheck`, `pnpm lint`, then `turbo run test typecheck --affected` (it reaches `kalfa/codehost`).

Under an agent hour for both.

## New names

None for a glossary. The refusal text is an error message, not a domain word.

## What this cannot tell us

- Whether some other wide type (a `Route` with `R` typed `RouteName` and a concrete Schema, built by a cast) has a path this
  misses. The rule is now "one name", so any union of names is refused, but a cast past the types still reaches run time,
  where `paged` dies on a non-GET and nothing guards a GET whose answer was cast. That run-time guard (G7) is unchanged.
- The type laws prove the lines are red; they do not prove each is red for only one reason. The plants above are how the
  builder and review check that, and they must be run, not read.

## Open questions

None for the owner. Calls made here:

- Refuse any union of route names, not only the full `RouteName` the ticket names. Sure at about 90%: the narrower check lets a
  two-name route through, and the wider one is the rule `GitHub.Pageable` already applies to unions of routes.
- Put the branch in `Check.Pageable`, beside the other refusals, not in `GitHub.Pageable`. Sure at about 90%: `Refused` is
  there, and the fake reads it through `GitHub.Pageable` for free.
- Use effect's `Types.IsUnion`, not a hand-written check. Sure at about 95%: installed, documented, already used in
  `kalfa/program`.
- The ticket's doubt about a readable message is answered: the run above shows the refusal text in the error.

## Findings

- `kalfa/permissions/src/internal/declare.ts:12` hand-writes an `IsUnion` while the package depends on effect, which ships
  `Types.IsUnion` (`node_modules/effect/dist/Types.d.ts:932`). Not a bug: both say `false` for `never` and for one literal, and
  `true` for a union. A duplicate helper only; outside these tickets.
- `GitHub.Pageable` (`kalfa/github/src/GitHub.ts:635`) hand-writes the union-to-intersection step that effect ships as
  `Types.UnionToIntersection` (`node_modules/effect/dist/Types.d.ts:232`). Same behavior; a possible tidy, not a fix, and not
  done here so the diff stays on the two tickets.
