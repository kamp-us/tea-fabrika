# @kalfa/github

A client for GitHub's REST API, built on Effect, that speaks GitHub's own words. You declare each call by GitHub's own
route text, with only the fields you read, and the compiler refuses a typo in the route text, a path parameter, a query
key, a payload key or an answer field.

```ts
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", {
  success: Schema.Struct({ full_name: Schema.String, stargazers_count: Schema.Int }),
});

// Effect<{ full_name: string; stargazers_count: number }, GitHubError | RateLimited, GitHub>
const repo = GitHub.call(GetRepo, { params: { owner: "octocat", repo: "Hello-World" } });
```

The package holds no area of GitHub, such as pull requests or check runs: your code declares the routes it uses. A call
runs through the `GitHub` service. The live Layer sends it to the real GitHub over your app's HTTP client, and a fake
Layer answers it in a test. The package never logs and never prints, and no token ever shows in a URL, a span or an
error.

The route checks read the types of `@octokit/openapi-types` 29.0.1, which describe GitHub's REST API version
2022-11-28.

## Install

`effect` is a peer dependency, 4.2 or later in 4.x: install it beside the package. Your app also imports
`@kalfa/config` to join GitHub's settings into its own, so add it to your own dependencies.

```sh
npm install @kalfa/github @kalfa/config effect
```

The package imports no Node module, and its build checks that, so it is not tied to Node; the live Layer sends through
your app's HTTP client.

Its dependencies outside kalfa are `@octokit/auth-app`, for the App and installation logins, and
`@octokit/openapi-types`, whose types the route checks read.

## Entry points meant for outside use

| Import                      | What it gives                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `@kalfa/github`             | `route` to declare an operation, `call`, `pages` and `watch` to run it, the `GitHub` service, `Login`, the errors |
| `@kalfa/github/live`        | `layer`, the live `GitHub` service over your app's HTTP client                                                    |
| `@kalfa/github/Settings`    | GitHub's six settings, to join into your app's settings group                                                     |
| `@kalfa/github/AccessToken` | The ask for a narrowed installation token, and the route that ends one                                            |
| `@kalfa/github/Webhook`     | Verify a delivery signature and decode the payload for a declared event                                           |
| `@kalfa/github/test`        | A fake GitHub for your tests, and a stand-in HTTP client to test below the login                                  |

`@kalfa/github/package.json` is exported for tools that read the manifest.

## Docs

- [Tutorials](./docs/tutorials/index.md): make your first call to GitHub, then see the client refuse a missing
  repository and a misspelled field.
- [How-to guides](./docs/how-to/index.md): build the live Layer on your app's own HTTP client, call GitHub through a
  proxy that adds the credential, log in as an App, ask for a narrowed token, read a long list, watch a read, and test a caller.
- [Reference](./docs/reference/index.md): every export of the six entry points, the errors, and the routes checked
  only at run time.
- [Explanation](./docs/explanation/index.md): why a route is GitHub's own text checked against GitHub's description,
  and how the package keeps a token out of sight.
