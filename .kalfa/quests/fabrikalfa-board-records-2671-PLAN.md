# Show fabrikalfa actions in the existing Feed

For [#2671](https://github.com/kamp-us/tea-fabrika/issues/2671) on [draft #3067](https://github.com/kamp-us/tea-fabrika/pull/3067), replace the full-record read with one authenticated, read-only MCP tool. Prove it in local Cloudflare Workerd with a fixed synthetic Ledger. Do not deploy, connect Claude, or edit or share the board in this pass. The [owner's narrower ruling](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7331178278) supersedes the ticket's request to send time and asker: send only action, outcome and intended link.

```ts
// Sketch: Worker tool data, not an artifact interface. Use literal Effect Schemas for action and outcome.
const FeedRow = Schema.Struct({ action: Action, outcome: Outcome, link: Schema.optional(IntendedLink) })
const Feed = Schema.Struct({ rows: Schema.Array(FeedRow) })
// POST /mcp with board bearer → tools/call read_feed {} → { rows: [...] }
// Fixed synthetic Ledger → decode → sort by at and position → project → encode Feed
// Ordinary Worker entry: no /mcp mount; /records is removed in both entries.
```

## What exists

- At published head [`fe650a9d1`](https://github.com/kamp-us/tea-fabrika/commit/fe650a9d1ee97bd407cc09c963794b99ba5fbb62), `fabrikalfa/src/Routes.ts` mounts `GET /records`, a #3067 addition not on main. `ReadRecords.ts` reads `STREAM` and `variableStream`, decodes `RecordJson`, and sorts by descending record `at`, then descending Ledger position. It still serializes complete record bodies. The [green hosted job](https://github.com/kamp-us/tea-fabrika/actions/runs/46770874815/job/143083833420) is evidence for the old Worker suite, not the new contract or the visible Feed.
- `worker.ts` supplies the request, Web Crypto and the Ledger binding. `Bearer.ts` checks a lowercase SHA-256 binding with a constant-time comparison. `Ask.ts` rejects the board bearer before matching any asker, even for a cloned hash or alias. Keep that guard. Signed `/grants` stays unchanged for its existing askers: its ask-specific replies are not a Ledger history read.
- `Record.ts` on this base has decisions, grants and failures, issue comments, and variable writes. [#3065](https://github.com/kamp-us/tea-fabrika/pull/3065) and its [independent composition ref](https://github.com/kamp-us/tea-fabrika/commit/122ed49424d0bb28adf19dca8b40ec871e9ba27c) prove adjacent writers separately. Do not merge them, deploy them, or add speculative pull request or push variants. Recheck projection when the corresponding schema really changes.

## Why this path

Elm decodes external JSON before updating the model and keeps failure distinct from success. OTP's `gen_server:call` names the request and reply without handing out the server's state. Here the SDK handles the call, and only the decoded and projected reply leaves the Worker. No change to Elm-style UI state, the host or tea. [Elm JSON](https://guide.elm-lang.org/effects/json.html) · [OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)

[Cloudflare](https://developers.cloudflare.com/agents/model-context-protocol/protocol/transport/) recommends Streamable HTTP for remote MCP rather than old HTTP+SSE. Use the repo's cataloged `@modelcontextprotocol/server` 2.4.0 and its [fetch-native `createMcpHandler`](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.4.0/docs/serving/web-standard.md), not a hand-built JSON-RPC transport, a Node adapter, the Workers Agents SDK, or a new Durable Object. The repo's `packages/fabrika/src/mcp/serve.ts` uses the same SDK for stdio, not for HTTP. Leave the SDK's [stateless legacy support](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.4.0/docs/serving/legacy-clients.md) on: locally check the [2025-11-25 Streamable HTTP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) alongside the SDK's current client. This is protocol evidence, not evidence of what Claude's hosted connector negotiates. The lock also pins Effect 4.1.3, Alchemy and its Cloudflare provider 2.0.0-beta.85, and Vitest 5.1.2. In the existing Effect route, bridge with `HttpServerRequest.toWeb` and `HttpServerResponse.fromWeb`, both present in 4.1.3. Read installed Effect guidance before code.

[Claude Code's artifact docs](https://code.claude.com/docs/en/artifacts#pull-live-data-with-mcp-connectors) say the published page calls through a claude.ai account connector, not a local `.mcp.json` server or a browser fetch to the Worker. They also describe per-viewer connections and consent, publisher live sharing, and caching in the viewer's browser. [Claude's remote MCP guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) documents **No sign in** plus a fixed `Authorization: Bearer …` request header, sent by Claude, not held by the page. Use that path for the eventual synthetic compatibility check, not as proof of reader isolation: on Team and Enterprise a fixed credential is shared by everyone who can use that connector, even outside the artifact. No OAuth or account setup in this pass. Reuse `BOARD_TOKEN_SHA256` under the [separate bearer ruling](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7267606112); inject only a synthetic credential locally. Neither the allowlist of fields nor local-only mounting is a setting in `fabrikalfa.toml`. [ADR 0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md) keeps this app's policy in the app, [ADR 0101](../decisions/0101-fabrikalfa-exists-so-we-can-leave-github.md) puts each job's view on the board, and [0103](../decisions/0103-the-github-app-logs-in-with-octokit-auth-app.md) and [0106](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md) leave the existing permission checks and settings alone.

## Worker contract

1. Delete the `/records` route and full-record encoder, with no alias, redirect or proxy. Pass `Routes.serve` a Feed handler only from the local test entry via `worker.ts`'s `program`. Exercise exact `/mcp` over a fresh, separately named synthetic Durable Object using the existing binding. Seed it in test code, not with an HTTP writer; the grant harness's existing `/ledger` inspector does not read it. The ordinary entry leaves `/mcp` unmounted (404 even with a valid board hash); no runtime enable switch, live fallback, production binding or deployment change.
2. Before MCP dispatch, reject present `Origin` headers (the client is server-side) and hosts outside the loopback fixture allowlist, then authenticate every request with `Bearer.from` against the board binding only. Reject bad origin/host with 403 and missing, malformed or wrong auth with an empty 401 plus `WWW-Authenticate: Bearer`. Use `Cache-Control: no-store` on MCP replies, including failures. No CORS, no credential or data in errors or logs. Let the SDK handle JSON-RPC, protocol versions and HTTP negotiation: POST for calls, 202 without a body for accepted notifications, no standalone SSE stream or session (GET and DELETE return 405 for the stateless route).
3. Use the SDK's [low-level `Server`](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.4.0/docs/advanced/low-level-server.md) as the handler factory result, as the repo does for stdio. Declare only `tools`, list exactly `read_feed` with `readOnlyHint: true` and an empty object input schema with `additionalProperties: false`. In `tools/call` check the exact name and decode `arguments ?? {}` with `Schema.Struct({})` and `onExcessProperty: "error"` (the SDK validates the protocol object). No stream, selector, cursor or raw read parameter; no resources, prompts, writes or dispatch through `Ask`. Unknown tools and bad inputs must not reach the reader. Return the same schema-encoded Feed in `structuredContent` and its JSON text fallback, as described in the [MCP tools spec](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content). Empty streams yield `{ rows: [] }`. If either read, decode or projection fails, return a generic tool error (`isError: true`), never a partial or empty success.
4. Read only `STREAM` and `variableStream` from revision zero. Decode all bodies with `RecordJson`. Sort the combined records while `at` and position still exist, then create one fresh row per record. No time, asker, ask ID, target, permission details, grant contents, hashes, entry metadata or raw failure reasons. Do not spread record bodies into rows. Nothing changes what the Ledger keeps.

| Record | `action` | `outcome` | `link` |
| --- | --- | --- | --- |
| `Decided` | `permission check` | `allowed` or `refused` | Omit |
| `Granted` / `GrantFailed` | `access grant` | `granted` / `failed` | Omit |
| `CommentWritten` | `issue comment` | `posted`, `failed`, or `unknown` for `write_may_have_applied` | Posted comment only |
| `VariableWriteStarted` | `repository variable write` | `started` | Omit |
| `VariableWriteFinished` | `repository variable write` | `written`, `unchanged`, `failed` or `unknown` | Omit |
| `VariableWriteResolved` | `repository variable write` | `resolved` | Omit |

For a posted comment, `Comment.Link` on this base accepts any whitespace-free HTTPS string. Narrow it at this app's boundary to the recorded GitHub issue comment: HTTPS `github.com`, no credentials, explicit port or query, the recorded repository and issue number, and `#issuecomment-` followed by a positive decimal ID. Require canonical URL syntax; do not follow redirects or look up links. If the link does not match, fail the read rather than return an unintended link. A failed or uncertain write gets no guessed link.

**Trace.** A synthetic refusal, a posted comment and a variable write result reach the test Ledger. The latter two share a timestamp; the comment has the higher Ledger position. The authenticated call returns `issue comment / posted` with its synthetic issue-comment link, then `repository variable write / written` without a link, then `permission check / refused` without a link. The reply keeps that order without exposing how it was calculated.

## Laws

| Law | Check | Product change that turns it red |
| --- | --- | --- |
| F1. Full history is gone and only the local fixture mounts MCP. Health and existing asker behavior stay. | Route tests (a), including ordinary wiring with the fixture's valid board hash. | Leave the old serializer reachable, match on a path prefix, or enable MCP merely by setting the hash. |
| F2. Auth and host/origin checks precede MCP for every request. Board auth never reaches grant authorization. | Route tests (b); spy on SDK dispatch, Ledger and grant effects. Check no-store on successes and failures. | Skip auth on discovery, trust a browser origin, accept an asker or malformed hash, allow a board/asker hash alias, or remove no-store. |
| F3. Discover and call exactly one tool with no arguments or side effects. | In-memory HTTP lifecycle and input tests (c); assert exact discovery and no Ledger append, GitHub, grant or Secrets call. | Advertise an extra tool, accept a stream selector, route a write name, or remove 202/405 lifecycle behavior by using the wrong transport. |
| F4. All known rows appear once, in order, with exact keys and outcomes in both result formats. | Projection and wire tests (d), including empty. | Read all streams, skip a known stream or refusal, sort after projecting or sort only each stream, copy any original body key, or claim an uncertain write succeeded. |
| F5. Read, decode and link failures return no row data or raw error. | Tool tests (e), including a reader that fails after a valid entry. | Turn either stream failure into partial success, accept an unintended comment link, or echo causes. |
| F6. The actual Cloudflare Worker path speaks MCP with the SDK and a real synthetic Durable Object. | Replace B6 in `grant.integration.test.ts`. Use one fixed fixture and one Workerd boot in hosted CI; no random draws are needed to prove bundling, Web Request/Response bridging, auth and RPC. | Swap out the Ledger binding or omit the MCP route from the local entry; a memory-only test could still pass. |

Stand-in tests exercise transport and safety first. F6 covers what they cannot: bundling and the actual Workerd fetch and Durable Object boundary without Node compatibility. Use the existing Alchemy local harness, never the deploy script. Run the narrow tests, then format, lint and affected test/typecheck in the normal repo flow. No hosted Claude requests are part of these laws.

## Generators

- (a) Try `/records` with and without board auth, path/verb variants, `/mcp` on the ordinary entry with board auth, and case and slash near-misses on the fixture entry. Verify `/health` and a separate valid asker remain reachable.
- (b) Draw token text and vary absent header, malformed header, valid asker credential, wrong bearer, absent binding, bad hash, correct board bearer, cloned hash and asker alias. Keep the origin and host valid for the auth cases; use valid auth with forbidden origin or wrong host. Keep the grant request valid to reach its bearer guard.
- (c) Use fixed protocol messages for 2025 initialize, initialized, discovery and call, and one current SDK client round trip. Vary malformed JSON, unsupported version, malformed arguments, nonempty arguments, other discovery capabilities and registered versus invented/write tool names, with correct auth and transport headers except the guard under test. Check GET and DELETE without a session.
- (d) Use a fixed synthetic record for every mapped outcome and a Secrets-stream sentinel. Vary input order and position to disagree with time, include a cross-stream tie, known-field and extra-key sentinels, and the empty Ledger. Assert the explicit ordered rows, not a restatement of the product sort or projection.
- (e) With valid auth and a valid tool call, fail either stream or put a malformed body in either. Vary valid decoded posted comments with off-host, userinfo, port, wrong repository/issue, query, and non-comment fragment links. Each case passes the earlier checks and reaches its own guard.

## Existing Feed checkpoint, after this pass

The supported in-place path is to give Claude Code the [exact existing artifact URL](https://claude.ai/code/artifact/8537bf3b-3f07-42d7-8752-b3a64108308b) in an authorized session, then confirm it attached that board and that the session can edit it before any publish. [Claude Code documents attach/update by URL](https://code.claude.com/docs/en/artifacts#update-an-artifact), not that this session has the role. Do not experiment with the gallery, use a substitute UI, or infer private source, connector names, payload handling or merge behavior. No editor access is established. Nothing blocks the local Worker pass.

A later authorized check must use synthetic rows in this same Feed, with the existing audience and publisher live sharing off. Confirm the rows, refusal, order and intended link, and that no connection, refusal of consent or a failed call leaves the existing GitHub Feed usable. Board and Numbers stay unchanged. Sort order within Worker rows is available; interleaving with GitHub by absolute time is not possible from these three fields alone. Do not add a hidden timestamp or promise a particular placement before the authorized editor sees the existing Feed. Check connector eligibility as well as artifact sharing: intended readers can see the fixture, others cannot call the connector directly or see its rows, and Claude-side handling, browser cache and revocation are understood. `no-store` does not prove the cache is empty. If fixed headers cannot restrict effective readers enough, stop before live use; do not enable publisher sharing, widen access or transfer data. The owner can perform the authorized synthetic check later; only a verified path can be considered for a live connection.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `fabrikalfa/src/ReadRecords.ts` → `fabrikalfa/src/ReadFeed.ts` | Keep the internal read and order; define and encode only the projection. | 65–95 |
| `fabrikalfa/src/FeedMcp.ts`, `Routes.ts`, `worker.ts` | Serve one guarded tool, remove `/records`, mount MCP only with the test reader. | 55–90 |
| `fabrikalfa/package.json`, `pnpm-lock.yaml` | Add the existing SDK server catalog dependency and its catalog client as a test dependency. | 0 |
| `fabrikalfa/src/ReadRecords.test.ts` → `ReadFeed.test.ts`, `FeedMcp.test.ts`, `grant-worker.test-support.ts`, `grant.integration.test.ts` | Replace full-read laws and B6 with the fixture and MCP laws; keep grant behavior coverage. | 0 |
| `fabrikalfa/GLOSSARY.md` | Replace Records route with Feed row. | 0 |

## Size

1. One in-repo slice: retire the old read, build the local-only tool and exercise fixed data end to end. About 11 files, 120–185 product lines, 2–3 agent hours. Estimated model cost for one focused pass: under $1, excluding any later artifact verification. No paid run, new account, deployment or artifact edit is authorized by this estimate.

## Words

**Feed row**: one display item from an ordered fabrikalfa record, holding its action, outcome and intended link if there is one. _Avoid_: Ledger record, audit event, raw entry. `read_feed` is the tool name, not a new domain term.

## Findings

The [board closeout](https://github.com/kamp-us/tea-fabrika/issues/2607#issuecomment-7264589507) records the artifact as the primary source, not a repo copy. The local proof cannot establish editor access, hosted connector compatibility, effective reader isolation, browser retention or a visible Feed result. There is no UI substitute in this plan.
