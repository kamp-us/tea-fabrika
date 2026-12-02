# Plan: verify a GitHub webhook delivery

Ticket: [#1960](https://github.com/kamp-us/tea-fabrika/issues/1960), with no comments at the plan read.
Target: `kalfa/github` only, on `local/1960-webhook-signature` at `8fa82554b0c385d03f897fd08816268012a88d25`.
This is a local plan under the #2816 hold. No workflow, tracker write, PR, publication, or build runs in this pass.

Add `@kalfa/github/Webhook`: authenticate the exact body bytes with Effect's `Mac`, then decode the one event the
caller declared. Return a delivery id, event name, and decoded payload, or a safe `WebhookRefused`. The caller owns
receipt, secret lookup, the Mac layer, and everything that happens after verification.

**Doubt first (75%).** The ticket requires an id on success but does not name the refusal for a missing id. The plan
leans toward `BadPayload` for a signed, known delivery with missing or ambiguous id, using the ticket's four reasons
without inventing an id. See Open questions.

## Known way and current seams

- Elm's separation of outside input and decoding (the Elm architecture and boundary described in `README.md` and the
  plan skill's design reference) puts the received data at the edge and the decision in a small typed function. There
  is no Elm program or Erlang/OTP process to add: no mailbox, lifecycle, or server belongs to this check.
- [GitHub's validation guide and test vector](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries#testing-the-webhook-payload-validation)
  specify HMAC-SHA256 over the original payload, a `sha256=` header prefix, UTF-8 text, and a comparison that does not
  short-circuit on differing secret-derived bytes. The published vector's body is `Hello, World!`, not JSON. Prove it
  passes authentication through the public verifier, then fails the later JSON check; use a separate synthetic JSON
  delivery for end-to-end success. Do not add a public authentication-only entry or a non-JSON exception for the vector.
- The target `pnpm-lock.yaml` and the installed `kalfa/github/node_modules/effect` resolve Effect `4.1.3` with patch hash
  `0bca9e617b753d0b6f5e035eda46ff2b33228477424c311c425f5097f4212b0c`. Read its `AGENTS.md` and
  `src/crypto/Mac.ts`: `yield* Mac.Mac`; `Mac.key(Mac.hmacSha256, bytes)` returns an Effect and rejects an empty key;
  `mac.verify(key, tag, data)` takes byte arrays and returns `Effect<boolean, CryptoError>`. The provided WebCrypto
  layer delegates to `subtle.verify`; a keyed comparison belongs to the service, not to this module. The layer for
  tests is `Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))`. Do not provide it inside `verify`.
  The pinned `src/crypto/internal/webCrypto.ts` can turn unexpected platform rejection into a defect, so sanitizing
  only the typed failure is insufficient. Re-read this unstable Mac API if the pin moves.
- The pinned `Schema.ts` supplies `Uint8ArrayFromHex`, `fromJsonString`, `decodeUnknownEffect`, and `TaggedError`.
  Pinned `http/Headers.ts` has `Headers.fromInput`: it lowercases names and joins repeated iterable entries, but its
  record path can overwrite case variants. Use the iterable path for both, rather than writing an HTTP parser or
  adding a webhook dependency. Keep `Redacted.value` at key construction; `Redacted` is for the input, not an excuse
  to pass the body, key, or parse failures to an error printer.
- `git grep` finds no webhook implementation under `kalfa/github` at either the target base or local `main`
  (`09c03f6cc26fbf2c79d44923ed780565cd1fbcb6`). `kalfa/github/package.json` has separate source and built exports;
  `rslib.config.ts` and `tsconfig.build.json` already pick up new source files and exclude tests. The manifest's
  exact export checks are in `src/Package.test.ts`. There is no need for a root re-export, a shared route type, or a
  new dependency. `fb8e67e388de8858fad5d03811d980bec4b883db` (#1947) changes `README.md`, `GitHub.ts`, and
  `GitHubLive.ts`, not `package.json`. Leave those files and all `GitHub*.ts` paths alone. At implementation handoff,
  recheck the two additive export entries and `Package.test.ts` against both pins, without taking #1947's work.
- Decisions [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
  [0050](../decisions/0050-a-vendor-client-is-its-own-package.md),
  [0058](../decisions/0058-a-vendor-client-names-no-operation.md), and
  [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) put GitHub's
  words here, selection at the caller, and tracing in Effect. The GitHub error exception in
  [the cause pattern](../patterns/effect-errors-keep-their-cause.md) is the precedent for not retaining raw failures
  that can print input. `src/GitHub.test.ts` C9 shows how to inspect completed spans and rendered failures. This
  entry cannot import `Hidden` or any other kalfa package. The `next/` crypto pattern is evidence for using the
  supplied Effect service, not permission to edit `next/`.

## Shape

Sketch, not type-checked in this plan step. The success union uses the event name as `_tag` so narrowing one field
also narrows the payload. `event` is the name field on a refusal, where `_tag` already names the error class.

```ts
import { Effect, Redacted, Schema } from "effect";
import { Mac } from "effect/crypto";
import { Headers } from "effect/http";

type Payload = Schema.Codec<unknown, unknown, never, unknown>;
type Event<Name extends string, S extends Payload> = {
  readonly name: Name;
  readonly payload: S;
};
type Delivery = {
  readonly headers: Headers.Input;
  readonly body: Uint8Array;
};
type Verified<E> = E extends Event<infer Name, infer S>
  ? { readonly id: string; readonly _tag: Name; readonly payload: S["Type"] }
  : never;

const Reason = Schema.Union([
  Schema.TaggedStruct("NoSignature", {}),
  Schema.TaggedStruct("BadSignature", {}),
  Schema.TaggedStruct("UnknownEvent", {}),
  Schema.TaggedStruct("BadPayload", {}),
]);

export class WebhookRefused extends Schema.TaggedError<WebhookRefused>()("WebhookRefused", {
  reason: Reason,
  id: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return this.reason._tag;
  }
}

declare function event<const Name extends string, S extends Payload>(name: Name, payload: S): Event<Name, S>;
declare function verify<const Events extends ReadonlyArray<Event<string, Payload>>>(
  secret: Redacted.Redacted<string>,
  delivery: Delivery,
  events: Events,
): Effect.Effect<Verified<Events[number]>, WebhookRefused, Mac.Mac>;
```

The payload schema decodes JSON data, not JSON text; its decoded type may differ from the input type. It needs no
services to decode, so `Mac.Mac` is the verifier's only service. Keep `verify` and `event` as module exports, not a
service or singleton. A successful return authenticates the body only. The event name is matched against the caller's
allowlist, and the id is copied from the headers. Neither header is signed by GitHub's body HMAC. Do not claim
freshness, replay defense, or header authentication.

## Order and one delivery

1. Read `X-Hub-Signature-256`, `X-GitHub-Event`, and `X-GitHub-Delivery` case-insensitively. Feed iterable pairs to
   `Headers.fromInput`, expanding record arrays into pairs, treating an empty array as a present empty value, and
   omitting `undefined`. Repeated names must not turn into one usable value. For id and event, keep a single nonblank value with no comma or line break, otherwise omit
   that metadata. Never fill a missing id from the JSON. Metadata values are untrusted and not added to spans or logs.
2. If the signature is absent, fail `NoSignature`. If present, require one exact `sha256=` value with 64 ASCII hex
   digits, case-insensitive digits, no whitespace or suffix. Guard the exact length as well as the pattern, since
   JavaScript's `$` can match before a final line break. No fallback to `X-Hub-Signature` and no normalization of the
   tag other than decoding hex via `Schema.Uint8ArrayFromHex`. Empty, duplicate, combined, and malformed signatures
   fail `BadSignature`. Read id and event before refusing so that known metadata survives.
3. Copy the body once inside the effect, including when the caller supplies a Node `Buffer` (use `new Uint8Array(body)`,
   not `Buffer.slice`). Build the Mac key from the UTF-8 encoding of the redacted secret and verify the decoded tag
   against that snapshot. Use the same bytes for both authentication and later decoding even if a caller mutates its
   buffer while Mac is waiting. `false`, a key/verify error, or a thrown defect at that crypto boundary become safe
   `BadSignature`. Do not compute a tag to compare in application code. Do not catch interrupts as refusals.
4. After Mac accepts, select exactly one declaration by exact event name. Missing, ambiguous, or unlisted event
   (including an empty allowlist or repeated declarations for that name) fails `UnknownEvent`, even if the JSON is
   also wrong. For one matching event, require the delivery id; a missing or ambiguous id fails `BadPayload` before
   decoding. Use a fatal UTF-8 `TextDecoder` on the snapshot, then `Schema.fromJsonString(declaration.payload)` with
   `Schema.decodeUnknownEffect`. Invalid UTF-8, invalid JSON, and invalid schema values become `BadPayload`.
5. Return the id, event name, and decoded payload. For example, the receiving app supplies one synthetic `ping`
   declaration with `Schema.Struct({ zen: Schema.String })` and exact signed UTF-8 bytes for `{ "zen": "olé" }`.
   Mac accepts those bytes including the spaces. `ping` selects the schema, the id comes from `X-GitHub-Delivery`,
   and the decoded value is `{ _tag: "ping", id: "demo-1", payload: { zen: "olé" } }`. Changing only the space
   while keeping the original signature fails at step 3, before the schema can read the body.

Run the whole check under one outcome-only `github.webhook.verify` span, including early refusals. A plain
`withSpan` around the verifier is not safe: pinned Effect `src/internal/effect.ts` `useSpan` calls `endSpan` with the
full exit, and `NativeSpan` stores it. The span would retain even a successful decoded payload. Use an untraced
wrapper and the private `callSpan` at the #1947 pin as a reference, not an import or a branch dependency:

1. Make a per-run `Deferred` to keep the caller's real `Exit`. Use `Effect.uninterruptibleMask` for the handoff only,
   with `restore(work)` so the actual verification stays interruptible.
2. Inside `withSpan`, capture the real exit with `Effect.exit`, complete the deferred with it, and let the span end
   with only `void` on success or `Effect.failCause(Cause.empty)` on failure. Consume that masked span exit outside
   the span and return the real result or failure by awaiting the deferred. Do not add another traced wrapper around
   the result. Interruption still interrupts the caller; it does not become a refusal.

No log calls, input attributes, or span events. At the crypto and decoder boundaries, map typed failures and defects
to the fixed reason before returning to the caller. Do not attach a nested cause, raw error, quoted input, parser
message, or derived key/tag. The error message and rendered failure are fixed text, not derived from metadata. Do
not claim to sandbox caller-supplied code: the law covers what the verifier exposes, not logging a caller writes
inside its own Schema transform or Mac layer.

## Calls and open questions

- **Bytes, `Mac.verify`, caller-owned Layer (99%).** GitHub authenticates raw bytes and recommends safe comparison;
  the pinned Effect API fits without a Node import, timing test, custom crypto, or fallback. The module can run in a
  browser with a supplied Mac layer, but no app should ship a server webhook secret to a browser.
- **Caller declarations and safe tagged refusals (95%).** Decision 0058 leaves selection to the caller, and the ticket
  names the four refusal cases. No event registry, schema lookup over the network, or GraphQL. GitHub's algorithm
  and header names are protocol, not settings; event schemas and secret are arguments, not package settings.
- **One unambiguous value and no replay claim (95%).** Header name casing is transport; body bytes and event name
  casing are data. Reject ambiguity rather than letting order select a signature or schema. The receiving app supplies
  bounded body bytes and is responsible for transport, replay policy, and any later effects; this ticket adds none.
- **Open for review: missing delivery id (75%).** The lean is `BadPayload` on an otherwise authenticated, listed
  delivery when its envelope cannot supply the required id. If a missing id must be distinguishable from bad body
  bytes, the owner can specify a fifth reason. No other owner question. Scope and publication still follow the hold.

## Generators

Use `it.effect.prop` in the source-named law file, as `GitHub.test.ts` uses it. Sign only synthetic fixture bytes with
Effect Mac. Use a provided Mac stand-in (no global mocks) for counts, ordering, and forced outcomes. Use a real Mac
layer for comparison/interoperability, not a stub that returns the answer the law expects.

- (a) Valid two-event JSON deliveries with different decoded payloads; mixed-case headers, exact UTF-8 with non-ASCII
  and whitespace, record and iterable headers, lowercase and uppercase hex digits, and a transformed Schema. Each
  generated delivery has one valid id.
- (b) Absent SHA-256 header (also legacy header only), and present malformed SHA-256 header: empty string/array, wrong prefix,
  wrong digit count, non-hex, surrounding whitespace, trailing newline, merged comma values, repeated iterable pairs
  and case-alias record keys. Include one valid signature among duplicates so choosing either first or last is caught.
- (c) Well-formed 32-byte tag differing at the start, middle, or end; valid tag made with a different synthetic key;
  and unchanged signature with a changed raw body that parses to the same JSON value. Hold listed event and id fixed.
- (d) Signature that passes syntax and Mac, with absent, blank, repeated, case-mismatched, or unlisted event, repeated
  declarations for a named event, and an empty allowlist. Use decodable bytes so a misplaced decoder cannot hide a
  matching bug; separately pair an unknown event with malformed JSON to prove the order.
- (e) Valid signature and exactly one listed event, with absent, blank, or repeated id. Use otherwise decodable JSON.
- (f) Valid signature, one matching event, and valid id with malformed UTF-8 (including inside a JSON string where
  replacement would yield acceptable JSON), malformed JSON, and well-formed JSON that fails the declared schema.
- (g) Well-formed signed shape with a Mac stand-in returning `false`, a typed failure holding a synthetic marker, or
  a defect holding a marker; separately exercise a real empty-key failure. Include both and neither known metadata
  fields and one known field at a time. For redaction, vary distinct markers in the secret, body, supplied tag, an
  unrelated header, and lower failures; use a marker in a failing payload-schema issue or defect too.
- (h) Valid event/id and a paused Mac stand-in: supply mutable bytes, change the input after Mac receives the snapshot,
  then resume. The stand-in inspects that the exact original bytes remain; the payload is decoded from those bytes.

## Laws and plants

| Law | Check and inputs | Plant in the implementation that turns it red |
| --- | --- | --- |
| W1. The public verifier accepts GitHub's fixed SHA-256 vector at the signature gate, then returns `BadPayload` for the literal non-JSON body. A changed tag returns `BadSignature`. | Test, the exact fixed public vector, not generated. Use documented secret/body/tag verbatim as a synthetic test fixture, with synthetic known event/id and the real Mac layer. | Swap `tag` and `data` in `Mac.verify`, change the algorithm, or JSON-decode before checking the signature: the known vector no longer reaches `BadPayload` paired with the modified vector's `BadSignature`. |
| W2. Matching raw bytes give the expected id, event name and decoded payload; mutated bytes, wrong key and wrong same-length tag fail. | Test, (a), (c), (h). Real Mac for (a), (c); paused stand-in for (h). | Hash JSON reserialization instead of raw bytes, accept `false`, or run decoding against the mutable caller buffer: changed whitespace is accepted, a wrong tag passes, or (h) yields the changed payload. |
| W3. Missing and malformed signatures use their distinct refusals; known metadata survives; none of these call `Mac.verify` or decode. | Test, (b) and metadata combinations from (g); counters on the stand-in and Schema. | Fall back to SHA-1, select one duplicate, accept a trailing line break, treat blank as absent, or read metadata after refusing. Each changes the reason, metadata, or call count. |
| W4. Syntactically valid signatures must pass Mac before event lookup or payload decoding can determine the result; false or failed crypto never allows a result. | Test, (c), (g), with unknown event and a decoder that would record if invoked. Also test deliberate interruption as interruption, not a refusal. | Check the allowlist first, omit the false branch, propagate platform detail, or catch all causes including interruption. The result or absence of a decoder call no longer holds. |
| W5. After valid authentication, missing/unlisted/non-unique event fails `UnknownEvent`; one listed event with no usable id fails `BadPayload`. | Test, (d), (e), with another declaration whose Schema would accept the input, and a decoder counter. | Use a fallback schema, fold case on event values, silently choose a duplicate declaration, fabricate an id, or parse malformed JSON before selection. The result, stage, reason, or metadata fails. |
| W6. Authenticated bytes for a known event/id must be valid UTF-8, JSON, and valid input to the selected schema. | Test, (f). Observe the decode boundary, with zero schema-transform calls on invalid UTF-8 and invalid JSON. | Use nonfatal UTF-8, return parsed JSON instead of the schema result, or decode using a different event's permissive schema. A fully signed invalid case succeeds. |
| W7. One outcome-only named span completes on success and each refusal; errors, rendered failures, span attributes/events/exception fields and exit, and captured logs carry no secret, raw body, decoded payload, tag, unrelated header, or low-level failure contents. | Test, (a), (b), (d), (e), (f), (g). Capture with an Effect tracer/logger in memory. Assert `status.exit` contains only `void` or an empty failure cause; check the caller receives the real result or refusal. Also check refusal schema serialization and `Cause.prettyErrors`. | Replace the wrapper with plain `withSpan` so the success payload or refusal ends up in `status.exit`; rename the span; add a body attribute; log the secret; keep the parser issue as `cause`; or let the Mac defect escape. The span, reason, or marker check fails. |
| W8. Workspace import, literal event narrowing, decoded payload type, refusal tags, bytes-only input, and the explicit Mac requirement hold. | Type, fixed two-event fixture with a transformed schema, another schema requiring a decode service, and a no-service assignment. No generator proves a static type relation. | Widen `_tag` to `string`, type payload as encoded input or `unknown`, take text instead of bytes, erase the environment, or accept the decode-service schema: one type expectation or negative test fails. |
| W9. Workspace and built export entries point to `Webhook`; no other export or dependency changes. | Test, extend `Package.test.ts` P1 monotonically: add `./Webhook` to both exact key lists and assert all three new targets. Keep every existing expectation. Keep P2's raw scan unchanged; it covers the new package files, including tests and lint config, so none should spell project names that P2 bars. Inspect the local build output. | Omit `./Webhook` from either map, point its workspace, declaration or JS entry to the root module, or drop an older export: P1 or the artifact check fails. |
| W10. The verifier module imports only Effect modules and has no local re-export/import bridge to other packages or raw crypto. | Lint, file-scoped Oxlint `no-restricted-imports` allowlist for the three module specifiers in the sketch. Fixed import plants, no data generator. | Import a named kalfa package, a relative path to `Settings.ts`, Node crypto, or `effect/graphql`, or re-export from such a path: the local lint command names the import. Review for ambient crypto use; the Mac stand-in law also catches bypass. |

W10 is a package-owned lint config, not a new root entry, per [0098](../decisions/0098-each-package-owns-its-own-parts.md).
Measure the rule narrowly on the one module and the import plants before treating it as blocking this slice. The root
`lint:oxlint` uses `--disable-nested-config`; the future build and review must run the scoped command explicitly. Do
not change root lint or wire up CI in this ticket. All behavior laws run in-process, with synthetic bytes; no host-only
law is needed. No real delivery, endpoint, server, credential, or HTTP request is needed to run them.

## Files

These are future implementation paths, not changes in this plan step.

| File | Product lines expected | Purpose |
| --- | ---: | --- |
| `kalfa/github/src/Webhook.ts` | 100–145 | Module, event declaration, tagged refusal, verify and short boundary docs. |
| `kalfa/github/package.json` | 5 | Add workspace `./Webhook` to `./src/Webhook.ts`, and the built `./Webhook` to `./dist/Webhook.d.ts` and `./dist/Webhook.js`. Nothing else. |
| `kalfa/github/src/Webhook.test.ts` | 0 | W1–W7, with fixture and stand-in helpers kept in the file until they need their own home. |
| `kalfa/github/src/Webhook.types.test.ts` | 0 | W8, using `@kalfa/github/Webhook` rather than a relative source path. |
| `kalfa/github/src/Package.test.ts` | 0 | Extend P1 for W9 without touching its other laws. |
| `kalfa/github/.oxlintrc.webhook.json` | 0 | W10, explicitly invoked for `src/Webhook.ts`; no new runner or manifest script. |

## Size

1. One slice, six files, about 105–150 product lines plus laws and lint settings, about four agent hours including
   plant checks and build inspection. Land the verifier, laws, and entry together. Future local checks from the root:
   `pnpm exec oxlint -c kalfa/github/.oxlintrc.webhook.json --disable-nested-config --deny-warnings kalfa/github/src/Webhook.ts`,
   `pnpm --filter @kalfa/github test`, `pnpm --filter @kalfa/github typecheck`, and `pnpm --filter @kalfa/github build`.
   Check the built JS and declarations exist at the two manifest paths and that the JS module imports only Effect.
   Building artifacts locally to check exports is not publication. These commands are not run in the plan pass.

## Words

The [glossary map](../glossary/GLOSSARY-MAP.md) says GitHub is not a bounded context. No
`kalfa/github/GLOSSARY.md` is added and no other context takes on new words. Use GitHub's terms in the module docs:

- **Webhook delivery:** one body and its accompanying headers handed to the verifier. _Avoid_: request, event (for the
  entire delivery).
- **Delivery id:** the value of `X-GitHub-Delivery`, not a deduplication guarantee. _Avoid_: event id, authenticated id.
- **Event name:** the `X-GitHub-Event` value selecting the caller's declaration. _Avoid_: topic, route.
- **Webhook secret:** the shared HMAC key input. _Avoid_: access token, App private key.
- **Signature:** the GitHub SHA-256 HMAC tag carried in `X-Hub-Signature-256`. _Avoid_: body hash, checksum.

## Findings

- The current `boundary-rules.json` and `layer-rules.json` allow `kalfa-config` for `kalfa-github` as a whole, so they
  cannot prove the tighter `/Webhook` promise. The scoped lint check covers this locally; the suite's lint-discovery
  change is outside the ticket. No root configuration fix is proposed here.
- This plan can establish the API, order, and prospective laws from the pinned source. It cannot show that the type
  sketch compiles or that the planned plants go red; those are build and review evidence, not findings from a run.
