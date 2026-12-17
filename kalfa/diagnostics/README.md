# @kalfa/diagnostics

What a diagnostic is, and how a package reports one. A diagnostic is one thing a package says about a place: a code,
a severity, a message, a place and a hint. It is written first for an agent to act on, and a person reads its one-line
text form.

The package also holds `Hidden.Cause`, the schema for an error's cause that may quote a value. The cause stays in
memory, and every codec that writes outward writes the fixed text `<redacted>` in its place.

This package never prints, never logs and never picks an exit code. The command that provides the `Diagnostics`
service does those. It imports no other kalfa package, so any of them can import it.

```ts
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";

export const UnknownSetting = Diagnostic.make("config/unknown-setting", {
  explain:
    "A settings file names a setting that no app declares. Check the spelling against the settings reference.",
});
```

## Install

`effect` is a peer dependency: install it beside the package.

```sh
npm install @kalfa/diagnostics effect
```

It imports only `effect`, never a Node module, and its build checks that, so it is not tied to Node.

## Entry points

Each module is its own entry point. Import it whole, as a namespace.

| Import                               | What it holds                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| `@kalfa/diagnostics/Diagnostic`      | What a diagnostic is: codes, places, a reported diagnostic and a carried one.  |
| `@kalfa/diagnostics/Diagnostics`     | The `Diagnostics` service a package reports to, and `report`.                  |
| `@kalfa/diagnostics/Hidden`          | `Hidden.Cause`, an error's cause that no codec writes out, and its fixed text. |
| `@kalfa/diagnostics/TestDiagnostics` | A test layer that collects every report, and the read of what it collected.    |

## Docs

- [Tutorials](./docs/tutorials/index.md): report your first diagnostic and see its line.
- [How-to guides](./docs/how-to/index.md): hide an error's cause, show a diagnostic's line, carry a diagnostic on an
  error, test what was reported, write a message and a hint.
- [Reference](./docs/reference/index.md): every export of the four entry points.
- [Explanation](./docs/explanation/index.md): why a diagnostic is data and the package never prints, and why a cause
  is hidden the way it is.
