Approved by the lead agent, builds ticket 2110, Identity: a project's keys, signed and applied in one pure value; the owner said yes to @noble/curves; body 8c7e7575e941
Plancheck-Version: 3

# Plan: @kalfa/identity, a project's keys, signed and applied in one pure value (ticket 2110)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2110, the first build ticket of `@kalfa/identity` and the start of its
chain. It says "Blocked by: None", and it has no GitHub "blocked by" links. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1766 (closed), with the owner's answers on its gaps
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950, from
https://github.com/kamp-us/tea-fabrika/issues/1901) and decisions 0085, 0086 and 0091. Words:
`kalfa/identity/GLOSSARY.md`. The folder `kalfa/identity/` holds only that glossary today, so no slice has landed and
this plan is the whole ticket, as one pull request that says `Closes #2110`.

Today's access code (`next/packages/libfabrika/src/access/Access.ts` and `AccessFold.ts`) was read as a map only. It
checks signatures with WebCrypto, which is async, keeps one person per ledger, and has no cascade on a revoke. Nothing
is imported or copied from it.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
import { ChangeRefused, KeyId, Project, Signed } from "@kalfa/identity";

// A Signer is a key id and a sign function. Secrets (or a test) makes it; Identity never sees a private key.
const device: Signed.Signer<never, never> = { key: deviceId, sign: (bytes) => Effect.succeed(signWithDevice(bytes)) };

const created = yield* Signed.make(
  { _tag: "created", project: "p1", human: "h1", device: deviceId, sheet: sheetId },
  device,
); // Effect<Signed, never, never>: the signer's own error and requirements, and one span, identity.sign

const project = Project.created(created);         // Result<Project, ChangeRefused>, no Effect
const laptop = yield* Signed.make({ _tag: "granted", project: "p1", key: laptopId, kind: "human" }, device);
const next = Result.flatMap(project, (p) => p.apply(laptop)); // Result<Project, ChangeRefused>

// Signed holds the exact text that was signed:
// {"_tag":"granted","project":"p1","key":"ed25519:<43 characters>","kind":"human"}\n
```

## Doubts, at the top

The owner is away, so each is a call this plan takes and builds on. Each is under 80%, so it is listed here.

- **A key of kind `human` cannot revoke itself (70%).** Today's code refuses it (`Access.ts`, the `revoke` rule). It
  keeps one fact true: a human always holds at least one key of kind `human` until a recovery, so the human can always
  act. The cost: a human with one device cannot take that device out alone; the sheet (ticket 2114) can. What would
  settle it: the owner's word, or 2114's plan showing a flow that needs a self-revoke. Changing it later is one rule and
  one law.
- **`Project` has a private constructor and is not a `Schema.Class` (75%).** The protocol's sketch says
  `Schema.Class`, and it was marked "not type-checked". A schema class has a public constructor, so any caller could
  build a project with a key no change let in. Here the only ways to a project are `Project.created` and `apply`, so
  every project came from signed changes. 2111 and 2118 rebuild the project from the log, so neither needs to decode
  one. What would settle it: a later ticket that must send a project over a wire. It would add a schema for a read
  view, not for the project itself.
- **The timing law's line is 1,000 ms for a cold apply of 100 signed entries on the CI runner (70%).** noble's own
  table gives 665 µs for one Ed25519 verify on an Apple M4, plus about 10 ms of one-time setup, so 100 entries should
  take about 80 ms there and a few times that on CI. The line is set far above that, so the law catches a wrong
  library or a verify per key per change, and does not flake. The law writes the number it measured into the test
  report, and the pull request gives it. If the number is above 250 ms, the lead says so on the ticket before 2111
  starts, as the ticket asks. No run was made while planning: the planning sandbox refused the probe script.

## How others do it

- **Keybase's sigchain** (from memory, not fetched): each device holds its own key, a "sibkey", and every sibkey is an
  equal root that can add another device. Revoking a device revokes the keys it made for itself (its "subkeys") and
  never the other sibkeys. Each link signs exact bytes, and the reader checks every link from the first. That is this
  plan's shape: equal roots of kind `human`, a cascade to the client keys a key let in, and `Project.created` as the
  first link.
- **SSHSIG and JWS** (from memory, not fetched): both sign exact bytes and keep them, so the checker never has to
  rebuild the bytes from a parsed value. SSHSIG also adds a namespace so one key's signature for one use cannot be
  replayed for another. Here `Signed` keeps the exact text, and the change's `_tag` and `project` play the namespace's
  part (see `## Findings`, item 1, for sign-in).
- **JSON Canonicalization, RFC 8785** (from memory, not fetched): it sorts keys. Decision 0085 fixed a different rule,
  schema order plus a line feed, so this plan keeps the schema's order and checks it on read: a body counts only when
  reading it and writing it back gives the same text.
- **Erlang/OTP** (from memory): `public_key:verify/4` is a plain synchronous call, and the `ssh` app checks a key
  through a callback. The check here is also a plain call, and the sign is a function the caller hands in.
- **Elm** (from memory): `update` is a total function that returns the next model, and a refusal is a `Result`. That is
  `apply` (the pattern `.kalfa/patterns/effect-pure-domain-returns-result.md`).
- **noble-curves 2.4.0** (read from its packed README and `abstract/edwards.js` in my scratch folder): `ed25519.verify`
  is synchronous. `{ zip215: false }` turns on strict RFC 8032 checks, which also refuse a small-order public key. It
  throws on a signature or key of the wrong length and answers `false` for a bad point. It has audits by Cure53 (2024)
  and Trail of Bits (2023) and depends only on `@noble/hashes` 2.4.0.

## Searched first

- Ticket 2110, its parent 1766 with every comment, and the neighbors that bound its edges: 2111 (Membership and
  `IdentityUnavailable`), 2113 (invites, which add a second human), 2115 (rotate), 2118 (the ledger stream and its
  timing), 2120 (the admission), 2122 (passkeys) and 2123.
- Decisions 0022, 0023, 0024, 0026, 0049, 0063, 0070, 0073, 0075, 0085, 0086 and 0091, whole. `rg -il` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research` and `experiments` for
  "noble|pure-js", "schema-ordered|exact bytes|line feed", "canonical" and "ed25519|signature check". Every hit was
  read. None names a library, and the pattern `effect-crypto-through-services.md` asks for Effect's crypto services in
  `next/`, which are async; the ticket asks for a synchronous pure-JS check, so the verify here does not follow that
  pattern, and says why in a comment.
- The packages that set the shape: `kalfa/permissions/` (a pure package with no kalfa import, its manifest, its lint
  override and its `Package.test.ts`), `kalfa/ledger/` (its one outside dependency, `fast-sha256`, imported by one
  file, with a lint row for it) and `kalfa/AGENTS.md`'s rank line.
- The neighbor pull request https://github.com/kamp-us/tea-fabrika/pull/2406 and its plan
  (`.kalfa/quests/kalfa-secrets-2110-PLAN.md` on its branch): Secrets signs with an Ed25519 key through WebCrypto and
  answers `{ signature, version, algorithm }`.
- Installed versions in `pnpm-lock.yaml`: `effect` 4.1.3 with the repo's patch (arbitraries and `TestConsole`, nothing
  here leans on it), `vitest` 5.1.2. No Ed25519 library is installed. In Effect 4.1.3 I read the declarations of
  `Schema.TaggedStruct`, `Schema.fromJsonString`, `Schema.decodeResult`, `Schema.encodeResult`,
  `Schema.Uint8ArrayFromBase64Url`, `onExcessProperty` and `Effect.fn`.
- npm: `@noble/curves` 2.4.0 and `@noble/hashes` 2.4.0 (both published 2026-08-27), `@noble/ed25519` 3.2.0 and
  `tweetnacl` 1.0.3.

## The shape

### The package

```text
kalfa/identity/
  package.json          private; dependency @noble/curves 2.4.0, exact; peer effect
  tsconfig.json         as Permissions'
  README.md
  GLOSSARY.md           exists; gains Change and Signer, and Created's line names the sheet
  src/
    index.ts            the root entry point
    Ids.ts              ProjectId, HumanId, KeyId
    Key.ts              Kind, Key, its origin and its state
    Change.ts           Created, Granted, Revoked, Change; text and read, the exact bytes
    Signed.ts           Signed, Signer, make (the one Effect, and the one span)
    Project.ts          Project: created, apply, and its reads
    Errors.ts           ChangeRefused and its reasons
    internal/verify.ts  the one file that imports @noble/curves
```

The core imports no kalfa package in this ticket. Decision 0091 lets it import the Ledger's error classes, and 2111 is
the first ticket that needs them (`IdentityUnavailable`), so 2111 adds that import and raises the rank.

### Ids

```ts
// a sketch
// 1 to 64 letters, digits, "-" and "_": the caller makes them. They fit in a Ledger stream name and entry id later.
export const ProjectId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).pipe(Schema.brand("@kalfa/identity/ProjectId"));
export const HumanId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).pipe(Schema.brand("@kalfa/identity/HumanId"));

// A key is known by its public key: "ed25519:" and the 32 bytes in base64url, 43 characters, no padding.
// The check decodes the 43 characters and writes them back: only the one text a key has passes (class (u)).
export const KeyId: Schema.brand<Schema.String, "@kalfa/identity/KeyId">;
export const fromPublicKey: (bytes: Uint8Array) => KeyId;        // 32 bytes, else a defect
export const publicKey: (id: KeyId) => Uint8Array;               // the 32 bytes back
```

A key's id is its public key, so an id and a public key can never disagree, and no table maps one to the other. The
spelling is the one today's transport test data already uses (`"ed25519:AAAA"` in
Transport's test support, `Transport.test-support.ts` in the `kalfa/transport` package). A passkey (2122) is another algorithm and gets its own prefix there.

### Keys

```ts
// a sketch
export const Kind = Schema.Literals(["human", "window", "agent", "hands", "command", "passkey", "recovery"]);

export type Origin =
  | { readonly _tag: "created" }                          // came with the project's created change
  | { readonly _tag: "granted"; readonly grantedBy: KeyId };

export type State =
  | { readonly _tag: "in" }
  | { readonly _tag: "out"; readonly revokedBy: KeyId; readonly revokedKey: KeyId };
// revokedBy signed the revoke; revokedKey is the key it named: the key itself, or the key that let this one in.

export interface Key {
  readonly id: KeyId;
  readonly kind: Kind;
  readonly human: HumanId;
  readonly origin: Origin;
  readonly state: State;
}

export interface Human { readonly id: HumanId; readonly origin: { readonly _tag: "created" } } // 2113 adds invited
```

A key that is out stays in the project forever, so it can never come back in, by a new grant or by an old grant sent
again.

### Changes and their exact bytes

```ts
// a sketch. Field order is the order of the bytes.
export const Created = Schema.TaggedStruct("created", {
  project: ProjectId, human: HumanId, device: KeyId, sheet: KeyId,
});
export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId, key: KeyId,
  kind: Schema.Literals(["human", "window", "agent", "hands", "command"]), // 2122 adds passkey
});
export const Revoked = Schema.TaggedStruct("revoked", { project: ProjectId, key: KeyId });
export const Change = Schema.Union([Created, Granted, Revoked]);
export type Change = typeof Change.Type;

export const text: (change: Change) => string;                          // schema-ordered JSON plus "\n"
export const read: (body: string) => Result.Result<Change, "NotAChange">; // and text(read(body)) === body
```

- `text` encodes with `Schema.fromJsonString(Change)` and adds one line feed. Effect writes a struct's keys in its
  fields' order, and law C1 pins two exact texts, so a change to that order turns red.
- `read` decodes with `onExcessProperty: "error"`, then writes the value back with `text` and refuses the body unless
  the two texts are equal. So a change has one text only: no spaces, no other key order, no extra key, exactly one
  line feed. The Ledger's "same id, same body" rule (2111, 2118) can then compare texts.
- A granted key belongs to the human of the key that granted it, so `granted` names no human. A grant to another human
  comes with an invite (2113), which adds its own field and rule.
- No version field: before v0.0.0 a changed shape wipes the data, and a new kind of change is a new tag.

### Signed and the Signer

```ts
// a sketch
export class Signed extends Schema.Class<Signed, { readonly brand: unique symbol }>("@kalfa/identity/Signed")({
  key: KeyId,                                    // the key that signed
  body: Schema.String,                           // the exact text that was signed
  signature: Schema.Uint8ArrayFromBase64Url.check(/* exactly 64 bytes */),
}) {}

export interface Signer<E, R> {
  readonly key: KeyId;
  readonly sign: (bytes: Uint8Array) => Effect.Effect<Uint8Array, E, R>;
}

export const make: <E, R>(change: Change, signer: Signer<E, R>) => Effect.Effect<Signed, E, R>;
```

`make` is `Effect.fn("identity.sign")`. It writes `text(change)`, encodes it as UTF-8, calls `signer.sign` once with
those bytes, and builds `Signed`. A signature that is not 64 bytes reached it past the types, and the schema's check
makes it a defect, never a typed error, so the error stays the signer's own. The span carries
`kalfa.identity.change` (the tag), `kalfa.identity.project` and `kalfa.identity.key`, all public. Decision 0063 says
OpenTelemetry's standard names come first; none fits these.

A caller with a Secrets key (PR 2406) makes a Signer as
`{ key, sign: (bytes) => ClientKey.sign(bytes).pipe(Effect.map((s) => s.signature)) }`, so the core never imports
Secrets.

### The project and its rule

```ts
// a sketch
export class Project {
  private constructor(/* id, humans, keys in the order they came */);
  static created(signed: Signed): Result.Result<Project, ChangeRefused>;
  apply(signed: Signed): Result.Result<Project, ChangeRefused>;   // never changes `this`
  readonly id: ProjectId;
  readonly humans: ReadonlyArray<Human>;
  readonly keys: ReadonlyArray<Key>;                              // in the order they came
  key(id: KeyId): Option.Option<Key>;
}

export class ChangeRefused extends Schema.TaggedError<ChangeRefused, { readonly brand: unique symbol }>()(
  "ChangeRefused",
  { reason: Reason },   // only the reason: no body, no signature, no key text
) {}
export const Reason = Schema.Literals([
  "NotAChange", "NotCreated", "AlreadyCreated", "OtherProject", "UnknownKey", "KeyOut", "BadSignature",
  "NotHuman", "KeyKnown", "NotIn", "SelfRevoke", "SheetNotRevoked",
]);
```

`Project.created(signed)` checks in this order:

1. `read(signed.body)`, else `NotAChange`. Here the body is read before the signature is checked, since the key is
   inside it.
2. The change is a `created`, else `NotCreated`.
3. `signed.key` is the change's `device`, else `BadSignature`.
4. The signature checks against `device` over the body's bytes, else `BadSignature`.
5. `device` and `sheet` differ, else `KeyKnown`.

The new project has the human, the device key (kind `human`) and the sheet key (kind `recovery`), both with origin
`created` and state `in`.

`project.apply(signed)` checks in this order. The signature is checked before the body is read.

1. `signed.key` is a key of the project, else `UnknownKey`.
2. It is in, else `KeyOut`.
3. The signature checks against it over the body's bytes, else `BadSignature`.
4. `read(signed.body)`, else `NotAChange`.
5. The change names this project, else `OtherProject`.
6. It is not a `created`, else `AlreadyCreated`.
7. The signing key is of kind `human`, else `NotHuman`.
8. A `granted`: the key is not in the project, in or out, else `KeyKnown`. It comes in with the signer's human,
   origin `granted` by the signer, state `in`.
9. A `revoked`: the key is in the project and in, else `NotIn`; it is not the signer, else `SelfRevoke`; it is not of
   kind `recovery`, else `SheetNotRevoked`. It goes out, and so does every key that is in, of kind `window`, `agent`,
   `hands` or `command`, whose origin is `granted` by it. A key of kind `human` never goes out with another key: every
   device is an equal root (decision 0022). Only keys of kind `human` grant, so the cascade is one level deep.

The verify in step 3 and in `created`'s step 4 is `internal/verify.ts`:
`ed25519.verify(signature, bytes, publicKey(key), { zip215: false })`, with a throw read as `false`. The schemas
already hold both lengths, so a throw means a value got past them.

A revoke checks no human: only `created` makes a human in this ticket, so every key belongs to the one human. 2113
adds a second human, and with it the same-human check on a revoke (`## Findings`, item 2).

## Where each key and secret goes

The private keys never enter Identity. Identity holds a `Signer`'s key id and calls its `sign`; it never stores the
Signer. Law X1 holds that nothing else carries them.

| Value | Where it may go | Where it never goes |
|---|---|---|
| A private key (device, client, sheet) | the Signer's closure, owned by Secrets or the test | any value Identity makes or keeps, a span, an error |
| A public key (a `KeyId`) | changes, `Signed.key`, the project, the span's `kalfa.identity.key` | nowhere it is a secret: it is public |
| A signature | `Signed.signature` only | the project, a `Key`, `ChangeRefused`, a span |
| The signed text | `Signed.body` | a span, `ChangeRefused` |

## One value traced: a laptop is let in, the first device is revoked, and old grants come back

1. The owner's device holds key D (kind `human`) and has printed sheet S. It signs
   `{"_tag":"created","project":"p1","human":"h1","device":"ed25519:D…","sheet":"ed25519:S…"}` plus a line feed.
   `Project.created` reads the body, sees `created`, sees the envelope names D, checks the signature with D, sees D is
   not S. Project p1 has human h1, D in, S in, both from `created`.
2. D signs `granted { project: p1, key: L, kind: human }`, a laptop. `apply`: D is known, in, the signature checks,
   the body reads, it names p1, it is no `created`, D is of kind `human`, L is new. L is in, human h1, granted by D.
3. D grants W (kind `window`). L grants A (kind `agent`). W is granted by D, A by L.
4. L signs `revoked { key: D }`: D is in, D is not L, D is no sheet. D goes out (revoked by L, key named D). W goes out
   with it (revoked by L, key named D). L stays, though D let it in: it is of kind `human`, an equal root. A stays: L
   let it in. S stays.
5. Someone sends step 2's grant of L again: L is known, so `KeyKnown`. Step 3's grant of W again: W is out and known,
   so `KeyKnown`, and W never comes back. Anything D signs now: `KeyOut`.
6. The owner made project p2 with the same device key D. Step 3's grant of W, sent to p2, checks against D and reads,
   then names p1: `OtherProject`.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/identity/src/Identity.test-support.ts` (the tests step's), as the
Ledger and Permissions do theirs; the package needs no `fast-check`. Keys are made in the test from 32 drawn bytes with
noble's `ed25519.getPublicKey`, and the stand-in Signer signs with noble's synchronous `ed25519.sign` inside
`Effect.sync`. `histories` draws a `created` and then 1 to 40 grants and revokes, valid and not, and the test support's
own small model, a plain list of keys, gives the answer each step must get. Each law that names a class makes one
value of that class in every run, so every class is reached every run. Each class that targets a check passes every
check before it.

- Revoke and cascade: (a) a key of kind `human` let in by the key that is later revoked; (b) a key of a client kind let
  in by another key of kind `human`; (c) a revoked key that let in one key of each of `window`, `agent`, `hands` and
  `command`, beside a revoked key that let in nothing.
- Signer checks in `apply`: (d) a key of each of `window`, `agent`, `hands` and `command`, in the project, signing a
  `granted` and a `revoked` validly; (e) a key that is out, revoked by name and revoked along with its granter, signing
  validly; (f) a key the project never had, signing validly; (g) a body that is another valid change than the one the
  signature was made over, sent with a key that is in and of kind `human`; (h) a signature by another key that is in,
  sent with the envelope naming a key that is in.
- Body checks: (i) a validly signed body that is not in its exact form: a space added, keys in another order, an extra
  key, no line feed, two line feeds, `\r\n`; (j) a validly signed change naming another project, by a device key that
  is in both projects; (k) a validly signed `created` sent to `apply` by a key of kind `human` that is in; (w) a validly
  signed `granted` whose kind is `passkey` or `recovery`.
- Grant checks: (m) a grant of a key that is in; (n) a grant of a key that is out.
- Revoke checks: (o) a revoke of a key the project never had; (p) a revoke of a key that is out; (q) a key of kind
  `human` revoking itself; (r) a revoke of the sheet.
- `Project.created` checks: (s) a `created` signed by its sheet's key, and one signed by a stranger's key, each signing
  validly with the envelope naming itself; (t) a `created` whose device and sheet are the same key; (v) a validly
  signed `granted` or `revoked` given to `Project.created`.
- Ids: (u) a key id whose last of 43 characters carries bits a 32-byte key never sets, so it decodes to the same bytes
  as the real id.
- Leaks: `signFlows` draws a sign that succeeds, a sign whose Signer fails with its own error, and an `apply` of one
  value of each class above.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only crypto
is pure JavaScript in the process, and WebCrypto, which law S2 uses, is part of Node.

| Law | Kind | Generator | Plant | Where |
|---|---|---|---|---|
| I1, ids: `fromPublicKey` gives `ed25519:` and 43 base64url characters, and `publicKey` gives the same 32 bytes back; a key id with another prefix, 42 or 44 characters, a `=`, a character outside base64url, or (u) is refused; `ProjectId` and `HumanId` take 1 to 64 of letters, digits, `-` and `_`, and refuse 0, 65 and any other character. 300 runs | test | Effect Arbitrary: ids | drop the write-back compare from `KeyId`'s check: (u) red; let 44 characters through: red; let `.` into `HumanId`: red | kalfa/identity/src/Ids.test.ts |
| C1, the exact bytes: `text` of a fixed `created` and a fixed `granted` is exactly the pinned text, keys in field order, one line feed at the end | test | pinned: two changes and their exact texts, written by hand from decision 0085's rule | sort the keys by name: red; leave out the line feed: red; write with two spaces of indent: red | kalfa/identity/src/Change.test.ts |
| C2, one text per change: `read(text(c))` gives `c` back for every change, and `read` refuses (i) and (w) with `NotAChange`. 300 runs | test | Effect Arbitrary: changes | read with `onExcessProperty: "ignore"` and no write-back compare: (i) red; widen `granted`'s kind to all seven: (w) red | kalfa/identity/src/Change.test.ts |
| S1, what `make` signs: for every change, `Signed.body` is `text(change)`, `Signed.key` is the Signer's key, `Signed.signature` is what the Signer answered, and the Signer was called once, with exactly the UTF-8 bytes of the body. 200 runs | test | Effect Arbitrary: changes | sign the body without its line feed: red; call `sign` twice: red; put the change's own key in `Signed.key`: red | kalfa/identity/src/Signed.test.ts |
| S2, Secrets' kind of signature checks here: an Ed25519 key made in the test by WebCrypto, through Effect's `Signature` service as Secrets signs (PR 2406), is the Signer for a `created` and a `granted`; `Project.created` and `apply` accept both, and refuse each with one byte of the body changed. 20 runs | test | Effect Arbitrary: changes | verify a SHA-512 hash of the body (Ed25519ph) in place of the body: red; verify with `zip215: true` and pass a small-order key: the strict line red | kalfa/identity/src/Signed.test.ts |
| S3, the error is the Signer's: a Signer that fails with its own error makes `make` fail with that same value, and no `Signed` is made; the span ends with that error | test | Effect Arbitrary: signFlows | turn the Signer's error into a defect: red; catch it and answer a `Signed` with an empty signature: red | kalfa/identity/src/Signed.test.ts |
| S4, a signature of the wrong length gets past the types only as a defect: a Signer cast to answer 63 or 65 bytes makes `make` die, and no `Signed` is made | test | scenario: one Signer cast past its type for each length | build `Signed` with `makeUnsafe`, skipping the check: red | kalfa/identity/src/Signed.test.ts |
| Y1, `make`'s types: with no type args, a Signer written as a literal over `Effect.succeed` gives `Effect<Signed, never, never>`; explicit type args `<E, R>` give `E` and `R`; a Signer typed with a union error and two needs passes both on whole; a Signer typed `Signer<never, never>` gives never and never; a Signer shaped like Secrets' sign, needing `MaySignWith \| Secrets`, shows both needs; a Signer without `key`, or whose `sign` takes a string, does not compile | type | type | type `make`'s error as `unknown`: the union line red; drop `R` from its answer: the needs line red; make `key` optional: the no-key line compiles, red | kalfa/identity/src/Signed.types.test.ts |
| Y2, the project's types: `Project.created` and `apply` answer `Result.Result<Project, ChangeRefused>`, neither type holds an Effect or a Promise; `new Project(...)` does not compile; `ChangeRefused`'s `reason` is exactly the twelve reasons; `Key`'s `state` and `origin` are the unions above, so an `out` without `revokedBy` does not compile | type | type | make `apply` answer an Effect: red; make the constructor public: the `new` line compiles, red; add a `reason` of `string`: red | kalfa/identity/src/Project.types.test.ts |
| A1, created: an accepted `created` gives a project with one human, the device key of kind `human` and the sheet of kind `recovery`, both in and from `created`; (s) and a tampered `created` are `BadSignature`, (t) is `KeyKnown`, (v) is `NotCreated`, and (i) is `NotAChange`. 200 runs | test | Effect Arbitrary: histories | drop the envelope-names-device check: (s) red; drop the device-is-not-sheet check: (t) red; take any change as the first: (v) red; give the sheet kind `human`: red | kalfa/identity/src/Project.test.ts |
| A2, the signer's checks in `apply`, each with its reason: (f) `UnknownKey`, (e) `KeyOut`, (g) and (h) `BadSignature`, (i) `NotAChange`, (j) `OtherProject`, (k) `AlreadyCreated`, (d) `NotHuman`. 300 runs | test | Effect Arbitrary: histories | delete the in check: (e) red; check the signature over the body without its line feed: (g) red; verify against the first key of the project in place of the named one: (h) red; delete the project compare: (j) red; let a `created` through `apply`: (k) red; delete the kind check: (d) red; read the body before the key lookup and answer `NotAChange` first: (f) red | kalfa/identity/src/Project.test.ts |
| G1, grants: a key of kind `human` lets in a new key of each of the five kinds, with its own human, granted by it, in; (m) and (n) are `KeyKnown`. 300 runs | test | Effect Arbitrary: histories | check only keys that are in: (n) red; delete the known check: (m) red; record the granted key as granted by the first device: red | kalfa/identity/src/Project.test.ts |
| R1, the cascade and the equal roots: after a revoke of K, K is out (revoked by the signer, key named K); every key that was in, of kind `window`, `agent`, `hands` or `command`, and granted by K is out with the key named K; (a), (b) and the sheet are still in. 300 runs | test | Effect Arbitrary: histories | take out every key K let in, of any kind: (a) red; take out every key of K's human: (b) red; take out only keys of kind `window`: (c) red; record the key named as the signer: red | kalfa/identity/src/Revoke.test.ts |
| R2, revoke refusals: (o) and (p) are `NotIn`, (q) is `SelfRevoke`, (r) is `SheetNotRevoked`. 300 runs | test | Effect Arbitrary: histories | treat a key never seen as in: (o) red; delete the in check: (p) red; delete the self check: (q) red; delete the sheet check: (r) red | kalfa/identity/src/Revoke.test.ts |
| A3, the model: for every history, each step's answer, accepted or refused and with which reason, and every key's id, kind, human, origin and state after it, equal the test support's model's. 300 runs | test | Effect Arbitrary: histories | let a grant of kind `human` hang under its granter for the cascade: (a) red; refuse a revoke whose key let nothing in: (c) red | kalfa/identity/src/Project.test.ts |
| A4, a pure value: `apply` never changes the project it is called on, accepted or refused; the same `Signed` on the same project gives an equal answer twice; after any accepted history the one human holds at least one key of kind `human` that is in, and exactly one sheet that is in. 200 runs | test | Effect Arbitrary: histories | change the keys list in place and return `this`: red; allow (q): the last line red | kalfa/identity/src/Project.test.ts |
| T1, the time: in a test file of its own, so the verify is cold, `Project.created` and 99 `apply`s of signed grants and revokes take under 1,000 ms on the runner, and the number is written into the test report | test | scenario: one history of 100 signed entries, keys from fixed seeds | check every signature ten times: red on the runner | kalfa/identity/src/Timing.test.ts |
| T2, the span: `make` makes one span, `identity.sign`, with the change's tag, the project and the key as `kalfa.identity.change`, `kalfa.identity.project` and `kalfa.identity.key`, and the span is the Signer's span's parent; `Project.created` and `apply` make none | test | Effect Arbitrary: changes | name it `identity.make`: red; leave out the project attribute: red | kalfa/identity/src/Spans.test.ts |
| X1, [secrets] nothing carries a private key, a signature or the signed text but `Signed`: for every sign flow, no span name, attribute, event or end, no `ChangeRefused` as `String`, `JSON.stringify`, `Cause.pretty` and inspect, no property of the project or of a `Key`, holds the test's private key bytes, the signature, or the body, as is, base64, base64url and hex. 200 runs | test | Effect Arbitrary: signFlows | annotate the span with the signature in base64url: red; put the body in `ChangeRefused`'s message: red; keep the signature on the `Key` it let in: red | kalfa/identity/src/Leak.test.ts |
| P1, the manifest: a private package named `@kalfa/identity`; its one dependency is `@noble/curves` at exactly 2.4.0; `effect` is its one peer, not optional; no package of this repository in any list; its exports are the root and the manifest, each to a file that exists | test | scenario: the package's own manifest at head | add `@kalfa/ledger` to the dependencies: red; write `^2.4.0`: red; add a `./memory` export: red | kalfa/identity/src/Package.test.ts |
| P2, the root entry point exports exactly `ProjectId`, `HumanId`, `KeyId`, `Kind`, `Change`, `Signed`, `Project`, `ChangeRefused` and the types `Key`, `Human`, `Signer`, and nothing from `internal/` | test | scenario: the root entry point's exports | export `internal/verify.ts`'s function: red | kalfa/identity/src/Package.test.ts |
| L1, the core stands alone: the package's product files import no `@kalfa/**`, `@kampus/**` or `@tea-fabrika/**`, no Telemetry, no `node:*`, no platform package, no `effect/crypto` or its subpaths, and use no global `crypto`, `console`, `process` or `Buffer` | lint | lint | import `@kalfa/ledger` in `Project.ts`; import `effect/crypto/Signature` in `Signed.ts`; call `crypto.subtle` in `internal/verify.ts`: red each time, then undone | .oxlintrc.json |
| L2, one file signs nothing and checks every signature: `@noble/curves` and `@noble/hashes` are refused in every product file but `src/internal/verify.ts` | lint | lint | import `@noble/curves/ed25519.js` in `Project.ts`: red, then undone | .oxlintrc.json |
| L3, the rank: `kalfa-identity` is layer 0 with no imports in `layer-rules.json`, its folder is a root, and `boundary-rules.json` names the folder and an empty import list | test | pinned: the layer table with `kalfa-identity` at 0 | give the row layer 1: red; leave the folder out of the roots: red | oxlint-plugins/layers.test.ts |

The plants are the tests step's, made in its own scratch copy and undone, as `.agents/skills/tests/SKILL.md` says.

## Lint

`.oxlintrc.json` gains two overrides, modeled on Permissions' and on the Ledger's `EntryId.ts` pair. The first covers
`kalfa/identity/src/**` but its test files and test support, and holds L1 and L2. The second covers
`kalfa/identity/src/internal/verify.ts` alone and repeats the first without the `@noble/**` rows, since an override
replaces a rule's options. The repo's kalfa block (`kalfa/*/src/**`) already reaches the package, so no list changes
there.

## Where the rank is written

- `layer-rules.json`: a row `{ "name": "kalfa-identity", "layer": 0, "paths": ["kalfa/identity/src"], "imports": [] }`
  and `kalfa/identity/src` in `roots`.
- `boundary-rules.json`: `"kalfa-identity": { "imports": [], "pure": false }` and the library
  `"kalfa/identity": "kalfa-identity"`.
- `oxlint-plugins/layers.test.ts`: `"kalfa-identity": 0`, with a comment that 2111 makes it 2, above the Ledger (1),
  for its error classes (decision 0091).
- `kalfa/AGENTS.md`: one sentence, as Permissions has: Identity imports no kalfa package in its first slice and ranks
  lowest, beside Source control, Transport and Permissions.
- The root manifest: no change. Since https://github.com/kamp-us/tea-fabrika/pull/2384 the reach check starts from
  `kalfa/*`, and the root lists only the kalfa packages that root code imports.

## The new dependency

`@noble/curves` 2.4.0 is in no lockfile entry and not in the pnpm store, so `pnpm install --offline` cannot add it.
The lead runs one networked `pnpm install` in the worktree after the tests step writes the manifest, then checks that
the lockfile diff holds only `@kalfa/identity`, `@noble/curves` 2.4.0 and `@noble/hashes` 2.4.0. Both are older than
three months, so the workspace's release-age rule lets them in, and neither has an install script. The Ledger's plan
met the same case with `@noble/hashes` and picked an offline package instead; here none is installed.

Why `@noble/curves` (85%): it is the one maintained, audited, pure-JS library with a synchronous Ed25519 verify that
needs no setup. `@noble/ed25519` 3.2.0 has no dependency but verifies synchronously only after a program sets a global
hash function (`ed.hashes.sha512`), a setting a second caller could change. `tweetnacl` 1.0.3 has not changed since
2019 and has no strict mode. WebCrypto and Effect's `Signature` are async, which the ticket rules out.

Why strict RFC 8032 (`zip215: false`, 80%): Secrets signs through WebCrypto, whose verify is strict RFC 8032, so the
two answer the same on every signature a real signer makes, and strict mode refuses a small-order key, which could
otherwise make two different messages check under one key. Moving to the looser rule later accepts more, so no kept
change stops checking.

## Is this a setting?

- The seven kinds, the reasons, the key id spelling and the exact bytes: no. They are the contract every reader of the
  log checks against, and a setting would let one app read the same log another way.
- The id rule of 1 to 64 characters: no. It is the wire shape, chosen to fit the Ledger's stream and entry ids.
- `zip215: false`: no. It is a security rule, and a setting could loosen it quietly.
- The span name and attributes: no (decision 0063).
- T1's 1,000 ms line: no, a test bound. No product code reads it.

## What fact is lost if it is not recorded now

- **Which key signed each change.** It is outside the signed body, in `Signed.key`. 2111 and 2118 must keep `Signed`
  whole, or the cascade could never be rebuilt, since `grantedBy` comes from it. The README says so.
- **Why each key went out.** `revokedKey` tells a key revoked by name from one that went out with its granter. The log
  holds it, but only `apply` knows it, and decision 0070's agents and a human reading the project need it.

## Calls taken

- A key's id is its public key text, `ed25519:` and base64url (80%). One value cannot disagree with itself, and the
  spelling matches what transport's tests already use. The cost is a long id; a hash would be shorter but needs a
  second field to check against.
- `Signed` keeps the exact text and `apply` checks the signature before it reads the text (85%). This is how SSHSIG
  and JWS work, and it means a change to how Effect writes JSON can never break an old signature.
- `granted` names no human: the key joins its granter's human (80%). With one human per project in this ticket, a
  human field would only open a way to name the wrong one. 2113 adds the field it needs.
- A grant's kind list stops at the five kinds the ticket names (80%). 2122 widens it for a passkey.
- The sheet cannot be revoked (85%). Decision 0086 says a human always has one live sheet, and only spending it (2114)
  or an invite as the same human (2113) ends one.
- `ChangeRefused` carries only its reason (90%). A refusal is answered to whoever sent the change, and it must say
  nothing the sender did not already know.
- `Signed.make` does not check its own signature (80%). `apply` does, and checking twice would double the cost of a
  sign for a fault, a wrong Signer, that `apply` already reports.

## Files

| File | Owner | Product lines expected | What |
|---|---|---|---|
| kalfa/identity/package.json | tests | config | new: private, `@noble/curves` 2.4.0, peer `effect`, the root export; P1 pins it |
| kalfa/identity/tsconfig.json | tests | config | new, as Permissions' |
| kalfa/identity/README.md | build | docs | new: the calls, the exact bytes, the check order, the key id, where each key goes, strict verify, T1's number |
| kalfa/identity/GLOSSARY.md | build | docs | Change and Signer; Created names the sheet |
| kalfa/identity/src/index.ts | build | 12 | the root entry point |
| kalfa/identity/src/Ids.ts | build | 45 | `ProjectId`, `HumanId`, `KeyId`, `fromPublicKey`, `publicKey` |
| kalfa/identity/src/Key.ts | build | 35 | `Kind`, `Key`, `Origin`, `State`, `Human` |
| kalfa/identity/src/Change.ts | build | 45 | `Created`, `Granted`, `Revoked`, `Change`, `text`, `read` |
| kalfa/identity/src/Signed.ts | build | 40 | `Signed`, `Signer`, `make` and its span |
| kalfa/identity/src/Project.ts | build | 130 | `Project`, `created`, `apply`, the reads, the cascade |
| kalfa/identity/src/Errors.ts | build | 20 | `ChangeRefused`, `Reason` |
| kalfa/identity/src/internal/verify.ts | build | 15 | the one call to noble's strict verify |
| kalfa/AGENTS.md | build | docs | the rank sentence |
| layer-rules.json | tests | config | the `kalfa-identity` row and its root |
| boundary-rules.json | tests | config | the `kalfa-identity` library and its empty imports |
| oxlint-plugins/layers.test.ts | tests | tests | L3: the pinned rank, 0 |
| .oxlintrc.json | tests | config | L1 and L2: the package's two overrides |
| pnpm-lock.yaml | tests | tests | the lead's one networked `pnpm install` (`## The new dependency`) |
| package.json | tests | tests | no change: the root manifest stays as https://github.com/kamp-us/tea-fabrika/pull/2384 left it |
| kalfa/identity/src/Identity.test-support.ts | tests | tests | keys from seeds, the stand-in Signer, the model, the generators and classes (a) to (w), a recording tracer |
| kalfa/identity/src/Ids.test.ts | tests | tests | I1 |
| kalfa/identity/src/Change.test.ts | tests | tests | C1, C2 |
| kalfa/identity/src/Signed.test.ts | tests | tests | S1 to S4 |
| kalfa/identity/src/Signed.types.test.ts | tests | tests | Y1 |
| kalfa/identity/src/Project.types.test.ts | tests | tests | Y2 |
| kalfa/identity/src/Project.test.ts | tests | tests | A1 to A4, G1 |
| kalfa/identity/src/Revoke.test.ts | tests | tests | R1, R2 |
| kalfa/identity/src/Timing.test.ts | tests | tests | T1, alone in its file so the verify is cold |
| kalfa/identity/src/Spans.test.ts | tests | tests | T2 |
| kalfa/identity/src/Leak.test.ts | tests | tests | X1 |
| kalfa/identity/src/Package.test.ts | tests | tests | P1, P2 |

No change to https://github.com/kamp-us/tea-fabrika/pull/2406's files but `.oxlintrc.json`, where the two pull
requests add different overrides; the second to merge rebases over the first.

## Existing tools

- `kalfa/identity/src/Ids.ts`: searched `kalfa/ledger/src/EntryId.ts` (its branded pattern, taken as the model),
  Effect's `Schema.brand`, `Schema.isPattern` and `effect/encoding`'s `Base64Url` (used for the key id), and
  `kalfa/secrets` for a key id (its `Version` is a fingerprint of an SPKI, another thing).
- `kalfa/identity/src/Key.ts`: searched `next/packages/libfabrika/src/access/Access.ts` (its `Rank` and `Key` union,
  read as a map; its words `person` and `rank` are not kept) and the glossary's Kind line (the seven kinds, taken).
- `kalfa/identity/src/Change.ts`: searched Effect's `Schema.TaggedStruct`, `Schema.Union` and `Schema.fromJsonString`
  (used) and npm for a canonical JSON library (`canonicalize`, `json-canonicalize`: they sort keys, which decision
  0085's schema order rules out).
- `kalfa/identity/src/Signed.ts`: searched Secrets' `SigningKey.sign` in PR 2406 (it answers a signature; the Signer
  here wraps it, so no second sign service) and Effect's `Effect.fn` (the span).
- `kalfa/identity/src/Project.ts`: searched `Access.ts` and `AccessFold.ts` (a tea machine stepped by `applyCell`;
  rethought as a plain value, since the ticket asks for a pure `apply` and no tea in the interface, per 1766) and
  Effect's `Result` (used).
- `kalfa/identity/src/Errors.ts`: searched `kalfa/ledger/src/Errors.ts` and `kalfa/permissions` for the tagged error
  shape with a brand (taken).
- `kalfa/identity/src/internal/verify.ts`: searched the lockfile (no Ed25519 library), Effect 4.1.3's
  `crypto/Signature` (async), `next/packages/libfabrika/src/transport/Hello.ts` (WebCrypto, async), and npm
  (`@noble/curves`, `@noble/ed25519`, `tweetnacl`: `## The new dependency` says why the first).
- `kalfa/identity/src/index.ts`: searched the sibling roots; it re-exports, as `kalfa/permissions/src/index.ts` does.

## New names

- **Change** (domain word, goes in `kalfa/identity/GLOSSARY.md`): one signed fact about a project's members and keys:
  `created`, `granted`, `revoked`, and later the rest of 1766's tags. _Avoid_: event, entry (the Ledger's), operation,
  fold.
- **Signer** (domain word, goes in the glossary): what a client hands to `Signed.make`, a key id and a function that
  signs bytes with that key, so Identity never holds the private key. _Avoid_: sender (Identity's, who an input came
  from), key, credential. Secrets has a `Signer` service of its own in PR 2406, which signs with a private key it holds;
  the two live in different packages and each glossary says what its own means.
- `Signed`, `Project`, `ChangeRefused`, `Kind`, `Created`, `Granted`, `Revoked`: the protocol's and the glossary's.
- `ProjectId`, `HumanId`, `KeyId`, `Origin`, `State`, `Reason`, `text`, `read`, `revokedBy`, `revokedKey`, `grantedBy`:
  code names, no glossary entry. `in` and `out` are the glossary's own plain words for a key.
- `zip215`, RFC 8032: noble's and the standard's words.

## Size

1. Identity's keys, signed and applied: 340 lines.

About 340 product lines, beside config, docs and tests. I am 75% sure of the number: `Project.ts` is the part most
likely to grow, and the test support with its model is large, but it is the tests step's. Steps: tests, build, review,
and one likely send-back, since the laws are many and the model must match the rule exactly. The tests and build steps
run on Sonnet at high effort, about $10 each at list price; the review runs on Opus at medium, about $8; a send-back
about $8.

Estimate: 4 steps, $36

## Validation

- The tests step runs its own test files by path, and `pnpm lint` for L1 to L3; the lead runs the network install.
- The build step runs the same files by path, and reads T1's number from the report.
- The lead runs `--changed` and the typecheck, as AGENTS.md says. CI runs the rest.

## Records

- `kalfa/identity/GLOSSARY.md` gains Change and Signer, and Created's line names the sheet's public key (decision
  0086).
- `kalfa/AGENTS.md` gains Identity's rank sentence.
- `kalfa/identity/README.md` records the calls, the exact bytes, the check order, the key id spelling, where each key
  goes, why strict verify, and T1's measured number.
- No decision record: each call picks how the code does what 1766, 0085, 0086 and 0091 already say. If the owner
  overturns the self-revoke call, that is a rule change, still no decision.

## What this cannot tell us

- Nothing was built, type-checked or run. The probe that would have timed noble's verify on this laptop was refused
  by the planning sandbox, so the speed is noble's own published number until T1 runs.
- Whether 100 cold entries in about 100 ms is fast enough inside a Durable Object's synchronous transaction. 2118 times
  it on the ledger; a project with thousands of entries may need a kept snapshot, which no ticket asks for yet.
- Whether Effect 4.1.3 writes a struct's keys in field order in every case, a union's member included. C1 shows two
  cases; a third shape could differ.
- Whether Secrets' WebCrypto Ed25519 and noble's strict verify agree on every real signature. S2 checks keys made in
  the test, not keys from a real keychain.
- Whether refusing a self-revoke is what the owner wants (the doubt at the top).

## Open questions

None.

## Findings

1. **Sign-in must not sign raw bytes the gateway chose.** A key of kind `human` that signs a gateway's challenge as is
   could be made to sign a valid `granted` body, since changes carry no prefix of their own beyond their JSON. 2112's
   plan should sign a challenge inside a fixed frame that can never read as a change (SSHSIG's namespace is the known
   way). Proof: `## Changes and their exact bytes` above, and 2112's ticket, which names `SignIn.check` but no signed
   frame.
2. **The same-human check on a revoke waits for a second human.** This plan checks no human on a revoke, since every
   key belongs to the one human `created` made. 2113 brings a second human; its plan must add "a key of kind `human`
   revokes only its own human's keys" with a class that reaches it, or one human could revoke another's devices.
   Proof: 2113's criteria list grants and resets, and no revoke rule.
3. **A Secrets key needs one step to become a `KeyId`.** Secrets keeps a public key as an SPKI (PR 2406's
   `PublicKey.spki`). For Ed25519 the SPKI is 12 fixed bytes and then the 32 bytes `fromPublicKey` takes. The ticket
   that first wires a Secrets key to Identity (2124, `kalfa identity accept`) should add `KeyId.fromSpki` with its law,
   rather than each caller cutting bytes by hand.
