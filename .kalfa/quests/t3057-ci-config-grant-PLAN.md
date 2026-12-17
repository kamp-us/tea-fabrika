Plancheck-Version: 3

# Plan for ticket 3057: Set CI_CONFIG through fabrikalfa

Keep `CI_CONFIG` as a GitHub repository variable. An authorized asker can send a full replacement.
The Worker checks it, writes through a one-repository grant, and records who asked, when, and the
old and new hashes. Base the PR on main, read here at `b9197529b`.
[Ticket 3057](https://github.com/kamp-us/tea-fabrika/issues/3057) ·
[Owner handoff](https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-7293599633)

```ts
// Sketch. A second body for the existing authenticated POST /grants.
{ _tag: "SetRepositoryVariable", repository: "kamp-us/tea-fabrika", name: "CI_CONFIG", value: "{}" }
// Check it, ask for ["putRepositoryVariable"] inside the Worker, then write and return the records.
```

**Doubt to settle first.** The pinned Octokit description and GitHub's token creation docs omit
`variables` from the permission payload. GitHub's variable endpoints document Variables access for
installation tokens. Confidence that explicit `{ variables: "write" }` downscoping works live is
70%. After the owner enables the permission and accepts the installation request, verify minting for
one repository with this permission, inspect the returned scope, and revoke the token. This check
requires no variable write. Stop rollout if GitHub refuses or gives a wider token.
[Token creation](https://docs.github.com/en/rest/apps/apps?apiVersion=2022-11-28#create-an-installation-access-token-for-an-app) ·
[Variable endpoints](https://docs.github.com/en/rest/actions/variables?apiVersion=2022-11-28)

## Known way

Elm keeps pure decisions apart from commands that touch the outside world. Keep one pure resolver
and let the Worker and Node CLI run their own effects. OTP puts request handling behind a server
that owns the operation. Use the existing Worker and ledger.
[Elm commands](https://guide.elm-lang.org/effects/) · [OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)

GitHub has GET by name, PATCH by name, and POST to create a missing repository variable. The contract
provides no conditional update. Use the existing typed client and limit each token by repository and
permissions. Effect 4.1.3 supplies Schema, resource scoping and SHA-256. Octokit auth-app 8.3.1
handles App login. OpenAPI types 29.0.1 describe all three routes and their 200, 204 and 201 success
statuses for the client's current `2022-11-28` API version.
[Variable endpoints](https://docs.github.com/en/rest/actions/variables?apiVersion=2022-11-28) ·
[Installation token scoping](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)

## Shape

`Ask.ts` decodes a Schema union of the legacy ask and a tagged write ask. A body with the write tag
must pass the write schema. Require the exact repository and literal `CI_CONFIG` name. Derive the
action from the tag and return 400 for a bare ask for the new action. Keep bearer sign-in, the old
request and reply shapes, and `/health` as they are. Use 422 and a fixed reason for invalid values.
Call the shared pure resolver and check GitHub's 48 KB value limit in UTF-8 bytes before any App-key fetch
or GitHub call. The Worker never returns a submitted key or value. The CLI keeps PR 2797's filtered
unknown-key diagnostic.
[GitHub variable limits](https://docs.github.com/en/actions/reference/workflows-and-actions/variables#limits-for-configuration-variables)

`Grant.ts` reuses the private permission proof, ask ID, clock, App login and Secrets access.
`AccessGrant.Action` adds `putRepositoryVariable` at the end of the existing order. Give it its own
repository relation and check in `Model.ts`. It means the full GitHub Variables write permission,
which includes reading and changing variables in the repository. The Worker operation limits the use
to `CI_CONFIG`. Request `variables: "write"` on this one repository. Accept only that level, the
exact repository, and GitHub's implicit `metadata: read`. Reject extra scope for this operation even
when the generic wider-grant setting allows it. Reject a stray Variables permission on old asks,
including Variables read-only, which otherwise maps to no action. Keep the existing proof and
grant import rules.
[App login decision](../decisions/2655-the-github-app-logs-in-with-octokit-auth-app.md) ·
[Grant scope decision](../decisions/2731-a-grant-records-what-the-host-really-opens.md)

After the live mint check confirms the field, add optional `"read" | "write"` at the typed token
boundary. Keep Login's exact-type law against the pinned description plus this one wire-verified field.
Preserve unknown-field and illegal-level checks. Do not mint with the permissions field omitted.
Revisit the local addition when the pinned description covers the field.

```ts
// Sketch. All new input and stored record shapes use Effect Schema.
const SetConfig = Schema.TaggedStruct("SetRepositoryVariable", {
  repository: Schema.Literal("kamp-us/tea-fabrika"),
  name: Schema.Literal("CI_CONFIG"),
  value: Schema.String,
});

type VariableHash =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Present"; readonly hash: Sha256 }; // 64 lowercase hex

type VariableWrite =
  | { readonly _tag: "VariableWriteStarted"; readonly old: VariableHash; readonly next: Sha256 }
  | {
      readonly _tag: "VariableWriteFinished";
      readonly result: "written" | "unchanged" | "failed" | "unknown";
    }
  | {
      readonly _tag: "VariableWriteResolved";
      readonly blocked: AskId;
      readonly observed: VariableHash;
    };
```

Use Code hosting's existing typed reader and writer pattern. Put GET and the typed create and update
operations in its GitHub adapter. The app asks through the Code hosting interface. Run the operation
only after keeping the grant record. Keep the grant secret and App client inside `Grant.ts`, and
scope the operation's token with the existing revoke route on exit, including error and interruption.
The adapter checks repository, action, and expiry before each call. Verify the GET answer's name.
GET 404 means absent as seen by that token. Only that result allows create. A POST conflict or PATCH
refusal ends the ask. Use `Client.writeError` and `WriteMayHaveApplied` to distinguish a refusal from
a write that may have landed. Neither case triggers another mutation.

### Audit and concurrent asks

Hash the exact UTF-8 bytes, including spaces. Absence has its own tag. Keep raw values, credentials,
and upstream diagnostics out of replies, records and traces. Both records carry the existing asker,
ask ID and time fields plus the exact repository and name. A result links to its start by ask ID.
Identical bytes get an `unchanged` record with both hashes and send no write.

Use a dedicated stream for the variable's write records. Read its latest revision before GET.
A pending or unknown write gets 409. After GET and hashing, append the start at that expected revision
with `RemoteLedger.append`. The competing ask loses before any mutation. Append the result under a
deterministic child ID. On a failed result append, retry the same record by ID without repeating the
host write. Keep existing decision and grant records on their stream and return the linked records
together. Use the existing `Record` codec with its older record shapes intact.

A confirmed host failure records `failed`. A timeout after send or an unreadable write reply records
`unknown` and returns 502. Failure to keep the result returns 503 with the ask ID and leaves a pending
record. A pending or unknown entry blocks later writes pending reconciliation. Use an owner-only
recovery ask on the signed POST with the blocking ask ID and the observed hash or missing state.
It checks the blocking ID and appends a ledger-only record with the owner, time and observed
state at the revision it read. The runbook requires confirming the host request is finished
before resolving a pending write. A matching hash alone cannot prove who wrote it. GitHub can
change the value outside the Worker between GET and PATCH. The old hash records what GET observed.
Use one writer during rollout.

## Trace one clear

1. The authorized asker sends the example body. Bearer sign-in resolves the asker. The shared
   resolver accepts `{}`, which uses the CI defaults.
2. The Worker checks and records the repository action and the app's key permission. It verifies and
   keeps the grant before calling the variable service.
3. The service reads the old value. The Worker records its hash and the hash of `{}` before PATCH.
   If GET found no variable, it uses POST. A stale previous value is fine because the replacement
   is the value being checked.
4. The Worker keeps the result, revokes the token, and answers 200 with the records.

## Landing order

- **3057 before 2797.** PR 2797 at `f019c7b8` changes `.github/ci/config.mjs` and
  `.github/ci/config.test.ts`. Its config job is red on nine stale keys. In 3057 move `defaults`,
  `optional`, `relations` and `resolve` to `.github/ci/config-value.mjs`, a plain module with no Node
  imports or process access. Use PR 2797's strict own-key rule and diagnostics there. Strict is the default
  and the Worker always uses it. The Node entry temporarily allows unknown keys to keep the existing
  workflow green on the stale live value. It re-exports the existing symbols and still owns reporting and
  file writes. Add an adjacent `.d.mts` only if the Worker cannot consume the checked JSDoc.
- After 3057 lands and deploys, confirm the owner-set **Variables: Read and write** permission and the
  intended asker's repository relation. Keep each supported key and its current value. Remove only
  the nine stale keys. Have the authorized asker send that replacement and verify the hash record. Rebase PR 2797 onto 3057. Keep its laws and PR guidance,
  remove the temporary allowance, and require a fresh green config run. Both callers then use the same
  strict entry. Confidence 90%. This keeps one validator and avoids the stale-value merge block at
  the cost of a coordinated rebase and a short-lived CLI option.
  [PR 2797](https://github.com/kamp-us/tea-fabrika/pull/2797)
- **3057 takes the shared Worker files first.** The bot tickets overlap in `Ask.ts`, `Grant.ts`,
  `Record.ts`, and Worker test support. Coordinate `Routes.ts`, `Model.ts`, settings, and
  `kalfa/codehost/src/github/{CodeHostGitHub,Routes}.ts` if their build touches them. Use one lane for
  edits to these files. Rebase 2668 after 3057, then 2669 after 2668, then 2670 after 2669. Reuse the
  signed POST and checked grant path. Keep the CI validator and variable audit state local to this
  operation. The bearer and asker identity decision already applies.
  [Comment 2668](https://github.com/kamp-us/tea-fabrika/issues/2668) ·
  [PR actions 2669](https://github.com/kamp-us/tea-fabrika/issues/2669) ·
  [Push 2670](https://github.com/kamp-us/tea-fabrika/issues/2670) ·
  [Owner decision on the POST](https://github.com/kamp-us/tea-fabrika/issues/2668#issuecomment-7267599073)

The same permission check applies to every caller. Tests grant the write relation to a synthetic asker. Production keeps its existing policy in
`fabrikalfa/.fabrikalfa/fabrikalfa.toml`. Reuse the grant duration. The name, scope and validation
rules define this operation and live in code. Confidence in the scoped Worker path is 90%. It adds
one Code hosting operation and keeps the full repository Variables credential inside the Worker.

## Generators

- (a) Legacy asks and records, wrong method, absent or bad bearer, malformed JSON, malformed write
  tag body, bare new action, another repository and another name. Use a valid bearer to reach each
  body check and vary each bad field by itself.
- (b) Valid defaults and custom values. Bad JSON, null, array, number, unknown plain, unsafe and
  prototype keys, wrong numeric type, zero, fractions, bad optional URL and slug, each relation
  broken on its own, and values on either side of the UTF-8 byte limit.
- (c) Policy allowed or refused, App-key check denied or unavailable, exact token scope, missing
  permission, read-only Variables, unexpected permissions, wrong or wide repository, and expiry at
  a call boundary. Each bad token case passes earlier checks.
- (d) Existing, missing, same bytes, non-ASCII, extra spaces, and stale prior values. Vary GET, POST
  and PATCH replies separately, including wrong GET name, conflict, denied, rate limit, failure
  before send and possible application after send.
- (e) Either of two overlapping asks wins. Start append fails. Result append fails before or after
  commit. Interrupt after send. Seed a pending or unknown entry, then try recovery with the wrong
  asker, wrong ask ID, or a valid resolution. Pass every prior check before injecting a failure.

## Laws

| Law | Kind | What must hold                                                                                                                                                     | Plant that turns it red                                                                                                                                                                     |
| --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | Test | Old grant and health contracts still work. Only the signed, exact write body enters its handler.                                                                   | (a) Skip sign-in, let tagged invalid input fall back to a plain grant, accept another name or repository, or accept the bare action.                                                        |
| V2  | Test | Worker and strict resolver agree. Invalid values send no host request. The rollout option only affects unknown keys on the CLI.                                    | (b) Skip a format or relation, use inherited membership, leak an unsafe key, or select the compatibility option in the Worker.                                                              |
| V3  | Test | Permission checks and records come before key fetch. The token scope is exact. Each call checks expiry and scope. Old asks retain their permissions.               | (c) Use the generic reader or admin, ignore a stray Variables permission, weaken the repository comparison, or only check expiry at mint.                                                   |
| V4  | Type | The pinned route types check bodies and statuses. The new scope permits only the verified field and level. The write record model carries hashes and no raw value. | Fixed compiler examples. Declare a wrong success status, remove Variables from the typed payload, widen the key or level, or add a raw field.                                               |
| V5  | Test | GET comes first. Missing creates, present updates, equal bytes skip the write. A possible write never retries the mutation.                                        | (d) Treat all GET errors as absence, ignore a wrong name, use an App JWT for the write, or send PATCH after POST conflict or a lost reply.                                                  |
| V6  | Test | Every mutation has a kept hash pair and ask ID first. Success waits for a kept result. Only the owner can resolve the matching blocked ask.                        | (d), (e) Hash parsed JSON, treat absence as empty, swap hashes, skip revision checking, repeat a host mutation on failed append, or accept recovery from the writer or for a different ask. |
| V7  | Lint | Login, Secrets and grant provisioning stay behind the existing import guard.                                                                                       | Fixed import example because this is a module rule. Import the App client in the route.                                                                                                     |
| V8  | Test | A full Worker ask reaches the typed GitHub stand-in and ledger. The issued token is revoked and raw values stay out of records, traces and the reply.              | (b), (c), (d), (e) Skip the Worker validation or scoped layer, drop revocation, or leak values on a host or ledger failure.                                                                 |

Run the stand-in laws first. Extend `fabrikalfa/src/grant.integration.test.ts` in CI's local Cloudflare
runtime for bundling, Web Crypto and the Durable Object ledger binding. A route test cannot cover
that runtime. Use a GitHub stand-in and synthetic values throughout CI. Live minting and the authorized
rollout remain separate checks.

## Files

| Files                                                                                                                                                             | Work                                                   |               Product lines expected |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -----------------------------------: |
| `.github/ci/config.mjs`, `config-value.mjs`, `config.test.ts`, optional `config-value.d.mts`                                                                      | Extract the pure resolver and prove CLI parity.        | 35 added or changed, about 145 moved |
| `kalfa/github/src/Login.ts` and adjacent laws                                                                                                                     | Recognize the verified scope.                          |                                 1–10 |
| `kalfa/codehost/src/internal/{action,write}.ts`, `CodeHost.ts`, `Write.ts`, `github/{Permissions,Routes,CodeHostGitHub,RepositoryVariables}.ts` and adjacent laws | Grant action, typed variable calls and scoped adapter. |                              140–220 |
| `fabrikalfa/src/{Ask,Grant,Model,Record,RepositoryVariable}.ts`, adjacent unit, type and Worker laws                                                              | Sign-in, policy, validation and write records.         |                              200–300 |
| `fabrikalfa/.fabrikalfa/fabrikalfa.toml`, Code hosting and fabrikalfa glossaries, deploy runbook                                                                  | Named relation, terms, rollout and recovery.           |                                25–45 |

## Size

1. Shared resolver and CLI parity laws. About 4 files and 1–2 agent hours.
2. Typed permission and scoped variable calls with laws. About 10–13 files and 2–3 agent hours.
3. Worker write, ledger records, Worker laws and rollout notes. About 10–13 files and 3–5 agent hours.

Land these slices together in one PR. Run `pnpm format`, targeted Vitest, affected tests and typecheck,
and `pnpm lint`.

## Words

- **Repository variable** in `kalfa/codehost/GLOSSARY.md`. A named string repository workflows can
  read. _Avoid_ secret, environment variable, host setting. Extend **Action** to describe the
  full repository Variables permission.
- **Variable write record** in `fabrikalfa/GLOSSARY.md`. A ledger fact about an ask that reached the
  repository variable write step. _Avoid_ token log, config dump.

## Open questions

No open design question. Each authorized caller uses its own identity. No skill owns access.
This ticket adds no production identity. An authorized local operator can clean up existing keys
independently of the Worker rollout.

The owner already owns the App permission change. The live mint check is a technical rollout gate.

## Findings

- PR 2797's published run shows that nine stale keys block the config job. Its PR body also records
  that Actions prints the environment block. This plan covers the new Worker's records and replies.
  [PR 2797](https://github.com/kamp-us/tea-fabrika/pull/2797) ·
  [Config job run](https://github.com/kamp-us/tea-fabrika/actions/runs/46399686173)
- The pinned types and public docs cannot establish whether GitHub accepts the explicit Variables
  request for this installation. The live token check is still needed.
