# Diagnostics

Import: `import * as Diagnostics from "@kalfa/diagnostics/Diagnostics"`.

The service a package reports diagnostics to, and `report`, the one way to reach it. The module holds the contract
only. A command that prints provides the service, or a test provides
[`TestDiagnostics.layer`](./TestDiagnostics.md#layer).

## Diagnostics

Service (an Effect `Context.Service`), keyed `@kalfa/diagnostics/Diagnostics`.

| Member   | Type                                                 |
| -------- | ---------------------------------------------------- |
| `report` | `(diagnostic: Reported) => Effect<void>`, see below. |

- The method's parameter is a `Diagnostic.Reported` with a brand only `report` adds. No caller can make that value, so
  every diagnostic the service sees came through [`report`](#report) and passed its checks.
- A provider may write its function over [`Diagnostic.Reported`](./Diagnostic.md#reported); the brand adds nothing at
  run time.
- The method must not fail: its error type is `never`.

## Fields

Type. The fields of a report beside its code, as a caller writes them.

| Field      | Type                                                     |
| ---------- | -------------------------------------------------------- |
| `severity` | `"error"` or `"warning"`                                 |
| `message`  | `string`                                                 |
| `place`    | a [`Diagnostic.Place`](./Diagnostic.md#place) as written |
| `hint`     | `string`                                                 |

## report

```text
report(declared: Diagnostic.Declared, fields: Fields): Effect<void, never, Diagnostics>
```

Reports one diagnostic through a declared code.

- Takes only a `Diagnostic.Declared`, never a plain string code.
- Checks the code and fields as a whole against [`Diagnostic.Reported`](./Diagnostic.md#reported) before the service
  sees them.
- A blank message or hint, or a bad place, is a bug in the reporting code: the effect dies with the schema error that
  names the field, and nothing is reported.
- Runs in a span named `diagnostics.report`, with three attributes: `kalfa.diagnostics.code`,
  `kalfa.diagnostics.severity` and `kalfa.diagnostics.place.type`. The last is only the place's kind (`repo`, `home`,
  `environment` or `flag`), never a path or a name.

```ts
// Effect<void, never, Diagnostics.Diagnostics>
const found = Diagnostics.report(UnknownSetting, {
  severity: "error",
  message: "The setting `service.prot` is not declared.",
  place: { _tag: "repo", path: ".config/settings.toml", line: 4 },
  hint: "Did you mean `service.port`?",
});
```
