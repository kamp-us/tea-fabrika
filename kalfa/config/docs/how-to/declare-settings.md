# How to declare an app's settings

This guide shows each thing a declaration can say. For every export and its type, see the
[`Setting` reference](../reference/setting.md).

## Declare a setting

Start with `Setting.make(name, schema)` and add the rest in a pipe. The order in the pipe does not matter.

```ts
import { Setting } from "@kalfa/config";
import { Schema } from "effect";

export const approver = Setting.make("delivery.approver", Schema.Literals(["people", "owner"])).pipe(
  Setting.withDefault("people"),
  Setting.withDescription("Who approves a landing."),
);
```

- The name is dotted words of lowercase letters and digits, with single hyphens: `delivery.approver`.
- Every setting needs a description. A group refuses a setting without one.
- A default must be of the setting's type, or it does not compile.
- Leave out `withDefault` to make a required setting: the start stops when nothing sets it.

## Join settings into a group

A program reads settings only through a group. Join one app's settings with `SettingGroup.make`:

```ts
import { SettingGroup } from "@kalfa/config";

export const Delivery = SettingGroup.make("demo", approver, branchWait, tokenName);
```

`make` throws at module load for a group it cannot read, such as two settings with one name or a default the schema
refuses. The message names the settings, so a test that imports the module catches it.

Yielding the group gives each value under the last word of its name, with hyphens joined: `delivery.branch-wait` is
`branchWait`. Provide the group's layer once, with the running app's version:

```ts
const program = Effect.gen(function* () {
  const { approver } = yield* Delivery;
});

program.pipe(Effect.provide(SettingGroup.layer(Delivery, { version: "1.2.3" })));
```

## Limit which files may set it

Both the repo configuration and the user configuration may set a setting, unless `Setting.files` says less:

```ts
Setting.files(["repo"]);
```

To also refuse flags and environment variables, add `Setting.fileOnly`. A variable that names a file-only setting
stops the start with reason `scope`, and no flag is made for it:

```ts
export const tokenName = Setting.make("delivery.token-name", Schema.String).pipe(
  Setting.withDescription("The name of the secret that holds the token."),
  Setting.files(["repo"]),
  Setting.fileOnly,
);
```

## Let a running program see a change

Add `Setting.live`. The group then gives a `Live` for it instead of the plain value: yield it for the value now, or read
its `changes` stream for the value now and each new one.

```ts
export const branchWait = Setting.make("delivery.branch-wait", Setting.DurationText).pipe(
  Setting.withDefault("10 seconds"),
  Setting.withDescription("How long a landing waits for its branch."),
  Setting.live,
);

const program = Effect.gen(function* () {
  const { branchWait } = yield* Delivery;
  const now = yield* branchWait; // "10 seconds"
  const each = branchWait.changes; // a Stream of every new value
});
```

A group with a live setting watches its configuration files while its layer lives. It also gets one setting of its
own, `config.watch.debounce`, how long a file must stay quiet before it is read again (100 milliseconds by default).

## Hold a length of time or an address

A value is plain data, so declare a length of time as text with `Setting.DurationText`, as `branchWait` above does, and
decode it where it is read:

```ts
const wait = Schema.decodeSync(Schema.DurationFromString)(now);
```

An address works the same way: hold it as text and decode it with `Schema.URLFromString` where it is read. A schema
that decodes to a `Date`, a `Duration`, a `URL` or a `Map` does not compile. [About plain data](../explanation/plain-data.md)
says why.

## Give each setting a command-line flag

`flags(group)` from `@kalfa/config/Cli` makes one optional `effect/cli` flag per setting that is not file-only, named
as the setting is, as `--delivery.approver`. It lives there, not on `SettingGroup`, so a Worker that imports the root
loads no command-line code. Hand what the command's handler gets to the layer:

```ts
import { flags } from "@kalfa/config/Cli";
import { Command } from "effect/cli";

const demo = Command.make("demo", { settings: flags(Delivery) }, ({ settings }) =>
  program.pipe(Effect.provide(SettingGroup.layer(Delivery, { version: "1.2.3", flags: settings }))),
);
```

A flag's text is read as an environment variable's text is read, and a flag wins over every other source.
