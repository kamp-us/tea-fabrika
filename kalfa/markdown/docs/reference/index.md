# Reference

The reference describes every export of the package's two entry points: its name, its shape and the rules it holds.
It is for looking things up while you work. To learn the package, start with the
[tutorial](../tutorials/first-frontmatter.md); for a task, see the [how-to guides](../how-to/index.md).

Each entry point is a module. Import it whole, as a namespace, under the name of its file.

| Entry point                   | Page                            | Exports                                                                     |
| ----------------------------- | ------------------------------- | --------------------------------------------------------------------------- |
| `@kalfa/markdown/Frontmatter` | [Frontmatter](./Frontmatter.md) | `split`, `Split`, `read`, `write`, `set`, `NoFrontmatter`, `BadFrontmatter` |
| `@kalfa/markdown/Markdown`    | [Markdown](./Markdown.md)       | `Document`, `parse`                                                         |

The package has no other entry point and no root import. `@kalfa/markdown/package.json` is exported for tools that
read the manifest.

## Words

| Word        | Meaning                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| Frontmatter | The block of YAML at the top of a Markdown file, between two fences.                                            |
| Fence       | A line that is `---`, with a `\r` before its line break allowed. One opens the frontmatter, the next closes it. |
| Body        | Everything after the frontmatter, or the whole file when it has none.                                           |
| Document    | A body read into a tree of its parts: headings, paragraphs, lists, links, code and tables.                      |
