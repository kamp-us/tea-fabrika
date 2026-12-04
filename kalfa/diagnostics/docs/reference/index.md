# Reference

The reference describes every export of the package's four entry points: its name, its shape and the rules it holds.
It is for looking things up while you work. To learn the package, start with the
[tutorial](../tutorials/first-diagnostic.md); for a task, see the [how-to guides](../how-to/index.md).

Each entry point is a module. Import it whole, as a namespace, under the name of its file.

| Entry point                          | Page                                     | Exports                                                                                   |
| ------------------------------------ | ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `@kalfa/diagnostics/Diagnostic`      | [Diagnostic](./Diagnostic.md)             | `Code`, `Severity`, `Place`, `formatPlace`, `Reported`, `Declared`, `make`, `Carried`, `carry`, `fromError` |
| `@kalfa/diagnostics/Diagnostics`     | [Diagnostics](./Diagnostics.md)           | `Diagnostics`, `Fields`, `report`                                                         |
| `@kalfa/diagnostics/Hidden`          | [Hidden](./Hidden.md)                     | `Cause`, `placeholder`                                                                    |
| `@kalfa/diagnostics/TestDiagnostics` | [TestDiagnostics](./TestDiagnostics.md)   | `TestDiagnostics`, `layer`, `reported`                                                    |

The package has no other entry point and no root import. `@kalfa/diagnostics/package.json` is exported for tools
that read the manifest.

## Words

| Word                | Meaning                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Diagnostic          | One thing a package reports: a code, a severity, a message, a place and a hint.               |
| Declared code       | A code and its long text, made once with `Diagnostic.make`.                                   |
| Reported diagnostic | One report, as `Diagnostics.report` checked it: `Diagnostic.Reported`.                        |
| Carried diagnostic  | A declared code and its fields that a typed error holds, unchecked until reported.            |
| Long text           | A code's full explanation in Markdown, given as `explain`.                                    |
| Hidden cause        | An error's cause held as `Hidden.Cause`: in memory only, never written out.                   |
| Placeholder         | The fixed text `<redacted>` every outward codec writes for a hidden cause.                    |
