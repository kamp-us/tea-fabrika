# Plan: ticket 2055, the config root entry loads no command-line code

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2055. Version: today's tooling, `kalfa/config` (neither `next/`
nor the frozen `packages/`). Unblocks https://github.com/kamp-us/tea-fabrika/issues/3200, on the map
https://github.com/kamp-us/tea-fabrika/issues/3179.

## The answer

`flags` and its `Flags` type move from `SettingGroup` (the root entry) to `@kalfa/config/Cli`, the entry that already
loads `effect/cli`. `FlagValues` stays on `SettingGroup`, since it is the type of `layer`'s `flags` option and needs no
command-line code. The flag builder moves into `internal/cli/`, and its `kept` set is read on each call instead of at
load. A new law starts a fresh Node process, imports `src/index.ts` with Node's own module hooks, and checks that no
module of `effect/cli` loaded.

```ts
// Before: the root carried command-line code.
import { SettingGroup } from "@kalfa/config";
Command.make("demo", { settings: SettingGroup.flags(Delivery) }, ({ settings }) =>
  program.pipe(Effect.provide(SettingGroup.layer(Delivery, { version, flags: settings }))),
);

// After: the flags come from the command-line entry; the layer is unchanged.
import { SettingGroup } from "@kalfa/config";
import { flags } from "@kalfa/config/Cli";
Command.make("demo", { settings: flags(Delivery) }, ({ settings }) =>
  program.pipe(Effect.provide(SettingGroup.layer(Delivery, { version, flags: settings }))),
);
```

Measured on main with a scratch probe (Node's `module.registerHooks`, a `load` hook): importing `src/index.ts` loads
405 modules, 26 of them under `effect/dist/cli/`, and every one comes in through three imports in
`src/internal/flags.ts` (`effect/cli/Command`, `CommandSpec`, `Flag`). No other file of the root's graph imports
`effect/cli`. So moving the builder out is enough: nothing else needs to change for the law to hold.

## How others do it

- **Effect itself (4.1.3, read in `node_modules/effect/src/cli/Flag.ts:1220`).** `effect/cli`'s `Flag.withFallbackConfig`
  reads Effect's `Config`. The command-line module depends on the config module, never the other way: `effect`'s root
  `index.js` and `Config.js` import nothing from `cli/`. Our root is the config core, so it follows the same direction.
- **Our own protocol (https://github.com/kamp-us/tea-fabrika/issues/1749, its answer).** "Two entry points: the root and
  `/cli` (command code stays out of a Worker)." The same answer also names `SettingGroup.flags(group)`. The two lines
  clash once a Worker imports the root, and this ticket picks the first: command code stays out of a Worker. The flags
  plan (`.kalfa/quests/kalfa-config-flags-PLAN.md`, "Calls taken") kept `flags` on the root at 85%, on the premise
  that a bundler drops `effect/cli` because `effect` marks itself free of side effects. That premise failed:
  `internal/flags.ts` runs `CommandSpec.resolve` at load, which is a side effect of our module, and
  `kalfa/config/package.json` has no `sideEffects` field, so a bundler keeps it, and plain Node (tests, `vitest`,
  `wrangler dev` without bundling) loads it every time.
- **ADR 1715** (`.kalfa/decisions/1715-each-adapter-is-an-entry-point.md`): an adapter is an entry point named for what
  it adapts to, and what it needs is "needed only by the entry point that uses it". `Cli` is the entry that adapts
  Configuration to `effect/cli`; `flags` adapts a group to `effect/cli` flags.
- **Erlang/OTP.** `application:get_env/2` is the core read. Command-line `-App Key Value` arguments are parsed by
  `init` at boot, outside the `application` module, and handed in as data. Our layer already takes flags as plain data
  (`FlagValues`), so the read side needs no command-line code, just as OTP's does not.
- **Viper and Cobra (Go), from memory, marked as such.** `viper.BindPFlags` takes a `pflag.FlagSet` built by the
  command-line package; Viper's core reads values. The binding sits on the command-line side's types.

No new helper: the probe uses Node's own `module.registerHooks` (stable since Node 22.15 and 23.5; the repo pins Node
26.13.0 in the root `package.json`).

## The shape

### `src/internal/flags.ts`: types only (sketch, about 20 lines)

Every import is `import type`, so loading it loads nothing. The two types stay side by side so their key rules cannot
drift apart.

```ts
import type * as Flag from "effect/cli/Flag";
import type * as Option from "effect/Option";
import type * as Setting from "../Declaration.ts";
import type { Watched } from "./window.ts";

/** One optional text flag: none when the person did not give it. */
export type Text = Flag.Flag<Option.Option<string>>;

export type Flags<R extends ReadonlyArray<Setting.Any>> = /* as today */;
export type FlagValues<R extends ReadonlyArray<Setting.Any>> = /* as today */;
```

### `src/internal/cli/flags.ts`: the builder (`git mv` of today's `internal/flags.ts`, then cut to this)

```ts
import * as Command from "effect/cli/Command";
import * as CommandSpec from "effect/cli/CommandSpec";
import * as Flag from "effect/cli/Flag";
import * as Option from "effect/Option";

import type * as Setting from "../../Declaration.ts";
import type { Text } from "../flags.ts";

/** The names and aliases Effect's runner reads before a command's own flags, from its default built-ins. Read on each call, so loading this module runs nothing. */
const kept = (): ReadonlySet<string> =>
  new Set(
    Option.getOrThrow(CommandSpec.resolve(Command.make("x"), ["x"])).flags.flatMap((flag) =>
      flag.scope._tag === "Global" ? [flag.name, ...flag.aliases] : [],
    ),
  );

export const make = (settings: ReadonlyArray<Setting.Any>): Readonly<Record<string, Text>> => {
  const reserved = kept();
  return Object.fromEntries(/* as today, with `reserved.has(s.name)` */);
};
```

No cache: `make` runs once per `flags(group)` call, and a command is built once. A cache would add a mutable cell for
no measured cost.

### `src/SettingGroup.ts`

```ts
// line 19, before:
import { type FlagValues, type Flags, make as build } from "./internal/flags.ts";
// after: a top-level `import type`, never `import { type ... }` (see the law's plant (b)).
import type { FlagValues } from "./internal/flags.ts";
```

- `export const flags` (lines 218 to 232) goes.
- `Flags` leaves the `export type { ... }` block; `FlagValues` and `Live` stay. `FlagValues`'s doc becomes "What a
  command's handler gets for `Cli.flags(group)`: ... Pass it to `layer` as its `flags`."
- `layer`'s doc: "`flags` is what the command's handler got for `flags(group)`" becomes "for `flags(group)` from
  `@kalfa/config/Cli`".

### `src/Cli.ts`

```ts
import { make as build } from "./internal/cli/flags.ts";
import type { Flags } from "./internal/flags.ts";
import { watched } from "./internal/window.ts";

export type {
  /** One `effect/cli` flag per setting a flag may set, by setting name. A file-only setting has no key, so a record that names one does not compile, and each other key is optional. @category models */
  Flags,
};

/**
 * One `effect/cli` flag per setting, for the app's own command: named as the setting is, as `--instance.port`, with the
 * setting's description as its help text. A file-only setting has no flag. Hand what the handler gets to
 * `SettingGroup.layer` as its `flags`.
 *
 * **Gotchas**
 *
 * Throws an `Error` for a setting whose name is a flag Effect's command line keeps for itself, as `help` or `version`.
 *
 * @category combinators
 */
export const flags = <App extends string, R extends ReadonlyArray<Setting.Any>>(
  group: SettingGroup.SettingGroup<App, R>,
): Flags<R> =>
  // SAFETY: as today's comment in SettingGroup.ts.
  build(watched(group.settings)) as Flags<R>;
```

The module's first doc line gains "and the flags of one group for an app's own command". `Cli.ts` already imports
`type * as SettingGroup` and `type * as Setting`; no name in it is `flags` or `Flags` today.

The existing layer rule (`layer-rules.json`, `kalfa-config-cli`, paths `kalfa/config/src/Cli*.ts` and
`kalfa/config/src/internal/cli`) already covers the moved file, and `kalfa-config` (the rest of `src/`) may not import
it. No change to `layer-rules.json` or `boundary-rules.json`.

## One value, traced

1. A Worker builds `@kalfa/github`'s settings: `kalfa/github/src/Settings.ts` does
   `import { Setting, type SettingGroup } from "@kalfa/config"`.
2. Node resolves `@kalfa/config` to `src/index.ts`, which loads `Declaration.ts` and `SettingGroup.ts`.
3. `SettingGroup.ts`'s `import type { FlagValues } from "./internal/flags.ts"` is erased by type stripping, so
   `internal/flags.ts` is never loaded. No other root file imports `internal/cli/` or `effect/cli`.
4. The Worker's graph holds the same modules as today minus the 26 `effect/cli` files and `internal/flags.ts`, and
   nothing ran but declarations.
5. On the command-line side, an app does `import { flags } from "@kalfa/config/Cli"`. Loading `Cli.ts` loads
   `internal/cli/flags.ts` and `effect/cli`, and still runs no `CommandSpec.resolve`.
6. `flags(Delivery)` calls `make`, which now calls `kept()` once, gets `{ help, h, version, ... }`, and returns
   `{ "delivery.approver": Flag<Option<string>>, ... }` typed as `Cli.Flags<R>`.
7. Effect's runner gives the handler `{ "delivery.approver": Option.some("ada") }`, which is
   `SettingGroup.FlagValues<R>`; the handler passes it to `SettingGroup.layer(Delivery, { version, flags: settings })`
   exactly as before.

## Laws

| Id  | Kind                                                                | Law                                                                                                                                                                                      | Plant (wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | test, `kalfa/config/src/index.load.test.ts` (new)                   | A fresh Node process that imports `src/index.ts` loads no module under the folder `effect/cli` resolves to, and the list it reports holds `src/index.ts` itself.                         | (a) Put `flags` back on `SettingGroup`, importing `make` from `./internal/cli/flags.ts`. (b) Write `SettingGroup.ts`'s import as `import { type FlagValues } from "./internal/flags.ts"` and give `internal/flags.ts` an inline `import { type Flag } from "effect/cli"`: the inline form keeps the module at run time (checked in a scratch run: `import { type T }` ran the module, `import type { T }` did not). (c) Add `export * as Cli from "./Cli.ts"` to `index.ts`. |
| L1g | test, same file (guard)                                             | The same probe over `src/Cli.ts` reports at least one module under that folder, so L1 cannot pass because the probe is blind.                                                            | Test-side guard, no product plant: break the probe's folder match or the hook, and L1g goes red where L1 would stay green.                                                                                                                                                                                                                                                                                                                                                   |
| L2  | test, `SettingGroup.flags.test.ts` (calls repointed to `Cli.flags`) | F2 to F12 hold as today: one optional text flag per setting that is not file-only, named as the setting, refusing a name Effect keeps (`help`, `version`, ...), read first by the layer. | Drop the `reserved.has(s.name)` check in `internal/cli/flags.ts`: the refusal law (around line 1314) goes red. Make `kept()` return an empty set: the same law goes red.                                                                                                                                                                                                                                                                                                     |
| L3  | type, `SettingGroup.flags.types.test.ts` (F1, repointed)            | `Command.Config.Infer<{ settings: Cli.Flags<R> }>["settings"]` equals `SettingGroup.FlagValues<R>`, for a named group and a wide one; a file-only setting has no key in either.          | Drop the `fileOnly` filter from `FlagValues` in `internal/flags.ts`: line 113's equality goes red.                                                                                                                                                                                                                                                                                                                                                                           |
| L4  | lint, `pnpm lint:layers` (existing rule, no change)                 | No file of the `kalfa-config` layer imports `kalfa/config/src/internal/cli`.                                                                                                             | Plant (a) above. This runs in the merge queue, not on the pull request; the builder runs it once with plant (a) to see it red.                                                                                                                                                                                                                                                                                                                                               |

Why no generated inputs: L1 observes one thing, the repo's real module graph, and there is no input space to sample;
its plants are the three ways a load can come back. L2 and L3 already run over generated groups and keep their
generators. Why no own law for "loading `Cli.ts` runs no `CommandSpec.resolve`": no clean probe sees one function call
at load short of rewriting Effect's module source in a hook, and the ticket's scope is the root's graph, which L1
holds. The lazy `kept` keeps its behavior under L2.

Why a test and not a lint for L1 (the design reference says a check on the shape of code is a lint): the fact is what
loads at run time, not how a file is written. oxlint's `no-restricted-imports` sees one file's imports; it misses a
path through a file it must leave out (`Cli.ts`), a path through another package, and it needs a hand list of the
root's files. L4 is the shape check that already exists; L1 is the run-time fact.

### How L1 runs (sketch)

```ts
import { execFileSync } from "node:child_process";

import { expect, it } from "@effect/vitest";

const probe = [
  'import { registerHooks } from "node:module";',
  "const loaded = [];",
  "registerHooks({ load: (url, context, next) => { loaded.push(url); return next(url, context); } });",
  "await import(process.argv[1]);",
  'process.stdout.write(JSON.stringify({ loaded, cli: new URL(".", import.meta.resolve("effect/cli")).href }));',
].join("\n");

/** Every module a fresh Node loads to import one file, and the folder `effect/cli` lives in. */
const load = (entry: URL) =>
  JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "--eval", probe, entry.href], {
      cwd: new URL("..", import.meta.url), // the package folder, so `effect/cli` resolves as the package sees it
      env: {}, // no NODE_OPTIONS from the runner, so no loader of its own joins in
      encoding: "utf8",
    }),
  ) as { readonly loaded: ReadonlyArray<string>; readonly cli: string };
```

- `execFileSync` with no `timeout`: it never sends a signal, and it throws on a nonzero exit, so a failed import fails
  the law loudly. It is a plain `*.test.ts`: it spawns `node` only, reads no host state, and takes about 0.4 to 1.2
  seconds (measured on the laptop). `kalfa/github/src/Package.test.ts` already runs `execFileSync("git", ...)` in a
  plain test.
- `import.meta.resolve` only resolves, so it adds nothing to `loaded`.
- In-process checks were set aside: Vitest's module runner loads `src/` itself and has `effect` cached already, so a
  hook in the test process sees neither.

## Files

| File                                                                            | Change                                                                                                                                                                                                                                                              | Product lines expected          |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `kalfa/config/src/internal/flags.ts` → `kalfa/config/src/internal/cli/flags.ts` | `git mv`, then cut to `make` and the lazy `kept`, `Text` imported as a type                                                                                                                                                                                         | about 8 changed                 |
| `kalfa/config/src/internal/flags.ts`                                            | new, types only: `Text`, `Flags`, `FlagValues`                                                                                                                                                                                                                      | about 20 (moved, not new logic) |
| `kalfa/config/src/SettingGroup.ts`                                              | `import type { FlagValues }`, `flags` and the `Flags` export go, two doc lines                                                                                                                                                                                      | about -15                       |
| `kalfa/config/src/Cli.ts`                                                       | `flags`, `Flags`, module doc line                                                                                                                                                                                                                                   | about +22                       |
| `kalfa/config/src/index.load.test.ts`                                           | new: L1 and L1g                                                                                                                                                                                                                                                     | 0 (test, about 45)              |
| `kalfa/config/src/SettingGroup.flags.test.ts`                                   | `SettingGroup.flags(` → `Cli.flags(` at lines 255, 358, 1314, 1321; header comment lines 2 and 7                                                                                                                                                                    | 0                               |
| `kalfa/config/src/SettingGroup.flags.types.test.ts`                             | `SettingGroup.flags(` → `Cli.flags(` at 51, 53, 59, 65, 77, 81; `SettingGroup.Flags` → `Cli.Flags` at 102, 113; header lines 2 to 6                                                                                                                                 | 0                               |
| `kalfa/config/src/SettingGroup.live.types.test.ts`                              | lines 100, 108, 110                                                                                                                                                                                                                                                 | 0                               |
| `kalfa/config/src/SettingGroup.live.test.ts`                                    | line 1857                                                                                                                                                                                                                                                           | 0                               |
| `kalfa/config/src/SettingGroup.types.test.ts`                                   | line 170                                                                                                                                                                                                                                                            | 0                               |
| `kalfa/config/src/SettingGroup.fileOnly.test.ts`                                | comment at line 5 names `SettingGroup.flags.test.ts`; still true, no change                                                                                                                                                                                         | 0                               |
| `kalfa/config/docs/reference/setting-group.md`                                  | `## Flags` section (lines 97 to 106) goes; `layer`'s `flags` row (47) says "`flags(group)` from [`@kalfa/config/Cli`](cli.md#flagsgroup)"; the `Flags<R>` row (201) goes; the `FlagValues<R>` row (202) says "What a command's handler gets for `Cli.flags(group)`" | 0 (docs)                        |
| `kalfa/config/docs/reference/cli.md`                                            | import line `import { config, flags } from "@kalfa/config/Cli";`; new `## flags(group)` section (signature, one flag per setting not file-only, help text, the throw); a `## Types` table with `Flags<R>`                                                           | 0 (docs)                        |
| `kalfa/config/docs/reference/index.md`                                          | `SettingGroup` row (10) drops `flags`; `Cli` row (11) "The `config` command and its subcommands, and `flags`, one flag per setting."                                                                                                                                | 0 (docs)                        |
| `kalfa/config/docs/reference/errors.md`                                         | line 77: `SettingGroup.flags` → "`flags` from `@kalfa/config/Cli`"                                                                                                                                                                                                  | 0 (docs)                        |
| `kalfa/config/docs/how-to/declare-settings.md`                                  | lines 103 to 115: import `flags` from `@kalfa/config/Cli`, use `flags(Delivery)`, one sentence that it lives there so a Worker that imports the root loads no command-line code                                                                                     | 0 (docs)                        |
| `kalfa/config/README.md`                                                        | entries table, `@kalfa/config/Cli` row: "`config`, ..., and `flags`, one `effect/cli` flag per setting for your own command."                                                                                                                                       | 0 (docs)                        |

No other doc names `flags`: `how-to/index.md` line 9 says "command-line flags" as a topic and stays true;
`how-to/mount-the-config-command.md`, `explanation/` and `tutorials/` do not mention it. The docs are hand-written:
no test reads `docs/` and nothing generates them (checked: no source or test names `docs/`; the docs pull request,
https://github.com/kamp-us/tea-fabrika/pull/3231, checked its examples by hand). So the builder type-checks the two
changed code blocks (`declare-settings.md`, `cli.md`) by hand, as that pull request did.

No caller outside `kalfa/config` uses `SettingGroup.flags`, `Flags` or `FlagValues` (searched `kalfa/`, `next/`,
`fabrikalfa/`, `packages/`, `programs/`, `scripts/`, `.github/`; `Sources.flags` in `next/` is the older module's and
unrelated). `test/consumer.ts` and `test/consumer.mjs` do not name them. The package is `private: true` and unpublished.

## Size

1. One slice, one pull request: the two `flags` files, `SettingGroup.ts`, `Cli.ts`, the repointed tests, the new
   L1 test, and the seven docs. About 45 product lines changed, 45 new test lines, about 25 test lines repointed, about
   30 doc lines. About 1.5 agent hours, most of it the docs and checking their code blocks.

Checks for the builder: `nice -n 15 pnpm exec vitest run kalfa/config/src/index.load.test.ts
kalfa/config/src/SettingGroup.flags.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck --affected`,
`pnpm lint` (it runs `lint:layers`, which the pull request's CI skips), `pnpm lint-prose`.

## Words

No new domain word. "Root entry" and "entry point" are package words, used as `kalfa/AGENTS.md` and ADR 1715 use them.

## Calls taken

Each picks how the code does what the ticket, the protocol's "command code stays out of a Worker" or ADR 1715 already
says. None is under 80%.

- **`flags` and `Flags` move to `@kalfa/config/Cli`; `FlagValues` stays on `SettingGroup`.** 85% sure. The ticket
  prefers it, the protocol keeps command code out of a Worker, ADR 1715 puts what an adapter needs in its own entry,
  and Effect's own `cli` depends on `Config`, not the reverse. `FlagValues` is `layer`'s input and loads nothing. Cost:
  the protocol's named call `SettingGroup.flags` becomes `Cli.flags`; there are no callers outside the package and it
  is unpublished, so nothing breaks but our own tests and docs. Keeping `flags` on the root with only a lazy `kept`
  was set aside: the root would still load 26 `effect/cli` modules, the ticket's second criterion would fail, and the
  Worker bundle would rely on a bundler dropping them, which already failed once.
- **`kept` becomes lazy anyway, computed on each `make` call, no cache.** 80% sure. The ticket asks for it by name, it
  keeps `Cli.ts`'s own load free of work, and it costs about five lines. No law holds the "at load" part (see Laws).
- **The builder moves to `internal/cli/flags.ts`; the types stay in a types-only `internal/flags.ts`.** 80% sure.
  `internal/cli/` is where `Cli.ts`'s helpers live, and the existing `kalfa-config-cli` layer rule then guards the
  root against importing it (L4) for free. Putting the types in `Cli.ts` was set aside: `SettingGroup.ts` would import
  a type from the `kalfa-config-cli` layer, which that rule may count.
- **L1 is a plain `*.test.ts` that spawns `node` with `execFileSync`, no timeout.** 85% sure. It runs on the laptop
  in plain `vitest run`, sends no signal, and observes the real load; the static and in-process options miss classes
  (b) and transitive paths.
- **Test files keep their names; only the calls change.** 85% sure. `SettingGroup.flags.test.ts` also holds the laws
  of `layer`'s `flags` option, which stays on `SettingGroup`.

## What this plan cannot tell us

- Whether `wrangler`'s bundle of `@kalfa/github`'s settings shrinks as expected. L1 checks Node's load, which is what
  an unbundled run and the bundler's starting graph see; the bundle itself is #3200's to check with tsdown.
- Whether `code-graph` counts a type-only import against a layer. The design does not depend on it: no root file
  imports `internal/cli/` at all.

## Findings

- **The root loads no `node:` module today.** The same scratch probe saw zero `node:` URLs when importing
  `src/index.ts` on main. That is what a Worker needs, and #3200's `platform: 'neutral'` build would catch a
  regression only at build time. L1's probe could hold it too with one more assertion; left out here as outside the
  ticket. Suggest #3200 decides.
- **`kalfa/config/package.json` has no `sideEffects` field.** So a bundler must keep every module of the root graph,
  even unused ones. This is why the flags plan's premise failed. #3200 is the place to add `"sideEffects": false`
  once nothing in `src/` runs work at load.
- **Two lines of the protocol answer clash** (https://github.com/kamp-us/tea-fabrika/issues/1749): "`SettingGroup.flags(group)`
  gives `effect/cli` flags" and "command code stays out of a Worker". This plan follows the second; the pull request
  should say so in its body, since the issue is closed.

## Open questions

None for the owner.
