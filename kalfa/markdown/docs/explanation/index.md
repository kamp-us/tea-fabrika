# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them
away from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About one reading](./about-one-reading.md): the central idea. The package turns text into data and back with one
  YAML reading for both directions, the data is JSON, and the package does no input or output.
- [About keeping bytes](./about-keeping-bytes.md): why `set` edits text instead of writing the frontmatter again, and
  why it reads its own result before giving it back.
- [About the body](./about-the-body.md): why `parse` reads only a body, why the tree is mdast's as it is, and why the
  task-list check is off.
