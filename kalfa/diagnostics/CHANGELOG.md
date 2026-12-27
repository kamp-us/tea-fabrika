# @kalfa/diagnostics

## 0.1.2

### Patch Changes

- 7362cc9: The "show a diagnostic" guide counts errors with `count + (severity === "error" ? 1 : 0)`, which prints the same at any width. No behavior changes.

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.

## 0.1.0

### Minor Changes

- 3084875: First release: a diagnostic's shape, the service a package reports it to, a hidden cause, and a test layer.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
