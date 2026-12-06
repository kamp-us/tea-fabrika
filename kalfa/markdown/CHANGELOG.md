# @kalfa/markdown

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.

## 0.1.0

### Minor Changes

- 317b6ba: First release: read, write and set a Markdown file's frontmatter against a schema, and read its body into mdast's tree.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
