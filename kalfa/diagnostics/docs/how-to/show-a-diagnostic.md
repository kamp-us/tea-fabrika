# How to show a diagnostic's line

Use this in the command that runs a package's code. The package only reports; the command provides the `Diagnostics`
service, prints each diagnostic, and picks the exit code.

## Print each diagnostic as one line

Write the line from the reported fields. `Diagnostic.formatPlace` gives the place's text form, such as
`notes/today.md:1`, `~/.demo/demo.toml:3:1`, `environment variable DEMO_PORT` or `flag --port`.

```ts
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Console, Effect, Layer, Ref } from "effect";

const printDiagnostic = (diagnostic: Diagnostic.Reported) =>
  Console.error(
    `${Diagnostic.formatPlace(diagnostic.place)}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}\n  hint: ${diagnostic.hint}`,
  );

const printing = Layer.succeed(Diagnostics.Diagnostics, { report: printDiagnostic });
```

Provide `printing` to the program that reports. The service's `report` takes only what `Diagnostics.report` hands it,
so every diagnostic it prints has passed the checks. Type your function over `Diagnostic.Reported`, as above.

An agent reads the fields, not the line. If an agent runs the command, print each diagnostic as JSON instead: the
reported diagnostic is plain data.

## Pick the exit code

A diagnostic with severity `error` fails the command; a `warning` does not. Count the errors as they are printed, and
pick the code when the program ends:

```ts
const exitCode = <A, E>(program: Effect.Effect<A, E, Diagnostics.Diagnostics>) =>
  Effect.gen(function* () {
    const errors = yield* Ref.make(0);

    yield* program.pipe(
      Effect.provideService(Diagnostics.Diagnostics, {
        report: (diagnostic: Diagnostic.Reported) =>
          printDiagnostic(diagnostic).pipe(
            Effect.andThen(
              Ref.update(errors, (count) => count + (diagnostic.severity === "error" ? 1 : 0)),
            ),
          ),
      }),
    );

    return (yield* Ref.get(errors)) === 0 ? 0 : 1;
  });
```

If the program also fails with a typed error, report what it carries before you pick the code. See
[Carry a diagnostic on an error](./carry-a-diagnostic.md).

## Print a code's long text on request

Each declared code keeps its long text in `explain`, in Markdown. Keep your package's declared codes in a list, and
print the text when a person asks about a code:

```ts
const longText = (declared: ReadonlyArray<Diagnostic.Declared>, code: string) =>
  declared.find((each) => each.code === code)?.explain;
```

This lets a message stay short: the long text holds the detail.

See [`Diagnostics` in the reference](../reference/Diagnostics.md) for the service's contract.
