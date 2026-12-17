Approved by the lead agent, builds ticket 2053 last slice, signing with a given key (the lead misnumbered it 2110); body 2fb51a6b43c3
Plancheck-Version: 3

# Plan: @kalfa/secrets signs with a given signing key, the last slice of ticket 2053

This is the kalfa packages (`kalfa/`), new work: not today's frozen version and not `next/`. It plans the one pull
request left on https://github.com/kamp-us/tea-fabrika/issues/2053 ("@kalfa/secrets, sign with a given signing key").
Slice 1 (https://github.com/kamp-us/tea-fabrika/pull/2058, the store side) and slice 2
(https://github.com/kamp-us/tea-fabrika/pull/2312, declare, route and fetch) are on main. Slice 2's body says the ticket
is three slices and stays open until this one, so this pull request says `Closes #2053`. It unblocks
https://github.com/kamp-us/tea-fabrika/issues/1953 (the GitHub App login) and the stores that sign through a held key,
https://github.com/kamp-us/tea-fabrika/issues/2105 (`/env`) and https://github.com/kamp-us/tea-fabrika/issues/2106
(`/cloudflare`).

It builds on the approved plan `.kalfa/quests/kalfa-secrets-sign-PLAN.md` (its slice 3 and the lead's calls at
signing), and changes four things in it, each marked "Changed from the approved plan" below. Words:
`kalfa/secrets/GLOSSARY.md`.

```ts
// The whole idea, a sketch. Names on main are kept as they are.
import { Secrets, SecretsSettings, Signature, SigningKey } from "@kalfa/secrets";
import * as SecretsMemory from "@kalfa/secrets/memory";

// Declared once, by the app. MaySignWith is the app's Permissions class: a Context key whose value has an `object`.
const AppKey = SigningKey.given("github/app-key", {
  algorithm: Signature.rsaPkcs1v15Sha256,
  sign: MaySignWith,
  place: "memory", // the loosest place this key accepts
});

const signed = yield * AppKey.sign(bytes).pipe(MaySignWith.guard(subject, AppKey.object));
// { signature: Uint8Array, version: Version, algorithm: Signature.RsaPkcs1v15 }
// fails SecretMissing | SecretsUnavailable (| Denied from the guard)

// A library asks for a kind of key and names no permission (1953's appLogin).
declare function appLogin<R, E>(
  key: SigningKey.Any<Signature.RsaPkcs1v15, R, E>,
  appId: string,
): Effect<Redacted<string>, SecretMissing | SecretsUnavailable | E, R | Secrets.Secrets>;

// Wired once. A store that only holds signs through Store.signingFromHeld, with the key in memory.
Secrets.layer({ stores: [SecretsMemory.store], declared: [TurnKey, AppKey], settings: values });
// Layer<Secrets, RouteMissing | RouteRefused, Recorder | PublicKeys | SecretsMemory.Contents>
```

## Doubts, at the top

The owner is away, so each is a call this plan takes and builds on.

- **The brief names ticket 2110, and this plan is for 2053 (90%).** https://github.com/kamp-us/tea-fabrika/issues/2110
  is "Identity: a project's keys, signed and applied in one pure value", in `kalfa/identity/`. Everything else in the
  brief is Secrets: the quest name `kalfa-secrets-2110`, the package `kalfa/secrets`, "slices already landed", decision
  1712, which the Secrets plan cites. Only 2053 has landed slices in `kalfa/secrets`, and its README says "Signing comes
  in later slices of the same ticket (https://github.com/kamp-us/tea-fabrika/issues/2053)". If the lead meant Identity's
  2110, this plan is the wrong one and 2110 needs its own; nothing here touches `kalfa/identity`.
- **What the approved plan's slice 4 held is not built here (80%).** Slice 2's pull request re-cut 2053 to three
  slices. Each slice-4 part goes where a filed ticket already claims it, or to one new ticket:

  | Slice 4 part                                                                        | Where it goes                                                                                                                                                       |
  | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `generate`, `rotate`, the `Generates` port, `Generated`, `NameTaken`, `StoreCannot` | https://github.com/kamp-us/tea-fabrika/issues/2101, whose criteria name each                                                                                        |
  | a secret's `schema` and `SecretMalformed`                                           | https://github.com/kamp-us/tea-fabrika/issues/2104                                                                                                                  |
  | `secrets.fetch.keep` and `secrets.public-keys.readable`                             | a new ticket the lead files (title and body in the report); today's behavior is both defaults, no keep and every public key readable, so no data is lost by waiting |
  | `Store.signingFromHeld`                                                             | **this pull request**: 2105 and 2106 are blocked only by 2053 and sign through it                                                                                   |
  | `SigningKey.make`                                                                   | **this pull request, declared only**, as the owner's comment on 2053 asks; 2101 gives it `generate` and `rotate`                                                    |

  2053's criterion "a fetch keeps no value between calls when `secrets.fetch.keep` is 0" is already held by law F3
  (nothing is ever kept). The setting itself comes with the ticket that first keeps a value. What would settle the
  doubt: the lead's read of the re-cut.

- **Changed from the approved plan: a private key signs by itself, and it is a key that cannot be exported (80%).** The
  approved `Signer` had `sign(key, bytes)`. Here `Signer.read` gives a `PrivateKey` that carries its own `sign`, made
  over a WebCrypto key imported with `extractable: false`. Why: the memory store then signs with no `Signer` in its
  needs, so its `R` stays `Contents` (law D6 on main pins it) and a fetch-only app needs no crypto; and no code, ours or
  a later bug, can turn the held key back into bytes, because WebCrypto refuses to export it. The probe below shows it
  signs byte for byte as Node does and that the export fails. The cost: the PKCS#8 bytes pass through one buffer that
  is zeroed after the import. Today's `packages/fabrika/src/host/signer.ts` keeps an SSH key the same way (read as a
  map only).
- **Changed from the approved plan: the sign port hands back the public key with the signature (85%).** The approved
  `Signs.versions` was a second call after the sign, so a person who replaced the key between the two calls would get
  the new key's public key kept under the old version. Here `sign` answers `{ signature, version, publicKey }` from one
  read, so the kept public key is always the one that signed. `versions` becomes `current`, used only by `publicKey`.
- **`Rotated` is recorded here, though 2101 lists it (75%).** The first sign of a new version already reads
  `PublicKeys` to know whether to keep the key, so seeing "older versions were kept" is the same read. 2101's line
  "Secrets records one `Rotated` fact when it first sees it" is then already met, and its plan says so.

## Searched first

- The ticket 2053 and both its comments; the parent https://github.com/kamp-us/tea-fabrika/issues/1752 (closed), its
  last comments (1891's answers, 1901's, and the owner's 2026-11-23 call that a name is literal text); the sub-tickets
  2101 to 2109, each read for what it claims; 1953 as the first caller.
- Pull requests 2058 and 2312, whole: slice 2 changed `Holds.read` to take the secret name, re-raises a throwing store
  as a hidden `StoreFailed`, and calls the ticket three slices.
- The approved plan `.kalfa/quests/kalfa-secrets-sign-PLAN.md`, whole.
- Decisions 1712, 1796 and 1807 whole; 1873 for the place of a laptop key. `rg -il` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks` for "signing key|private key|public key",
  "extractable|webcrypto|crypto", "redact", "rotat". Read every kalfa hit, and the pattern
  `effect-crypto-through-services.md` (ask for the service, let the edge provide it).
- The code on main, whole: every file in `kalfa/secrets/src/` but the laws, and the laws' names. The ids already used
  there are D1, D4, D6 to D8, E1 to E3, F1 to F3, M1a to M1h, M4 to M7, N1, N2, O1, P1, R1 to R3, R5, S1, S5, T1, U1,
  V1 and X1 to X12, so this plan's ids avoid them (the approved plan's S1 to S4 would clash; Findings 2).
- The lint on `kalfa/secrets/src/**` in `.oxlintrc.json`: the package's import ban, the memory store's own override,
  and the repo-wide `fabrika/no-redacted-value` rule, which already refuses `Redacted.value` in every source file of
  the package.
- Installed versions: `effect` 4.1.3 with the repo's patch (it touches only the arbitrary model and `TestConsole`, not
  crypto), `vitest` 5.1.2, TypeScript 7.0.2, `fast-check` 4.10.2, Node 26.13.0. In Effect 4.1.3, read:
  `crypto/Signature.ts` (the service, `privateKeyFromCryptoKey`, `toBytes`, the key's display), `crypto/KeyFormat.ts`
  (`decodePrivate`, `encode`, `pem`, `pkcs1`, `pkcs8`, `spki`) and `crypto/internal/key.ts` (a key's bytes are a
  non-enumerable field, "not a secrecy mechanism").

## Probe run while planning

One throwaway script in my own scratch folder, run with Node against this worktree's installed Effect. Nothing was
written into the repo. An RSA 2048 key made by `node:crypto`, written as PKCS#1 PEM (the form GitHub hands out):

- `KeyFormat.decodePrivate(pem(pkcs1), rsaPkcs1v15Sha256, text)` reads it; `publicKeyOf` and `encode(spki)` give a
  294-byte SPKI; `encode(pkcs8)` gives the DER that `crypto.subtle.importKey("pkcs8", der, ..., false, ["sign"])`
  takes; `privateKeyFromCryptoKey` wraps it.
- The wrapped key's RS256 signature equals `node:crypto`'s byte for byte, and `verify` says true.
- `Signature.toBytes` of the wrapped key fails with reason `NotExtractable`, and so does `publicKeyOf`: so the SPKI must
  be taken before the re-import, as the shape below does.
- `String` and `JSON.stringify` of the wrapped key show only `{"_id":"Signature.PrivateKey","algorithm":"rsaPkcs1v15Sha256"}`.
- An Ed25519 PKCS#8 key read as RSA fails `KeyFormat.decodePrivate: Invalid key data`, and read as Ed25519 succeeds: so
  "another algorithm" can be told from "not a key" by trying the package's other algorithm.
- 20 signs took 12 ms.

## How others do it

- **WebCrypto's non-extractable keys** (the W3C Web Cryptography API, from memory, not fetched): a `CryptoKey` made
  with `extractable: false` signs, and `exportKey` refuses it. Browsers and Node hold the bytes where script cannot
  read them. That is this plan's held key.
- **Go's `crypto.Signer`** (from memory, not fetched): an interface with `Public()` and `Sign(...)`, so a key in a
  hardware module and one in memory look the same. That is `PrivateKey` here: its public key and its sign, and
  nothing that gives the private bytes.
- **AWS KMS** and **HashiCorp Vault's transit engine** (read for 1752, not fetched again): sign by key id, the private
  key never leaves, each answer names the key version, old versions stay readable for checks. That is `Signed.version`
  and the `PublicKeys` slot.
- **Erlang/OTP** (from memory): `public_key:sign/3` signs with a key the caller holds, and `ssh_client_key_api` is a
  behaviour a key store implements. That is the store's `signs` port. Nothing here waits or is supervised.
- **Elm** (from memory): no package names keys; effects stay at the edge. A declaration here is plain data, and only
  the `Secrets` service reaches a store.

## The shape

### Algorithms and the `Signer`

```ts
// kalfa/secrets/src/Signature.ts, a sketch: plain data, so a fact, a setting and a public key can name an algorithm.
export interface RsaPkcs1v15 {
  readonly _tag: "RsaPkcs1v15";
  readonly name: "rsaPkcs1v15Sha256";
}
export interface Ed25519 {
  readonly _tag: "Ed25519";
  readonly name: "ed25519";
}
export type Algorithm = RsaPkcs1v15 | Ed25519;
export const rsaPkcs1v15Sha256: RsaPkcs1v15 = { _tag: "RsaPkcs1v15", name: "rsaPkcs1v15Sha256" };
export const ed25519: Ed25519 = { _tag: "Ed25519", name: "ed25519" };
export const all: ReadonlyArray<Algorithm> = [rsaPkcs1v15Sha256, ed25519];
export const AlgorithmName = Schema.Literals(["rsaPkcs1v15Sha256", "ed25519"]);
```

```ts
// kalfa/secrets/src/Signer.ts, a sketch. The only file of the package that imports effect/crypto (lint L3), and the
// only one where Redacted.value is allowed (lint L4).
/** A private key in our process. It signs, and shows its algorithm and public key; nothing gives its private bytes. */
export interface PrivateKey {
  readonly algorithm: Signature.Algorithm;
  readonly spki: Uint8Array;                                   // the public key, SubjectPublicKeyInfo DER
  readonly sign: (bytes: Uint8Array) => Effect<Uint8Array>;    // a failure on a key `read` gave is a defect
}

/** Why a text is no key of an algorithm: it is no key at all, or a key of another algorithm. Internal. */
export class KeyRefused extends Schema.TaggedError<KeyRefused>()("KeyRefused", {
  reason: Schema.Literals(["kind", "algorithm"]),
  cause: Hidden.Cause,
}) {}

export class Signer extends Context.Service<Signer, {
  /** Reads PKCS#8 or PKCS#1 PEM text (RSA) or PKCS#8 PEM (Ed25519) into a key that cannot be exported. */
  readonly read: (algorithm: Signature.Algorithm, text: Redacted<string>) => Effect<PrivateKey, KeyRefused>;
  readonly verify: (key: PublicKeys.PublicKey, signature: Uint8Array, bytes: Uint8Array) => Effect<boolean>;
  /** "sha256:" and the base64url SHA-256 of the SPKI bytes: a held key's version. */
  readonly fingerprint: (spki: Uint8Array) => Effect<Version>;
}>()("@kalfa/secrets/Signer") {}

/** On Effect's Signature, SecureRandom and Digest WebCrypto Layers, provided inside, on the WebCrypto reference. */
export const layer: Layer<Signer>;
```

`read`, in order: open the text with `Redacted.value` (the one place); `KeyFormat.decodePrivate` with `pem(pkcs8)`,
then `pem(pkcs1)` for RSA; on failure, try each other algorithm in `Signature.all`, and if one reads, fail `KeyRefused
{ reason: "algorithm" }`, else `{ reason: "kind" }`, the `CryptoError` as the hidden cause; take `publicKeyOf` and
`encode(spki)`; `encode(pkcs8)`, import it through the `WebCrypto` reference with `extractable: false` and only
`["sign"]` (one `Effect.tryPromise`, its edge comment above it), zero the DER buffer, and wrap the `CryptoKey` with
`privateKeyFromCryptoKey`. The returned `sign` closes over that wrapped key and the `Signature` service. The object is
frozen, its only fields are the three above, and it has a `toJSON` and inspect that show the algorithm only.

### Public keys and facts

```ts
// kalfa/secrets/src/PublicKeys.ts, a sketch.
export const PublicKey = Schema.Struct({
  version: Version,
  algorithm: Signature.AlgorithmName,
  spki: Schema.Uint8ArrayFromBase64Url,
});
export class PublicKeys extends Context.Service<
  PublicKeys,
  {
    readonly keep: (name: SecretName, key: PublicKey) => Effect<void, RecordFailed>; // keeping a kept version again changes nothing
    readonly read: (name: SecretName) => Effect<ReadonlyArray<PublicKey>, RecordFailed>; // in the order kept
  }
>()("@kalfa/secrets/PublicKeys") {}

// kalfa/secrets/src/Recorder.ts gains, beside Fetched:
export class Signed extends Schema.TaggedClass<Signed>()("Signed", {
  name: SecretName,
  store: StoreId,
  version: Version,
}) {}
export class Rotated extends Schema.TaggedClass<Rotated>()("Rotated", {
  name: SecretName,
  store: StoreId,
  version: Version,
}) {}
export type Fact = Fetched | Signed | Rotated; // 2101 adds Generated
```

### Declarations

```ts
// kalfa/secrets/src/SigningKey.ts, a sketch. `Literal` is Secret.ts's, moved to Name.ts so both use one.
export interface SigningKey<A extends Signature.Algorithm, R, E = never> {
  readonly name: string;
  readonly object: string;
  readonly algorithm: A;
  readonly place: Store.Place;
  readonly sign: (bytes: Uint8Array) => Effect<Signed<A>, SecretMissing | SecretsUnavailable | E, R | Secrets>;
  readonly publicKey: Effect<PublicKeys.PublicKey, SecretMissing | SecretsUnavailable, Secrets>;          // no proof: public
  readonly publicKeys: Effect<ReadonlyArray<PublicKeys.PublicKey>, SecretsUnavailable, Secrets>;         // newest first
}
export type Any<A extends Signature.Algorithm, R, E> = SigningKey<A, R, E>;
export interface Signed<A extends Signature.Algorithm> { readonly signature: Uint8Array; readonly version: Version; readonly algorithm: A }

export interface Given<N extends string, A extends Signature.Algorithm, I> extends SigningKey<A, I> {
  readonly kind: "given"; readonly name: N; readonly object: `secret:${N}`;
}
export interface Generated<N extends string, A extends Signature.Algorithm, I, J> extends SigningKey<A, I> {
  readonly kind: "generated"; readonly name: N; readonly object: `secret:${N}`;
  readonly rotate: Context.Key<J, Proof>; // the proof key 2101's generate and rotate read; no call yet
}
export const given: <const N extends string, A extends Signature.Algorithm, I>(
  name: N & Literal<N>,
  options: { readonly algorithm: A; readonly sign: Context.Key<I, Proof>; readonly place: Store.Place },
) => Given<N, A, I>;
export const make: <const N extends string, A extends Signature.Algorithm, I, J>(
  name: N & Literal<N>,
  options: { readonly algorithm: A; readonly sign: Context.Key<I, Proof>; readonly rotate: Context.Key<J, Proof>; readonly place: Store.Place },
) => Generated<N, A, I, J>;
```

Both throw at module load, as `Secret.make` does, for a name `SecretName` refuses, an algorithm that is not one of
`Signature.all` by reference, and a place that is not one of the three: a cast or `any` can get past the types, and the
throw is the loud guard where the type hole is.

### The store's side

```ts
// kalfa/secrets/src/Store.ts gains, a sketch.
export interface Signs<Item, R> {
  readonly sign: (item: Item, name: SecretName, algorithm: Signature.Algorithm, bytes: Uint8Array)
    => Effect<Found<{ readonly signature: Uint8Array; readonly version: Version; readonly publicKey: PublicKeys.PublicKey }> | Missing, StoreFailed, R>;
  readonly current: (item: Item, name: SecretName, algorithm: Signature.Algorithm)
    => Effect<Found<PublicKeys.PublicKey> | Missing, StoreFailed, R>;
}
// Store gains `readonly signs?: Signs<Item, R>`.

/** A store that only holds signs: each signing reads the held text into a key in memory, signs, and drops it. */
export const signingFromHeld: <Id extends string, Item, R>(store: Store<Id, Item, R>) => Store<Id, Item, R | Signer.Signer>;
```

`signingFromHeld` keeps the store's id, item and `holds`, sets its place to `"memory"` (the key is in our process),
and adds `signs`: read the item with `holds.read(item, name)`; `Missing` passes on; `Signer.read(algorithm, value)`,
where `KeyRefused`'s reason becomes `Missing { reason }`; sign; the version is `Signer.fingerprint(key.spki)`, never the
held store's own version and never a hash of the text (a hash of a held value on a ledger lets a reader test guesses
against it). No key is kept between signings, as no value is kept between fetches.

### Errors and the start

`RouteRefused` gains the reason `"place"` with a `place` field naming the store's place, and its `port` takes
`"signs"`. The start check, for each declaration in `declared` order, after slice 2's steps: a signing key needs
`signs` (else `reason: "port", port: "signs"`), and the store's place must be no looser than the key's
(`store` < `runtime` < `memory`, else `reason: "place"`). `declared` takes secrets and signing keys alike; two
declarations of one name still die, whatever their kinds.

### Each use

Every call checks, before any store is asked, that the declaration is in `declared` by reference and that the proof's
`object` equals `object(name)`, else it dies naming them, as fetch does on main. Each is one span made with `Effect.fn`
(`secrets.sign`, `secrets.public-key`, `secrets.public-keys`) with `kalfa.secrets.name`, `kalfa.secrets.store` and,
once known, `kalfa.secrets.version`, and no other attribute (decision 1807).

- **sign:** call the routed store's `sign`; `Missing` is `SecretMissing { secret, store, item, reason }`. If this
  process has not seen the version for this name: `PublicKeys.read(name)`; if the version is not there, record
  `Rotated` when the list holds an older version, then `keep` the public key the store gave. Remember the version in
  the process. Then record `Signed`, then return `{ signature, version, algorithm }`. A store failure, a throw, a failed
  read, keep or record each give `SecretsUnavailable` and no signature.
- **publicKey:** the store's `current`. **publicKeys:** the kept list newest first, with `current` at the front when it
  was never kept. Neither takes a proof: a public key is public.

The memory store gains `Contents.putKey(item, key: Signer.PrivateKey)` and a `keys` seed of read keys, so it never
holds a key's text. An item holds a value or a key, never both, and each put of either makes the next version. Its
`holds` answers `Missing kind` for a key item, its `signs` answers `Missing kind` for a value item and `Missing
algorithm` for a key of another algorithm. Its `R` stays `Contents`. `SecretsMemory.publicKeys` is a `PublicKeys` in
memory.

## Where a key or a secret can travel

Each row is one value, every place it may go, and the law that holds it out of every other place.

| Value                       | Where it may go, and only there                                                                                                               | The law that keeps it from going anywhere else                                                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A given key's PEM text      | the person puts it in a store; a holding store hands it out as a `Redacted`; `Signer.read` opens it once and hands it to Effect's `KeyFormat` | L4 (`Redacted.value` only in `Signer.ts`); X13 (no fact, kept public key, span, log line, rendered error, error property, result or display holds it in any form) |
| The private key's DER bytes | inside `Signer.read`, from `encode(pkcs8)` to the non-extractable import, then zeroed                                                         | C4 (the buffer is all zeros after the import; the held key cannot be exported); X13                                                                               |
| The private key itself      | a frozen `PrivateKey` inside a store (the memory store's contents, or one signing in `signingFromHeld`)                                       | D2 (no call of `Secrets` or of a declaration gives a `PrivateKey` or a store); C4; X13 for its display                                                            |
| The bytes a caller signs    | the caller, the store's `sign`, the key's `sign`                                                                                              | X13 (no fact, span, log line or error holds them, nor their length)                                                                                               |
| The signature               | the store's answer, then the caller's result                                                                                                  | X13 (it shows in the result only)                                                                                                                                 |
| The public key (SPKI)       | the store's answer, the `PublicKeys` slot, `publicKey` and `publicKeys`                                                                       | public; X13 checks that a kept `PublicKey` holds only version, algorithm and SPKI                                                                                 |
| A held value that is no key | a holding store, `Signer.read`, which refuses it                                                                                              | X13 with class (e); H1 (it never signs)                                                                                                                           |
| A version                   | facts, spans, results                                                                                                                         | public; H1 (a held key's version is the SPKI's fingerprint, never a hash of the text)                                                                             |

## One value traced: `AppKey` signs a login, then three things go wrong

1. The app's module loads: `SigningKey.given("github/app-key", { algorithm: rsaPkcs1v15Sha256, sign: MaySignWith,
   place: "memory" })` checks the name, the algorithm (one of `Signature.all`) and the place, and gives a `Given` whose
   `object` is `"secret:github/app-key"`.
2. A test reads the PKCS#1 PEM with `Signer.read`: the text is opened once, decoded, its SPKI taken, its PKCS#8 bytes
   imported as a key that cannot be exported and then zeroed. It is put with `SecretsMemory.layer({ keys: { "app-key":
   key } })` as version `"1"`.
3. `Secrets.layer({ stores: [SecretsMemory.store], declared: [AppKey], settings })`, with the route `{ name:
   "github/app-key", store: "memory", item: "app-key" }`: the start finds the route and the store, decodes the item,
   sees `signs`, and compares places, `memory` against `memory`. It builds.
4. 1953's `appLogin` calls `AppKey.sign(bytes)` with the guard piped on. `sign` reads the proof, finds `AppKey` in
   `declared` by reference, and compares `"secret:github/app-key"`: equal.
5. The memory store answers `Found { signature, version: "1", publicKey }`. This process has not seen version `"1"`:
   `PublicKeys.read` gives `[]`, so no `Rotated`; `keep` writes version 1's public key; `record(Signed { name, store:
   "memory", version: "1" })` returns. The caller gets `{ signature, version: "1", algorithm }` in a span `secrets.sign`.
6. A person puts a new key: the next sign answers version `"2"`. `PublicKeys.read` holds `"1"`, so `Rotated { version:
   "2" }` is recorded, version 2's key is kept, then `Signed`. `publicKeys` gives 2 then 1, so a token signed by 1 still
   checks.
7. The ledger is down: `record` fails `RecordFailed`, `sign` fails `SecretsUnavailable { reason: RecordFailed }`, and
   the signature is dropped. Version 2 stays kept, which is right: it did sign.
8. A proof made for `"secret:transport/turn-key"` arrives: step 4's compare fails and the fiber dies naming both. No
   store is asked.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/secrets/src/Secrets.test-support.ts` or the new
`kalfa/secrets/src/Signer.test-support.ts`, as slice 2's are. Each law draws one value for every class it names, so
every class is reached in every run, and each class that targets a check passes every check before it.

- `held` (what a holding store holds, for `signingFromHeld`): (e) text in PEM armor around base64 that is no key; (x) a
  real key's text, as PKCS#1 PEM and as PKCS#8 PEM; and (n) below.
- `starts`: (k) a signing key routed to a store that has `signs` and takes the item, but whose place is looser than the
  key accepts; (z) a signing key routed to a store that exists, takes the item and has only `holds`.
- `items` (what the routed item holds at a sign): (l) nothing; (m) the other kind, a value where a key signs, or a key
  where a secret is fetched; (n) a key of the other algorithm.
- `proofs`, each for a declared signing key: (o) a proof for another declared name's object; (p) this name under
  another type word, as `key:<name>`.
- `undeclared`: (q) a signing key not in `declared` with the name of one that is.
- `faults`, each after every check before it passed: (r) the store's `sign` fails; (y) the store's `sign` throws an
  error that quotes the key's text; (s) the recorder fails; (t) `PublicKeys.keep` fails; (u) `PublicKeys.read` fails.
- `bytes`: (v) empty, one byte, 64 KB, and bytes that hold a key's PEM text.
- `versions`: (w) a version's first sign with nothing kept, a new version after older ones were kept, and the same
  version again.

The `Signer` stand-in in `Signer.test-support.ts` is synchronous: a key is random bytes, a signature is a pure function
of the key and the bytes, `verify` looks the key up in the stand-in's table, and `read` takes only texts the stand-in
wrote. Laws on the real `Signer.layer` run under `it.live` with few runs, since WebCrypto does not run under
`TestClock`.

## Laws

Run caps: property laws run 100 to 300 runs in memory under `it.effect`; the tests step reports any law over 10 s and
lowers its runs, never its classes. A `*.types.test.ts` file also runs under vitest, so it builds real values or wraps
its lines in a function it never calls.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Kind (lint, type or test?) | Generator                                                                                                                                                                                | Plant                                                                                                                                                                                                            | Where                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| L3, Effect's crypto in one file: `effect/crypto` and its subpaths are refused in every source file of the package, the memory store's included, but `src/Signer.ts`; tests and test support are left out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | lint                       | lint                                                                                                                                                                                     | import `effect/crypto/Signature` in `MemoryStore.ts`, then `effect/crypto` in `Store.ts`: lint red each time, then undone                                                                                        | .oxlintrc.json                             |
| L4, the key's text is opened in one place: `fabrika/no-redacted-value` is off for `src/Signer.ts` alone, with its reason, and stays on in every other source file of the package                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | lint                       | lint                                                                                                                                                                                     | call `Redacted.value` in `Store.ts`'s `signingFromHeld`: lint red, then undone                                                                                                                                   | .oxlintrc.json                             |
| D2, a signing key's types: `AppKey.sign(bytes)` is `Signed<RsaPkcs1v15>`, fails `SecretMissing \| SecretsUnavailable` and needs `MaySignWith \| Secrets`; `appLogin`-shaped code typed `SigningKey.Any<Signature.RsaPkcs1v15, R, E>` takes `AppKey` and shows `MaySignWith` in its needs; the piped guard removes it; an Ed25519 key, and a key whose algorithm is typed as the whole `Signature.Algorithm` union, are refused where RSA is asked; explicit type args that name Ed25519 over an RSA value do not compile; `place` is required and `undefined` is no place; a given key has no `generate`, no `rotate` and no `kind: "generated"`; `make` gives `rotate` as a proof key; `publicKey` and `publicKeys` need only `Secrets`; no call's success type holds a `PrivateKey` or a `Store`        | type                       | type                                                                                                                                                                                     | type `sign`'s needs as `Secrets` only: the "shows `MaySignWith`" line fails, red; widen `Any`'s algorithm to `Signature.Algorithm`: the union line compiles, red; make `place` optional: red                     | kalfa/secrets/src/SigningKey.types.test.ts |
| D9, a key's name typed every way: `given` and `make` take a literal name; a name typed `string`, a union of two literals, a template with a `string` hole, and `any` do not compile                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | type                       | type                                                                                                                                                                                     | drop the literal check from `given`: the `string` line compiles, red                                                                                                                                             | kalfa/secrets/src/SigningKey.types.test.ts |
| D6 widened, the store's types: a store with `signs` has its port's needs in its `R`; `signingFromHeld` adds `Signer` to the `R` and keeps the id; the memory store's `R` is still `Contents`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | type                       | type                                                                                                                                                                                     | give the memory store's `signs` a `yield* Signer`: the `Contents` line fails, red                                                                                                                                | kalfa/secrets/src/Store.types.test.ts      |
| N3, the guard where the types have a hole: `given` and `make` throw at call, naming the name, for a name `SecretName` refuses, an algorithm cast from an object equal to `rsaPkcs1v15Sha256` but not it, and a place cast from `"disk"` or `undefined`; a right declaration builds. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: names                                                                                                                                                                  | compare the algorithm by `name` and not by reference: the cast-object case builds, red; skip the place check: red                                                                                                | kalfa/secrets/src/SigningKey.test.ts       |
| C1, the stand-in and the real `Signer` pass the same laws: a key `read` from a text signs bytes that `verify` checks with its `spki`; a changed byte or another key's SPKI checks false; `fingerprint` is the same for one SPKI twice and differs for two; `read` of (e) and of plain text fails `KeyRefused { reason: "kind" }`, and of (n) `reason: "algorithm"`. The stand-in runs 200 runs under `it.effect`; `Signer.layer` runs 5 runs under `it.live`                                                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: signerCases                                                                                                                                                            | make the stand-in's `verify` ignore the bytes: red; report `kind` for every refusal: (n) red; let the live `read` take PKCS#8 only: the PKCS#1 half of (x) red                                                   | kalfa/secrets/src/Signer.test.ts           |
| C2, the real `Signer` matches a known answer: it reads the vector key as PKCS#1 PEM and as PKCS#8 PEM; its signature over the vector payload equals the vector signature byte for byte; its SPKI equals the vector SPKI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | test                       | vector: a 2048-bit RSA test key made for this law, a payload, and their RS256 signature and SPKI, from a real `node:crypto` run, kept as base64 DER with the PEM armor written in pieces | map `rsaPkcs1v15Sha256` to Effect's `rsaPssSha256`: red; read PKCS#1 text as PKCS#8: red                                                                                                                         | kalfa/secrets/src/Signer.test.ts           |
| C3, our algorithm names are Effect's: each of `Signature.all` has the `name` of the Effect value `Signer.ts` maps it to, and `AlgorithmName` lists exactly ours                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | test                       | pinned: Effect 4.1.3's algorithm values                                                                                                                                                  | rename ours to `rs256`: red                                                                                                                                                                                      | kalfa/secrets/src/Signer.test.ts           |
| C4, the held key cannot come back as bytes: under `it.live`, a key from `Signer.read` has exactly the fields `algorithm`, `spki` and `sign` and is frozen; the Effect key under it fails `Signature.toBytes` with `NotExtractable`; the PKCS#8 buffer the import took is all zeros after `read` returns (seen through a `WebCrypto.layer` that wraps the real one and keeps the buffer it was given)                                                                                                                                                                                                                                                                                                                                                                                                      | test                       | scenario: the C2 vector key; extractability and a zeroed buffer are facts of one key, not of drawn inputs                                                                                | import with `extractable: true`: the `NotExtractable` check red; skip the zeroing: the buffer check red; add a `der` field to `PrivateKey`: the fields check red                                                 | kalfa/secrets/src/Signer.test.ts           |
| R4, the place and the port of a key: (k) fails `RouteRefused { reason: "place", place }` naming the store's place, and (z) fails `reason: "port", port: "signs"`, each as the first problem in `declared` order; a key accepting `memory` routed to the memory store builds; a secret routed to a store with only `signs` still fails `port: "holds"`. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                           | test                       | Effect Arbitrary: starts                                                                                                                                                                 | compare places as text: (k) red; take `holds` as enough to sign: (z) red                                                                                                                                         | kalfa/secrets/src/Start.test.ts            |
| K1, a sign gives a signature that checks: for (v), `AppKey.sign` gives `{ signature, version, algorithm }`, the version is the store's, the algorithm is the declared one, and the stand-in's `verify` with the kept public key says true; (l) fails `SecretMissing { reason: "absent" }`, (m) `reason: "kind"` and (n) `reason: "algorithm"`. 300 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                   | test                       | Effect Arbitrary: signs                                                                                                                                                                  | sign with the store's key whatever its algorithm: (n) red; sign a value item's text as a key: (m) red; give an empty signature for nothing there: (l) red; cut the bytes at 4 KB: (v) red                        | kalfa/secrets/src/Sign.test.ts             |
| K2, the order of a sign: for (w), a version's first sign records `Rotated` only when an older version was kept, then keeps the public key the store gave, then records `Signed`, and only then returns; the same version again keeps nothing and records only `Signed`; with (t) or (u) it fails `SecretsUnavailable` with no signature and no `Signed`; with (s) no signature; with (r) no fact and no kept key. 300 runs                                                                                                                                                                                                                                                                                                                                                                                | test                       | Effect Arbitrary: signs                                                                                                                                                                  | keep after returning: (t) red; keep on every sign: (w) red; take a failed read as "nothing kept": (u) red; return the signature when the record fails: (s) red; record before the store answers: (r) red         | kalfa/secrets/src/Sign.test.ts             |
| K3, the kept key is the one that signed: when a person puts a new key between two signs, each sign's kept public key checks that sign's own signature                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: signs                                                                                                                                                                  | keep the store's current key in place of the one it signed with: red                                                                                                                                             | kalfa/secrets/src/Sign.test.ts             |
| K4, the checks before a sign: signing (q) dies naming the name, though the declared key of that name signs; a proof (o) or (p) dies naming both objects; in each, no store is asked. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: proofs                                                                                                                                                                 | check `declared` by name: (q) signs, red; compare only after the first `:`: (p) red; skip the compare: (o) red; ask the store first: the "no store is asked" check red                                           | kalfa/secrets/src/Sign.test.ts             |
| K5, a throwing store: a store whose `sign` throws (y) makes the sign die with a `StoreFailed` whose cause is hidden and is the thrown error, as fetch does on main. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: faults                                                                                                                                                                 | pass the store's defect through untouched: (y) red                                                                                                                                                               | kalfa/secrets/src/Sign.test.ts             |
| K6, the public keys: `publicKey` is the store's current one; `publicKeys` lists every kept version newest first, with the current one at the front when never kept; a person who replaced the key twice sees three; neither reads a proof. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: signs                                                                                                                                                                  | list oldest first: red; read only the store's current key: the kept check red                                                                                                                                    | kalfa/secrets/src/Sign.test.ts             |
| K7, the ticket's check on the real crypto: under `it.live`, with `Signer.layer` and the C2 vector key in the memory store, `AppKey.sign(payload)` gives a signature that Effect's own `Signature.verify` checks true against the kept SPKI, and false for a changed payload                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | test                       | vector: C2's key and payload                                                                                                                                                             | keep the SPKI of another key: red                                                                                                                                                                                | kalfa/secrets/src/Sign.test.ts             |
| H1, a store that only holds signs: `signingFromHeld` over a holds-only stand-in signs with (x) in both forms; its version is the SPKI's fingerprint, the same for the same text and new for a new one, so a changed text records `Rotated`; (e) and plain text are `Missing kind` and (n) `Missing algorithm`; (l) passes on as `absent`; its place is `memory`, so a key accepting `store` is refused at start. 200 runs                                                                                                                                                                                                                                                                                                                                                                                 | test                       | Effect Arbitrary: held                                                                                                                                                                   | take the held store's own version: the same-text check red; hash the PEM text for the version: the fingerprint check red; let (e) sign: red; keep the wrapped store's place: the start check red                 | kalfa/secrets/src/Held.test.ts             |
| H2, the real held path: under `it.live` with `Signer.layer`, `signingFromHeld` over a holds-only stand-in holding the C2 key as PKCS#1 PEM signs the payload with the C2 signature, and its version is the fingerprint of the C2 SPKI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test                       | vector: C2's key, payload, signature and SPKI                                                                                                                                            | read PKCS#1 text as PKCS#8: red                                                                                                                                                                                  | kalfa/secrets/src/Held.test.ts             |
| F4, a key is never fetched: fetching a secret whose memory item holds a key (m) fails `SecretMissing { reason: "kind" }`. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test                       | Effect Arbitrary: fetches                                                                                                                                                                | give the key item as a value: (m) red                                                                                                                                                                            | kalfa/secrets/src/Fetch.test.ts            |
| R6, the new facts: `Signed` and `Rotated` each hold a name, a store and a version, encode as exactly those with their tag, read back equal, and refuse a name, a store id or a version that is none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: names                                                                                                                                                                  | add a `bytes` field to `Signed`: red                                                                                                                                                                             | kalfa/secrets/src/Recorder.test.ts         |
| M2, the store laws, `signs` part, on the memory store and on `signingFromHeld` over the memory store: a put key signs bytes that check against the answer's public key; a key put again is a new version; `current` is the newest; (m) and (n) are `Missing` with their reason; a never-put item is `Missing absent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | test                       | Effect Arbitrary: signs                                                                                                                                                                  | give the same version after a second put: red; answer `current` with the first key: red                                                                                                                          | kalfa/secrets/src/MemoryStore.test.ts      |
| E4, the root entry point gives `Signature`, `Signer`, `SigningKey` and `PublicKeys`, the very modules their files make; `/memory` gives `publicKeys`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | test                       | scenario: the entry points at head; no drawn input says what a module exports                                                                                                            | drop `PublicKeys` from `index.ts`: red                                                                                                                                                                           | kalfa/secrets/src/Package.test.ts          |
| T2, spans: a sign ends one span `secrets.sign`, a public key read `secrets.public-key` or `secrets.public-keys`, each with `kalfa.secrets.name`, `kalfa.secrets.store` and, on success, `kalfa.secrets.version`, and no other `kalfa.` attribute; a failed sign's span holds the error's tag. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | test                       | Effect Arbitrary: signs                                                                                                                                                                  | annotate the bytes' length: red; name the span `secrets.signing`: red                                                                                                                                            | kalfa/secrets/src/Sign.test.ts             |
| X13, [secrets] a key, its text and what it signs show nowhere: for every sign flow (success, (e), (l), (m), (n), (r), (s), (t), (u), (w), (y), the proof defect) and the held flows over (x), no fact (through JSON and its Schema's encoding), no kept `PublicKey` but for its SPKI, no span name, attribute, event or end, no log line at any level, no rendered error (`Cause.pretty` with stacks, `String`, `JSON.stringify`, inspect), no text reachable from an error's own properties and cause chain, and no display of a declaration, a `PrivateKey`, `Contents` or the `Secrets` service holds the key's PEM text, its DER bytes or the signed bytes (v), in any form: as is, JSON-escaped, base64, base64url, hex and `encodeURIComponent`; the signature appears only in the result. 300 runs | test                       | Effect Arbitrary: signFlows                                                                                                                                                              | annotate the span with the signed bytes: red; put the held text into `KeyRefused`'s message: red; give `PrivateKey` an enumerable `der` field: the display check red; log the PEM at debug in `Signer.read`: red | kalfa/secrets/src/SignLeak.test.ts         |

No law needs the real machine. WebCrypto is Node's own, in memory, so every law runs on every pull request; there is
no `.integration.` file and no screenshot, since no window changes.

## Lint

L3 adds `effect/crypto` and `effect/crypto/**` to the import bans of the `kalfa/secrets/src/**` override and of the
memory store's override, and gives `kalfa/secrets/src/Signer.ts` its own override that repeats the package's bans
without those two, with `fabrika/no-redacted-value` off and the reason: "a held key's PEM text, handed to Effect's
KeyFormat and kept from then on as a key that cannot be exported" (L4). An override replaces a rule's options, so each
repeats the base entries, as the two overrides on main do.

## Is this a setting?

- The key's place: not a setting. It is the declaration's own, in code, so a settings file cannot loosen where a key
  may sit; a route already picks the store.
- Reading a key as one that cannot be exported: not a setting. A setting that allowed export would only add a way to
  leak.
- The version of a held key as the SPKI's fingerprint: a rule, so the ledger never holds a hash of a held text.
- Remembering in the process which versions it has seen: a rule. It saves one `PublicKeys.read` per sign, and losing it
  at a restart costs one read.
- Keep time and old keys readable: settings by the protocol, not built here (Doubts).

## What fact is lost if it is not recorded now

- **Each version's public key.** It is kept the first time that version signs. A store that keeps one key would lose
  it at the next replacement, and every signature made before could never be checked again. This pull request keeps it.
- **Which store and which version signed.** `Signed` holds both from its first entry; an entry without them could
  never say later.
- `Rotated` can be rebuilt from the first `Signed` of each version, so it is derived, and recording it now loses
  nothing either way.
- The sender and the time are the ledger's own fields (1752), so Secrets records neither.

## Files

| File                                       | Owner | Product lines expected | Change                                                                                                                                                           |
| ------------------------------------------ | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/secrets/src/Signature.ts             | build | 25                     | new: `RsaPkcs1v15`, `Ed25519`, `Algorithm`, the two values, `all`, `AlgorithmName`                                                                               |
| kalfa/secrets/src/Signer.ts                | build | 75                     | new: `PrivateKey`, `KeyRefused`, `Signer`, `layer` on Effect's crypto, the non-extractable import                                                                |
| kalfa/secrets/src/PublicKeys.ts            | build | 22                     | new: `PublicKey`, `PublicKeys`                                                                                                                                   |
| kalfa/secrets/src/SigningKey.ts            | build | 60                     | new: `SigningKey`, `Any`, `Signed`, `Given`, `Generated`, `given`, `make`                                                                                        |
| kalfa/secrets/src/Name.ts                  | build | 15                     | `Literal` moved here from `Secret.ts`                                                                                                                            |
| kalfa/secrets/src/Secret.ts                | build | 2                      | reads `Literal` from `Name.ts`                                                                                                                                   |
| kalfa/secrets/src/Store.ts                 | build | 40                     | the `Signs` port, `signs` on `Store`, `signingFromHeld`                                                                                                          |
| kalfa/secrets/src/Recorder.ts              | build | 10                     | `Signed`, `Rotated`, `Fact`                                                                                                                                      |
| kalfa/secrets/src/Errors.ts                | build | 4                      | `RouteRefused`: `place` reason and field, `signs` port                                                                                                           |
| kalfa/secrets/src/internal/start.ts        | build | 20                     | signing keys in `declared`, the `signs` need, the place                                                                                                          |
| kalfa/secrets/src/internal/use.ts          | build | 60                     | sign, the first-sign keep and `Rotated`, `publicKey`, `publicKeys`                                                                                               |
| kalfa/secrets/src/Secrets.ts               | build | 12                     | `Use` gains the three calls; `declared` takes keys; `PublicKeys` in the layer's needs                                                                            |
| kalfa/secrets/src/MemoryStore.ts           | build | 40                     | `putKey`, the `keys` seed, `signs`, `publicKeys`                                                                                                                 |
| kalfa/secrets/src/index.ts                 | build | 4                      | `Signature`, `Signer`, `SigningKey`, `PublicKeys`                                                                                                                |
| kalfa/secrets/README.md                    | build | docs                   | sign, public keys, held signing, the `Signer` and its key that cannot be exported, Effect's crypto and how a bump shows; the "later slices" line goes            |
| kalfa/secrets/GLOSSARY.md                  | build | docs                   | Public key: one sentence on the `PublicKeys` slot that keeps each version's                                                                                      |
| .oxlintrc.json                             | tests | tests                  | L3 and L4                                                                                                                                                        |
| kalfa/secrets/src/StoreTest.ts             | tests | tests                  | the `signs` laws, M2                                                                                                                                             |
| kalfa/secrets/src/Signer.test-support.ts   | tests | tests                  | new: the synchronous stand-in, the C2 vector, `signerCases`, the buffer-keeping WebCrypto wrapper                                                                |
| kalfa/secrets/src/Secrets.test-support.ts  | tests | tests                  | `held`, `items`, `signs`, `signFlows`, the classes (e), (k), (l), (m), (n), (o), (p), (q), (r), (s), (t), (u), (v), (w), (x), (y), (z), stand-in slots that fail |
| kalfa/secrets/src/Fetch.test-support.ts    | tests | tests                  | `memoryDeps` adds `SecretsMemory.publicKeys`, now a need of every layer                                                                                          |
| kalfa/secrets/src/Signer.test.ts           | tests | tests                  | C1, C2, C3, C4                                                                                                                                                   |
| kalfa/secrets/src/SigningKey.types.test.ts | tests | tests                  | D2, D9                                                                                                                                                           |
| kalfa/secrets/src/SigningKey.test.ts       | tests | tests                  | N3                                                                                                                                                               |
| kalfa/secrets/src/Store.types.test.ts      | tests | tests                  | D6 widened                                                                                                                                                       |
| kalfa/secrets/src/Start.test.ts            | tests | tests                  | R4                                                                                                                                                               |
| kalfa/secrets/src/Sign.test.ts             | tests | tests                  | K1 to K7, T2                                                                                                                                                     |
| kalfa/secrets/src/Held.test.ts             | tests | tests                  | H1, H2                                                                                                                                                           |
| kalfa/secrets/src/Fetch.test.ts            | tests | tests                  | F4                                                                                                                                                               |
| kalfa/secrets/src/Recorder.test.ts         | tests | tests                  | R6                                                                                                                                                               |
| kalfa/secrets/src/MemoryStore.test.ts      | tests | tests                  | M2, through `StoreTest.suite`                                                                                                                                    |
| kalfa/secrets/src/Package.test.ts          | tests | tests                  | E4                                                                                                                                                               |
| kalfa/secrets/src/SignLeak.test.ts         | tests | tests                  | X13                                                                                                                                                              |
| oxlint-plugins/law-ids.ts                  | tests | tests                  | no change: the tests step runs it to check the new ids                                                                                                           |
| tsconfig.base.json                         | tests | tests                  | no change: read for `allowedUnstableApis` (Findings 3)                                                                                                           |

No manifest, lockfile or rank change: `effect/crypto` is part of `effect`, already a peer, and no new kalfa import is
added.

## Existing tools

- `kalfa/secrets/src/Signature.ts`: searched Effect's `crypto/Signature` algorithm values (not plain data, since their
  `hash` is an object, so a fact cannot hold one; mapped to in `Signer.ts`).
- `kalfa/secrets/src/Signer.ts`: searched Effect's `Signature`, `KeyFormat`, `SecureRandom`, `Digest` and `WebCrypto`
  (all used, in this file only), `node:crypto` (refused: the package runs where only WebCrypto exists), npm's `jose` (a
  second crypto stack with its own errors; not used), and today's `packages/fabrika/src/host/signer.ts` (a non-extractable
  key from a key file's text; followed in idea, not imported).
- `kalfa/secrets/src/PublicKeys.ts`: searched `Schema.Uint8ArrayFromBase64Url` (used) and Effect's `Signature.PublicKey`
  (an opaque object, not plain data; not used in the slot).
- `kalfa/secrets/src/SigningKey.ts`: searched `Secret.ts`'s `make` and `Literal` on main (followed; `Literal` moves to
  `Name.ts` so both use one) and Effect's `Signature.Signature` service (the private key is an argument there, so a
  caller would hold it; used only inside `Signer.ts`).
- `signingFromHeld` in `kalfa/secrets/src/Store.ts`: searched the package for a wrapper over a store's ports (none) and
  `Store.make` (used).
- The sign in `kalfa/secrets/src/internal/use.ts`: searched slice 2's `fetch` and its `read` helper (followed: the same
  checks, the same re-raise of a throwing store) and `Effect.fn` with `Effect.annotateCurrentSpan` (used).
- The memory store's `signs` and `publicKeys` in `kalfa/secrets/src/MemoryStore.ts`: searched its own `Shelf` and
  `recorder` (followed) and Effect's `Ref` (not needed; the store already keeps a `Map` behind `Effect.sync`).

## Calls taken

- The ticket is 2053, not 2110: 90% (Doubts).
- Slice 4's parts go to 2101, 2104 and one new ticket; `signingFromHeld` and a declared-only `SigningKey.make` come here:
  80% (Doubts).
- A `PrivateKey` signs by itself over a key that cannot be exported: 80% (Doubts; the probe backs it).
- The sign port answers the public key with the signature, and `versions` becomes `current`: 85%.
- `Rotated` is recorded here, on the first sight of a new version: 75%.
- `publicKey` and `publicKeys` take no proof: 80%. A public key is public, and 2107's checks read it with none.
- "Another algorithm" is told from "no key" by trying the package's other algorithm: 75%. The probe shows an Ed25519
  key fails as RSA and reads as Ed25519; a third algorithm adds one more try.
- No key is kept between signings in `signingFromHeld`: 80%. It matches "nothing kept between fetches", and a sign
  costs well under a millisecond more.
- `Secrets.layer` needs `PublicKeys` always, as 1891's sketch has it, so a fetch-only app provides it too: 85%.
- The memory store never holds a key's text: it takes keys already read: 85%.
- Law ids start at K for the sign, since S1 and S5 are taken on main: 95%.

## Validation

- The tests step runs its new and changed files by path, then `pnpm format`, `pnpm lint` and
  `node oxlint-plugins/law-ids.ts`. The lead, not the box, runs the changed tests and the typecheck once at the end.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`.
- No law needs the real machine, and none is an `.integration.` file.

## Size

1. Sign with a given key, held signing, and the declared generated key: 389 lines (`Signer.ts` 75, `SigningKey.ts` 60,
   `internal/use.ts` 60, `Store.ts` 40, `MemoryStore.ts` 40, `Signature.ts` 25, `PublicKeys.ts` 22,
   `internal/start.ts` 20, `Name.ts` 15, `Secrets.ts` 12, `Recorder.ts` 10, `Errors.ts` 4, `index.ts` 4,
   `Secret.ts` 2), plus the laws and the two lint overrides.

389 product lines, about 3 agent hours, 65% sure. The doubt is the sign's order of read, keep and record and the
held path, which carry most of the laws and may be sent back once. Budget basis: the approved plan priced its
slice 3 at about $12 for tests, $12 for the build and $8 for review on the models the lead runs, at list price, and one
likely send-back at about $12.

Estimate: 4 steps, $44

## New names

- `SigningKey`, `SigningKey.given`, `SigningKey.make`, `SigningKey.Any`, `Signature.rsaPkcs1v15Sha256`, `Signs`,
  `Store.signingFromHeld`, `Signed`, `Rotated`, `PublicKeys`, `keep`, `read`: the protocol's and the ticket's.
- `Signer`: the industry's word for what signs with a private key, as Go's `crypto.Signer`; a code name.
- `PublicKey`, `spki`, `fingerprint`: the standard words (SPKI is RFC 5280's SubjectPublicKeyInfo).
- `Given`, `Generated`, `current`, `KeyRefused`, `AlgorithmName`, `all`, `putKey`: code names inside the package.
- No new domain word: "public key", "signing key", "given" and "generated" are in the glossary. The glossary's Public
  key entry gains one sentence on the `PublicKeys` slot.

## Records

- `kalfa/secrets/GLOSSARY.md`: the Public key sentence.
- `kalfa/secrets/README.md`: signing, public keys, held signing, the key that cannot be exported, and which Effect
  crypto calls the package leans on and how a bump shows (C2 and C3 turn red).
- The lead files the ticket for keep time and readable old keys (title and body in the report), and notes on 2101 that
  `SigningKey.make` is declared and `Rotated` is recorded on a given key's new version.
- A decision record for "a held private key is one that cannot be exported" is the lead's call; this plan writes none.

## What this cannot tell us

- Nothing here was built. The probe ran Effect's crypto by hand; the shape's types were not checked, and no law ran.
- Whether every runtime Secrets will run in (a Cloudflare Worker for `/cloudflare`, a browser tab) imports a PKCS#8
  RSA key as non-extractable the same way. Node 26 does; the Worker's own ticket should run C4 there.
- Whether two processes seeing one new version at once leave two `Rotated` facts on a real ledger. 2107 makes the id
  from the name and the version, so the ledger answers the resend once; the memory slots take both.
- How long a sign takes with a real recorder: one store answer, at most one public-key read and keep, and one ledger
  append.
- Whether a key read in `Signer.read` truly leaves no copy of its bytes in memory: the zeroed buffer is ours, but
  Effect's decoded key under it holds its own copy until it is collected. Nothing in JavaScript can promise more.

## Open questions

None.

## Findings

1. **The brief's ticket number does not match its package.** GitHub issue 2110 is Identity's; this plan treats the
   brief as 2053's last slice (Doubts). The worktree and branch carry 2110 in their names.
2. **The approved plan `.kalfa/quests/kalfa-secrets-sign-PLAN.md` is behind what landed.** It still says four slices
   (slice 2's pull request says three), and its slice-3 law ids S1 to S4 clash with S1 and S5 on main, which the law-id
   check would refuse. This plan uses fresh ids; the old plan file was not edited.
3. **`allowedUnstableApis` in `tsconfig.base.json` has no `effect/crypto/KeyFormat`.** It lists Effect's `Digest`,
   `SecureRandom`, `Signature` and `WebCrypto`. `kalfa/` is not a locked folder, so nothing fails today; the day it is,
   `Signer.ts` needs that entry. Carried over from the approved plan, still true.
