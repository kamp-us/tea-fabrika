# How to find a heading and its line in the file

Use this to read a file's body as a document, find a part such as the first level-one heading, and say which line of
the whole file it is on.

## Read the body, not the file

`Markdown.parse` reads only a body. Cut the file first, or its `---` lines read as a thematic break and a heading.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import * as Markdown from "@kalfa/markdown/Markdown";
import type { Heading } from "mdast";

const file =
  "---\ntitle: Tea notes\n---\n# Green tea\n\nSteep for **three** minutes.\n\n## Water\n\nNot boiling.\n";

const { body } = Frontmatter.split(file);
const document = Markdown.parse(body);
// children: heading, paragraph, heading, paragraph
```

The part types (`Heading` here) come from `@types/mdast`. Install it to name them.

## Find the first level-one heading

Look at the root's own children. A heading inside a block quote or a list item is not the file's title.

```ts
const isTitle = (part: Markdown.Document["children"][number]): part is Heading =>
  part.type === "heading" && part.depth === 1;

const title = document.children.find(isTitle);
// { type: "heading", depth: 1, children: [{ type: "text", value: "Green tea", ... }], position: { start: { line: 1, ... } } }
```

## Turn a body line into a file line

Every position counts from the body's start. The body is the end of the file byte for byte, so add the line breaks
of the text before it:

```ts
const before = file.slice(0, file.length - body.length);
const linesBefore = before.match(/\r\n|\r|\n/g)?.length ?? 0;

const water = document.children.find(
  (part): part is Heading => part.type === "heading" && part.depth === 2,
);
const fileLine = (water?.position?.start.line ?? 0) + linesBefore;
// 8: line 5 of the body, after the three lines of the frontmatter and its fences
```

Columns are the same in both, since the body starts at the start of a line. For an offset, add `before.length`.

Two cases need care:

- If the body starts with a U+FEFF mark, the reader skips it: add one to every offset, and to every column on the
  body's first line.
- A link that GitHub's link-literal step made from bare text can lack a `position`. Use the nearest part above it that
  has one.

See [`Markdown`](../reference/Markdown.md) in the reference.
