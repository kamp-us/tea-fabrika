# @kalfa/quality

Our testing, linting and formatting tooling, one subpath per tool: `@kalfa/quality/vitest`, the test helpers,
`@kalfa/quality/oxlint`, the Effect lint rules, `@kalfa/quality/oxfmt`, the shared formatter settings, and
`@kalfa/quality/tsconfig`, the TypeScript base every package extends. The package
is private, imports no product code and no path into the repo (lint holds that), and reads every repo-specific value as
data from its edge.

## Lint rules

`@kalfa/quality/oxlint` is one oxlint plugin that holds eleven rules for Effect code. It imports no other kalfa
package and no path into any repo (lint holds that), so a repo can load it alone. Its rules assume Effect v4: they
ban `Context.Tag`, `Context.GenericTag` and `Effect.Service` because v4 has none of them.

### Load it

```jsonc
// .oxlintrc.json
{
  "jsPlugins": ["@kalfa/quality/oxlint"],
  "rules": {
    "@kalfa/quality/no-promises": "error",
    "@kalfa/quality/no-hand-tag": ["error", { "allow": ["src/ledger/Log.ts"] }],
  },
}
```

The plugin is named `@kalfa/quality`, so a rule reads `@kalfa/quality/<rule>` in a config and in a disable comment, and
its code prints as `@kalfa/quality(<rule>)`. The name matches the package that ships it, so a reader who sees the code
knows what to install, and it leaves `kalfa/` free for other kalfa plugins. A config can still rename the plugin locally
with oxlint's alias form, and a rule's message then names the rule the way the config wrote it.

Oxlint resolves the specifier through `node_modules`, so the package has to be linked there. The package ships
TypeScript, which Node strips only outside `node_modules`: it loads through a workspace link, and a copy from a registry
would need a build to JavaScript first.

### The rules

| Rule                         | What it refuses                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `effect-functions`           | a named function whose returned Effect is wrapped in `Effect.withSpan`: use `Effect.fn("name")` |
| `no-cause-squash`            | Effect's `Cause.squash`: read the typed failure with `findErrorOption`                          |
| `no-context-tag`             | `Context.Tag`, `Context.GenericTag` and `Effect.Service`, in values and types                   |
| `no-data-taggederror`        | `Data.TaggedError`, in values and types: an error is a `Schema.TaggedError`                     |
| `no-effect-promise`          | `Effect.promise` and any `Effect.tryPromise` that is not one plain `{ try, catch }` object      |
| `no-effect-run-outside-edge` | a call to any of Effect's run functions, a runtime's methods included                           |
| `no-hand-tag`                | a hand-written `_tag` key, type member or class field: Schema writes it                         |
| `no-promises`                | `async`, `await`, `new Promise`, `.then`, `import()` and Effect's own Promise calls             |
| `no-raw-try-catch`           | a `try/catch` in a file that imports Effect                                                     |
| `no-throw-in-effect-gen`     | a `throw` inside `Effect.gen`, `Effect.fn` or `Effect.fn("name")`                               |
| `no-type-assertions`         | `as any`, `as unknown as T`, `as never as T` and `<T>x`                                         |

Each rule's file opens with what it refuses, what passes and what it misses.

### The edge

An edge is one line where the platform demands what a rule refuses, such as running an Effect or answering a Promise. It
is marked where it stands, with a disable comment that gives its reason:

```ts
// oxlint-disable-next-line @kalfa/quality/no-promises -- edge: a Durable Object answers a Promise
```

`no-promises`, `no-effect-run-outside-edge` and `no-cause-squash` show this shape in their messages, built from the
rule's own name.

### `no-hand-tag`'s option

`allow` lists the files the rule skips, as exact paths from where oxlint runs, with no leading `./` and no absolute path.
The option is for a file that stores any fact and knows no cases, such as a log. With no option, no file is skipped.

| Option                                                                                                        | Taken                                    |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| none, `["error"]`                                                                                             | yes: no file is skipped                  |
| `["error", {}]`, `["error", { "allow": [] }]`                                                                 | yes: no file is skipped                  |
| `["error", { "allow": ["src/ledger/Log.ts"] }]`                                                               | yes: that file is skipped                |
| `allow` that is not a list, an item that is not a string, an item that starts with `./` or `/`, any other key | no: the run fails before it reads a file |

### `no-promises` and the four spellings

The rule matches Effect's Promise calls by how they are written, not by type. It sees four spellings:

1. the module name as written: `Effect.promise(...)`, `Schema.decodePromise(...)`, `Stream.toAsyncIterable(...)`;
2. a renamed named import: `import { Effect as E } from "effect"`, then `E.promise(...)`;
3. a module namespace: `import * as E from "effect/Effect"`, then `E.promise(...)`;
4. the member imported by its own name: `import { tryPromise } from "effect/Effect"`, then `tryPromise(...)`.

**A known miss:** a call two names deep, `import * as X from "effect"`, then `X.Effect.promise(...)`. The object of the
call is a member, not a name. A check that reads types catches it.

### What oxlint 1.90.0 does that its docs do not say plainly

These were tried against the installed version, and the laws lean on them. Oxlint's JS plugins are alpha.

- **A rule with no `meta.schema` refuses every option**, and the whole run fails with "does not accept options". With a
  schema, oxlint checks the options against it and fails the run on a bad one, before it reads any file. `RuleTester`
  does the same check.
- **`context.id` is the rule's full name as the config wrote it.** A config alias makes it `<alias>/<rule>`, and
  `RuleTester` makes it `rule-to-test/<rule>`. A message that names its rule reads `context.id`.
- **A disable comment that names a rule that no longer exists is reported as unused**, and the line's report comes back.
  So a stale name fails `pnpm lint` by itself.
- **`RuleTester` does not read disable comments.** A law about one runs through the real oxlint.

### Where the code is

| File                                | Job                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `src/oxlint/index.ts`               | the plugin: its name and the eleven rules                                        |
| `src/oxlint/internal/Syntax.ts`     | what the rules share: dotted names, plain calls, parentheses, imports, ancestors |
| `src/oxlint/<rule>.ts`              | one file per rule, named for it                                                  |
| `src/oxlint/<rule>.test.ts`         | each rule's laws, in process through `RuleTester`                                |
| `src/oxlint/index.test.ts`          | the plugin's own laws: its name and rules, and its neutral messages              |
| `src/oxlint/Tester.test-support.ts` | one `RuleTester`, a way to state a file as lines, and one firing line per rule   |

## Test helpers

`@kalfa/quality/vitest` holds four helpers for a law in any repo, and `base`, the test settings a package's
Vitest config merges. It imports no other kalfa package
(lint holds that), so a repo's tests stay light.

```ts
import { Recorder, runsFor, Stub } from "@kalfa/quality/vitest";
import * as TestDatabase from "@kalfa/quality/vitest/TestDatabase";

fc.assert(property, { seed, numRuns: runsFor({ fast: 10, full: 100 }) });
```

- **The depth and `runsFor({ fast, full })`.** A law reads its case count here, never as a number of its own:
  `fast` on a pull request, `full` on a deeper run. The depth is read once, while the module loads, from
  `KALFA_QUALITY_VITEST_DEPTH` (exported as `DEPTH_VARIABLE`) and from nothing else. Unset is `fast`, `fast` and `full`
  are the two words, and any other value, the empty string too, fails the import of the test file, so no law runs at a
  depth nobody asked for. `fast` may not be above `full` or under 3 (or under `full`, when that is smaller), and both
  must be whole numbers. A Turborepo repo lists the name in `turbo.json`'s `globalEnv`: strict env mode strips any name
  not listed, and the hash then keeps a fast run's cached result from replaying for a full one.
- **`Recorder`.** `Recorder.layer(Service, impl, { fails })` provides a service from `impl` and records each run of its
  effectful members as `{ method, args }`, in run order. `Recorder.calls(Service)` reads them back, typed from the
  service's own interface. It starts no span.
- **`Stub`.** `Stub.make(rest, own)` is a stand-in for a platform object: a member of `own` answers as given, every other
  method name answers `rest(name)`, and `then` and symbol keys answer `undefined`, so awaiting a stub never hangs.
- **`base`, the test base.** `mergeConfig(base, defineConfig({ test: { ... } }))` gives a package's config one time
  limit for every test and hook, a global setup, and a setup file that runs before each test file. The global setup
  runs in main Vitest: it makes one run folder (`vr-*`) in the temp folder for each project and removes it when the run
  ends, on a plain end and on Ctrl+C or a kill. The setup file gives each test file a fresh empty `HOME` inside that
  run folder, no XDG folder, and one seed for fast-check and Effect, so a failing case replays the same way
  everywhere. A config that loses the base's global setup fails every test file with `RunFolderMissing`; one that adds
  its own keeps the base's, since `mergeConfig` joins the lists. A config's own setup file that makes a home of its
  own reads the run folder with `provided(inject("runFolder"))` from the root, and makes the home inside it. A law
  never sets the seed or its own time limit.
- **The integration split.** The base leaves out every `*.integration.test.*` file, so a bare
  `vitest run`, a folder path or a file path never starts the real thing an integration law starts. A package with
  integration laws adds `vitest.integration.config.ts`, `export default integration(config)` over its own config, which
  collects only those files, and its `test:integration` script runs `vitest run --config vitest.integration.config.ts`.
  To run one integration file where that is allowed (CI, a cloud box), run from the package's folder with the same
  `--config` and the file's path: Vitest's root is the folder it starts in.
- **`TestDatabase`, on its own subpath.** `make(file)` opens a SQLite file the test owns, with its journal in memory and
  no disk sync; `open(file, { readOnly, wait })` opens one that something else owns and changes nothing in it. Both close
  the connection when the scope closes. It is the one file that imports `node:sqlite`, so the root never loads it, and
  lint holds that too.

| File                         | Job                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/vitest/index.ts`        | the root: the depth, `Recorder`, `Stub`, `base`, and `RunFolder` and `provided`                   |
| `src/vitest/Depth.ts`        | `depth`, `runsFor`, `runsAt`, `decodeDepth`, `DEPTH_VARIABLE`; reads `KALFA_QUALITY_VITEST_DEPTH` |
| `src/vitest/Recorder.ts`     | the call recorder                                                                                 |
| `src/vitest/Stub.ts`         | the platform-object stand-in                                                                      |
| `src/vitest/Base.ts`         | `base`, the test base a package's Vitest config merges, and `integration`, its integration config |
| `src/vitest/GlobalSetup.ts`  | the base's global setup, in main Vitest: makes, provides and removes the run folder               |
| `src/vitest/RunFolder.ts`    | `RunFolder`, the run folder's path, and `provided`, which throws `RunFolderMissing` without one   |
| `src/vitest/Setup.ts`        | the base's setup file: a fresh home in the run folder, then the seed for both engines             |
| `src/vitest/Home.ts`         | `freshHome`: a new empty `HOME`, and no XDG folder, with Playwright's browser folder kept         |
| `src/vitest/Seed.ts`         | the one seed both property engines draw from                                                      |
| `src/vitest/TestDatabase.ts` | the test database; the only file that imports `node:sqlite`                                       |

## Formatter settings

`@kalfa/quality/oxfmt` is the oxfmt configuration a repo's own `oxfmt.config.ts` spreads. It is oxfmt's own defaults
(100 columns, Markdown, YAML, TOML and CSS formatted too) plus sorted imports, and it skips only vendored code, test
fixtures and field rows (experiment results and tool-written `*-ledger.json` files). Oxfmt has no `extends`, so the
repo's file imports it, and may add the paths only that repo has; this module names no package and no path. The root
names no workspace package, so this repo re-exports it by path:

```ts
// oxfmt.config.ts
export { default } from "./kalfa/quality/src/oxfmt/index.ts";
```

Its edit reruns this package's own tasks and no dependent's: `kalfa/quality/turbo.json` keeps `src/oxfmt/**` out of
the hash its dependents read, and `pnpm lint` checks every file with the new settings, outside turbo.

## TypeScript base

`@kalfa/quality/tsconfig` is the base every package's `tsconfig.json` names in `extends`. It runs Effect's checks inside
`tsc` at Effect's own default severities: a warning fails the typecheck, and a new finding is fixed in the code, never
turned off. `allowedUnstableApis` names each unstable Effect module used on purpose. A package adds only an allow list of
its own, such as `allowedExperimentalApis`, in a plugin entry of the same name; its other settings come from here.

## Boundary declarations

`pnpm lint:boundaries` gives Code Graph the root rules plus declarations from the workspace packages pnpm lists. A
package below a `libraryRoots` directory can opt in with `boundary-rules.json` at its package root: `type` is a fresh
lowercase, hyphen-separated ID, `imports` lists permitted library type IDs, and `pure` is a boolean. No file means no
local mapping. Code Graph still decides which imports cross a boundary.
