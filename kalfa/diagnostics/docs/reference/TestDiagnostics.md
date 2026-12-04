# TestDiagnostics

Import: `import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics"`.

A test layer that collects the diagnostics a program reports, and the read of them. The module holds no helper that
checks a message's wording.

## TestDiagnostics

Service (an Effect `Context.Service`), keyed `@kalfa/diagnostics/TestDiagnostics`.

| Member     | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `reported` | `Effect<ReadonlyArray<Diagnostic.Reported>>`               |

## layer

```text
layer: Layer<Diagnostics.Diagnostics | TestDiagnostics>
```

Provides [`Diagnostics`](./Diagnostics.md#diagnostics-1) and `TestDiagnostics`, sharing one list.

- Each build starts with an empty list.
- Keeps every report in the order it came, repeats too.

## reported

```text
reported: Effect<ReadonlyArray<Diagnostic.Reported>, never, TestDiagnostics>
```

The diagnostics reported so far under [`layer`](#layer), in order. It needs `TestDiagnostics` in its type, so running a
read without the layer does not compile.

```ts
const program = found.pipe(Effect.andThen(TestDiagnostics.reported), Effect.provide(TestDiagnostics.layer));
// [{ code: "config/unknown-setting", severity: "error", message: "...", place: { ... }, hint: "..." }]
```
