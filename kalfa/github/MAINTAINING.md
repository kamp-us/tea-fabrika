# How to move to a newer version of GitHub's types

This guide is for the package's maintainers. The route checks read `@octokit/openapi-types`, pinned to one exact
version in the workspace's catalog. Move the pin when you need a route GitHub added after the pinned release.

## Move the pin

Change the one catalog line for `@octokit/openapi-types` in the workspace file to the new exact version, with no range
mark, and run `pnpm install`. Then change the version the README and [the types reference](./docs/reference/types.md) name to the same one.

## Read what the typecheck says

Run the package's typecheck and tests. Each law that goes red says what moved:

- **The date law** goes red when the new types describe another REST API date. Change `GitHub.apiVersion` to it, and
  read that date's breaking changes before a client sends it.
- **The run-time-only law** goes red when the list of routes checked only at run time changed. Change the list in
  [the types reference](./docs/reference/types.md#routes-checked-only-at-run-time) with it.
- **The route laws** go red when a route they use, or the shape of the generated types, changed.

## See also

- [Where the types come from](./docs/reference/types.md), for the pinned version and the date it describes.
