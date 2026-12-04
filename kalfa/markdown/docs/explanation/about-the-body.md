# About the body

`Markdown.parse` reads a file's body into a document. This page is about why it reads only a body, why the tree is
mdast's as it is, and why one part of GitHub's Markdown is turned off.

## A body, not a file

A Markdown reader does not know about frontmatter. Given a whole file, it reads the opening `---` as a thematic break
and the YAML lines under it as a heading. So the package keeps the two jobs apart: `Frontmatter.split` cuts the file,
and `parse` reads only what comes after. There is one place that decides where a body starts.

The cost is that positions count from the body's start. The body is always the end of the file byte for byte, so a
caller can turn a body line into a file line by counting the line breaks before it. The package leaves that sum to the
caller, so `parse` stays a plain function of its text.

## The tree is mdast's

The document is mdast's `Root`, not a type of the package's own. mdast is the tree most Markdown tools in JavaScript
share, and its part types are well known. Wrapping it would add a layer every caller has to learn, and would hide the
tools that already walk mdast trees. So the package reads, and hands the tree over as it is.

That also means the package does not name the parts a file has, such as its title. What counts as a title is the
caller's call. The reference says what the first level-one heading is, and a how-to shows how to find it.

## Two ways of typing, one document

Markdown lets a writer type one thing several ways: `**x**` or `__x__`, `-` or `*`, a heading with `#` or underlined
with `===`. The reader gives the same document for each, apart from positions. Code that walks the tree sees what the
writer meant, not how they typed it.

## The task-list check is off

GitHub's Markdown reads `[ ]` and `[x]` at the start of a list item as a checkbox. Its reader has a bug for one shape:
an empty list item, then a line that starts with `[ ]`. In micromark's development build that body throws. In its
default build it drops the `[ ]` and puts a `checked` field on the root. The versions this package was built with
still had the bug.

A reader that throws or drops text on some input breaks the promise that any text is a document. So the package turns
the check off. `- [ ] a` is a list item whose text is `[ ] a`. Nothing is lost, and a caller that needs checkboxes can
read them from the text.

## What this cannot tell you

Whether the upstream bug is fixed in a newer version: check before turning the check back on. The rules for positions
are in [Markdown](../reference/Markdown.md) in the reference.
