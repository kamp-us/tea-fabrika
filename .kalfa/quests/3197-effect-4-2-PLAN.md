# Plan: ticket 3197, kalfa builds on effect 4.2, and a peers catalog tests the low end

Ticket https://github.com/kamp-us/tea-fabrika/issues/3197. Version: today's tooling (`kalfa/`), which reaches `next/`,
`fabrikalfa/`, `scripts/`, `.github/ci` and the root, since they share one catalog. Decided design: line 1 and 2 of the
readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696). Read against `origin/main`
at `cd6b1d751`. Installed today: effect 4.1.3 (patched), `@effect/vitest` 4.1.3, `@effect/platform-node` 4.1.3 (patched),
vitest 5.1.2, `@demlik/tea` 0.31.0 (and 0.25.0 for today's frozen version), alchemy 2.0.0-beta.85, pnpm 12.16.1.
Published and read, not installed: effect 4.2.0 and its siblings at 4.2.0 (2026-12-02; no 4.2.1 yet).

```yaml
# The whole idea, as a sketch (pnpm-workspace.yaml).
catalog:
  effect: 4.2.0 # the build pin: the top end of the range we publish
catalogs:
  peers:
    effect: ^4.2.0 # what a published kalfa package asks for
  effect-4.2.0:
    effect: 4.2.0 # the low end, installed only by kalfa/effect-peers/4.2.0
  old:
    effect: 4.1.3 # today's frozen version stays where it is
# kalfa/effect-peers/4.2.0 runs the publish-bound packages' tests with `effect` pointed at its own 4.2.0.
# The next minor moves the pin, `peers`, the catalog and the folder in one pull request, and a check fails if one is left.
```

## The answer

- **The build pin moves to effect 4.2.0** for `effect`, `@effect/vitest`, `@effect/platform-node`,
  `@effect/platform-browser` and the `@effect/sql-d1` override. 4.2.0 is the only 4.2 release.
- **`kalfa/`, `next/`, `fabrikalfa/`, `scripts/`, `.github/ci` and the root move together. Today's frozen version stays
  on 4.1.3** through `catalogs.old`. Why is under "Which versions move together".
- **Both Effect patches are dropped for 4.2.** 4.2.0 ships all three fixes they carry (read below). The two `4.1.3`
  patch files stay, used only by the frozen version, so no published package needs them.
- **A `peers` catalog** holds `effect: ^4.2.0`, `@effect/vitest: ^4.2.0` and `vitest: ^5.0.0`. No manifest uses it yet:
  each package's readiness ticket switches its own peer (3199, 3200 and the rest say so).
- **A private `kalfa/effect-peers/4.2.0` package** runs six packages' unit tests (diagnostics, config, github, git,
  markdown, codehost) with `effect`, `@effect/vitest` and `@effect/platform-node` pointed at its own 4.2.0. A check in it
  fails when the pin, the `peers` ranges, the low-end catalog and the folder disagree.

## Doubts first

Each of these is my call, under 80%. The lead can flip any one without touching the rest.

1. **The low-end run is skipped while the low end and the build pin are the same installed copy (70%).** Today both are
   effect 4.2.0, unpatched, so pnpm links one folder for both: a second run of the same 180 test files on the same bytes
   proves nothing and costs CI time ("fast by default"). The run turns on by itself when the pin moves to 4.2.1. The
   cost: its wiring is first used in CI on that later bump. I cover that with a one-time proof in this pull request
   (slice 2, a stand-in low end) and a config law (LE12). If the lead reads the ticket's "runs ... in CI" literally,
   delete the skip (one condition in `vitest.config.ts`); the price is the six packages' unit tests again on every
   pull request that touches one of them.
2. **Fourteen pattern docs that say "re-verify on pin bump" are not re-verified here (70%).** Two are wrong on 4.2 and
   are fixed here (`effect-reach-for-what-ships.md`'s glob row, `a-law-watches-calls-with-a-recorder.md`'s patch line).
   The other fourteen cite line numbers and behavior from 4.1.x; checking each is about an agent hour of reading, and
   it changes no code. I lean to a follow-up ticket (Findings 4) to keep this pull request about the pin.
3. **The `@effect/platform-node-shared` override goes, and `@effect/sql-d1`'s moves to 4.2.0 (75%).** Each
   `@effect/platform-node` names its own `platform-node-shared` exactly (4.1.3 names 4.1.3, 4.2.0 names 4.2.0), so the
   override only forces the wrong one on one side. Only the install proves that nothing else pulls a range of it.
4. **No type check at the low end in this pull request (75%).** demlik#1059 runs tests and typecheck at the low end;
   our ticket asks for tests. A low-end typecheck needs a second `tsconfig` with `paths` per package. Effect's semver
   promise covers types outside `effect/unstable/*`; the readiness tickets can add it if one finds a gap.

## What I read

- **Ticket, map and decision.** 3197; the readiness bar (3181's answer, lines 1 and 2); the map (3179); the order
  (3193's answer: 3197 is startable now and every release waits on it); the readiness tickets 3199, 3200, 3204, 3207
  and the release ticket 3198. Each readiness ticket switches its own `effect` peer to `catalog:peers` and deletes its
  manifest tests, so this pull request changes no publish-bound manifest.
- **Decisions.** [0051](../decisions/0051-every-version-lives-in-the-catalog.md) (every version in the catalog,
  `catalog:<name>` for the frozen one), [0002](../decisions/0002-next-grows-beside-today.md) (two versions side by
  side), [0046](../decisions/0046-we-build-on-kampus-libraries.md) (a bump that carries the fix deletes the patch),
  [2563](../decisions/2563-each-package-owns-its-own-parts.md) (each package owns its config and tests). `rg -il` over
  decisions, glossary, patterns and runbooks for "catalog", "peer range", "peerDependenc", "low end", "frozen", "pin
  bump" found nothing that settles a peers catalog or a low-end run. The last bump plan,
  [effect-413-PLAN.md](./effect-413-PLAN.md), moved all three versions together; it had no OpenTelemetry major in it.
- **effect 4.2.0 carries every fix our patches hold.**
  - `TestConsole` has `warnLines`, `infoLines`, `debugLines` and a new `traceLines` (`dist/testing/TestConsole.d.ts`,
    lines 77 to 95). That was [Effect 10665](https://github.com/Effect-TS/effect/issues/10665).
  - `sampleFromShrink`, the eager shrink of [Effect 10539](https://github.com/Effect-TS/effect/issues/10539), is gone;
    every sample builds its shrinks lazily through `makeSampleWithLazyShrinks` (`dist/internal/arbitrary/model.js`,
    lines 73 and 127).
  - `@effect/platform-node` 4.2.0's `NodeHttpServer.layerTest` binds `host: "127.0.0.1"` (`dist/NodeHttpServer.js`,
    line 673), the fix of [Effect PR 10566](https://github.com/Effect-TS/effect/pull/10566).
- **What 4.2.0 breaks for us,** from the release notes read whole
  ([effect 4.2.0](https://github.com/Effect-TS/effect/releases/tag/effect%404.2.0) and each sibling's), then `git grep`:
  - `ChildProcessSpawner.makeHandle` now needs `exitStatus` (`Exited { code } | Signaled { signal }`). 17 files call
    it: 2 in `kalfa/git`, 14 in `next/`, 1 in `scripts/`. One is product code:
    `next/packages/libfabrika/src/node/repositories/internal/gitMemory.ts`, line 1298.
  - `FileSystem.glob` takes one `PathFilter.Input` and only `{ root }`. Four places in `next/apps/fabrika` pass `dot`
    or `exclude` and stop compiling: `src/exam/compiler.ts:30` (product), `e2e/reload.test-support.ts:322`,
    `src/input-recording.integration.test.ts:73`, and the stand-in in `e2e/reload.test-support.integration.test.ts:164`,
    which passes `(pattern, options)` through. The other `glob:` stand-ins take no arguments and still type. A plain
    string keeps 4.1's meaning: `PathFilter.fromInput` makes an
    include rule "whose wildcards skip names that start with `.`" (`dist/PathFilter.d.ts`, lines 186 to 219), so the
    three calls that pass only `{ root }` compile and behave as before.
  - New `SystemErrorTag` `DirectoryNotEmpty`. Our switches on `reason._tag` all have a `default`, so none breaks.
  - `@effect/opentelemetry` 4.2.0 asks for OpenTelemetry 3 (`@opentelemetry/sdk-trace` in place of `sdk-trace-base`,
    `resources` 3, `api` 1.10 or later). Only the frozen `packages/fabrika` and `packages/pipeline` use it.
  - Not used by us: `Cookies`, `Yaml`, `RpcServer.layerProtocolStdio`, `withRateLimiter`, `Toolkit.HandlerContext`,
    `Pool.Stats`. `String.*` gained data-first forms; our curried calls (`Str.includes(x)(p)`) still type as before,
    and the type check finds any that do not.
  - The signal message libfabrika parses (`BrainControlLaunchd.ts:105`) is unchanged in 4.2.0:
    `Process interrupted due to receipt of signal: '<SIG>'` (`@effect/platform-node-shared` 4.2.0,
    `dist/NodeChildProcessSpawner.js`, line 62).
- **Peers of what we install.** Each `@effect/*` at 4.2.0 asks for `effect ^4.2.0`; `@effect/vitest` 4.2.0 asks for
  `vitest >=5.0.0 <6.0.0`. Alchemy and `@alchemy.run/cloudflare` beta.85 ask for `effect ^4.1.0`, so they take 4.2.0.
  `@demlik/tea` 0.25.0, 0.31.0 and the latest 0.39.0 ask for `effect ~4.1.1`: no tea release accepts 4.2 yet
  ([demlik#1059](https://github.com/kamp-us/demlik/issues/1059), open). tea 0.31.0's `dist` imports only `effect`,
  `effect/Types` and `effect/Cause`, all stable, so Effect's semver promise covers it on 4.2.
- **Who imports whom.** No package under `packages/`, `programs/` or `apps/` names a workspace package outside that
  set, and none imports `@kalfa/*`. `next/` imports `@kalfa/config`, `@kalfa/quality` and `@kalfa/turbo-cache`;
  `fabrikalfa` imports eight kalfa packages; `scripts/` and `.github/ci` import kalfa packages. `.github/ci` pins
  `effect: "4.1.3"` by hand, outside the catalog (0051).
- **CI never runs the frozen version.** `.github/workflows/check.yaml` lines 123, 124, 156 and 157 filter out
  `./packages/*`, `./programs/*` and `./apps/*`; the root `vitest.config.ts` runs it as the `today` project on the laptop.
- **The publish-bound packages' test setup.** All nine (diagnostics, config, github, git, markdown, codehost, ledger,
  program, transport) use `@kalfa/quality/vitest`'s `base` and nothing else; their `test` script adds
  `--exclude '**/*.{integration,visual,repo}.test.*'`. ledger and transport import Alchemy, and program imports tea;
  github uses Alchemy only in `Login.integration.test.ts`.

## How others do it

- **Elm first.** An Elm package states a range for each dependency, and elm-test-rs has
  `--dependencies oldest` to run a package's tests at the bottom of every range, because "it is sometimes hard to check
  that a dependency lower bound is actually working" ([elm-test-rs README](https://github.com/mpizenberg/elm-test-rs#choose-newest-or-oldest-package-dependencies)).
  Erlang/OTP's hex has no such mode that I found.
- **Effect's own rule.** Every `@effect/*` 4.2.0 asks for `effect ^4.2.0`: `^` on the `.0` of the minor it builds with
  (npm metadata of each, read above). Effect's own repo does not run a low-end test.
- **Our base: demlik's React peers.** `@demlik/tea` tests its React range with one private package per version under
  `packages/tea/react-peers/<version>/`, each only a `package.json` on a named catalog (`react-18.2.0`), and a
  `projects.ts` that adds one Vitest project per folder with `resolve.alias` pointing `react` and `react-dom` at that
  folder's `node_modules` ([demlik pnpm-workspace.yaml](https://github.com/kamp-us/demlik/blob/main/pnpm-workspace.yaml),
  `packages/tea/react-peers/projects.ts`). demlik also keeps `catalogs.peers` for published ranges. This plan copies
  that shape and changes one thing: the folder's own Vitest config runs other packages' tests, since one effect low
  end serves many packages, where React's served one.
- **pnpm's own tools.** Named catalogs for a second version of one package
  ([pnpm catalogs](https://pnpm.io/catalogs)); `peerDependencyRules.allowedVersions` to accept a peer range we know is
  too narrow ([pnpm settings](https://pnpm.io/settings#peerdependencyrules)).

## Which versions move together, and why

The ticket asks this outright. One catalog, three groups:

| Group                                            | Moves to 4.2.0?                     | Why                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kalfa/*`, root, `scripts/`, `.github/ci`        | Yes                                 | The point of the ticket. The root and these two folders import kalfa packages.                                                                                                                                                                                                                                                                  |
| `next/*`, `fabrikalfa`                           | Yes, with kalfa                     | They import kalfa packages by `workspace:*`. Two effect copies in one import graph are two runtimes: a `Context` key, a `Schema` class or an `instanceof` from one copy does not match the other. One copy, so one pin.                                                                                                                         |
| Today's frozen `packages/`, `programs/`, `apps/` | No, held at 4.1.3 by `catalogs.old` | It imports nothing outside itself, so it can keep its own copy safely. CI never runs it (check.yaml), yet it is used every day. Moving it means moving `@effect/opentelemetry` to OpenTelemetry 3 in code nothing checks. `catalogs.old` already exists to hold this version still (it holds tea at 0.25.0); it goes when today's version goes. |

The cost of holding: the lockfile carries effect 4.1.3 and 4.2.0, and the two 4.1.3 patch files stay for the frozen
copy. Alchemy is installed twice, once per effect, and `packages/ledger-server`'s copy gets `@effect/sql-d1` 4.2.0
against its effect 4.1.3 (an unmet peer warning; no code of ours uses D1).

## The shape

### The workspace file

```yaml
# Sketch of the changed parts of pnpm-workspace.yaml.
packages:
  # ...as today, plus:
  # kalfa/effect-peers/<X.Y.0>: one private package, the low end of the effect range kalfa publishes.
  - kalfa/effect-peers/*

catalog:
  # Held at effect's own version, the build pin. The published range's top end. A minor bump moves this, the `peers`
  # catalog, the `effect-<X.Y.0>` catalog and kalfa/effect-peers/<X.Y.0> in one pull request; kalfa/effect-peers's
  # check fails if one is left behind.
  "@effect/platform-browser": 4.2.0
  "@effect/platform-node": 4.2.0
  "@effect/vitest": 4.2.0
  effect: 4.2.0
  # '@effect/opentelemetry' leaves this catalog for `old`: only today's version uses it.

catalogs:
  # Published peer ranges (`catalog:peers`), as demlik keeps them: a promise to users, never a dev pin. `^` on the
  # `.0` of the minor we build with, as Effect's own packages ask for effect (readiness bar, line 1). vitest is what
  # @effect/vitest at that `.0` accepts (line 2).
  peers:
    "@effect/vitest": ^4.2.0
    effect: ^4.2.0
    vitest: ^5.0.0
  # The low end of `peers`, installed only by kalfa/effect-peers/4.2.0.
  effect-4.2.0:
    "@effect/platform-node": 4.2.0
    "@effect/vitest": 4.2.0
    effect: 4.2.0
  # Today's version (packages/, programs/, apps/), held at the tea it runs on, with its patch, and at effect 4.1.3 with
  # its two patches: it imports no kalfa or next/ package, CI does not run it, and @effect/opentelemetry 4.2 needs
  # OpenTelemetry 3. Goes when today's version goes.
  old:
    "@demlik/tea": 0.25.0
    "@effect/opentelemetry": 4.1.3
    "@effect/platform-node": 4.1.3
    "@effect/vitest": 4.1.3
    effect: 4.1.3

overrides:
  # Alchemy asks for ^4.1.0. Held at effect's own version.
  "@effect/sql-d1": 4.2.0
  # '@effect/platform-node-shared' goes: each platform-node names its own exactly.

peerDependencyRules:
  allowedVersions:
    # Every tea release asks for effect ~4.1.1; tea imports only stable effect modules, which keep semver across a
    # minor. Goes when tea ships demlik#1059.
    "@demlik/tea>effect": ^4.2.0

patchedDependencies:
  # The two effect patches name 4.1.3 and now serve only today's version: 4.2.0 ships all three fixes
  # (Effect 10539, Effect 10665, Effect PR 10566). They go when today's version goes.
  effect@4.1.3: patches/effect@4.1.3.patch
  "@effect/platform-node@4.1.3": patches/@effect__platform-node@4.1.3.patch
```

The frozen manifests switch `effect`, `@effect/vitest`, `@effect/platform-node` and `@effect/opentelemetry` from
`catalog:` to `catalog:old` (15 `package.json` files). `.github/ci/package.json`'s `"effect": "4.1.3"` becomes
`"catalog:"`.

### The low-end package

```text
kalfa/effect-peers/4.2.0/
  package.json          private; deps effect, @effect/vitest, @effect/platform-node from catalog:effect-4.2.0;
                        devDeps the six @kalfa/* packages (workspace:*), @kalfa/quality, vitest, yaml, typescript
  vitest.config.ts      one project per listed package, or none while the low end is the pin's own copy
  tsconfig.json
  src/LowEnd.ts         the check: the pin, `peers`, the low-end catalog and the folder agree
  src/LowEnd.test.ts    LE1 to LE10, on generated workspaces
  src/LowEnd.repo.test.ts  LE11: the real repo has no drift (`pnpm check` runs it)
  src/config.test.ts    LE12, LE14
  src/version.setup.ts  LE13: each project loads the folder's versions
```

The name is `@kalfa/effect-peers-4.2.0`, as demlik names `@demlik/tea-react-peer-18.2.0`. Listing the six packages as
`devDependencies` puts it downstream of them in turbo's graph, so `--affected` runs it when one changes, and the
`transit` task carries their inputs into its cache key.

```ts
// Sketch: kalfa/effect-peers/4.2.0/vitest.config.ts
import { readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

const here = import.meta.dirname;
const lowEnd = basename(here); // "4.2.0"
const own = (name: string) => realpathSync(join(here, "node_modules", name));

/** The kalfa packages this folder tests: its own @kalfa/* dev dependencies, but the test tools. */
export const listed = (manifest: {
  devDependencies: Record<string, string>;
}): ReadonlyArray<string> =>
  Object.keys(manifest.devDependencies).filter(
    (name) => name.startsWith("@kalfa/") && name !== "@kalfa/quality",
  );

/** effect and the two siblings a test loads itself, pointed at this folder's copies. */
export const LOW_END = /^(effect|@effect\/(?:vitest|platform-node))(\/.*)?$/;

/** No projects while the low end is the pin's own copy: that run would repeat the pin's on the same bytes. */
export const projectsFor = (same: boolean, packages: ReadonlyArray<string>) =>
  same ? [] : packages;

/** One listed package's tests, as its own `test` script runs them, with the three names pointed at this folder. */
export const project = (name: string) => ({
  root: own(name),
  resolve: { alias: [{ find: LOW_END, replacement: `${join(here, "node_modules")}/$1$2` }] },
  test: {
    name: `${name} on effect ${lowEnd}`,
    exclude: [...configDefaults.exclude, "**/*.{integration,visual,repo}.test.*"],
    setupFiles: [/* base's setup files, then */ join(here, "src/version.setup.ts")],
  },
});

const manifest = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const packages = listed(manifest);
const same = own("effect") === realpathSync(join(own(packages[0]!), "node_modules/effect"));

export default mergeConfig(
  base,
  defineConfig({
    test: { passWithNoTests: same, projects: projectsFor(same, packages).map(project) },
  }),
);
```

How the alias reaches every copy: a package's own sources and its workspace dependencies are not under
`node_modules`, so Vitest runs them through Vite and the alias applies. `@effect/vitest` and `@effect/platform-node` are
in `node_modules`, so Node loads them; aliased to this folder's copies, their own `import "effect"` resolves to this
folder's effect, because pnpm resolved their `effect` peer here. If `@effect/vitest`'s own `import "vitest"` lands on a
second Vitest copy, the builder adds it to `server.deps.inline`; the stand-in proof shows which.

Why only six packages: ledger and transport load Alchemy, and program loads tea, from `node_modules`; Node would give
those their own effect (the pin), so a run with a different low end holds two copies. They join in their readiness
tickets, once Alchemy is gone (3221, 3222) and tea accepts 4.2 (demlik#1059); program then needs `@demlik/tea` in
`server.deps.inline`. LE9 keeps them from being forgotten: a package whose `effect` peer is `catalog:peers` and is not
listed here fails the check.

```ts
// Sketch: kalfa/effect-peers/4.2.0/src/LowEnd.ts. Pure: the repo test and the generated laws call the same function.
import { Schema } from "effect";

export const Version = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/u));

/** What the check reads: the workspace file's parts, the folders under kalfa/effect-peers, what @effect/vitest at the
 *  low end says it accepts of vitest, and every workspace manifest's effect-family lists. */
export const Inputs = Schema.Struct({
  catalog: Schema.Record(Schema.String, Schema.String),
  catalogs: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  overrides: Schema.Record(Schema.String, Schema.String),
  patched: Schema.Array(Schema.String), // patchedDependencies keys, as "effect@4.1.3"
  folders: Schema.Array(Schema.String), // kalfa/effect-peers/* names
  listed: Schema.Array(Schema.String), // the low-end run's packages
  declaredVitest: Schema.String, // @effect/vitest's own vitest range at the low end, ">=5.0.0 <6.0.0"
  manifests: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      folder: Schema.String,
      specs: Schema.Array(
        Schema.Struct({
          list: Schema.Literals(["dependencies", "devDependencies", "peerDependencies"]),
          dependency: Schema.String,
          spec: Schema.String,
        }),
      ),
    }),
  ),
});

/** One way the pin, the ranges, the low end and the folder disagree. */
export const Drift = Schema.Union([
  Schema.TaggedStruct("NotOneLowEnd", { folders: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("PinOffLowEnd", { pin: Schema.String, lowEnd: Schema.String }), // pin's X.Y is not the folder's
  Schema.TaggedStruct("RangeOffLowEnd", {
    dependency: Schema.String,
    range: Schema.String,
    lowEnd: Schema.String,
  }),
  Schema.TaggedStruct("LowEndCatalogOff", {
    dependency: Schema.String,
    version: Schema.String,
    lowEnd: Schema.String,
  }),
  Schema.TaggedStruct("SiblingOffPin", {
    dependency: Schema.String,
    version: Schema.String,
    pin: Schema.String,
  }),
  Schema.TaggedStruct("VitestRangeOff", { range: Schema.String, declared: Schema.String }),
  Schema.TaggedStruct("LowEndPatched", { key: Schema.String }),
  Schema.TaggedStruct("PeerNotRunAtLowEnd", { name: Schema.String }),
  Schema.TaggedStruct("PinnedOutsideCatalog", {
    name: Schema.String,
    dependency: Schema.String,
    spec: Schema.String,
  }),
]);
export type Drift = typeof Drift.Type;

/** Every drift, in the order above; an empty array when all agree. */
export declare const check: (inputs: typeof Inputs.Type) => ReadonlyArray<Drift>;
```

Rules `check` holds, one per drift, so each reads as one sentence:

- exactly one folder under `kalfa/effect-peers/`, named `X.Y.0`;
- the pin `catalog.effect` is `X.Y.z` for that `X.Y`;
- `peers.effect` and `peers['@effect/vitest']` are exactly `^X.Y.0`;
- `catalogs['effect-X.Y.0']` names `effect`, `@effect/vitest` and `@effect/platform-node`, each at `X.Y.0`;
- every `@effect/*` in `catalog` and `overrides` but `@effect/tsgo` (its own repo and versions) equals the pin;
- `peers.vitest`'s lower bound is `declaredVitest`'s (`^5.0.0` and `>=5.0.0 <6.0.0` agree);
- no `patchedDependencies` key names an effect-family package at `X.Y.0`: the low end is what a user installs;
- every manifest with `effect: catalog:peers` in `peerDependencies` is in `listed`;
- every effect-family spec in any manifest starts with `catalog:` (`catalog:`, `catalog:old`, `catalog:peers`,
  `catalog:effect-X.Y.0`). A hand pin like `.github/ci`'s `4.1.3` is a second copy of effect.

"Effect family" is `effect` and every `@effect/*` but `@effect/tsgo`. These rules are the readiness bar's line 1 made
checkable; their why is the comment above `catalogs.peers` and the module doc of `LowEnd.ts`, as kalfa.toml asks of a
ruling a check holds, so no ADR.

## One value traced through

The next minor, as a sketch. A builder bumps `catalog.effect` to 4.3.0 and nothing else.

1. `pnpm install` links effect 4.3.0 for kalfa; `kalfa/effect-peers/4.2.0` keeps its own 4.2.0.
2. `pnpm check` runs `LowEnd.repo.test.ts`. It reads the workspace file, the folders (`["4.2.0"]`), the manifests, and
   `kalfa/effect-peers/4.2.0/node_modules/@effect/vitest/package.json`'s `peerDependencies.vitest`.
3. `check` answers `[{ _tag: "PinOffLowEnd", pin: "4.3.0", lowEnd: "4.2.0" }, { _tag: "SiblingOffPin", dependency:
   "@effect/vitest", version: "4.2.0", pin: "4.3.0" }, ...]`. Red, with each thing left behind named.
4. The builder renames the folder (`git mv kalfa/effect-peers/4.2.0 kalfa/effect-peers/4.3.0`), the package and the
   catalog, sets `peers` to `^4.3.0` and the siblings to 4.3.0. `check` answers `[]`.
5. Later `catalog.effect` goes to 4.3.1. `check` still answers `[]` (same minor). The low end (4.3.0) and the pin
   (4.3.1) are now different copies, so `same` is false, and turbo's `test` on the folder runs six projects, each with
   `effect` from the folder. `version.setup.ts` reads `effect/package.json` through the alias: `4.3.0`, as the folder
   says. A test that only passes on 4.3.1 fails here, and that is the point.

## Laws

| Law  | Kind            | Inputs                                         | What it says                                                                                                                                                                                                                                                                                                            | Plant (wrong product rule that turns it red)                                                                                                                                                                                                                                                             |
| ---- | --------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LE1  | test            | (a)                                            | An agreeing workspace has no drift, whatever the pin's patch number and whatever else the catalogs hold.                                                                                                                                                                                                                | Compare the full pin to the folder, not its `X.Y`: (a) with pin `X.Y.3` is red.                                                                                                                                                                                                                          |
| LE2  | test            | (b)                                            | A pin on another minor or major than the folder is `PinOffLowEnd`.                                                                                                                                                                                                                                                      | Compare majors only.                                                                                                                                                                                                                                                                                     |
| LE3  | test            | (c), (e)                                       | A `peers` range for effect or `@effect/vitest` that is not exactly `^X.Y.0` is `RangeOffLowEnd`, naming the dependency.                                                                                                                                                                                                 | Accept any range that starts with `^`; or check effect's range only.                                                                                                                                                                                                                                     |
| LE4  | test            | (d)                                            | A low-end catalog entry off the folder's version is `LowEndCatalogOff`, for each of the three names.                                                                                                                                                                                                                    | Skip `@effect/platform-node` in that comparison.                                                                                                                                                                                                                                                         |
| LE5  | test            | (f)                                            | An `@effect/*` sibling off the pin, in `catalog` or `overrides`, is `SiblingOffPin`; `@effect/tsgo` at any version is not.                                                                                                                                                                                              | Read `catalog` only, not `overrides`; or drop the `@effect/tsgo` exception.                                                                                                                                                                                                                              |
| LE6  | test            | (g)                                            | Zero or two-plus low-end folders is `NotOneLowEnd`.                                                                                                                                                                                                                                                                     | Take the first folder.                                                                                                                                                                                                                                                                                   |
| LE7  | test            | (h)                                            | A `peers.vitest` whose lower bound is not `@effect/vitest`'s declared one is `VitestRangeOff`.                                                                                                                                                                                                                          | Compare majors only.                                                                                                                                                                                                                                                                                     |
| LE8  | test            | (i)                                            | A patch on an effect-family package at the low-end version is `LowEndPatched`; a patch at another version is not.                                                                                                                                                                                                       | Check `effect@` keys only.                                                                                                                                                                                                                                                                               |
| LE9  | test            | (j)                                            | A package peering `effect` from `catalog:peers` and absent from the run is `PeerNotRunAtLowEnd`.                                                                                                                                                                                                                        | Read the run's list from `dependencies` in place of `devDependencies`.                                                                                                                                                                                                                                   |
| LE10 | test            | (k)                                            | An effect-family spec not starting with `catalog:`, in any of the three lists, is `PinnedOutsideCatalog`.                                                                                                                                                                                                               | Read `dependencies` only.                                                                                                                                                                                                                                                                                |
| LE11 | test (repo)     | the real repo                                  | `check` on this repository answers `[]`.                                                                                                                                                                                                                                                                                | Leave `.github/ci`'s `effect: "4.1.3"`; or bump `catalog.effect` to 4.3.0 alone.                                                                                                                                                                                                                         |
| LE12 | test            | the real config                                | The config has one project per listed package, rooted at its folder, excluding integration, visual and repo tests, with the alias pointing the three names into the folder's `node_modules`, and the version setup file. Read from the exported `listed`, `project` and `LOW_END`.                                      | Drop `platform-node` from `LOW_END`; or drop the exclude.                                                                                                                                                                                                                                                |
| LE13 | test (setup)    | each project                                   | Every project of the run loads `effect`, `@effect/vitest` and `@effect/platform-node` at the folder's version.                                                                                                                                                                                                          | Not red today without an install: low end and pin are one copy. Its plant is the stand-in proof in slice 2: point `effect-4.2.0` at 4.1.7 in a throwaway install, run one project, and see the setup report 4.1.7; remove the alias and see it report the pin. Recorded in the pull request, never kept. |
| LE14 | test            | `same` true and false, generated package lists | `projectsFor(true, ps)` is empty and `projectsFor(false, ps)` is `ps`, in order.                                                                                                                                                                                                                                        | Invert the condition.                                                                                                                                                                                                                                                                                    |
| B1   | type            | every package but the frozen ones              | `turbo run typecheck --affected` is green on 4.2.0.                                                                                                                                                                                                                                                                     | Remove one `exitStatus` line from a `makeHandle` call.                                                                                                                                                                                                                                                   |
| B2   | test            | existing suites                                | `turbo run test --affected` (every non-frozen package) and `pnpm check` are green on 4.2.0.                                                                                                                                                                                                                             | Undo one fix this slice makes to a test's meaning, such as dropping `dot: true` from `input-recording`'s new filter: that test misses its dot-named files and goes red.                                                                                                                                  |
| B3   | test            | (p), (q), (r)                                  | The compiler's file filter selects every `.tsx` under `next/` that sits under no dot-named folder and no `node_modules`, and nothing else. Pure, on `PathFilter.excludes`, with the filter exported as a named value from `compiler.ts`.                                                                                | Drop the `!**/node_modules/**` rule; or pass `dot: true`.                                                                                                                                                                                                                                                |
| B4   | test            | (s)                                            | The in-memory git's handle answers `exitStatus` `Exited` with the same code as `exitCode`.                                                                                                                                                                                                                              | Answer `Exited` with code 0 always.                                                                                                                                                                                                                                                                      |
| P1   | test (existing) | as written                                     | `scripts/effect-testconsole.test.ts` (L3) and `scripts/effect-arbitrary.test.ts` pass on unpatched 4.2.0: they now guard upstream's fix on the pin. The arbitrary file's vector says "re-pin only when dropping the patch": this is that time. Re-measure; if the hash moves, re-pin it and say so in the pull request. | (existing plants, in their files)                                                                                                                                                                                                                                                                        |

Why generated inputs: LE1 to LE10 and LE14 use generated workspaces, so every version shape reaches every rule; B3 and
B4 use generated paths and codes. LE11, LE12 and LE13 read the one real repo, config and install, so there is nothing
to generate.

Host-only laws: none. Nothing here starts a process, sends a signal or opens Electron.

## Generators

Each class starts from an agreeing workspace (a) and breaks exactly one rule, so it passes every earlier rule and
reaches the one it is for.

- **(a)** An agreeing workspace: random `X.Y`, folder `X.Y.0`, pin `X.Y.z` with random `z`, siblings at the pin,
  `@effect/tsgo` at an unrelated version, random unrelated catalog entries and named catalogs, manifests whose
  effect-family specs are each one of the four `catalog:` forms, and the listed packages covering every
  `catalog:peers` peer.
- **(b)** (a) with the pin's minor or major moved by 1 to 3, either way.
- **(c)** (a) with `peers.effect` drawn from `~X.Y.0`, `^X.Y.1`, `X.Y.0`, `>=X.Y.0`, `^X.(Y-1).0`.
- **(d)** (a) with one of the three low-end entries off the folder, the name drawn.
- **(e)** (a) with `peers['@effect/vitest']` off and `peers.effect` right.
- **(f)** (a) with one `@effect/*` (not tsgo) off the pin, in `catalog` or `overrides`, drawn.
- **(g)** (a) with zero folders, or two or three.
- **(h)** (a) with `peers.vitest`'s lower bound off the declared one (`^4.0.0`, `^5.1.0`, `^6.0.0`).
- **(i)** (a) with one patch key at the low end, for an effect-family name drawn; and the same name at another version,
  which must stay quiet.
- **(j)** (a) with one manifest peering `effect: catalog:peers` and missing from the list.
- **(k)** (a) with one effect-family spec replaced by a version or range (`4.1.3`, `^4.2.0`, `workspace:*`), the list
  drawn.
- **(p)** Paths under `next/` ending `.tsx` with a dot-named folder at a random depth.
- **(q)** Paths under `next/` ending `.tsx` with plain folder names.
- **(r)** (q) with a `node_modules` folder at a random depth.
- **(s)** Exit codes from 0 to 255.

## Files

| File                                                                                                                                     | Change                                                                                                                               | Product lines expected    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `pnpm-workspace.yaml`                                                                                                                    | Pins to 4.2.0; `peers`, `effect-4.2.0`, `old` entries; overrides; `peerDependencyRules`; patch comments; `kalfa/effect-peers/*` glob | 0 (about 40 config lines) |
| `pnpm-lock.yaml`                                                                                                                         | Regenerated by `pnpm install`                                                                                                        | 0                         |
| 15 frozen manifests under `packages/`, `programs/`, `apps/`                                                                              | effect family to `catalog:old`                                                                                                       | 0 (about 30 lines)        |
| `.github/ci/package.json`                                                                                                                | `effect` to `catalog:`                                                                                                               | 0 (1 line)                |
| `kalfa/effect-peers/4.2.0/package.json`, `tsconfig.json`, `vitest.config.ts`                                                             | New                                                                                                                                  | about 50                  |
| `kalfa/effect-peers/4.2.0/src/LowEnd.ts`                                                                                                 | New: the check                                                                                                                       | about 90                  |
| `kalfa/effect-peers/4.2.0/src/version.setup.ts`                                                                                          | New                                                                                                                                  | about 15                  |
| `kalfa/effect-peers/4.2.0/src/{LowEnd,config}.test.ts`, `LowEnd.repo.test.ts`                                                            | New laws                                                                                                                             | 0                         |
| `next/apps/fabrika/src/exam/compiler.ts`                                                                                                 | Glob through a named `PathFilter` value                                                                                              | about 4                   |
| `next/packages/libfabrika/src/node/repositories/internal/gitMemory.ts`                                                                   | `exitStatus` on its handle                                                                                                           | about 2                   |
| `kalfa/git/src/StandIn.test-support.ts`, `internal/command.test.ts`, 14 more `makeHandle` files in `next/` (13) and `scripts/` (1)       | `exitStatus`                                                                                                                         | 0 (about 1 each)          |
| `next/apps/fabrika/e2e/reload.test-support.ts`, `.integration.test.ts`, `src/input-recording.integration.test.ts`, the `glob:` stand-ins | New `glob` signature, same meaning                                                                                                   | 0                         |
| Whatever else `typecheck` and the tests find on 4.2.0                                                                                    | Smallest fix that keeps each file's meaning, listed in the pull request                                                              | unknown; expect under 30  |
| `scripts/effect-testconsole.test.ts`, `scripts/effect-arbitrary.test.ts`                                                                 | Header comments: upstream's fix now, not our patch; vector re-pinned if it moved                                                     | 0                         |
| `kalfa/config/src/Package.integration.test.ts`                                                                                           | `effect@4.1.3` to `effect@4.2.0` (already red, https://github.com/kamp-us/tea-fabrika/issues/3126; goes in 3200)                     | 0                         |
| `.kalfa/patterns/effect-reach-for-what-ships.md`, `.kalfa/patterns/a-law-watches-calls-with-a-recorder.md`                               | glob row; `warnLines` is Effect's own from 4.2.0                                                                                     | 0                         |
| `boundary-rules.json`, `layer-rules.json`, `node-kinds.json`                                                                             | A row for the new package only if `pnpm lint` asks                                                                                   | 0                         |

## Size

1. **The pin moves, the frozen version holds (2 to 4 agent hours).** Workspace file, lockfile, frozen manifests,
   `.github/ci`, overrides, `peerDependencyRules`, then every fix `turbo run typecheck test --affected` asks for in
   `kalfa/`, `next/`, `fabrikalfa`, `scripts/`; B3, B4, P1. Lands whole: every non-frozen package green on 4.2.0. The
   install needs the registry; if the box has none, that is the lead's to unblock. The hours are a guess: the release
   notes name what breaks types, not every behavior change.
2. **The low end (2 to 3 agent hours).** `peers` and `effect-4.2.0` catalogs, the package, `LowEnd.ts`, LE1 to LE14.
   First the stand-in proof (LE13's plant): with a throwaway install whose low end is 4.1.7, run one project and show
   the alias loads 4.1.7 for all three names and that `@effect/vitest`'s tests register with the running Vitest; then
   restore. Lands whole: LE11 green on the real repo.
3. **Notes (half an hour).** The two pattern docs, the patch comments in the workspace file. `pnpm lint-prose`.

## Words

No caller of a kalfa package sees these, so they go in `LowEnd.ts`'s doc comments and the workspace file's comments,
not a `GLOSSARY.md`:

- **Build pin:** the exact effect version the repo installs and builds with; the top end of the published range.
  _Avoid_: dev version, current version.
- **Low end:** the `.0` of the build pin's minor, the bottom of the published range, installed only by
  `kalfa/effect-peers/<X.Y.0>`. _Avoid_: floor, minimum, min version.
- **Peer range:** the range a published package asks of a peer, from `catalogs.peers`. _Avoid_: peer version.
- **Drift:** one way the pin, the ranges, the low end and the folder disagree. _Avoid_: mismatch, error.

## What this cannot tell us

- Whether everything outside `kalfa/` runs on 4.2.0. The type check and the tests find what they cover; a behavior
  change in a path no test reaches (fabrikalfa's deployed Worker, Alchemy's own use of `makeHandle`, which now lacks
  `exitStatus`) shows only in use.
- Whether pnpm 12 treats tea's `~4.1.1` peer as a warning or an error. pnpm's default `strictPeerDependencies` is
  false; `peerDependencyRules` covers either way, and the install proves it.
- Whether the alias reaches every copy when low end and pin differ. Today they are one copy, so only the stand-in proof
  (slice 2) shows it, once.
- Whether the frozen version still works: CI does not run it, and this plan touches only its manifests, to hold it
  where it is.

## Open questions

Only the owner can answer these. Each has my lean, so the build can start on the lean.

1. Low-end run skipped while it is the pin's own copy? Lean yes (70%).
2. Pattern re-verify sweep (14 docs) as its own ticket? Lean yes (70%).

## Findings

1. **`removeEmptyDir` can go.** `kalfa/config/src/internal/removeEmptyDir.ts` says it goes when Effect can remove only
   an empty folder (https://github.com/Effect-TS/effect/issues/10998). effect 4.2.0 fixes `FileSystem.remove` on empty
   folders and reports a full one as `DirectoryNotEmpty` ([Effect PR 11075](https://github.com/Effect-TS/effect/pull/11075)).
   Whether it is still one `rmdir` (so a file another writer adds is never deleted) needs reading before the swap. Its
   own ticket.
2. **libfabrika parses a signal out of an error message.** `next/packages/libfabrika/src/node/launchd/BrainControlLaunchd.ts:105`
   and `Launchd.test-support.ts:158` read `Process interrupted due to receipt of signal: '...'`. 4.2.0 keeps that text
   but adds `exitStatus`, which answers `Signaled { signal }` as data. A `next/` cleanup ticket.
3. **`.github/ci/package.json` pinned `effect` by hand,** against 0051. Fixed here because it would have left a second
   effect copy beside `@kalfa/ci`; LE10 now holds the rule for the effect family. 0051's "whether a small rule is
   needed" stays open for other dependencies.
4. **Fourteen pattern docs end with "Derived from effect@4.1.x; re-verify on pin bump."** Only two are known wrong on
   4.2.0 and are fixed here. The rest need a read against 4.2.0 (open question 2).
5. **The readiness tickets for ledger (3205), transport (3206) and program (3207) should say "joins the low-end run".**
   LE9 makes the omission red once their peer is `catalog:peers`, but the ticket text should name it, and program's
   should name `server.deps.inline` for tea.
