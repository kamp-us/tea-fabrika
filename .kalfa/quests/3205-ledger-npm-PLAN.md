# Plan: ticket 3205, @kalfa/ledger is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3205 and its two comments. Version: today's tooling (`kalfa/`).
Decided design: lines 1 to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696)
and the notes the first packages left on 3181. The recipe is 3199's (https://github.com/kamp-us/tea-fabrika/pull/3240,
`3199-diagnostics-ready-PLAN.md`, `kalfa/diagnostics/tsdown.config.ts`), with what markdown
(https://github.com/kamp-us/tea-fabrika/pull/3285) and git (https://github.com/kamp-us/tea-fabrika/pull/3286) added.
This plan says only where ledger differs. Base: `umut/t3199-diagnostics-ready` with main merged in (3197's effect 4.2.0
and `peers` catalog, 3221's plain Durable Object class).

Tried in the worktree and reverted, every claim marked **tried**: tsdown 0.23.8 unpatched (rolldown 1.3.4), publint
0.3.25, `@arethetypeswrong/core` 0.18.5, effect 4.2.0, typescript 7.0.2, Node 26.13.0. The `./transport` trial applied
3269's ledger source on top, with `@kalfa/transport` linked by hand, then removed it all.

```ts
// The recipe for ledger (tried): 3199's, with git's object entry and build tsconfig, and one platform module.
const PLATFORM = "cloudflare:workers";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    memory: "src/MemoryLedger.ts",
    sqlite: "src/SqliteLedger.ts",
    cloudflare: "src/cloudflare/index.ts",
    transport: "src/transport/index.ts", // once 3269 is merged into the branch
  },
  platform: "neutral",
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  inputOptions: { external: [PLATFORM] },
  deps: {
    neverBundle: true,
    onlyImport: [
      ...Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
      PLATFORM,
    ],
  },
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

## The answer

- **3199's recipe holds for ledger with three additions, all built-in options.** One `neutral` block builds all five
  entries (tried: exit 0, attw and publint clean, 87 files). The additions:
  - **An object `entry`**, as git does, so `./memory` and `./sqlite` keep their names (tried: `devExports` writes
    `.`, `./cloudflare`, `./memory`, `./sqlite`, and `./transport` once it is in).
  - **`tsconfig: "tsconfig.build.json"`** that leaves out tests and test support, as git does. Without it the type build
    fails with TS4023 in `src/laws/stamp-kit.ts` (tried), which `tsc --noEmit` never shows.
  - **`cloudflare:workers` is the one name `onlyImport` gets beyond the manifest**, and `inputOptions.external` names
    it. It is the platform's own module: workerd gives it, no package does, so no manifest can list it. This is the
    same exemption `platform: 'node'` gives `node:*`. Without it the build fails on `cloudflare/internal/object.js`
    (tried). Without `external`, the build passes but warns `UNRESOLVED_IMPORT` (tried). An oxlint rule keeps the
    module to the one file that imports it today (law L2), because the build alone now lets any file import it (tried).
- **No `platform: 'node'` block.** `./sqlite` imports no Node module and no driver: each adapter is typed by the calls
  it makes, so a `node:sqlite` `DatabaseSync` and a `better-sqlite3` `Database` both fit. A planted `node:fs` import in
  `SqliteLedger.ts` fails the build (tried). `engines.node` goes.
- **No tsdown patch.** Ledger's type files import `@cloudflare/workers-types` by its own name, not through an
  `@types/x` package, so 3285's patch has nothing to do here. The unpatched build passes (tried). Nothing is brought
  from 3285 but its `LICENSE` text.
- **The peers become `effect` (`^4.2.0`), and two optional peers:** `@cloudflare/workers-types` for `./cloudflare`,
  and `@kalfa/transport` for `./transport`. Decision 0048 settles both: "a vendor's SDK is an optional peer dependency
  of the domain package, needed only by the entry point that uses it." `better-sqlite3`, `vitest` and `@effect/vitest`
  leave the peers: nothing shipped imports them (tried: the built files import only `effect`, `@kalfa/diagnostics`,
  `fast-sha256`, `@cloudflare/workers-types`, `@kalfa/transport` and `cloudflare:workers`).
- **`./test` leaves `exports`, and the law suite becomes test support.** `src/LedgerTest.ts` and the twelve files of
  `src/laws/` are renamed `*.test-support.ts`, the 3181 note's rule from git, so `files` leaves them out and
  `lint:dead` does not flag them. Without the rename the tarball ships `src/laws/*.ts` and `src/LedgerTest.ts` (tried).
- **Ledger joins the low-end run, and the run learns to read a package's own Vitest config.** As the second comment
  asks, `@kalfa/ledger` becomes a dev dependency of `kalfa/effect-peers/4.2.0`. Ledger's unit tests load no Alchemy
  (only `deploy.test-support.ts` does, and only the integration tests load it). But the run ignores each package's own
  `vitest.config.ts`, so ledger's `cloudflare:workers` alias is lost and `Class.test.ts` fails: `Cannot find package
  'cloudflare:workers'` (tried). One line in `Run.ts` fixes it: each project `extends` its package's own config (tried:
  32 of 32 pass; `MemoryLedger.test.ts` passed 149 of 149 either way).
- **The release lane needs no edit for ledger.** pkg.pr.new and `changeset publish` both take every non-private
  `./kalfa/*` package (3297's `check.yaml` and `publish.yaml`), so dropping `private: true` is the whole step. The
  Changesets note follows `.changeset/kalfa-diagnostics-first-release.md`.
- **But ledger cannot go public while `@kalfa/transport` is private, once 3269 is in.** Changesets refuses every
  command when a published package's `dependencies` or `peerDependencies` name a private workspace package, optional or
  not: `Invalid tree: "@kalfa/ledger" depends on the skipped package "@kalfa/transport"` (read in
  `@changesets/config` 4.1.0, `alsoSkipDependentsOfSkipped`; 3297's law C3 (s) pins it). So this pull request merges
  after 3206 (`@kalfa/transport: ready for npm`), which itself needs 3200 (`@kalfa/config`, transport's dependency).

## Doubts first

Each is my call under 80%. The lead can flip one without touching the rest.

1. **Wait for 3206 rather than land ledger before 3269 (75%).** The fact is sure (Changesets' source, above). The order
   is the lead's call. Waiting keeps the brief's plan: 3269 merges into this branch, and `./transport` ships in 0.1.0.
   The other way: land this before 3269, and 3269 then waits for 3206 itself. Either way one of them waits on 3206.
2. **Fold ledger's pre-release notes into one first-release note (65%).** `.changeset/ledger-object-class.md` is
   already on the base, and 3269 adds `ledger-transport.md`. Each says what changed from a version nobody could install
   ("Alchemy's two packages are no longer peers"), and all would land in 0.1.0's changelog. One note that says what
   0.1.0 is reads better. The other way: keep them; Changesets takes the highest bump, so the version is 0.1.0 either
   way.
3. **The low-end run extends each package's own config (75%).** Tried for ledger. Every other listed package's config
   is `base` alone, the same as what the run extends today, so they should not change; the builder runs the whole
   low-end project to prove it. Fallback: keep `extends: true` and copy only `resolve.alias` from the package's config.
4. **`@kalfa/transport` as a `workspace:^` peer, not `workspace:*` (75%).** `workspace:*` packs as the exact version
   (tried: `@kalfa/diagnostics` packs as `0.0.0`); `workspace:^` packs as `^0.0.0` today and `^0.1.0` after transport's
   first release (tried). A peer range is "a promise to its users" (the `peers` catalog's own comment), and an exact
   peer would warn on every transport patch until ledger is released again. `@kalfa/diagnostics` stays an exact
   dependency, as 3285's "exact pins ship" says.
5. **The `@cloudflare/workers-types` peer range is `^5.20261027.1` (75%).** The low end is the version ledger compiles
   against, as the bar's line 1 does for effect. Cloudflare's own `partyserver` asks `^4.20260424.1 || ^5.20260703.1`;
   `drizzle-orm` asks `>=4`, optional. npm's latest is `5.20261203.1`. A wider low end would need a compile on it.
6. **L2, an oxlint rule for `cloudflare:workers` (70%).** The bar says "no custom dist check", and this is a lint rule in
   the package's own `.oxlintrc.json`, beside 3221's Alchemy ban. Without it, the build lets `./sqlite` import the
   platform module and fail on Node (tried). The other way: accept the gap and note it on 3181.
7. **The tracer layer for `LedgerObject` is a follow-up, not this pull request (75%).** The ticket's first comment: on a
   plain class the object's own spans go nowhere. That is a new option on the class (an API design call), it is not on
   the bar, and 3303 rewrites the same options right now. 0.1.0 ships without it; a minor adds it. The lead files the
   ticket.

## What I read

- **Ticket and bar.** 3205 and both comments; the bar and its four notes on 3181 (3199's, the test-support gap, 3203's
  `@types` gap and license, 3201's object entry and build tsconfig); 3179's map.
- **The lanes.** 3199's plan and `kalfa/diagnostics/{tsdown.config.ts,package.json}`; 3285's diff (plan, patch,
  `LICENSE`, workspace entry); 3286's `tsdown.config.ts`, `tsconfig.build.json`, manifest and renames; 3302's config
  (body and `tsdown.config.ts`); 3297's diff (`.changeset/config.json` and README, `check.yaml`'s release job,
  `publish.yaml`, laws C1 to C5, R1 to R6) and its plan's Changesets section.
- **Neighbors that touch ledger.** 3269's diff (`./transport`, the optional peer, its note, README row, P1 amendment);
  3303's diff (its manifest, `LedgerObject.ts` and `connections.ts` imports, `ledger-from-class.md`).
- **Decisions.** [0048](../decisions/0048-each-adapter-is-an-entry-point.md) (optional peers per entry point),
  [0110](../decisions/0110-kalfa-packages-reach-cloudflare-through-the-platform.md) (`cloudflare:workers`, no Alchemy),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md), [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md).
  `rg -il` over decisions, glossaries, patterns and runbooks for "workers-types", "optional peer",
  "cloudflare:workers", "tracer", "publish": the hits above, and 0079 for spans; nothing more settles this.
- **The package.** `package.json`, `tsconfig.json`, `vitest.config.ts`, `.oxlintrc.json`, `README.md`, every shipped
  file's imports, `SqliteLedger.ts`'s adapter types, `cloudflare/internal/object.ts` and its `.d.ts`,
  `Package.test.ts`, `docs/` (every line naming `/test`, the pack steps, Node 26 or `better-sqlite3`'s peer).
- **The low-end run.** `kalfa/effect-peers/4.2.0/{package.json,vitest.config.ts}`, `src/Run.ts`, `src/LowEnd.ts`
  (`PeerNotRunAtLowEnd`, `PinnedOutsideCatalog`), `src/version.setup.ts`; Vitest 5.1.2's `extends?: string | boolean`.
- **Installed sources.** tsdown 0.23.8 `dist/deps-*.mjs` (`onlyImport` matches `parsePackageSpecifier(source)[0]`,
  so `cloudflare:workers` is its own name; `failOnWarn` defaults to `false`); Changesets 3.1.0
  (`@changesets/config` `alsoSkipDependentsOfSkipped` counts `peerDependencies`; `@changesets/assemble-release-plan`
  bumps a peer dependent `patch`, not `major`).

## How others do it

- **Effect** ships `src/`, maps with `sourcesContent`, `license: MIT`, and peers as `^X.Y.0` ranges (3199's reading).
- **A platform module is like a Node built-in.** tsdown exempts `node:*` only under `platform: 'node'`; there is no
  `workerd` platform. Wrangler's bundler treats `cloudflare:*` as external. So naming it as external and allowed is the
  plain way, not a workaround.
- **Cloudflare types in a library.** `partyserver` (Cloudflare's): peer `@cloudflare/workers-types` at
  `^4.20260424.1 || ^5.20260703.1`. `drizzle-orm`: peer at `>=4`, optional in `peerDependenciesMeta`. Both read from
  npm today. So an optional peer, with a `^5.<date>` range, is the industry's shape.
- **A law suite outside `exports`.** git renamed `RepositoryTest.ts` and `HistoryTest.ts` to `*.test-support.ts`
  (3286), the rule the 3181 note sets.
- **Elm and Erlang/OTP** say nothing about npm packaging; not read for this.

## What the trial proved

| #   | What was tried                                                                                              | Result                                                                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1  | 3199's recipe with the object entry and a build tsconfig, peers `effect` only                               | exit 1: `@cloudflare/workers-types is imported in cloudflare/LedgerObject.d.ts` and `cloudflare/internal/storage.d.ts`; `cloudflare:workers is imported in cloudflare/internal/object.js`.       |
| L2  | L1 with `@cloudflare/workers-types` an optional peer and `cloudflare:workers` in `onlyImport`               | exit 0, attw and publint clean, but `[UNRESOLVED_IMPORT] Could not resolve 'cloudflare:workers'`, treated as external.                                                                           |
| L3  | L2 with `inputOptions: { external: ["cloudflare:workers"] }`                                                | exit 0, no warning, 87 files. `dist/cloudflare/internal/object.js` keeps `import { DurableObject } from "cloudflare:workers"`.                                                                   |
| L4  | Two blocks instead (cloudflare apart, `root: "src"`)                                                        | exit 0, but `SqliteLedger` is built twice (`dist/sqlite.js` and `dist/SqliteLedger.js`), two copies of one module. Rejected.                                                                     |
| L5  | L3 without `tsconfig.build.json`                                                                            | exit 1: `src/laws/stamp-kit.ts(80,14): error TS4023 ... 'Played' from ... Ledger.test-support`.                                                                                                  |
| L6  | Built files' imports                                                                                        | `effect` (and `effect/encoding`, `effect/http`), `@kalfa/diagnostics/Hidden`, `fast-sha256`, `@cloudflare/workers-types` (two `.d.ts`), `cloudflare:workers` (one `.js`). No driver, no `node:`. |
| L7  | `devExports`                                                                                                | `.`, `./cloudflare`, `./memory`, `./sqlite`, `./package.json` at `./dist/<key>.js`; the dev map rewritten in tsdown's order.                                                                     |
| L8  | `pnpm pack`, tarball read                                                                                   | `README.md`, `package.json`, `dist/`, `src/` without tests or test support, `docs/`. Also `src/LedgerTest.ts` and `src/laws/*.ts`, until renamed.                                                |
| L9  | Maps inside the unpacked tarball                                                                            | 41 maps, 41 sources, every one resolves to a shipped `src/` file. `dist/index.js`, `dist/cloudflare.js` and their `.d.ts` have no map: they only re-export (Findings 4).                         |
| L10 | Packed manifest                                                                                             | peers `effect: ^4.2.0`, `@cloudflare/workers-types` optional; `@kalfa/diagnostics: 0.0.0`, `fast-sha256: 1.3.0`.                                                                                 |
| L11 | Plant: `import { readFileSync } from "node:fs"` in `SqliteLedger.ts`                                        | exit 1: `node:fs is imported in sqlite.d.ts` and `in sqlite.js`.                                                                                                                                 |
| L12 | Plant: `import { DurableObject } from "cloudflare:workers"` in `SqliteLedger.ts`                            | **exit 0**, clean. The build lets any file import the platform module (law L2's reason).                                                                                                         |
| L13 | 3269's ledger source applied, fifth entry `transport`, `@kalfa/transport` an optional peer at `workspace:^` | exit 0, attw and publint clean. Built imports add `@kalfa/transport` (4) and `effect/socket` (2). Packed peer `^0.0.0`; exports gain `./transport`.                                              |
| L14 | Low-end run, ledger linked in by hand, `extends: true` as today                                             | `MemoryLedger.test.ts` 149 pass; `Class.test.ts` fails: `Cannot find package 'cloudflare:workers'`.                                                                                              |
| L15 | L14 with the project's `extends` at ledger's own `vitest.config.ts`                                         | `Class.test.ts` 32 of 32 pass.                                                                                                                                                                   |

Every build warned that tsdown's next minor drops TypeScript 7.0, as in 3199.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `catalog:peers` (`^4.2.0`); ledger joins `kalfa/effect-peers/4.2.0` (L14, L15).                          |
| 2, test libraries           | `vitest` and `@effect/vitest` leave the peers; the laws are test support, which no entry imports.        |
| 3, source ships             | `files` as 3199; the renames; L8, L9.                                                                    |
| 4, tsdown                   | The recipe above; `@cloudflare/workers-types`, which a published `.d.ts` imports, is a peer (L1).        |
| 5, runtime                  | One `neutral` block for every entry; no Node block; `cloudflare:workers` named as the platform's module. |
| 6, `/test` entries          | `./test` leaves `exports`.                                                                               |
| 7, pnpm only                | No guard; `prepack` is `tsdown`.                                                                         |
| 8, manifest tests go        | P1 deleted. E1 and E2 stay: they pin the root's exports, not the manifest.                               |
| 9, no pack-and-install test | None here.                                                                                               |
| 10, pkg.pr.new              | Dropping `private: true` lists it; no workflow edit.                                                     |

## The shape

### `kalfa/ledger/tsdown.config.ts` (new, tried as L3 and L13)

3199's file, comments kept, with these differences:

```ts
// Sketch: what changes from kalfa/diagnostics/tsdown.config.ts.

/** The platform's own module, which workerd gives and no package does: the one import past the manifest. */
const PLATFORM = "cloudflare:workers";

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` and `sqlite` keep their names
  // though their files are MemoryLedger.ts and SqliteLedger.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/MemoryLedger.ts",
    sqlite: "src/SqliteLedger.ts",
    cloudflare: "src/cloudflare/index.ts",
    transport: "src/transport/index.ts", // added once 3269 is merged into the branch
  },
  // No Node built-in is exempt, so the build fails on a `node:` import. `sqlite` too: its adapters are typed by the
  // calls they make, so it loads no driver and no Node module.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `cloudflare:workers` stays an import as written, as a Node built-in does under `platform: 'node'`.
  inputOptions: { external: [PLATFORM] },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of it
  // in `dist/node_modules/`. The platform's module is allowed too; L2 in .oxlintrc.json keeps it to one file.
  deps: {
    neverBundle: true,
    onlyImport: [
      ...Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
      PLATFORM,
    ],
  },
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

### `kalfa/ledger/tsconfig.build.json` (new) and `tsconfig.json`

git's file, byte for byte:

```json
{
  "extends": "./tsconfig.json",
  "include": ["src"],
  "exclude": ["src/**/*.test.ts", "src/**/*.test-support.ts"]
}
```

`tsconfig.json`'s `include` gains `"tsdown.config.ts"`.

### `kalfa/ledger/package.json`

```jsonc
// Sketch of the result once 3269 is in; tsdown writes both export maps and their order (L7).
{
  "name": "@kalfa/ledger",
  "version": "0.0.0",
  "type": "module",
  "description": "(unchanged)",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/ledger",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "lint": "oxlint --deny-warnings -c .oxlintrc.json src",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "test:integration": "vitest run integration.test",
    "typecheck": "tsc --noEmit -p .",
  },
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/index.ts",
    "./cloudflare": "./src/cloudflare/index.ts",
    "./memory": "./src/MemoryLedger.ts",
    "./sqlite": "./src/SqliteLedger.ts",
    "./transport": "./src/transport/index.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "access": "public",
    "exports": {
      ".": "./dist/index.js",
      "./cloudflare": "./dist/cloudflare.js",
      "./memory": "./dist/memory.js",
      "./sqlite": "./dist/sqlite.js",
      "./transport": "./dist/transport.js",
      "./package.json": "./package.json",
    },
  },
  "dependencies": {
    "@kalfa/diagnostics": "workspace:*",
    "fast-sha256": "catalog:",
  },
  "peerDependencies": {
    "@cloudflare/workers-types": "catalog:peers",
    "@kalfa/transport": "workspace:^",
    "effect": "catalog:peers",
  },
  "peerDependenciesMeta": {
    "@cloudflare/workers-types": { "optional": true },
    "@kalfa/transport": { "optional": true },
  },
  "devDependencies": {
    "@alchemy.run/cloudflare": "catalog:",
    "@arethetypeswrong/core": "catalog:",
    "@cloudflare/workers-types": "catalog:",
    "@effect/platform-node": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@kalfa/transport": "workspace:*",
    "@types/better-sqlite3": "catalog:",
    "@types/node": "catalog:",
    "alchemy": "catalog:",
    "better-sqlite3": "catalog:",
    "effect": "catalog:",
    "oxlint": "catalog:",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
}
```

- **Gone:** `private`, `engines`, `./test`, the peers `better-sqlite3`, `vitest`, `@effect/vitest` and their meta.
- **Before 3269 is in:** no `./transport`, no `@kalfa/transport` anywhere; the rest is the same.
- **Alchemy stays a dev dependency** for the workerd laws' deploy (3221's L1 lint keeps it out of product files). The
  ticket's line "no `@alchemy.run/*` in dependencies or peers" already holds on the base.
- **`LICENSE`**: `kalfa/markdown/LICENSE` from 3285, byte for byte (MIT, `Copyright (c) 2026 kamp-us`). npm packs it
  without `files` naming it.

### The catalog (`pnpm-workspace.yaml`)

Ledger's literal versions move to the catalog (0051), at the versions installed today, so the lockfile resolves the
same packages:

```yaml
catalog:
  "@cloudflare/workers-types": 5.20261027.1
  "@types/better-sqlite3": 9.6.0
  better-sqlite3: 13.2.0
  fast-sha256: 1.3.0

catalogs:
  # The peer ranges a published kalfa package asks for (`catalog:peers`): a promise to its users, never a dev pin. For
  # effect, `^` on the `.0` of the build pin's minor, as Effect's own packages ask for effect; vitest is the range
  # @effect/vitest at that `.0` accepts. For any other peer, `^` on the version the package builds against.
  peers:
    "@cloudflare/workers-types": ^5.20261027.1
    "@effect/vitest": ^4.2.0
    effect: ^4.2.0
    vitest: ^5.0.0
```

The low-end check reads only effect's family in `peers` (`LowEnd.ts`), so the new line is no drift.
`kalfa/transport`, `next/packages/libfabrika` and `next/apps/fabrika` still pin `@cloudflare/workers-types` by hand;
they are not touched here (Findings 2).

### L2 in `kalfa/ledger/.oxlintrc.json`

```jsonc
// Sketch. The top-level ban gains the platform's module; one file is let through.
"no-restricted-imports": ["error", { "patterns": [
  { "regex": "^(@alchemy\\.run/|alchemy(/|$))", "message": "(unchanged)" },
  { "regex": "^cloudflare:", "message": "Only src/cloudflare/internal/object.ts imports the platform's module: the build lets any file import it, and on Node it fails." }
] }],
// overrides, before the test override:
{ "files": ["src/cloudflare/internal/object.ts"],
  "rules": { "no-restricted-imports": ["error", { "patterns": [ /* the Alchemy pattern alone */ ] }] } }
```

### The low-end run (`kalfa/effect-peers/4.2.0`)

- `package.json`: `devDependencies` gain `"@kalfa/ledger": "workspace:*"`, so `listed` names it and LE11's
  `PeerNotRunAtLowEnd` stays green once ledger peers `catalog:peers`.
- `src/Run.ts`, `project`: `extends` becomes the package's own config (L15), and its doc comment says why.

```ts
// Sketch. Each listed package runs with its own vitest.config.ts, as its own `test` script does, so an alias it
// sets (ledger's `cloudflare:workers` stand-in) holds here too.
export const project = (name: string) => {
  const root = realpathSync(join(here, "node_modules", name));

  return {
    extends: join(root, "vitest.config.ts"),
    root,
    plugins: [PLUGIN],
    test: {
      name: `${name} on effect ${lowEnd}`,
      exclude: UNIT_ONLY,
      setupFiles: [join(here, "src/version.setup.ts")],
    },
  };
};
```

### The law suite becomes test support

`git mv` each: `src/LedgerTest.ts` to `src/LedgerTest.test-support.ts`, and `src/laws/<name>.ts` to
`src/laws/<name>.test-support.ts` for all twelve (`admission-spans`, `admissions`, `common`, `name-pages`, `pages`,
`spans`, `stamp-kit`, `stamps`, `streams`, `suite`, `transactions`, `waits`). Every import of them follows. The doc
comments of `src/index.ts` and `src/Ledger.ts` stop naming `@kalfa/ledger/test`: the laws live in the package's tests.

### Package.test.ts

| Law                                                                                           | Fate                                                                                      | Why                                                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| P1 (the whole manifest: private, dependencies, peers, exports, Alchemy, the platform's types) | **Deleted** with `QUALITY`, `devOnly`, `Manifest`, `EXACT`, `DIAGNOSTICS`, `ROOT_PACKAGE` | Bar line 8. It also fails on every new field. 3269 amends P1 too: on the merge, delete it whole. |
| E1, E2 (the root's exports are the very values their files make)                              | Stay                                                                                      | They pin the public API, not the manifest.                                                       |

The header comment drops P1 and says the build holds what the package publishes. `part` stays if E1 still uses it
(it does, for `Unavailable`).

### README and docs

- **README, Install:** "Use Node 26" and "effect 4.1.3" go. It becomes: `npm install @kalfa/ledger effect`; `effect`
  is a peer at `^4.2.0`; `./cloudflare` needs `@cloudflare/workers-types` (types only, an optional peer) and runs in a
  Worker; `./transport` needs `@kalfa/transport` (an optional peer); a SQLite driver is the app's own, typed by the calls
  the adapter makes. It imports no Node module, and its build checks that.
- **README:** the "It is not on npm yet" paragraph and its `sh` block go, and so does the `@kalfa/ledger/test` line.
  The entry-points table keeps its four rows and gains 3269's `./transport` row once that is in. The "four entry
  points" count in the Documentation list follows.
- **Docs, only the lines that become false:** delete `docs/reference/laws.md` and its row in `docs/reference/index.md`;
  `docs/explanation/about-one-core.md` line 41 says the laws live in the package's tests; `docs/reference/sqlite.md`
  line 58 and `docs/how-to/keep-the-ledger-in-sqlite.md` line 43 stop calling `better-sqlite3` an optional peer;
  `docs/tutorials/first-entries.md` loses the pack steps and installs from npm (`effect` with no version). "Node 26"
  in the tutorial stays: it is how the tutorial runs its `.ts` file, as 3240 and 3285 decided.

### The Changesets note

`.changeset/kalfa-ledger-first-release.md`; `ledger-object-class.md` (and 3269's `ledger-transport.md`) are deleted
with it (doubt 2):

```md
---
"@kalfa/ledger": minor
---

First release: an append-only log of entries in named streams, with Effect. The Ledger and RemoteLedger services, its
ids, entries, settings and errors, stamps and admissions; a ledger in memory (`/memory`), on a synchronous SQLite the
app owns (`/sqlite`), in a Durable Object class an app extends on Cloudflare (`/cloudflare`), and the remote ledger
over a signed-in connection (`/transport`).
```

Before 3269 is in, the last clause goes.

## Merge order and the neighbors

| Pull request                                                             | What it means here                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| https://github.com/kamp-us/tea-fabrika/pull/3269 (2090, `./transport`)   | Merged into this branch when it lands. Then: add the `transport` entry, make the peer `workspace:^`, delete P1's amended copy, fold its note, take its README row. This makes 3206 a blocker (The answer, last bullet).                                                                                                                                                                                                                                                                 |
| https://github.com/kamp-us/tea-fabrika/pull/3303 (2091, stacked on 3269) | Makes `./cloudflare` import `@kalfa/transport` and `@kalfa/transport/cloudflare` at run time. The optional peer then covers `/cloudflare` too, and the README must say so. Its `ledger-from-class.md` names `@kalfa/ledger` and `@kalfa/identity` together: with ledger public and identity private, Changesets refuses every command ("mixed changeset"). Whoever lands second splits it (Findings 3). It also edits four `src/laws/` files that this renames; git follows the rename. |
| https://github.com/kamp-us/tea-fabrika/pull/3285 (3203, markdown)        | Ledger needs no tsdown patch. Only `LICENSE`'s text is copied. No shared hunk in `pnpm-workspace.yaml` (3285 adds a `patchedDependencies` line; this adds catalog lines).                                                                                                                                                                                                                                                                                                               |
| https://github.com/kamp-us/tea-fabrika/pull/3297 (3198, release)         | No edit. Its C4 law reads every real note, so this pull request's note must name ledger alone.                                                                                                                                                                                                                                                                                                                                                                                          |
| 3206 (`@kalfa/transport` ready)                                          | Must merge first once 3269 is in. Its plan should take the same `@cloudflare/workers-types` catalog and peer lines.                                                                                                                                                                                                                                                                                                                                                                     |

## One value traced through

1. The builder runs `pnpm pack` in `kalfa/ledger`. `prepack` runs tsdown on five entries under `neutral`.
2. `cloudflare/internal/object.ts` says `import { DurableObject } from "cloudflare:workers"`. `inputOptions.external`
   keeps it as written in `dist/cloudflare/internal/object.js`; `onlyImport` finds `cloudflare:workers` in its list.
3. `cloudflare/LedgerObject.ts` says `import type * as cf from "@cloudflare/workers-types"`. The `.js` drops it;
   `dist/cloudflare/LedgerObject.d.ts` keeps it, and `onlyImport` finds it among the peers.
4. publint and attw read the tarball pnpm packs: clean. pnpm writes `effect: ^4.2.0`,
   `@cloudflare/workers-types: ^5.20261027.1`, `@kalfa/transport: ^0.1.0` (by then), `@kalfa/diagnostics: 0.1.0`,
   `fast-sha256: 1.3.0`.
5. A user on a Worker runs `npm install @kalfa/ledger effect @cloudflare/workers-types`, writes
   `export class Ledger extends LedgerObject(settings, { waker }) {}`, and deploys with wrangler. Wrangler's bundler
   leaves `cloudflare:workers` to workerd. A user of `/memory` on Node installs neither optional peer and never loads
   `/cloudflare`.

## Laws

The publish shape is held by the build, as 3199's are; the builder runs each plant again as evidence. No law takes
generated inputs: each reads the package's own files at head, and no generated value says what a package ships. So
there is no `## Generators` list.

| Law    | Kind                            | What it says                                                                                           | Plant that turns it red                                                                                                                                                                       |
| ------ | ------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1     | build (`pnpm pack`)             | A built `.js` or `.d.ts` imports only the manifest's dependencies and peers, and `cloudflare:workers`. | `node:fs` in `SqliteLedger.ts` (L11); `@cloudflare/workers-types` out of the peers (L1); `cloudflare:workers` out of `onlyImport` (L1); `@kalfa/transport` out of the peers, once 3269 is in. |
| B2     | build                           | Published `exports` point at files that exist, `types` first.                                          | 3199's T11 and T13 plants.                                                                                                                                                                    |
| B3     | build                           | Published `exports` point at `dist/` only, under the export names the entry keys give.                 | 3199's T15 plant; an array `entry` writes `./MemoryLedger` in place of `./memory` (3201's note: only `git diff` on the manifest shows it).                                                    |
| B4     | build                           | The type build reads the shipped source only.                                                          | Drop `tsconfig: "tsconfig.build.json"`: TS4023 (L5).                                                                                                                                          |
| L2     | lint                            | Only `src/cloudflare/internal/object.ts` imports `cloudflare:`.                                        | Import `cloudflare:workers` in `SqliteLedger.ts`: oxlint red, while the build passes (L12).                                                                                                   |
| LE11   | test (existing, repo)           | Every package that peers `effect` from `catalog:peers` is in the low-end run.                          | Drop `@kalfa/ledger` from `kalfa/effect-peers/4.2.0`'s dev dependencies: `PeerNotRunAtLowEnd`.                                                                                                |
| R      | test (existing, low-end run)    | Ledger's unit tests pass on effect 4.2.0, with its own config.                                         | Set `extends` back to `true`: `Class.test.ts` fails on `cloudflare:workers` (L14).                                                                                                            |
| E1, E2 | test                            | Unchanged.                                                                                             | As today.                                                                                                                                                                                     |
| T      | type                            | `tsdown.config.ts` type-checks under the package's `tsc`.                                              | Read `pkg.dependencies` straight from the JSON import (3199's T18).                                                                                                                           |
| C4     | test (3297's, once on the base) | The real notes plan releases of published packages alone.                                              | Name `@kalfa/transport` in the ledger note while it is private.                                                                                                                               |

No law holds "no shipped entry imports a test-support file" or "no Node global": the bar's two known gaps. Ledger has
neither today (no shipped file imports a `*.test-support.ts`; the trial's built `.js` files hold no `process` or
`Buffer` import, and reading found none).

## Files

| File                                                                  | Change                                                      | Product lines expected             |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------- |
| `kalfa/ledger/tsdown.config.ts`                                       | New, the recipe                                             | about 35                           |
| `kalfa/ledger/tsconfig.build.json`                                    | New, git's                                                  | 0 (5 lines)                        |
| `kalfa/ledger/tsconfig.json`                                          | `include` gains `tsdown.config.ts`                          | 0 (1 line)                         |
| `kalfa/ledger/package.json`                                           | As sketched; partly written by tsdown                       | 0 (config, about 40 lines changed) |
| `kalfa/ledger/LICENSE`                                                | New, 3285's text                                            | 0 (21 lines)                       |
| `kalfa/ledger/.oxlintrc.json`                                         | L2                                                          | 0 (config, about 15 lines)         |
| `kalfa/ledger/src/LedgerTest.ts`, `src/laws/*.ts` (13 files)          | `git mv` to `*.test-support.ts`, imports follow             | 0 (renames, about 25 import lines) |
| `kalfa/ledger/src/index.ts`, `src/Ledger.ts`                          | Doc comments stop naming `/test`                            | about 4                            |
| `kalfa/ledger/src/Package.test.ts`                                    | P1 and its helpers out                                      | 0 (about 130 lines out)            |
| `kalfa/ledger/README.md`, 6 files in `docs/` (one deleted)            | The lines above                                             | 0                                  |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`                               | Catalog lines, the `peers` line and comment; `pnpm install` | 0                                  |
| `kalfa/effect-peers/4.2.0/package.json`, `src/Run.ts`                 | Ledger listed; `extends`                                    | about 5                            |
| `.changeset/kalfa-ledger-first-release.md`                            | New; `ledger-object-class.md` deleted                       | 0                                  |
| After 3269: the `transport` entry, the peer, the note, the README row | As above                                                    | about 2                            |

## Size

1. **The build swap (about 2 agent hours).** Catalog lines and `pnpm install`; `tsdown.config.ts`,
   `tsconfig.build.json`, the `tsconfig` include; the manifest; `LICENSE`; the renames; P1 out; L2. Run `pnpm build`,
   `pnpm pack`, and B1 to B4 and L2's plants for the evidence. Lands whole: ledger builds, packs and tests green, its
   peer at `catalog:peers`.
2. **The low-end run (about 0.75 agent hours).** Ledger listed, `Run.ts`'s `extends`; run the whole low-end project
   (`turbo run test --filter=@kalfa/effect-peers-4.2.0`) and LE11. Lands whole with slice 1, since LE11 goes red
   between them.
3. **Release notes and docs (about 1 agent hour).** The Changesets note and the fold, README, the six docs files.
4. **After 3269 is merged into the branch (about 0.75 agent hours).** The `transport` entry, the `workspace:^` peer, P1's
   amended copy deleted, its note folded, its README row; build and pack again (L13 as evidence).
5. **Before the pull request opens.** Comment on 3181: the platform module (`cloudflare:workers` in `onlyImport` and
   `inputOptions.external`, with L2) and the low-end run's `extends`, so transport and program copy them.

The pull request does not merge before 3206 once slice 4 is in (doubt 1). It ends with:

> **Owner's first release of `@kalfa/ledger`**
>
> 1. Hand publish, once 3198 has merged, `@kalfa/diagnostics` and `@kalfa/transport` are on npm, and the version pull
>    request has made `0.1.0`: from a checkout at that merge (`git switch --detach <sha>`,
>    `pnpm install --frozen-lockfile`), `pnpm --filter @kalfa/ledger publish --access public --no-git-checks`.
> 2. On npmjs.com, the package's Settings, Publishing: add a GitHub Actions trusted publisher with organization
>    `kamp-us`, repository `tea-fabrika`, workflow `publish.yaml`, environment `npm`. Then dispatch `publish` once; it
>    goes green.

## Words

No new domain word. "Published package" is already in `kalfa/GLOSSARY.md` (3199). "The platform's module" is 0110's
phrase and the package's own comments'; it needs no entry.

## What this cannot tell us

- No run on workerd (the integration laws are CI only) and no outside install (bar line 9). attw resolves types; it
  does not run `/cloudflare` under wrangler. The trial shows only that `cloudflare:workers` stays an import.
- If a future published `.d.ts` names `cloudflare:workers` (today none does: `object.ts` has no type file in `dist/`),
  a user's compiler needs that module's declaration from their own Workers types. Not seen; L2 keeps the module to one
  file, which makes it easy to check.
- The `./transport` build was tried on 3269's head as of today, with transport linked by hand, not installed. 3303's
  shape on top of it was read, not built.
- The low-end `extends` fix ran for ledger's `Class.test.ts` alone; the whole project's run is the builder's.
- Whether `^5.20261027.1` is the true low end of `@cloudflare/workers-types` for these types: compiled only against
  that one version.

## Open questions

None for the owner: each call above is mine, with how sure. Owner-only steps are the two at the end of the pull
request (hand publish, trusted publisher).

## Findings

1. **The `LICENSE` holder differs between lanes.** 3285 (markdown, diagnostics) writes `Copyright (c) 2026 kamp-us`;
   3302 (config) writes "the kalfa contributors". This plan copies 3285's. One of them should change before the first
   publish, so every kalfa package names the same holder.
2. **`@cloudflare/workers-types` is pinned outside the catalog in four packages** (`kalfa/ledger`, `kalfa/transport`,
   `next/packages/libfabrika`, `next/apps/fabrika`), all at `5.20261027.1`, against 0051. This fixes ledger's; 3206
   should take transport's. The research note the ticket's first comment names cites `5.20261109.1`, still not what is
   installed.
3. **3303's `ledger-from-class.md` is a mixed note.** It names `@kalfa/ledger` and `@kalfa/identity`. Once ledger is
   public and identity private, `changeset status` refuses it, which fails 3297's `release` job on every pull request.
   It must split in two (or fold into ledger's first-release note, if ledger is not yet released).
4. **Re-export-only entries ship no maps.** `dist/index.js`, `dist/cloudflare.js` and their `.d.ts` have no `.map`
   (L9): rolldown writes none for a file that only re-exports. Go-to-definition still lands in each module's own `.d.ts`,
   which has one. Bar line 3 reads as "every file has a map"; this is the one place it does not.
5. **The low-end run ignored each package's own Vitest config.** Any package whose config adds an alias or a setup file
   ran differently there than under its own `test` script, with no sign. Fixed here by `extends` (doubt 3).
6. **The tracer gap the ticket's first comment names is real and unfiled.** On a plain class the object's spans reach
   no tracer. A follow-up ticket: a tracer layer option on `LedgerObject` (doubt 7).
