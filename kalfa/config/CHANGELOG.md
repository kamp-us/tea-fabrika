# @kalfa/config

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1

## 0.1.0

### Minor Changes

- 3e9c5ec: First release: declare an app's settings once with an Effect Schema, read them through one layer from flags, the
  environment and two TOML files, and mount the `config` command.

### Patch Changes

- 265af84: The root entry's doc comment counts the older modules right: thirteen, each with its own entry.
- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
  - @kalfa/diagnostics@0.1.0
