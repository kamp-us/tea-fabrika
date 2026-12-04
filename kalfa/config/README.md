# @kalfa/config

An app's settings, declared once with an Effect Schema. A program reads them through one layer, which loads them from
flags, the environment and two TOML files, checks every value, and keeps where each one came from. A wrong value stops
the start with a message that names the file, the line and the setting.

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

const port = Setting.make("service.port", Schema.Int).pipe(
  Setting.withDefault(3000),
  Setting.withDescription("The port the service listens on."),
);

const Demo = SettingGroup.make("demo", port);
// `yield* Demo` gives { port }, once `SettingGroup.layer(Demo, { version })` is provided.
```

## Install

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.1.3 today. To read real
files, also supply your platform's Effect `FileSystem` and `Path`, such as `@effect/platform-node`'s
`NodeServices.layer`.

```sh
npm install @kalfa/config effect@4.1.3 @effect/platform-node@4.1.3
```

It is not on npm yet. The first release is tracked in
[#3200](https://github.com/kamp-us/tea-fabrika/issues/3200). Until then, pack it and `@kalfa/diagnostics`, its one kalfa
runtime dependency, from a checkout of [tea-fabrika](https://github.com/kamp-us/tea-fabrika), and install both archives:

```sh
pnpm --filter @kalfa/config pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
npm install ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3 @effect/platform-node@4.1.3
```

Its other runtime dependencies are the TOML parser and serializer, and Ajv for JSON Schema rules.

## Entry points meant for outside use

| Import | What it gives |
|---|---|
| `@kalfa/config` | `Setting`, to declare a setting, and `SettingGroup`, to join settings, start them and read them. |
| `@kalfa/config/Cli` | `config`, the `effect/cli` command that reads, sets and lists every setting of an app, and `flags`, one `effect/cli` flag per setting for your own command. |
| `@kalfa/config/JsonSchema` | `rule`, a check written as JSON Schema, for a rule no Effect check says. |

The package also exports older modules: `App`, `Setting`, `Sources`, `Toml`, `TomlParser`, `Codec`, `Files`,
`Reference`, `Print`, `Snapshot` and `Load`, and `JsonSchema`'s `make` and `format`. They serve this repo's own app
while its callers move to the root entry, and are not meant for outside use. `internal/` and test files are private.

## Documentation

- [Tutorial](docs/tutorials/index.md): read your first setting from a file, then from the environment, then break it.
- [How-to guides](docs/how-to/index.md): declare settings, read one TOML table, hand a group to `@kalfa/github`, edit a
  file, start a Worker from snapshots, commit the editor's schema, mount the `config` command.
- [Reference](docs/reference/index.md): every export of the three entry points, the names and files, and the errors.
- [Explanation](docs/explanation/index.md): why a program reads settings only through its group, and why a value is
  plain data.

## Build an archive from source

In this workspace, run `pnpm --filter @kalfa/config pack --pack-destination <folder>` in CI. The prepack script checks
for pnpm and builds the package once. pnpm substitutes compiled exports when it packs. npm can install the resulting
archive, but cannot pack this source package correctly. Workspace imports read `src/`, and the archive exports ESM
JavaScript and declarations from `dist/`, with `docs/` beside them.
