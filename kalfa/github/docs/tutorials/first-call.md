# Make your first call to GitHub

In this tutorial we will write a small Node program that reads one public repository from the real GitHub: its full
name and how many stars it has. Then we will break it twice. First we will ask for a repository that does not exist and
see GitHub's answer come back as a typed error. Then we will misspell a field and see the compiler refuse it before the
program runs.

You need Node 26 or newer, pnpm, a terminal, and a network connection. No GitHub token is needed.

## Make a folder for the program

The package is not on npm until its first release, so we build and pack it from a checkout of the source repository
that holds it first. In the checkout, run:

```sh
pnpm install
pnpm --filter @kalfa/github build
pnpm --filter @kalfa/github pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/config pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
```

Then make an empty folder and install the three archives with their peers:

```sh
mkdir first-call && cd first-call
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-github-0.0.0.tgz ~/kalfa-packs/kalfa-config-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3 @effect/platform-node@4.1.3
```

Once the package is on npm, the last line becomes
`npm install @kalfa/github @kalfa/config effect@4.1.3 @effect/platform-node@4.1.3`.

## Write the program

Make a file named `first-call.ts` with this text:

```ts
import { NodeServices } from "@effect/platform-node";
import { SettingGroup } from "@kalfa/config";
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", {
  auth: "none",
  success: Schema.Struct({ full_name: Schema.String, stargazers_count: Schema.Int }),
});

const Demo = SettingGroup.make("demo", ...GitHubSettings.all);

const GitHubForDemo = Layer.unwrap(
  Effect.map(Demo, (settings) => GitHubLive.layer({ login: new GitHub.Login.Injected(), settings })),
).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(SettingGroup.layer(Demo, { version: "1.0.0" })));

const program = Effect.gen(function* () {
  const repo = yield* GitHub.call(GetRepo, { params: { owner: "octocat", repo: "Hello-World" } });

  console.log(repo);
});

await Effect.runPromise(
  program.pipe(
    Effect.catchTag("GitHubError", (error) => Effect.sync(() => console.error(error.operation, error.reason))),
    Effect.provide(GitHubForDemo),
    Effect.provide(NodeServices.layer),
  ),
);
```

We declared one route, `GET /repos/{owner}/{repo}`, written the way GitHub's own docs write it. We said it sends no
token (`auth: "none"`), and we named the two fields of the answer we want to read. Then we made a settings group for an
app named `demo` that holds GitHub's settings, and built the live Layer from it over `fetch`, with `Login.Injected`, a
login that holds no token, since this route sends none. The program calls the
route for `octocat/Hello-World` and prints what came back.

## Run it

```sh
node first-call.ts
```

The output is close to this (the number of stars will differ):

```text
{ full_name: 'octocat/Hello-World', stargazers_count: 4085 }
```

That is a real answer from GitHub, read down to the two fields we declared. GitHub sent many more, and the client
dropped them.

## Ask for a repository that does not exist

In `first-call.ts`, change `repo: "Hello-World"` to `repo: "no-such-repo"`, and run it again:

```sh
node first-call.ts
```

The output is:

```text
GET /repos/{owner}/{repo} {
  _tag: 'ClientError',
  status: 404,
  message: 'Not Found',
  documentationUrl: 'https://docs.github.com/rest/repos/repos#get-a-repository'
}
```

The call failed with a `GitHubError`. It names the route it ran, and its reason is a `ClientError` holding GitHub's own
status and message. Change the name back to `Hello-World` before the next step.

## Misspell a field

The compiler checks each route against GitHub's own description of its API. To see that, install TypeScript and give
it a small config:

```sh
npm install -D typescript
printf '{ "compilerOptions": { "module": "nodenext", "target": "esnext", "strict": true, "noEmit": true, "skipLibCheck": true } }\n' > tsconfig.json
npx tsc
```

`tsc` prints nothing: the program checks. Now, in `first-call.ts`, change `stargazers_count` to `stargazers_cnt`, and
run `npx tsc` again. The output starts:

```text
first-call.ts(11,3): error TS2322: Type 'Struct<{ readonly full_name: String; readonly stargazers_cnt: Int; }>' is not assignable to type 'Struct<{ readonly full_name: String; readonly stargazers_cnt: Int; }> & Refused<"an answer field or value it never sends">'.
```

GitHub never sends a field named `stargazers_cnt`, so the route does not compile. The same goes for a typo in the route
text, a path parameter, a query key or a payload key.

## What we did

We declared a route in GitHub's own words, called the real GitHub through the live Layer, and read the two fields we
asked for. We saw a missing repository come back as a typed error that names the route, and a misspelled field stopped
by the compiler.

From here:

- [How to build the live Layer on your app's own HTTP client](../how-to/use-your-own-http-client.md) shows how to send
  through the HTTP client your app already has, with a login.
- [How to test code that calls GitHub](../how-to/test-a-caller.md) shows how to answer the same call with a fake.
- [The `@kalfa/github` reference](../reference/GitHub.md) lists everything `route` and `call` take.
- [About routes as GitHub's own words](../explanation/about-routes.md) explains why a route is declared this way.
