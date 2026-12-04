# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them away
from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About routes as GitHub's own words](./about-routes.md): the central idea. A route is GitHub's own text, checked at
  compile time against GitHub's description, declared by the caller with only the fields it reads, and run through a
  service a test can replace.
- [About keeping a token out of sight](./about-keeping-tokens-out.md): why an error has no message of its own, why the
  client follows redirects by hand, and why spans hold no path.
