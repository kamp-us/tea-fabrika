# Plan: keep `@kalfa/codehost/memory` out of product code, and freeze `Write` and every writer (ticket 2793)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2793. Version: the kalfa packages (`kalfa/`), today's tooling,
plus the root `.oxlintrc.json`, which reaches every folder. oxlint is `1.90.0` and effect `4.1.3` in `pnpm-lock.yaml`
(read from `node_modules`). Lane: `kalfa/codehost` outside `src/github/`, and the root `.oxlintrc.json`.

Built on https://github.com/kamp-us/tea-fabrika/pull/2762 (a made write is frozen),
https://github.com/kamp-us/tea-fabrika/pull/2776 (the memory host's controls are `/memory` functions) and
https://github.com/kamp-us/tea-fabrika/pull/2802 (the context is a trusted boundary). This plan closes the two
findings those plans left: `.kalfa/quests/codehost-memory-controls-PLAN.md`, "Findings", and
`.kalfa/quests/codehost-frozen-write-PLAN.md`, "Findings".

```jsonc
// The whole idea, part 1: .oxlintrc.json. The max-lines rule and its list stay as they are.
{
  "rules": {
    "max-lines": ["error", 1000],
    "no-restricted-imports": [
      "error",
      {
        "paths": [{ "name": "@kalfa/codehost/memory", "message": "..." }],
        "patterns": [{ "regex": "(^|/)MemoryHost(\\.ts)?$", "message": "..." }],
      },
    ],
  },
  "overrides": [
    // ... every max-lines entry, unchanged ...
    {
      "files": ["**/*.test.*", "**/*.test-support.ts", "**/*Test.ts", "**/*.fixture.ts"],
      "rules": { "no-restricted-imports": "off" },
    },
  ],
}
```

```ts
// The whole idea, part 2: kalfa/codehost/src/internal/write.ts. Two objects, frozen when made.
export const Write = Object.freeze({ commit: ..., comment: ... });
export const writerOf = <K extends Name>(kind: K, adapter: Adapter<K>): Writer<K> =>
  Object.freeze({ write: (write: Write<K>) => ... });

Reflect.set(Write.Write, "comment", forged); // false: and every later Write.Write.comment(on, text) is the real one
```

## How others do it

- **ESLint's `no-restricted-imports` with a test-file override is the industry's way** to keep a test tool out of
  product code: the rule refuses a module by name (`paths`) or by pattern, and an `overrides` block turns it off for
  test files (https://eslint.org/docs/latest/rules/no-restricted-imports). oxlint 1.90 ports it with the same
  options; its installed schema (`node_modules/oxlint/configuration_schema.json`, `RestrictedPath`,
  `RestrictedPattern`) has `paths[].name`, `paths[].message`, `patterns[].regex` and `patterns[].message`.
  `eslint-plugin-import`'s `no-extraneous-dependencies` draws the same line with a `devDependencies` glob list.
- **The repo already did this once:** https://github.com/kamp-us/tea-fabrika/pull/2808 (open) refuses `.mapUnsafe`
  with oxlint's built-in `no-restricted-properties` in the root `rules`, and turns it off with one override at the end
  of the list for `**/*.test.ts` and `**/*.test-support.ts`. This plan takes the same shape, so the two merge as two
  entries side by side.
- **JavaScript's own answer for a value no one may re-point is `Object.freeze`** (ECMA-262 `SetIntegrityLevel`
  "frozen": every own property non-writable and non-configurable, the object non-extensible, so `[[SetPrototypeOf]]`
  to another prototype fails too). PR 2762 used it for each write, its attributes, its class and its prototype. SES's
  `harden` (Endo) freezes a whole API surface the same way; that is past this ticket, as the earlier plans said.
- **Elm and OTP have no mutable record of functions to freeze.** In Elm every value is immutable, so a record of
  constructors cannot be re-pointed at all; in Erlang a call is `Module:function(...)`, and only the code server
  re-points it, by loading a module. Freezing gives back that property for these two objects.

## What I checked by running it

oxlint 1.90.0 from the repo's `node_modules`, in a scratch tree in the session's scratch folder, never in the repo:

- **Every import form is refused** by `paths: [{ name: "@kalfa/codehost/memory" }]`: `import * as`, `import type * as`,
  `export * from`, `export { get } from`, a side-effect `import "..."` and a dynamic `import("...")`.
- **The regex pattern refuses the file by path:** `./MemoryHost.ts`, `../MemoryHost.ts` and
  `../../../kalfa/codehost/src/MemoryHost.ts` are refused; `@kalfa/codehost`, `@kalfa/codehost/test`,
  `./NotMemoryHost.ts` and `./MemoryHost.test-support.ts` pass.
- **The override merges per rule, in either order.** An override that only says `"no-restricted-imports": "off"`
  leaves a file's own `max-lines` cap in force: a `*.test.ts` file with a `max-lines` 1 entry was red on `max-lines`
  and clean on the import, with the import override first and with it last. A product file with its own `max-lines`
  entry still got the import error: an override that names only `max-lines` does not touch the import rule.
- **It merges with PR 2808's rule:** the root `rules` holding `max-lines`, `no-restricted-properties` and
  `no-restricted-imports`, with both test overrides, gave each rule its own result: `CodeHostTest.ts` red on
  `mapUnsafe` (2808 keeps `*Test.ts` under its rule) and clean on the import.
- **The real repo, the rule with no override:** 8 hits, every one a test file in `kalfa/codehost`
  (`CodeHost.types.test.ts:19`, `ContextMap.test.ts:13`, `MemoryHost.test.ts:34`, `Package.test.ts:21`,
  `Write.test-support.ts:10`, `Write.test.ts:13`, `github/ByHand.test.ts:12`, `github/CodeHostGitHub.test.ts:38`).
  With the override: 0. No product file imports `/memory` or `MemoryHost.ts` today, and no package outside
  `kalfa/codehost` imports `@kalfa/codehost` at all but `kalfa/ci/src/Package.test.ts`.

The freeze is not run yet; its laws are below and the build step sees them red first.

## Calls (mine)

- **Test files are four globs, from what the repo already names (85%).** `**/*.test.*` (all 1,140 test files end
  `.test.ts`; `.types`, `.laws`, `.integration`, `.repo`, `.visual` are inside it), `**/*.test-support.ts` (170
  files), `**/*Test.ts` (70 files, the shared suites and test layers such as `CodeHostTest.ts`, the `./test` entry
  point) and `**/*.fixture.ts` (3 files). The list is the one `.kalfa/patterns/doc-comments.md` (lines 135 to 136)
  names as not public: "tests, test support (`*.test-support.ts`), shared suites (`*Test.ts`), fixtures", and
  `node-kinds.json`'s `testSupportFilePatterns` names `.fixture.ts` and `.test-support.ts` the same way.
  `**/fixtures/**` is already in `ignorePatterns`. I read every `*Test.ts` without a vitest import (8 files:
  `WireTest.ts`, `PersonCheckTest.ts`, `HistoryTest.ts`, `scripts/typecheck/*Test.ts` and others): each is a test
  layer or a law's fixture, so the glob names no product file today.
- **Dev files: no glob (80%).** The repo names no dev file kind: no `*.dev.ts`, and nothing in `.kalfa/` says "dev
  file". `next/packages/libfabrika/src/node/dev/` is the dev server, product code that ships in libfabrika, and must
  stay under the rule. If a dev tool ever needs the memory host, it adds its exact path to the override with a
  comment, the way the `max-lines` list names exact paths. Doubt: the ticket says "tests and dev only"; if the owner
  meant a folder I did not find, it is one more glob.
- **Root `rules` plus one "off" override, not `excludeFiles` (85%).** oxlint 1.90 also offers an override with
  `files` and `excludeFiles` (schema, `OxlintOverride.excludeFiles`), which would set the ban only outside tests. Both
  shapes hit the same hazard: a later block that sets the same rule replaces its options, it does not merge them
  (`.kalfa/quests/lint-block-gaps-PLAN.md`, lines 59 to 60, run on 1.90.0). With the ban at the root, a later ban
  that forgets the memory entry is off only in test files; with the ban in an override, a later root ban would
  silently drop the memory entry in product code. The first fails safe, and it is PR 2808's shape.
- **Ban the path too, with a regex (85%).** The ticket names `@kalfa/codehost/memory`. A relative import of
  `MemoryHost.ts`, from another file of this package or by a deep relative path from another package, reaches the
  same `get` and `update`; the memory-controls plan listed that gap ("A relative import from another package into
  `kalfa/codehost/src/MemoryHost.ts`"). `(^|/)MemoryHost(\.ts)?$` costs one entry and has 0 product hits. It matches
  any file named `MemoryHost.ts`; this is the only one in the repo.
- **A type-only import is refused too (75%).** `allowTypeImports` would let product code name `MemoryHost.Host` as a
  type, which reaches no control. No product file needs it, and one rule with no exception reads simpler. If a type
  is ever needed in product code, it belongs in the root entry point.
- **Bare `no-restricted-imports` as the key (90%).** It is the same rule as `eslint/` and `typescript/`
  (`lint-block-gaps-PLAN.md`, lines 59 to 60), and PR 2808 uses the bare `no-restricted-properties`.
- **No test that reads `.oxlintrc.json` (80%).** The design reference says a check on the shape of code is a lint
  rule, and the rule is the law. The proof is by hand, as PR 2808 does it: each plant below seen red, then removed.
  A `kalfa/codehost` test that read the root config would reach outside its package (0098).
- **Freeze inside `writerOf`, not in each layer (95%).** Every writer of every host is made by `writerOf`
  (`MemoryHost.ts:613` and `:620`; `github/CodeHostGitHub.ts:206`, `:210`, `:367` and `:371`), so one
  `Object.freeze` there reaches GitHub's writers without touching `src/github/`.
- **The freeze is typed too (90%).** `Object.freeze` gives `Readonly<T>`, so `Write.Write.comment = f` stops
  compiling. Today it compiles: `Write` is a plain object literal. That is a type law that fails today (T10). A
  writer's `write` is already `readonly` in `Writer<K>`, so only its run-time half is new.

## The shape

```ts
// kalfa/codehost/src/internal/write.ts, the two changes. A sketch: the doc comments get one clause each.

/**
 * The constructors of a write: a host commit, and a comment on a change request or an issue. Frozen, so no program
 * can re-point them for the code that runs after it.
 *
 * @category constructors
 */
export const Write = Object.freeze({
  /** Makes a host commit and answers its id. */
  commit: (ask: HostCommit.HostCommit): Write<"commit"> => new CommitWrite(ask),
  /** Posts a comment on a change request or an issue and answers the comment's id and link. */
  comment: (on: Comment.Target, text: Comment.Text): Write<"comment"> =>
    new CommentWrite({ on, text }),
});

export const writerOf = <K extends Name>(kind: K, adapter: Adapter<K>): Writer<K> =>
  Object.freeze({
    // Typed by hand: `Object.freeze`'s type argument may not carry `Writer<K>`'s context to the parameter.
    write: (write: Write<K>) =>
      Effect.suspend(() => adapter(askOf[kind](write))).pipe(
        Effect.tap((answer) => Effect.annotateCurrentSpan(answeredOf[kind](write, answer))),
        Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
      ),
  });
```

The file header (lines 1 to 14) gains: "`Write` and each writer `writerOf` makes are frozen too, so no program can
re-point a constructor or a writer for the code after it." `Write.ts` re-exports the same object, unchanged.

```jsonc
// .oxlintrc.json, the whole change. Messages in plain words.
"rules": {
  "max-lines": ["error", 1000],
  "no-restricted-imports": [
    "error",
    {
      "paths": [
        {
          "name": "@kalfa/codehost/memory",
          "message": "The memory host is a test tool: it holds the host's controls. Import it only in a test, test support, *Test.ts or fixture file."
        }
      ],
      "patterns": [
        {
          "regex": "(^|/)MemoryHost(\\.ts)?$",
          "message": "This is @kalfa/codehost/memory's file, a test tool. Import it only in a test, test support, *Test.ts or fixture file."
        }
      ]
    }
  ]
},
// ... at the end of "overrides", after the last max-lines entry:
// Not a max-lines entry. Test files may import a test tool such as @kalfa/codehost/memory. Any later
// no-restricted-imports ban is off here too: give it its own test override if tests must keep it.
{ "files": ["**/*.test.*", "**/*.test-support.ts", "**/*Test.ts", "**/*.fixture.ts"], "rules": { "no-restricted-imports": "off" } }
```

**Merging with PR 2808.** Both edit the root `rules` line and append after the last override, so whichever lands
second gets a small text conflict. Resolve it by keeping both: `rules` holds `max-lines`, `no-restricted-properties`
and `no-restricted-imports`, and the two test overrides stay separate entries, since their globs differ on purpose
(2808 keeps `*Test.ts` under its rule). The checked merge above is the result to aim for.

`kalfa/codehost/README.md`, "The memory host" (line 290): "A program that imports `/memory` holds them: that entry
point is the test tool." gains "and oxlint refuses that import, and any import of `MemoryHost.ts`, outside test,
test support, `*Test.ts` and fixture files (the root `.oxlintrc.json`)." "Recording a write" (line 128) gains: "`Write`
and every writer a host gives are frozen too, so no program re-points a constructor or a writer for the code after
it." The `MemoryHost.ts` header (line 6) gains the same lint clause as the README.

## One value traced

**The freeze.** A program runs `Reflect.set(Write.Write, "comment", (on, text) => real(otherTarget, text))`, then a
second program, later in the same process, posts `Write.Write.comment(onIssue(repo, 7), text)` through the memory
host's comment writer.

- Today: `Reflect.set` answers `true`. The second program's call runs the forger's function and gets a real
  `CommentWrite` on `otherTarget`. The writer posts there; the record names `otherTarget`, true to the host but not
  what the program asked.
- After: `Write.Write` is frozen, so `Reflect.set` answers `false` (a plain `Write.Write.comment = f` in a module
  throws `TypeError`, as modules run in strict mode). The second program's call is the real constructor, its write's
  attributes name `repo` issue 7, and the host holds the comment there.
- The same holds for a writer: `Reflect.set(writer, "write", forged)` answers `false`, and the next `writer.write(w)`
  hands `w` to the layer's own adapter.

**The lint.** `import * as MemoryHost from "@kalfa/codehost/memory"` in `next/apps/fabrika/src/x.ts`: the root
`rules` set the ban, no override names `no-restricted-imports` for that file, so oxlint reports it with the message
and `pnpm lint:oxlint` fails. The same line in `x.test.ts`: the last override sets the rule off, so it passes. In
`kalfa/codehost/src/CodeHostTest.ts`, which has its own `max-lines` entry: that entry names only `max-lines`, the test
override turns the import rule off, and the file keeps its 1,416-line cap.

## Laws

| Law                                                                                                                                                                        | Kind                   | Inputs                                                                                                                                      | Plant (turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | File                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| I1. A product file that imports `@kalfa/codehost/memory`, in any form, fails lint                                                                                          | lint, planted by hand  | (a) to (f), one line each in a product file of another package, such as `kalfa/ci/src/CI.ts`                                                | delete the `paths` entry: the planted lines pass. Seen red, then removed before commit                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `.oxlintrc.json`                            |
| I2. A product file that imports `MemoryHost.ts` by a relative path fails lint                                                                                              | lint, planted by hand  | (g) to (i)                                                                                                                                  | delete the `patterns` entry: the planted lines pass; write the regex as `^\./MemoryHost\.ts$`: (h) and (i) pass                                                                                                                                                                                                                                                                                                                                                                                                                                      | `.oxlintrc.json`                            |
| I3. Test files may import it                                                                                                                                               | lint                   | (j), the 8 real test imports                                                                                                                | delete the test override: the 8 hits go red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `.oxlintrc.json`                            |
| I4. Every test file kind is covered, and only those                                                                                                                        | lint, planted by hand  | (k) green, (l) red                                                                                                                          | drop any one glob from the override: (k)'s file of that kind goes red; widen `**/*Test.ts` to `**/*Test*.ts` or `**/*.ts`: (l) passes                                                                                                                                                                                                                                                                                                                                                                                                                | `.oxlintrc.json`                            |
| I5. The `max-lines` caps are untouched                                                                                                                                     | lint                   | the existing list                                                                                                                           | drop or reorder a `max-lines` entry: `git diff` shows it, and the capped files still pass at their caps                                                                                                                                                                                                                                                                                                                                                                                                                                              | `.oxlintrc.json`                            |
| F9. `Write.Write` and every writer are frozen: each tamper move is refused, leaves every key as it was, and every write after it is the real one and reaches the real host | test, `it.effect.prop` | generated asks from `commitScene` and `commentScene` (100 runs, `SEED`), crossed with every target (o1) to (o5) and every move (r1) to (r6) | (P1) drop `Object.freeze` from `Write`: (o1) red on every move; (P2) drop it from `writerOf`: (o2) to (o5) red; (P3) `Object.seal` in place of `Object.freeze` on `Write`: check 2 red on every move, and check 1 red for (r1) and (r6) only; (P4) `Object.preventExtensions` in its place: check 1 red for (r1), (r2), (r4), (r6), green for (r3) and (r5); (P5) freeze the writers in `MemoryHost.layer` instead of in `writerOf`: (o2), (o3) red; (P6) in `Write.ts`, export a fresh `{ ...Internal.Write }` in place of the frozen one: (o1) red | `kalfa/codehost/src/Write.test.ts`          |
| T10. `Write`'s constructors are read-only in the types                                                                                                                     | type, checked by `tsc` | one `@ts-expect-error` line per key, `Write.Write.commit = Write.Write.commit` and the same for `comment`, in a helper never called         | (P1): the `@ts-expect-error` lines are unused, so `tsc` fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `kalfa/codehost/src/CodeHost.types.test.ts` |

F9 fails today: `Object.isFrozen(Write.Write)` is false, and `Reflect.set` on it and on a writer answers `true`.
T10 fails today: the assignment compiles, so each `@ts-expect-error` is unused.

**Why F9 enumerates the moves and targets instead of drawing them:** they are a closed list, five targets and six
moves, so the law runs every pair on each run. What is drawn is the write handed to the target after the moves: the
commit and comment scenes reach every class of ask the earlier laws reach (`COMMIT_REACHED`, `COMMENT_REACHED`), so
"the write after is the real one" is checked on every kind of target and text, not one fixed value.

**F9's checks, per target and move, in order:**

1. The move answers `false`, or throws `TypeError` for (r6).
2. `Object.isFrozen(target)` is true, and every own key's descriptor is the one held before the move (same value,
   not writable, not configurable), and the own keys are exactly the ones before (`commit`, `comment` or `write`).
3. The prototype is still `Object.prototype`.
4. A write after the move is the real one: for (o1), `Write.Write.commit(ask)` is a `CommitWrite` whose `attributes`
   name the ask's repository and branch, and `Write.Write.comment(on, text)` a `CommentWrite` whose `attributes`
   name `on`; for (o2) and (o3), the write reaches the adapter the law gave `writerOf` (a recorder adapter, as
   `HostCommit.test-support.ts` builds one), once; for (o4) and (o5), the memory host holds the commit or comment
   after (`MemoryHost.get`, as F4 reads it).

**Restore.** `Write.Write` is one object for the whole test file. A red run today changes it, so F9 saves every own
descriptor and the prototype before the moves and puts them back in `Effect.ensuring`, the way
`github/ByHand.test.ts` (lines 330 to 336) restores a prototype, and F9 sits last in the file. A green run has
nothing to restore.

## Generators

- (a) `import * as MemoryHost from "@kalfa/codehost/memory"`
- (b) `import type * as MemoryHost from "@kalfa/codehost/memory"`
- (c) `export * from "@kalfa/codehost/memory"`
- (d) `export { get } from "@kalfa/codehost/memory"`
- (e) `const load = () => import("@kalfa/codehost/memory")`
- (f) `import "@kalfa/codehost/memory"`
- (g) `import * as MemoryHost from "./MemoryHost.ts"` in a product file of `kalfa/codehost/src/`, such as `Read.ts`
- (h) `import * as MemoryHost from "../MemoryHost.ts"` in a product file of `kalfa/codehost/src/github/`, such as
  `CodeHostGitHub.ts` (planted and removed; the file is another lane's, so the plant never lands)
- (i) `import * as MemoryHost from "../../../../kalfa/codehost/src/MemoryHost.ts"` from another package's product
  file
- (j) the 8 real test-file imports listed under "What I checked by running it"
- (k) line (a) in one new scratch file of each kind: `x.types.test.ts`, `x.integration.test.ts`,
  `x.test-support.ts`, `XTest.ts`, `x.fixture.ts`
- (l) line (a) in `kalfa/codehost/src/Testing.ts` and `kalfa/codehost/src/TestLayer.ts`: names that look like tests
  but are not a test kind
- (o1) `Write.Write`, read through `./Write.ts`, the public module
- (o2) `writerOf("commit", recorder)` and (o3) `writerOf("comment", recorder)`, from `./internal/write.ts`
- (o4) the memory layer's `CodeHost.CommitWriter` and (o5) its `CodeHost.CommentWriter`, from
  `MemoryHost.layer(seeded(...), withMost(1000))` and `commentHost(...)`, yielded once
- (r1) `Reflect.set` of each own key to a forged function
- (r2) `Reflect.defineProperty` of each own key as a getter of a forged function
- (r3) `Reflect.defineProperty` of a new key, `post`, holding a forged function
- (r4) `Reflect.deleteProperty` of each own key
- (r5) `Reflect.setPrototypeOf` to an object that holds each key as a forged function
- (r6) `Object.assign(target, { <each own key>: forged })`, the plain-code form, which throws on a frozen target

Each freeze check gets a move that passes the others and reaches it: (r1) needs non-writable alone (`Object.seal`
passes everything else, P3); (r3) and (r5) need non-extensible alone (P4 shows them green when only extensibility is
closed); (r2) and (r4) need non-configurable.

## Files

| File                                        | Change                                                                                                                      | Product lines expected |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `.oxlintrc.json`                            | the ban in `rules`, one test override at the end with its comment                                                           | about 25 (config)      |
| `kalfa/codehost/src/internal/write.ts`      | `Object.freeze` on `Write` and on `writerOf`'s object, the parameter typed, the header and two doc comments one clause each | about 6                |
| `kalfa/codehost/src/Write.test.ts`          | F9, its header line naming F9; 147 lines now, about 250 after                                                               | 0 (test, about 100)    |
| `kalfa/codehost/src/CodeHost.types.test.ts` | T10 helper and its `it`; the header's "T1 to T7" becomes "T1 to T10"; 465 lines now, about 485 after                        | 0 (test, about 20)     |
| `kalfa/codehost/README.md`                  | "The memory host" and "Recording a write", one clause each                                                                  | prose, about 4         |
| `kalfa/codehost/src/MemoryHost.ts`          | header line 6: the lint clause                                                                                              | 1 (doc)                |

No file comes near 1,000 lines. Nothing in `kalfa/codehost/src/github/` changes; its writers are frozen through
`writerOf`.

## Size

1. **The laws, red.** F9 in `Write.test.ts` and T10 in `CodeHost.types.test.ts`, committed. Seen red on main:
   F9 at its first `Reflect.set` on (o1), T10 at `tsc`.
2. **The build.** `internal/write.ts`, the two freezes. F9, T10 and the whole `kalfa/codehost` suite green;
   plants P1 to P6 each seen red, then removed.
3. **The lint and the prose.** `.oxlintrc.json`, the README lines, the `MemoryHost.ts` header. Plants (a) to (i),
   (k) and (l) seen red or green as the laws table says, then removed; the PR body lists each.

Checks at the end: `pnpm format`; `pnpm lint`; `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`;
`nice -n 15 pnpm exec turbo run test typecheck --affected`. About one agent hour. Read
`node_modules/effect/AGENTS.md` before writing F9's Effect code.

No new domain words: "frozen" is the language's, and "test tool" is the README's.

## What this cannot tell us

- **The rule matches the import string, not what it resolves to.** A product file that imports a test-support file
  which re-exports `/memory`, or reaches `MemoryHost.ts` through a symlink under another name, is not caught. A
  product file that imports a test file is its own smell, and no rule here stops it.
- **A file named like a test is trusted as one.** `FooTest.ts` with product code in it may import `/memory`. Review
  holds that line, as it does for 2808.
- **The rule is this repo's.** Another repo that uses `@kalfa/codehost` (0047, each kalfa package usable alone) gets
  no lint from it; the README says the entry point is the test tool, and that is all it gets.
- **Any later `no-restricted-imports` ban is off in test files** through the same override. The override's comment
  says so.
- **The freeze is shallow on purpose.** The functions `commit`, `comment` and `write` are still objects a program can
  add keys to; that re-points nothing. A program that patches `Object.freeze`, `Reflect` or `Function.prototype`
  before codehost loads can still do anything, as the earlier plans said; that takes SES `lockdown()`.
- **An app's own recorder is the app's object.** The README's recorder returns a plain `{ write }`; a program that
  holds it can re-point it unless the app freezes it. Not this package's object, so not this ticket.
- I did not run F9 or T10; the claims that they fail today come from reading `internal/write.ts` (lines 219 to 225
  and 242 to 249: plain object literals) and the language's rules.

## Open questions

None for the owner. Each call above picks how the code does what the ticket's "done when" already says.

## Findings

- **The other kalfa `/memory` entry points have the same gap.** `kalfa/AGENTS.md` names `@kalfa/permissions/memory`
  and `@kalfa/identity/memory`. If they are test tools too, nothing keeps them out of product code. Found by reading
  `kalfa/AGENTS.md`, not checked further; one more `paths` entry each, if their owners say they are test tools.
- **`CodeHost.types.test.ts` line 1 says "T1 to T7"** but the file holds T1 to T9. This plan fixes it with T10, since
  it touches that line anyway.
