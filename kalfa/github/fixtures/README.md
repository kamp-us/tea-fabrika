# GitHub.com GraphQL schema

`github.schema.graphql` is the unmodified [GitHub.com SDL][sdl] published by GitHub Docs, pinned for offline validation of the
package's test declarations. See [GitHub Docs licensing][docs-license] and the [CC BY 4.0 content license][cc-by].
It is not shipped. The snapshot has 1,598,092 bytes and SHA-256
`c0ea8ff1984019b145376bba47619f1cea236a9f669ca993107a7310a5e796cc`.

Refresh only in a reviewed change: download the public SDL to a scratch file, review the diff, and copy it unmodified.
Update the digest here and in `src/GitHubGraphQL.document.test.ts`, and run
`pnpm --filter @kalfa/github exec vitest run src/GitHubGraphQL.document.test.ts`.
No build fetches the schema. A checked document says nothing about authorization or actual responses.

[sdl]: https://docs.github.com/public/fpt/schema.docs.graphql
[docs-license]: https://github.com/github/docs#license
[cc-by]: https://creativecommons.org/licenses/by/4.0/
