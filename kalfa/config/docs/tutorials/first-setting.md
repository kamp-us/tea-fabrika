# Read your first setting

In this tutorial we will write a small Node program that reads one setting, the port a service listens on. We will
watch where its value comes from change three times: from the default, from a configuration file, and from an
environment variable. Then we will give it a wrong value and see the program refuse to start.

You need Node 26 or newer, and a terminal.

## Make a folder for the program

The package is not on npm until its first release, so we pack it from a checkout of [tea-fabrika](https://github.com/kamp-us/tea-fabrika) first. In the checkout,
with pnpm, run:

```sh
pnpm --filter @kalfa/config pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
```

Then make an empty folder and install both archives with the peers:

```sh
mkdir demo && cd demo
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3 @effect/platform-node@4.1.3
```

Once the package is on npm, the last line becomes `npm install @kalfa/config effect@4.1.3 @effect/platform-node@4.1.3`.

## Declare the setting

Make a file named `settings.ts` with this text:

```ts
import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { Effect, Schema } from "effect";

const port = Setting.make("service.port", Schema.Int).pipe(
  Setting.withDefault(3000),
  Setting.withDescription("The port the service listens on."),
);

const Demo = SettingGroup.make("demo", port);

const program = Effect.gen(function* () {
  const settings = yield* Demo;
  const origins = yield* SettingGroup.origins(Demo);

  console.log(settings.port, origins["service.port"]);
});

await Effect.runPromise(
  program.pipe(
    Effect.provide(SettingGroup.layer(Demo, { version: "1.0.0" })),
    Effect.catchTag("SettingsError", (error) => Effect.sync(() => console.error(error.message))),
    Effect.provide(NodeServices.layer),
  ),
);
```

We declared one setting, `service.port`, a whole number that is 3000 unless something says otherwise. We put it in a
group for an app named `demo`. The program reads the group, and prints the value and where it came from.

## Run it

```sh
node settings.ts
```

The output is:

```
3000 { _tag: 'default' }
```

Nothing set the port, so it is the default.

## Set it in a file

The app's name, `demo`, picks its configuration file: `.demo/demo.toml` in the current folder. Make it:

```sh
mkdir .demo
printf '[service]\nport = 4100\n' > .demo/demo.toml
node settings.ts
```

The output is:

```
4100 { _tag: 'file', file: '.demo/demo.toml', line: 2 }
```

The value now comes from the file, and the program knows the line it is on. Notice that the name `service.port` became
a `[service]` table with a `port` key.

## Set it in the environment

The app's name also picks an environment variable for each setting: `DEMO_SERVICE_PORT` for this one. Run:

```sh
DEMO_SERVICE_PORT=4200 node settings.ts
```

The output is:

```
4200 { _tag: 'env', name: 'DEMO_SERVICE_PORT' }
```

The variable wins over the file.

## Break it

Write a value that is not a number:

```sh
printf '[service]\nport = "ten"\n' > .demo/demo.toml
node settings.ts
```

The output is:

```
.demo/demo.toml, line 2: service.port is not a valid value. Expected number.
  demo did not start.
```

The program never got a value. The start stopped, and the message names the file, the line and the setting.

## What we did

We declared a setting once, and read it from its default, a file and the environment, each time knowing where the
value came from. We saw a wrong value stop the start before the program ran.

From here:

- [How to declare an app's settings](../how-to/declare-settings.md) shows the other things a declaration can say.
- [Names, files and precedence](../reference/names-and-files.md) lists the full order and every name the app's name
  picks.
- [About setting groups](../explanation/setting-groups.md) explains why the program reads the group and never the
  setting.
