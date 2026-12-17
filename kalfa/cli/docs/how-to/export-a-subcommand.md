# Export a subcommand

Give a package a `kalfa` subcommand that other repos can install.

1. Name the command by its root name: lowercase words joined by single hyphens, starting with a letter. `make` throws
   on any other name.
2. Write the command as an `effect/cli` command, declare each code the package reports, and give both to
   `Subcommand.make` with the Layer the command needs:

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

3. Export it as `subcommand` from an entry of the package, and name that entry in `package.json`:

```json
{
  "exports": { "./cli": "./src/cli.ts" },
  "kalfa": { "cli": "./cli" }
}
```

The field is `"."` or a `"./"` path inside the package. The matching `exports` entry needs a `"default"` condition,
and a plain string is one.

A command that needs a service that neither the Layer, `Diagnostics` nor Node's platform gives is a compile error, and
the error names the service. Put anything extra in the Layer.

A package that only gives a subcommand imports `@kalfa/cli` for `Subcommand` and nothing else.
