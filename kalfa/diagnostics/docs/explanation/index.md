# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them
away from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About diagnostics](./about-diagnostics.md): the central idea. A diagnostic is data written for an agent, a package
  reports it through a declared code, and the command, never the package, prints it.
- [About hidden causes](./about-hidden-causes.md): why an error's cause is held in memory only, and why Effect's own
  `Schema.Redacted` was not enough.
