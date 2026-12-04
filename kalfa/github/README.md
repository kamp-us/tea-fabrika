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

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.1.3 today. Your app also
imports `@kalfa/config` to join GitHub's settings into its own, so add it to your own dependencies.

```sh
npm install @kalfa/github @kalfa/config effect@4.1.3
```

It is not on npm yet. Until its first release, build and pack it, with `@kalfa/config` and `@kalfa/diagnostics`, from
a checkout of the source repository that holds all three, and install the three archives:

```sh
pnpm install
pnpm --filter @kalfa/github build
pnpm --filter @kalfa/github pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/config pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
npm install ~/kalfa-packs/kalfa-github-0.0.0.tgz ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
```

Its one runtime dependency outside kalfa is `@octokit/auth-app`, for the App and installation logins.

## Entry points meant for outside use

| Import                      | What it gives                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@kalfa/github`             | `route` to declare an operation, `call` and `pages` to run it, the `GitHub` service, `Login`, the errors |
| `@kalfa/github/live`        | `layer`, the live `GitHub` service over your app's HTTP client                                            |
| `@kalfa/github/Settings`    | GitHub's four settings, to join into your app's settings group                                            |
| `@kalfa/github/AccessToken` | The ask for a narrowed installation token, and the route that ends one                                    |
| `@kalfa/github/test`        | A fake GitHub for your tests, and a stand-in HTTP client to test below the login                          |

`@kalfa/github/package.json` is exported for tools that read the manifest.

## Docs

- [Tutorials](./docs/tutorials/index.md): make your first call to GitHub, then see the client refuse a missing
  repository and a misspelled field.
- [How-to guides](./docs/how-to/index.md): build the live Layer on your app's own HTTP client, call GitHub through a
  proxy that adds the credential, log in as an App, ask for a narrowed token, read a long list, test a caller, move to
  newer types.
- [Reference](./docs/reference/index.md): every export of the five entry points, the errors, and the routes checked
  only at run time.
- [Explanation](./docs/explanation/index.md): why a route is GitHub's own text checked against GitHub's description,
  and how the package keeps a token out of sight.
