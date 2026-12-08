# @kalfa/codehost

## 0.1.2

### Patch Changes

- Updated dependencies [1e14792]
- Updated dependencies [92053d4]
  - @kalfa/config@0.2.0
  - @kalfa/github@0.1.2

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1
  - @kalfa/git@0.1.1
  - @kalfa/config@0.1.1
  - @kalfa/github@0.1.1

## 0.1.0

### Minor Changes

- 3a7649b: First release: read and write a code host with Effect, in the host's own words. Read change requests, reviews,
  checks, issues, issue comments, closing issues and host settings; make a commit with no clone, comment, open and
  close change requests, post checks, and ask for an access grant. A host held in memory for tests (`/memory`), and a
  host over `@kalfa/github` (`/github`).

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3e9c5ec]
- Updated dependencies [265af84]
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
- Updated dependencies [7e42b7d]
- Updated dependencies [28d5aee]
- Updated dependencies [b2cd63f]
  - @kalfa/config@0.1.0
  - @kalfa/diagnostics@0.1.0
  - @kalfa/git@0.1.0
  - @kalfa/github@0.1.0
