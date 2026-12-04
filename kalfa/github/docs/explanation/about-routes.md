# About routes as GitHub's own words

Most GitHub clients give you a method per endpoint, such as `repos.get` or `checks.listForRef`, with names the client
made up. `@kalfa/github` gives you none. You write the route the way GitHub's own docs write it,
`"GET /repos/{owner}/{repo}"`, and the package checks it.

## GitHub's words, not ours

A route text is the one name every GitHub doc, changelog and support answer uses. Copy it from GitHub's REST docs and it
works. There is no second name to learn, and no mapping from the client's name back to GitHub's to look up when
something goes wrong. An error names the route text too, so a failure reads in the same words as the docs.

## Checked against GitHub's description

GitHub publishes an OpenAPI description of its REST API, and Octokit turns it into TypeScript types. `route` reads those
types at compile time. The route text must be one GitHub has. Each query key, payload key and answer field must be one
GitHub's description has, with values it takes. So a typo fails in the editor, not in production.

The check is only as fresh as the pinned types. GitHub's description moves faster than Octokit's releases, so a route
GitHub added last week may not compile yet. The package takes that cost on purpose: types and the API date the client
sends must describe the same API, or the checks would describe answers GitHub no longer gives. A few routes have
answers the description cannot say to a compiler, such as a redirect to a download. Those are read only at run time,
and the reference lists them.

## The caller declares only what it reads

The package holds no area of GitHub: no pull requests, no check runs. Each caller declares the routes it uses, with a
Schema for only the fields it reads. GitHub's answers are large, and most code reads a handful of fields. Declaring only
those keeps the decoding small, and the rest is dropped. When GitHub adds a field, nothing changes. When it removes one
you read, the decode fails with a message that says where.

This also keeps the package small and stable. It does not grow with GitHub's API, and it has no endpoint list to keep
up to date.

## One service between the call and the wire

`call` does not send anything itself. It encodes the input, hands a plain request to the `GitHub` service, and decodes
the reply. Which service runs is your app's choice: the live Layer sends to the real GitHub over your HTTP client, and
the fake answers from a list in a test. Your code is the same in both. The fake runs your real Schemas on GitHub's own
JSON, so a test catches a decode that would fail live.

The live Layer is where everything about the wire lives: the login, the headers, the redirects, the rate-limit waits.
None of it leaks into the code that declares and calls routes.

## What it does not do

It does not page for you unless you ask with `pages`, it sets no cap on a list, and it keeps no cache. It is not a full
GraphQL client: GraphQL is a single-call preview through Effect's own declarations. It does not decide what a token may
do; that is the job of whoever hands it the login.
