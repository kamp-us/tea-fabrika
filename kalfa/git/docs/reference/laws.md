# The laws (`/test`)

Not for outside use yet. `@kalfa/git/test` and `@kalfa/git/test/History` hold the laws every adapter of `Repository`
passes, for the author of a new adapter. They import this package's own test files and need the optional peers
`vitest` and `@effect/vitest`. They may leave the published entry points before the first release.

## `@kalfa/git/test`

| Export | Is |
|---|---|
| `suite(name, subject, { runs, timeout })` | Runs every shared law on one `Subject`, in one `describe`. `runs` is how many drawn histories each law checks; `timeout` the most one law may take, in milliseconds. |
| `settings` | The settings the laws run with. |
| `FetchTest` | The laws of `fetch`: an adapter that fetches runs `FetchTest.suite("name", subject, { runs, timeout })` beside `suite`, with a `FetchSubject` of its own. |
| `Subject` (type) | `{ seed(history, settings) }`: seeds a drawn history into the adapter's own kind of store and answers a `Seeded`. |
| `Seeded` (type) | `{ repository, ids, trees, fingerprint, hidden }`: the service to ask, each history commit's id and tree id by index, the store read out as `Plain` data each time it runs, and text that must never appear in a span. |
| `SuiteOptions` (type) | `{ runs, timeout }`. |
| `Plain` (type) | Data with no live part: text, numbers, booleans, `null`, bytes, and arrays and records of them. The type refuses a live `Map` or class. |

## `@kalfa/git/test/History`

| Export | Is |
|---|---|
| `History` (type) | `{ nodes, refs, shallow }`: a drawn history. A ref and a shallow commit name a node by its index. |
| `Node` (type) | One commit of a history: `{ parents, author, committer, message, files }`, with `files` for the commit's tree. |
| `textureArb` | The arbitrary that draws one run's texture: the lists of numbers, words, signatures, path parts and bytes the shapes read. |
| `shapes(texture)` | The history shapes built from one texture. |
