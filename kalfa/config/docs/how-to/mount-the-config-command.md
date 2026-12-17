# How to mount the config command

`config(app, groups, { version, repo })` from `@kalfa/config/Cli` is an `effect/cli` command named `config`. Mount it
under your app's own command to give people `config get`, `set`, `remove`, `list`, `schema` and `reference`.

## Mount it

Pass every group of the app, so a file several packages share is checked against all of them:

```ts
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { config } from "@kalfa/config/Cli";
import { Effect } from "effect";
import { Command } from "effect/cli";

const demo = Command.make("demo").pipe(
  Command.withSubcommands([
    config("demo", [Demo, Other], { version: "1.0.0", repo: process.cwd() }),
  ]),
);

Command.run(demo, { version: "1.0.0" }).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
```

- `repo` is the folder that holds `.<app>/`. The command reads no other folder, the current one included, so hand it the
  one you mean.
- `version` is the running app's, checked against the repo's minimum version.
- `config` throws an `Error` when a group is another app's, or when two groups declare settings with one name, a value
  and its table, or one environment variable. Two groups may share a field name.

## Use it

```sh
demo config get service.port                # 3000, as one line of JSON
demo config set service.port 4100           # writes .demo/demo.toml, prints nothing
demo config set service.port 4100 --file user
demo config remove service.port
demo config list                            # every setting, its value, where it came from, live or restart
demo config schema --file user              # the joined JSON Schema of the user file
demo config reference                       # the joined Markdown reference
```

`set` reads its text as an environment variable's text is read, and changes the file `--file` names, else the first
file the setting may be set in.

## Catch a key no package owns

One group's start leaves out keys it does not own. The command joins every group, so `list` and `get` refuse such a
key with the nearest name:

```
.demo/demo.toml, line 3: there is no setting service.prot. Did you mean service.port?
  demo would not start with these settings.
```

Run `config list` after editing the file by hand, or in CI. A failed run prints nothing to standard output.
