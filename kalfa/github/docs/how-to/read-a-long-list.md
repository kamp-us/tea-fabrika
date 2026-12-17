# How to read a long list

Use `GitHub.pages` when a route answers in pages, such as the branches of a repository. It gives a `Stream` with one
element per page, and asks for the next page only when the stream is pulled.

## Declare the route with its page size

`pages` sets no page size of its own. Declare `per_page` on the route, as any query key, and give it. GitHub lowers a
size past its limit (100 for most routes) by itself.

```ts
import * as GitHub from "@kalfa/github";
import { Schema, Stream } from "effect";

export const ListBranches = GitHub.route("GET /repos/{owner}/{repo}/branches", {
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

// Stream<ReadonlyArray<{ name: string }>, GitHubError | RateLimited, GitHub.GitHub>: one element per page.
const pages = GitHub.pages(ListBranches, {
  params: { owner: "octocat", repo: "Hello-World" },
  query: { per_page: 1 },
});

// Flatten it, or take only what you need: a page is asked for only when it is pulled.
const names = pages.pipe(
  Stream.flatMap(Stream.fromIterable),
  Stream.map((b) => b.name),
  Stream.take(10),
  Stream.runCollect,
);
```

## Bound the read yourself

The client sets no page or item limit. Bound a read with `Stream.take`, as above.

## See also

- [`pages` in the reference](../reference/GitHub.md#pages), for how the next page is found and what fails the stream.
- [How to test code that calls GitHub](./test-a-caller.md#answer-a-list-in-pages), to answer a list with several pages.
