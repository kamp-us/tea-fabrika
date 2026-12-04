# Markdown

Import: `import * as Markdown from "@kalfa/markdown/Markdown"`.

Reading the body of a Markdown file into a document: mdast's tree of its parts. Writing a document back to text is
not here.

## Document

Type. A body read into a tree of its parts: `Root` from `@types/mdast`, as it is. The part types (`Heading`,
`Paragraph`, `Code` and the rest) are mdast's; import them from `mdast` with `@types/mdast` installed.

## parse

```text
parse(body: string): Document
```

Reads a body into its document.

- A plain function. Any text is a document, so it has no Effect, no error and no span.
- **A body, not a file.** `parse` cuts nothing. Given a whole file with its frontmatter, the first `---` is a thematic
  break and the lines after it are a level-two heading. Pass `Frontmatter.split(text).body`.
- **CommonMark with GitHub's Markdown.** Tables, strikethrough, footnotes and link literals (`www.x.com`) are read.
- **Two ways of typing one thing give one document.** `**x**` and `__x__`, `-` and `*`, `# T` and `T` over `===`, a
  fence of backticks and one of `~~~` give the same document once every `position` is left out.
- A `# ` line inside a fenced or an indented code block is code, not a heading.
- **The task-list check is off.** `[ ]` and `[x]` at the start of a list item stay text: `- [ ] a` is a list item whose
  text is `[ ] a`, and its `checked` is `null`.

## Positions

Every position counts from the start of the body, not the file.

- **Line in the file:** the part's line plus the line breaks in the text before the body. A line break is `\n`,
  `\r\n` or a lone `\r`, each counted once. For a file `Frontmatter.write` made, that is the frontmatter's lines plus
  its two fences.
- **Column:** the same in the body and the file, since the body starts at the start of a line.
- **Offset in the file:** the part's offset plus the length of the text before the body.
- **A U+FEFF at the start of the body** is skipped. Then the offsets, and the columns on the body's first line, count
  from after it: add one to each.

The text before the body is `text.slice(0, text.length - body.length)`, since the body is the end of the file byte for
byte.

### Parts with no position

Every part has a position except a `link` and its `text` that GitHub's link-literal step made, for inputs such as
`[a@b.x`, `_a@b.co_` and `http://.!-`. Their paragraph, heading or cell always has one. `see https://a.b now`,
`www.x.com` and `a@b.co` alone keep their positions. `parse` does not fill a missing position in.

### Siblings that overlap

One pair of siblings overlaps: a setext heading and the run of link definitions right above it. mdast starts the
heading where the run starts, at its first definition, and ends it below the run's last one. `[a]: /u\nT\n===` gives a
definition at 1:1 to 1:8 and a heading from 1:1 to 3:4. An ATX heading after a definition does not overlap it.

## The first level-one heading

The package gives no call for a file's title. The first level-one heading is the first child of the root that is a
`heading` of depth 1. A heading inside a block quote or a list item does not count, and a setext heading (`T` over
`===`) does. See [find a heading](../how-to/find-a-heading.md).
