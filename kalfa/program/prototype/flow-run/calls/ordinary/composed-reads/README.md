# What a parent arranges and what a child can see

Change one field in the child. Relay changes the request and the child's TypeScript result. The parent's result type stays identical. The same split would let a fabsh checker see every watch a flow needs while each step receives only its own declared inputs and services.

## Run it

Use Node 26.13.0, npm 11 and the repo's pinned pnpm. In this research checkout, from the root, run

```sh
pnpm install --frozen-lockfile
bash kalfa/program/prototype/flow-run/calls/ordinary/composed-reads/try.sh
```

With a standalone copy of this directory, use `bash try.sh /absolute/path/to/tea-fabrika` after installing the dependencies of [that checkout](https://github.com/kamp-us/tea-fabrika/tree/61e199ba2dc278adf4281695b56be7ebdccf5179). The examples use the real workspace packages, including private CI. The runner copies the examples to a temporary directory and prints its path. It uses npm there for the pinned Relay tools. The data examples run with Node network access disabled. No server, GitHub login or deployment is needed.

## First, choose a backend once

[The read](providers/reviews.ts) asks for reviews of one change through `@kalfa/codehost`. [The caller](providers/example.ts) supplies a memory host or the GitHub adapter. Both return the same approval. CI finds the same commit through the same test GitHub service. [Two negative cases](providers/missing.ts) must print TypeScript and Effect errors about a missing GitHub service. The script checks those errors.

[Two concurrent reads](providers/scopes.ts) built the test GitHub service once when their parent provided the layer once. Two independent starts built it twice. In both cases PR 41 got an approval and PR 42 got a request for changes. This measures builds in an Effect scope. It tells us nothing about sharing a process across computers or granting access.

## Then, ask for just the data a child reads

[Land.ts](relay-ledger/src/Land.ts) reads the title and revision and spreads [Review_ticket](relay-ledger/src/Review.ts). These are inputs to Relay's compiler. Compare the generated files in the temporary directory under `relay-ledger/src/__generated__`.

- [Compare the two builds](relay-ledger/compare.mjs). Adding `decision` only to the fragment changed the request and the child's result type. The parent's generated TypeScript result type stayed byte for byte the same. Relay rejected the new selection against a schema missing that field.
- [Check the boundary in TypeScript](relay-ledger/check-types.ts). The parent can pass a fragment key. Its own type has no `review` field. The child's type has one.
- [Run the generated operation](relay-ledger/demo.mjs) through the real Relay runtime, GraphQL and `@kalfa/ledger/memory`. The fixture uses one stream of made-up facts. The GraphQL schema exposes a ticket read. It has no mutation and never accepts a raw stream name. Each explicit query brought back both views in one request.

```text
Ledger revision    Land sees                 Review sees
3                  Fix the menu, revision 3   PR 41, c5, APPROVED
5                  Fix the menu, revision 5   no review for the new head
```

The [example projection](relay-ledger/view.ts) clears the review when c6 arrives and ignores a later approval for c5. That rule belongs to the producer of the view. GraphQL checks field shapes. Relay knows which fields each reader requested. Neither knows which approval counts.

## What this cannot tell us

These are separate local experiments. The sample ticket events are fixtures. The read folds a small stream from the beginning. There is no production Tracker, live watch, cross-stream snapshot, authentication, edge deployment or test of permission changes here. A fragment key is a way to read cached data. It grants no authority to send a message. The comparison leaves the fabsh language and the TypeScript API open.
