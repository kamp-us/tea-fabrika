# Run your first subcommand

You will write a package that gives `kalfa` a subcommand named `leak`, then run `kalfa leak check` and read its output.
It takes about ten minutes. You need a repo with Node and pnpm, and a `.git` folder at its root.

## 1. Install the command

At the repo's root, install the command and its peers:

```sh
pnpm add --save-dev @kalfa/cli effect @effect/platform-node
```

`pnpm exec kalfa --help` now prints a help page with no subcommand in it. Nothing gives one yet.

## 2. Write the package

Make a folder `leak/` in the repo with this `package.json`. The `kalfa.cli` field is how `kalfa` knows the package gives
a subcommand, and it names the entry that exports it.

```json
{
  "name": "leak",
  "version": "0.0.0",
  "type": "module",
  "exports": { "./cli": "./cli.ts" },
  "kalfa": { "cli": "./cli" },
  "dependencies": { "@kalfa/cli": "latest", "@kalfa/diagnostics": "latest" },
  "peerDependencies": { "effect": "^4.2.0" }
}
```

Then write `leak/cli.ts`. It declares one code, `leak/key-shape`, and a `check` command that reports it once.

```ts
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";

export const KeyShape = Diagnostic.make("leak/key-shape", {
  explain: "A line has the shape of a private key.",
});

const check = Command.make("check", {}, () =>
  Effect.gen(function* () {
    yield* Console.log("checked 2 files");
    yield* Diagnostics.report(KeyShape, {
      severity: "error",
      message: "Line 4 of `notes.md` has the shape of a private key.",
      place: { _tag: "repo", path: "notes.md", line: 4 },
      hint: "Remove the line and rotate the key.",
    });
  }),
);

// Subcommand<"leak">
export const subcommand = Subcommand.make(
  Command.make("leak").pipe(Command.withSubcommands([check])),
  {
    layer: Layer.empty,
    diagnostics: [KeyShape],
  },
);
```

`Subcommand.make` takes the command and the codes the package reports. The command's name, `leak`, is the root name:
the word a person types after `kalfa`.

## 3. Let the repo find it

`kalfa` reads the nearest `package.json` and looks at its direct dependencies. Add the new package to the repo root's
`package.json`, then install:

```sh
pnpm add --save-dev leak@workspace:*
```

This needs `leak/` listed in the repo's `pnpm-workspace.yaml`. Any other way to install the package works as well: `kalfa`
only needs the package under `node_modules` and in a `package.json` it reads.

## 4. Run it

```sh
pnpm exec kalfa leak check
```

You see this on standard output:

```text
checked 2 files
```

and this on standard error, which is where `kalfa` writes every report:

```text
notes.md:4: error leak/key-shape: Line 4 of `notes.md` has the shape of a private key. Hint: Remove the line and rotate the key.
```

Run `echo $?`. It prints `1`: the command finished and reported an error. A run that reports no error ends 0.

## What you did

- You gave a package a `kalfa.cli` field and an export named `subcommand`, and `kalfa` found it without running any code.
- You reported through [`@kalfa/diagnostics`](https://www.npmjs.com/package/@kalfa/diagnostics), and `kalfa` printed the report as one line.
- You read an exit code: 0 for no error, 1 for reported errors.

Next, the [how-to guides](../how-to/index.md) cover each part on its own, and the [reference](../reference/index.md) lists
every rule.
