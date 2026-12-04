# @kalfa/markdown

Read, write and set values in a Markdown file's frontmatter against a schema, and read its body into a document.
Frontmatter is the YAML block between two `---` lines at the top of a file. The body is everything after it.

The package turns text into data and back. It knows nothing about what a file means: your schema says that. It reads
no file, writes no file and prints nothing. It takes text and gives text or data.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Effect, Schema } from "effect";

const Note = Schema.Struct({ title: Schema.String, tags: Schema.Array(Schema.String) });

const note = "---\ntitle: Tea notes\ntags: [green, black]\n---\nSteep for three minutes.\n";

Effect.runSync(Frontmatter.read(note, Note));
// { data: { title: "Tea notes", tags: ["green", "black"] }, body: "Steep for three minutes.\n" }
```

The package's words are in the [reference](./docs/reference/index.md#words).

## Install

`effect` is a peer dependency: install it beside the package. The YAML and Markdown readers come with the package.

```sh
npm install @kalfa/markdown effect
```

It is not on npm yet. Until its first release, pack it from a checkout of its source and install the archive:

```sh
pnpm --filter @kalfa/markdown pack --pack-destination ~/kalfa-packs
npm install ~/kalfa-packs/kalfa-markdown-0.0.0.tgz effect
```

To name the parts of a document in your own types (`Heading`, `Paragraph`), also install `@types/mdast`.

The package runs on Node 26 or later.

## Entry points

Each module is its own entry point. Import it whole, as a namespace.

| Import                        | What it holds                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| `@kalfa/markdown/Frontmatter` | `split`, `read`, `write` and `set`, and the two errors, `NoFrontmatter` and `BadFrontmatter`. |
| `@kalfa/markdown/Markdown`    | `parse`, which reads a body into a `Document`: mdast's tree of its parts.                  |

## Docs

- [Tutorials](./docs/tutorials/index.md): read a note's frontmatter, see a refusal, and set a value.
- [How-to guides](./docs/how-to/index.md): read the data on top of a comment, write a file, set a value and keep
  every other byte, keep a date in frontmatter, find a heading and its line in the file.
- [Reference](./docs/reference/index.md): every export of the two entry points.
- [Explanation](./docs/explanation/index.md): why one YAML reading serves both directions, why `set` edits text
  instead of writing the file again, and how a body is read.
