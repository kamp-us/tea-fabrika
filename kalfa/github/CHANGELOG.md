# @kalfa/github

## 0.1.2

### Patch Changes

- Updated dependencies [1e14792]
- Updated dependencies [92053d4]
  - @kalfa/config@0.2.0

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/config@0.1.1

## 0.1.0

### Minor Changes

- 28d5aee: First release: declare each GitHub REST or GraphQL call by GitHub's own route text, checked against GitHub's
  published types, run it through one `GitHub` service, and test a caller with the fake in `@kalfa/github/test`.
- b2cd63f: Add `GitHub.Login.Injected`, a login that sends no `Authorization` header, for an app whose HTTP client or proxy adds the credential.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3e9c5ec]
- Updated dependencies [265af84]
- Updated dependencies [0a21a82]
  - @kalfa/config@0.1.0
