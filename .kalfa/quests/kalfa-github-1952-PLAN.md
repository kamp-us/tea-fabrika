# Plan: @kalfa/github runs a GraphQL operation (#1952)

```ts
// Sketch: a declaration in a test caller, not an operation the library owns.
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const ReadNode = GitHub.GraphQL.query("ReadNode", {
  document: "query ReadNode($id: ID!) { node(id: $id) { id } }",
  variables: { id: Schema.String },
  result: Schema.Struct({
    node: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  }),
});

const read = GitHub.call(ReadNode, { id: "fixture" });
// Effect<{ readonly node: { readonly id: string } | null }, GitHubError | RateLimited, GitHub>
```

[Ticket #1952](https://github.com/kamp-us/tea-fabrika/issues/1952), kalfa tooling, not `next/`. Branch
`umut/1952-github-graphql`, base `73f174f9578d1437bc29f2b70b2423efe19e0067`, no PR yet. Draft plan; no approval line.

## Scope and calls

- **One call and one service, 95%.** Re-export Effect's `GraphQL` namespace unchanged from `@kalfa/github` so callers can
  declare native values without importing the experimental path themselves. Accept query and mutation at `GitHub.call`.
  Keep REST route types, `pages`, the REST request shape, and hand-built REST Layers working. No new client, repository-specific operation,
  GraphQL pagination, watch, subscriptions, middleware, batching, or partial-success API.
- **Check the sent document, 95%.** Prefer a build-only check of the actual Effect operation's `document` against a pinned
  GitHub SDL snapshot. Use the standard GraphQL validator, not a second operation description or runtime client.
  Coverage is the in-package fixture declarations; arbitrary consumer strings are not statically checked by this library.
- **Keep transport and retry rules narrow, 90%.** Reuse the current GitHub sender, login, HTTP limit handling and span
  boundary; GraphQL kind is not HTTP method. Do not interpret a 200 error as a warrant to resend, particularly a mutation.
  GitHub can report limits in a 200 body: this draft returns those as `GraphQLErrors`, does not auto-wait on them, and does
  not claim full GraphQL rate-limit parity. Do not fold a change to that policy into #3105 or this draft silently.
- **Mocked replies only.** Keep the eventual PR draft and #1952 open, without closing keywords, while the ticket's real read
  is missing. No live GitHub operation, credentials or access changes, deployment, bot sends, ref changes or other host
  mutations. No paid services. [#2824](https://github.com/kamp-us/tea-fabrika/issues/2824) consumes this later; do not
  implement it, declare its operation, or infer how its errors map to host outcomes.

## What is settled and what ships

- [#1753 ruling 11](https://github.com/kamp-us/tea-fabrika/issues/1753#issuecomment-7066254129) picks experimental
  `effect/graphql` with a scoped allowance and asks for document checks against GitHub's schema. Rulings 6, 9 and 13 keep
  retry decisions at the sender, declarations with callers, and write uncertainty visible. [ADR 0058](../decisions/0058-a-vendor-client-names-no-operation.md)
  holds: no area-specific API and no generation of a full vendor client. [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
  [0048](../decisions/0048-each-adapter-is-an-entry-point.md), [0049](../decisions/0049-kalfa-has-no-fixed-bottom.md) and
  [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) keep this boundary usable alone and translation above it.
  [0092](../decisions/0092-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md) revises the **REST** date ruling only. Do not
  touch the Octokit route checks or `2022-11-28` date.
- Read the parent and ticket comments, local decisions and GraphQL/parking references, tracker searches for `1952`, `1753`,
  `0058`, GraphQL in titles, `effect/graphql`, `GraphQL parked` and `GraphQL supersedes`, and #1952's dependency list. No
  newer ruling parking or replacing this library work found. #1945, the native blocker, is closed. [#2823](https://github.com/kamp-us/tea-fabrika/pull/2823)
  deferred its own true lease to #2824, not GraphQL support to another client. The [older limit plan](kalfa-github-rate-limited-PLAN.md)
  explicitly left out GraphQL errors in a 200 body; see the scope call above. [#2529](https://github.com/kamp-us/tea-fabrika/issues/2529)
  addresses GraphQL-backed `gh` commands in skills/runbooks, not the vendor library. Use only approved REST tracker reads.
- At base, [`GitHub.ts`](../../kalfa/github/src/GitHub.ts) has branded REST `Route`, `Request.route: RouteName`, `call`,
  `pages` and a raw `Reply`. `internal/Check.ts` reads `@octokit/openapi-types` 29.0.1, which has no `/graphql`. Do not
  claim that endpoint is a checked REST route or widen `RouteName`. Existing hand-written services and fixtures in
  Codehost and CI take `GitHub.Request` and `TestGitHub.Answer` as REST shapes; preserve their types as well as behavior.
- [`GitHubLive.ts`](../../kalfa/github/src/GitHubLive.ts) uses `internal/login.ts` to send, calls `limit.pass` on the raw
  reply, and wraps the logged-in send with `limit.sending`. That classifier handles 403/429 only. `internal/wire.ts`
  uses HTTP method for REST `mayHaveApplied`. `TestGitHub.layer` uses the same limit helpers and the real call decoder.
  Keep [ADR 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) and the
  [GitHubError span exception](../patterns/effect-errors-keep-their-cause.md): the outer error has no message or cause.

## How others do it

- [Elm `Http.expectJson`](https://package.elm-lang.org/packages/elm/http/latest/Http#expectJson) uses explicit per-call
  decoders at the boundary. No Elm UI or OTP process is needed here: one request, one typed result, no new worker.
- The installed patched Effect 4.1.3 (`pnpm-lock.yaml`, `patches/effect@4.1.3.patch`) exports the `GraphQL` namespace from
  `effect/graphql`. Read its `AGENTS.md`, `ai-docs/src/52_graphql`, `src/graphql/GraphQL.ts`, `GraphQLClient.ts`,
  `GraphQLClientError.ts`, `GraphQLProtocol.ts` and `src/internal/graphql.ts`. `query` and `mutation` take `(name,
  { document, variables?, result })`. `document` takes a string or `DocumentTemplate`; the latter is flattened once.
  `variables` takes a Schema or struct fields and defaults to an empty Struct. The value exposes `kind`, `name`,
  `document`, `variables`, `result`, and `middlewares`; a string is neither parsed nor checked by the constructor.
  `GraphQL.isOperation` is the brand guard. Default Effect decoding rejects errors even with `data`, and its error entry
  explicitly preserves GitHub's top-level `type`. This package keeps that strict behavior and projects only ticket fields.
- Effect's `GraphQLClient.make` builds named methods from a `GraphQLGroup`, needs a `GraphQLProtocol`, and has its own
  result/error channel. `GraphQLProtocol.execute` has a `TransportError` channel, not the GitHub typed failure union;
  the codec is internal. Using that stack here would add another client or tuck typed GitHub failures inside transport
  errors to recover them later. Use Effect's operation and Schemas directly in the existing `GitHub.call` boundary;
  keep the reason beside the dispatch. Do not replace Effect's operation with a kalfa operation class.
- [GitHub's HTTP guide](https://docs.github.com/en/graphql/guides/forming-calls-with-graphql) uses a JSON POST with the
  document, unlike REST route declarations. [Enterprise Server's guide](https://docs.github.com/en/enterprise-server@3.20/graphql/guides/forming-calls-with-graphql)
  names `/api/graphql`, not `/api/v3/graphql`. [GraphQL execution](https://spec.graphql.org/September2025/#sec-Executing-Requests)
  allows validating known documents during development. [GitHub rate limits](https://docs.github.com/en/graphql/overview/rate-limits-and-node-limits-for-the-graphql-api)
  and [Octokit's `RATE_LIMITED` recognition](https://github.com/octokit/plugin-throttling.js/blob/v11.0.5/src/index.ts)
  are evidence for the 200 gap, not proof that a mutation may safely be replayed. [OpenTelemetry GraphQL conventions](https://opentelemetry.io/docs/specs/semconv/graphql/graphql-spans/)
  give `graphql.operation.name` and `graphql.operation.type`; do not opt into its document field.

## Shape and wire

```ts
// Sketch: GraphQL overload only. Keep the existing REST overload and helpers.
type Operation = GraphQL.Operation<"query" | "mutation", string, Schema.Top, Schema.Top, never>;
declare function call<Op extends Operation>(
  op: Op,
  variables: GraphQL.Variables<Op>,
  options?: { readonly token?: Redacted.Redacted<string> },
): Effect.Effect<GraphQL.Result<Op>, GitHubError | RateLimited, GitHub | GraphQL.Services<Op>>;

// Sketch: a new reason under the existing error, not a second top-level error.
class GraphQLErrors extends Schema.TaggedError<GraphQLErrors, { readonly brand: unique symbol }>()(
  "GraphQLErrors",
  {
    errors: Schema.NonEmptyArray(
      Schema.Struct({
        type: Schema.optionalKey(Schema.String),
        message: Schema.String,
        path: Schema.optionalKey(Schema.Array(Schema.Union([Schema.String, Schema.Int]))),
      }),
    ),
  },
) {}
```

1. Re-export `GraphQL` unchanged from `effect/graphql`, then dispatch by `GraphQL.isOperation`. Accept query/mutation
   only, with no attached middleware. Middleware would add effects and failures this call does not run; reject it in
   the type and return `Undecodable` input with no send if forced past the type. Do likewise for subscriptions. No
   artificial REST `Route`. Variables are the input, not
   REST params, query or payload. Encode effectfully with the declared Schema, then require a JSON object using the
   existing `wire.TreeRecord` and pruning path (omitted keys omitted, null kept, excess/invalid keys refused). The body
   has `query: op.document`, `operationName: op.name`, and encoded `variables`, `{}` if empty. No variables in URLs.
2. Keep `GitHub.Request` and `GitHub.send` REST-only. Add an optional `sendGraphQL` capability on the existing service
   tag, with a raw `Reply` and the same error union. This avoids breaking existing REST Layers or widening their request
   callback parameters. Its request holds operation name and kind separately from the JSON body, and uses the existing
   login or per-call override, not new auth modes. On a REST-only Layer a GraphQL call fails as typed `Undecodable`
   input, with a static explanation and no fallback to REST send. Both provided Layers implement the capability. In
   `internal/login.ts`, share the existing send/auth wrapper behind the two methods, preserving the REST token/check path;
   the GraphQL branch uses the same login selection and raw HTTP limit pipeline. No new key or access path.
3. Build the GraphQL request over the same `HttpClient` with the existing manual fetch and tracing suppression. POST
   JSON to the configured origin and API prefix plus `/graphql`; a terminal `/api/v3` becomes `/api/graphql` on the
   same origin and prefix, with or without trailing slash. Do not add a setting: the protocol endpoint is derived from
   the existing address; no fallback host or separate origin. Use JSON accept/content type, not the REST API date.
   Keep REST redirect behavior intact. For GraphQL, return a 3xx as an unreadable reply without following it: Effect
   `followRedirects` preserves a POST body on 307/308 even when it drops auth. Do not relay document/variables to a
   redirected address or add a replay path. Limit handling remains existing status-based 403/429; no 5xx/transport retry.
   Use kind for GraphQL `mayHaveApplied` on server or lost-answer failures: false for query, true for mutation if sent;
   false when encoding or building prevented a send. HTTP POST alone is not evidence of a write.
4. After shared transport handling, status and body rules are separate. A 5xx stays `ServerError` even if its body looks
   GraphQL, preserving uncertainty. A well-formed nonempty GraphQL `errors` array on a 2xx or non-limited 4xx fails as
   `GitHubError` with `operation: op.name` and `GraphQLErrors`, even when `data` would decode. Preserve order, message,
   path keys and indexes, and GitHub's optional top-level type; do not derive a type from a message. For a 4xx without
   a valid GraphQL error array, retain ordinary `ClientError` handling. For a 2xx without errors, require an actual
   non-null `data` object and decode it with `op.result`; a malformed envelope, present empty or ill-typed `errors`,
   missing/null data, or a bad result is `Undecodable` answer. Do not let a permissive result Schema accept an invalid
   envelope. Other statuses stay `Undecodable` answer. No result/raw error text in telemetry.
5. In `TestGitHub.ts`, overload `answer` for the new operation, returning a separate GraphQL answer form, with a callback
   that sees encoded variables and returns a raw JSON GraphQL envelope. Keep REST `Answer`, `Asked`, `Answered`,
   `refuse`, `pages`, and HTTP stand-in route matching as-is. Let `layer` take mixed answers and match GraphQL by name,
   kind, and document (not by common path; first exact match wins). An uncovered fixture is a test defect naming only
   the static operation, as for REST. No new GraphQL support in `TestGitHub.httpClient` in this slice: the live laws
   inject an in-memory `HttpClient` to record the actual HTTP method, address and JSON request and hand back raw replies.
6. Use one `github.call` span with the operation name and kind attributes, plus the existing safe HTTP method/status
   and safe wait facts as applicable. No HTTP child span, trace header, document, filled URL/host variables, request
   headers or body, error messages/paths, raw reply, or response values in span attributes, events or exported exception data.
   A declaration must use a static GraphQL name (`^[_A-Za-z][_0-9A-Za-z]*$`), never derived from input. Before annotating
   the span or encoding, refuse a malformed name as `Undecodable` input with a fixed `operation: "graphql"` and no
   offending text or send. The runtime syntax guard is not proof that a valid name is static; the checked declarations
   use literals. Keep the existing cause-less outer `GitHubError` wrapper. The typed reason, not its printed error or
   span, is how callers read GitHub's text.

### One value through the call

`ReadNode` gets `{ id: "fixture" }` and encodes a JSON object. It creates a POST to the stand-in API's `/graphql`, with
`operationName: "ReadNode"`, the exact declaration above as `query`, and `variables: { id: "fixture" }`. A 200 reply with
`data.node.id` gives the typed value, with the call span naming only the query, method and status. A 200 reply with
that same valid data plus `errors: [{ type: "NOT_FOUND", message: "fixture refusal", path: ["node", "id"] }]` instead
fails with `GitHubError` carrying `GraphQLErrors`. It sends once, and no entry of `errors` goes into the span. The fake
hands that same envelope to the same decoder, not an already decoded result.

## Build-time document check

Effect's maker tool exists at [@effect/graphql-generator 4.1.3](https://registry.npmjs.org/@effect/graphql-generator/-/graphql-generator-4.1.3.tgz).
Its peer versions match the pinned Effect and platform-node. The tarball's `src/Generator.ts` exposes `Generator.generate`:
it takes schema and document globs and emits diagnostics and generated files **in memory**, not a validate-only call on
an operation value. The package exports block `internal/Validate` and `internal/Parser`. `graphqlgen --check` compares
sibling generated files with output; it is not an extractor for arbitrary inline TypeScript strings. Lead smoke on the full
published SDL generated and checked `Viewer`; the `logni` plant failed. This is viable when a caller wants `.graphql`
source and generated declarations. It does not check an existing hand-authored Effect declaration without introducing
another source file or an adapter to the generator.

For this library slice, use dev-only [GraphQL.js `buildSchema`, `parse`, `validate`](https://github.com/graphql/graphql-js/blob/v16.15.0/src/validation/validate.ts)
on the exact `op.document` exported from the in-package test-support declaration module. No second document, generated
modules, validator API export, runtime parser or runtime dependency. Pin `graphql` 16.15.0 for this check. Pin the published
[GitHub.com SDL](https://docs.github.com/public/fpt/schema.docs.graphql) unmodified in package fixtures, outside `src` and
the shipping files, with provenance, digest and a review-only refresh procedure. Observed bytes: 1,598,092, SHA-256
`c0ea8ff1984019b145376bba47619f1cea236a9f669ca993107a7310a5e796cc`. Planner ran those GraphQL.js functions in memory on
that SDL: `ReadNode` and a mock-only `addStar` document passed; `idd` and `clientMutationIds` plants failed with unknown
field diagnostics. No live GraphQL request was sent. Future builds read the pinned file offline, not the mutable URL.

Make a named `GitHubGraphQL.document.test.ts` that reads every operation exported by `GitHubGraphQL.test-support.ts`,
fails if none are found, and checks each actual document with the pinned SDL and standard validation rules. Also require
one executable operation matching the constructor's name and kind (fragments allowed). This avoids classifying a printed
mutation as a query through inconsistent metadata. Wire that test into the package `build` command before `rslib build`;
it also runs in the ordinary package test suite. Build failure must come from editing the document in the declaration
used by tests, not from a separate deliberately bad string alone. Keep the validation code and dependency out of dist;
check `pnpm --filter @kalfa/github build` and inspect output. It does not check caller-supplied Schema/selection equality,
not a claim about server permissions or responses, and not a blanket check of downstream inline strings. Record those
limits in the draft PR as #1952 permits. Downstream coverage belongs where declarations are added; no CI or Codehost
change in this lane. No new runtime setting: the validator version and schema hash are build inputs, not app choices.

`@effect/tsgo` 0.63.0 really has `allowedExperimentalApis`: see the installed `README.md` and its plugin and override
properties in `schema.json` (not `allowedUnstableApis`). Use the checker's per-file override in `tsconfig.base.json` for
`kalfa/github/src/**/*.ts`, with only `effect/graphql` in that experimental list. The existing `experimentalApiUsage`
error covers `kalfa/**/*.ts`. Verify the effective package config: both `kalfa/github/tsconfig.json` and its build config
matter, and the package has its own plugin overrides. Prove removing the allowance rejects constructor use here, and
outside use of `effect/graphql` still fails. A caller importing the re-export from `@kalfa/github` must compile; include a
positive public-entry type law and try a temporary outside-package probe since diagnostics can follow aliases. If the
checker disallows the re-export for that caller, bring the diagnostic back to review rather than widen the list or add a
wrapper. This is a reasoned local dependency on an API that may change in a patch; re-read and rerun its laws on a bump.

## Generators

Use `effect/Arbitrary` and existing package property-law style for values where a boundary must reach several classes.
Use exact fixtures for build, emitted metadata, and clock/HTTP status branches, where a generated case could miss the branch.

- (a) Typed inputs: valid query and mutation, empty variables, wrong variable type, effectful encoding and decoding with
  distinct service requirements, effectful encoding failure, extra key, nonobject/non-JSON encoded output, omitted optional
  value and explicit null. Valid operation/Layer in each input failure.
- (b) Raw bodies on 200: good data plus unrelated fields, GraphQL error only, partial valid data with multiple errors,
  errors with and without type/path and mixed alias/index paths, bad JSON, not an envelope, present empty/malformed errors,
  missing/null data with permissive result Schema, and valid envelope with result Schema refusal.
- (c) Exact HTTP cases: GitHub.com, Enterprise with terminal `/api/v3` and prefix, mock prefix and trailing slash;
  307/308 with other-origin Location; plain 401/404, 4xx GraphQL envelope, a recognized 403/429 with no budget, and 5xx with
  a GraphQL-looking body. Lost reply for either kind. Mutation 200 with partial data and a typed `RATE_LIMITED` entry.
- (d) Matched and unmatched fake declarations, two operations at one endpoint, same name with a different kind or
  document, duplicate exact declaration (first wins), REST answer next to GraphQL in the same Layer, REST-only Layer.
- (e) Unique marker values in document, variables, response data, errors, and configured URL. Valid metadata before
  success and each failure passes any earlier guard; include a malformed name with a marker, encoding failure, and a
  thrown HTTP transport cause.
- (f) Checked query and mock mutation documents plus planted unknown field, syntax failure, valid document with wrong
  constructor name/kind, and a missing/empty declaration set. Fixed SDL avoids stale or remote-dependent law inputs.
- (g) Type-only cases: existing inferred REST inputs/options/results/services and `Request`, loaded alongside raw Effect
  query/mutation, rejected subscription/middleware, and rejected GraphQL `pages`. Checker allowance removal/outside use
  are narrow scratch diagnostic plants, not committed broken source.

## Laws

| Law                                                                                                                                                                                                                  | Holds               | Plant that turns it red                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GQ1: `call` infers query/mutation result, both schema service directions, and only `GitHubError \| RateLimited`. REST types and `pages` stay as before.                                                              | Type, (a), (g)      | Erase the encoding service; allow `GraphQL.Any` (subscription or middleware); replace `RouteName` or widen `pages`.                                                                                                                                    |
| GQ2: The sent POST holds the exact operation name/document and encoded JSON object. Input failure never reaches send, missing stays missing, null stays null.                                                        | Test, (a), (c)      | Send unencoded variables; allow array output; stringify undefined as null; bypass the encoder when there are no variables; use `/api/v3/graphql`.                                                                                                      |
| GQ3: A successful response passes through the result Schema; any nonempty valid errors beat valid partial data, with optional fields and order retained. Bad envelope, data or result fails as `Undecodable` answer. | Test, (b)           | Decode data first, discard errors after the first, drop a numeric path segment, erase `type`, let empty errors or null data succeed.                                                                                                                   |
| GQ4: HTTP status and uncertainty survive. Existing rate limits use the same budget; a 5xx or lost reply may have applied only for a sent mutation. No resend on a 200 GraphQL error, 5xx, or 307/308.                | Test, (c), (e)      | Treat any POST as a mutation, turn a 5xx into `GraphQLErrors`, bypass `limit.pass`, call `limit.sending` on decoded 200 errors, follow a 307. Assert failure and send count, not just reason tag.                                                      |
| GQ5: A fake covers the declared GraphQL operation by exact match and sends its envelope through the real decoder. Old answers and REST-only Layers work.                                                             | Test, (d), (b)      | Match all GraphQL answers on `/graphql`; match by name alone; reverse first exact match; return fake data directly; try to use REST send when GraphQL capability is missing.                                                                           |
| GQ6: GraphQL call spans carry the exact OTel operation name/type, never any marker values or an HTTP child span. A malformed name is refused before annotation or send.                                              | Test, (e), (b), (c) | Annotate with request body, malformed name, or error text; use `operation.type: "POST"`; add outer `cause = reason`; omit HTTP tracing suppression. Assert success and failure spans, including recorded events/causes.                                |
| GQ7: A typo in a document the package actually calls fails both the named check and `build`; valid query and mutation documents pass offline.                                                                        | Test/build, (f)     | Skip `validate`, validate a duplicate happy document, accept no fixtures, or remove the build hook. Plant a name/kind mismatch after SDL validation succeeds.                                                                                          |
| GQ8: The experimental allowance is effective only for this package; callers can construct native operations from the public re-export.                                                                               | Type/lint, (g)      | Remove scoped allowance and get a diagnostic here; move it to the root base list and the outside direct-use negative goes green; remove the re-export and the public-entry positive fails. Check imports with no widening diff outside `kalfa/github`. |

No host-only law in this lane. The stand-in proves encoding, wire shape, transport handling, decoding and privacy, not
GitHub's behavior, live authorization or actual mutation results. Do not add or run an integration test for this plan.

## Files and the held overlap

Read [draft #3105](https://github.com/kamp-us/tea-fabrika/pull/3105) at `dd47029927066c762672397dd58acbfb0b843c7e`; it is
not our base and must not be moved. Compare it to its merge base with this branch, `438a0e3b1ffbe7f01fb4afdd1fd797c3c70ccb3c`.
It changes `RateLimited` and timing comments in `GitHub.ts`, live/fake layer timing comments, README limits/telemetry text,
`internal/limit.ts`, live limit tests and CI. Keep those hunks out of this draft. In shared files anchor imports and new paths
away from the changed limit branches/comments, and put new tests in sibling files. When either lands later, review the
actual overlap, retain that change's timing contract, and rerun both sets of mock laws. Do not rebase, merge, or edit the held head.

| Files                                                                                                                                                                      | What changes                                                                                                                                                                            |                                     Product lines expected |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------: |
| `kalfa/github/src/GitHub.ts`, `kalfa/github/src/internal/graphql.ts`                                                                                                       | Add reason, additive service capability, dispatch; keep GraphQL encode and reply reading together. Outside `RateLimited`, REST prepare/read and paging.                                 |                                                    110–165 |
| `kalfa/github/src/GitHubLive.ts`, `kalfa/github/src/internal/login.ts`                                                                                                     | Endpoint/header choice, no-redirect HTTP client for GraphQL, safe wire classification and capability wiring; share existing login and wait, no `internal/limit.ts` or REST policy edit. |                                                      40–70 |
| `kalfa/github/src/TestGitHub.ts`                                                                                                                                           | Overload `answer` by operation kind; GraphQL match/send branch in `layer`, away from held wait docs and REST matching.                                                                  |                                                      35–65 |
| `kalfa/github/src/GitHubGraphQL.test.ts`, `GitHubGraphQL.types.test.ts`, `GitHubGraphQL.test-support.ts`, `GitHubGraphQL.document.test.ts` (all under `kalfa/github/src/`) | Mocked laws, real Effect declarations and node-only build check. Reuse span/testing helpers where they already fit.                                                                     |                                     0 (200–320 test lines) |
| `kalfa/github/package.json`, `pnpm-lock.yaml`, `kalfa/github/fixtures/github.schema.graphql`, `tsconfig.base.json`                                                         | Exact build-only dependency, frozen upstream SDL, check hook, scoped checker allowance.                                                                                                 | 0 (about 15 config lines, lock and upstream data separate) |
| `kalfa/github/README.md`                                                                                                                                                   | Isolated GraphQL section: scope, checker, error, telemetry and mock example; leave existing timing sections alone.                                                                      |                                      0 (25–45 prose lines) |

## Size

1. **Document and types, 1.5–2 agent hours.** Pin the artifact and run its validator on Effect declarations; hold good/bad
   build and scoped checker plants. Keep this as one checks-only slice, not a new runtime contract.
2. **Call, sender and fake, 3–5 agent hours.** Add GQ1–GQ6, run their plants and the REST package laws. Add provider paths and
   README together so a caller can use both kinds with either supplied Layer. About 185–300 product lines across five files.
   One eventual draft PR; no live gate in either slice.

Run narrow tests and typecheck first (`pnpm --filter @kalfa/github test`, `pnpm --filter @kalfa/github typecheck`, and
`pnpm --filter @kalfa/github build` with the document plant restored after proof), then `pnpm lint` and affected mock tests
and types. Check that any wider command selects no integration/real-host tests before running it. Lead baseline at base:
package typecheck passed; 125 package tests passed. This plan adds no tests and reports no implementation validation.

## Words

No new domain glossary entry. #1753 says the vendor client has no glossary of its own; query, mutation, variables,
document and `GraphQLErrors` are vendor/protocol words. Avoid route for a GraphQL operation, and avoid variables for REST
query parameters.

## Findings

- Ruling 11 and ADR 0058 describe an allowance that is absent at base, though the pinned checker supports it. There is
  no upstream Effect package gap here. The missing seam is GitHub's REST-only sender and a document check, not a reason
  to patch Effect or add a second client.
- The official SDL validates the checked example documents, not Enterprise version differences, permission gates,
  GitHub's replies, or arbitrary code outside the checked fixture module. A GraphQL limit in a 200 reply is not a REST
  limit and is intentionally not replayed in this draft. Neither the SDL nor fake replies can supply the required live-read
  evidence; leave that box open for a separate authorized step.
