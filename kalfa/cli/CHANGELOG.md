# @kalfa/cli

## 0.2.0

### Minor Changes

- 051deda: Expose `run()` from `@kalfa/cli/bin` so another Node executable can run the same command.

### Patch Changes

- 59bb556: Comments only: disable comments that named lint rules which no longer run are gone, and the docs no longer say this repo's lint refuses the memory host outside tests. No behavior changes.
- Updated dependencies [7362cc9]
  - @kalfa/diagnostics@0.1.2

## 0.1.0

### Minor Changes

- 3c52702: First release on npm: the `kalfa` command and `@kalfa/cli/Subcommand`, built with tsdown, with `docs/`, `src/` and its peers on effect and `@effect/platform-node` from `^4.2.0`.
