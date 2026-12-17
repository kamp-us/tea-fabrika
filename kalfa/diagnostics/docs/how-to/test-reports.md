# How to test what was reported

Use this to check, in a test, which diagnostics your code reported. `TestDiagnostics.layer` provides the
`Diagnostics` service and keeps every report in order, repeats too. `TestDiagnostics.reported` reads the list.

## Read the list after the program runs

Provide the layer to the program, then read what it reported:

```ts
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { Effect } from "effect";

const program = found.pipe(
  Effect.andThen(TestDiagnostics.reported),
  Effect.provide(TestDiagnostics.layer),
);
// [{ code: "config/unknown-setting", severity: "error", message: "...", place: { ... }, hint: "..." }]
```

Here `found` is any Effect that reports through `Diagnostics.report`.

## Check the fields you care about

With `@effect/vitest`, read the list inside the test and check only the fields that matter to it:

```ts
import { expect, it } from "@effect/vitest";

it.effect("reports the unknown setting as an error", () =>
  Effect.gen(function* () {
    yield* found;

    const [first] = yield* TestDiagnostics.reported;

    expect(first?.code).toBe("config/unknown-setting");
    expect(first?.severity).toBe("error");
  }).pipe(Effect.provide(TestDiagnostics.layer)),
);
```

The module has no helper that checks a message's wording. A test that pins the words breaks each time the words
improve; check the code, the severity and the place instead.

## Know what each run starts with

Each build of the layer starts with an empty list. Provide the layer once per test, and reports from one test never
show up in another.

`TestDiagnostics.reported` needs the test service in its type, so running a read without the layer does not compile.

See [`TestDiagnostics` in the reference](../reference/TestDiagnostics.md).
