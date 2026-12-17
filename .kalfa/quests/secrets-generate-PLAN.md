# Plan: generate and rotate a generated signing key

Ticket https://github.com/kamp-us/tea-fabrika/issues/2101, with its two comments. Today's tooling, `kalfa/secrets` only. Every path
below was read on `origin/main` at `baf1290`, after https://github.com/kamp-us/tea-fabrika/pull/2751 (per-name locks) and
https://github.com/kamp-us/tea-fabrika/pull/2775 (ledger entries, ticket 2107) merged. The blocker,
https://github.com/kamp-us/tea-fabrika/issues/2053, is closed.

```ts
// The whole idea. Sketch.
const ClientKey = SigningKey.make("identity/client", {
  algorithm: Signature.ed25519,
  sign: MaySignAsClient,
  rotate: MayManageKeys,
  place: "memory",
});

yield * ClientKey.generate.pipe(MayManageKeys.guard(subject, ClientKey.object));
// Effect<PublicKey, NameTaken | StoreCannot | SecretsUnavailable | SecretsRefused, Secrets | RelationshipStore | ...>
yield * ClientKey.rotate.pipe(MayManageKeys.guard(subject, ClientKey.object));
// Effect<PublicKey, SecretMissing | StoreCannot | SecretsUnavailable | SecretsRefused, ...>

// The store's third port. The store makes the key (inside itself, or in our process and writes it at once) and gives back
// only the public key. A key it makes carries a mark; rotate answers Missing for a key without one.
interface Generates<Item, R> {
  generate(item, name, algorithm): Effect<Found<PublicKey> | Taken | Cannot, StoreFailed, R>;
  rotate(item, name, algorithm): Effect<Found<PublicKey> | Missing | Cannot, StoreFailed, R>;
}
```

## The answer

- **Two slices, store side first.** Slice 1: the `generates` port, the mark, `Signer.generate`, the memory store's port and the
  `/test` laws for it. Slice 2: `generate` and `rotate` on the declaration, the start check, `Generated`, its ledger id, spans
  and the README. Each lands whole. About 430 product lines, about 200 lines of `/test` laws, about 1,500 test lines, about 8
  agent hours in all.
- **Some of the ticket is built already**; see "What exists". The new work is generate, rotate, the port, the mark, two errors,
  one fact and its ledger id.
- **Cloudflare is planned out:** it gets no `generates` port. A generated key routed there stops the start with `RouteRefused`
  port `signs`, as today. 85% sure.
- **Comment 2's gap is not folded in.** This ticket does not change `PublicKeys.keep`: generate and rotate call it as it is. 80%.
- **No owner step.** Everything runs on `/memory`, the stand-in `Signer` and real WebCrypto in process. No real key, no
  Cloudflare call.

## Doubts first

Calls under 80%, each my lean while the owner is away:

1. **What `StoreCannot` means (65%).** The protocol names the error and never says when it happens. My lean: the store answered and
   will not do it, and a retry will not help. Reasons `login` (the store's own login does not allow it, which is the gate the
   ticket names) and `algorithm` (the store cannot make a key of this algorithm). The other reading, "a store that has no
   generate port", is already `RouteRefused` at start, so it never reaches a call.
2. **The memory store's generate port needs `Signer` (70%).** So an app that lists `SecretsMemory.store` now provides
   `Signer.layer`, as `Store.signingFromHeld` already makes it do. The other way bundles `Signer.layer` inside
   `SecretsMemory.layer` and changes no types, but then a law can swap the crypto only through the `WebCrypto` reference, and
   the pattern doc says ask for the service and let the edge provide it. Cost: about 15 lines across the test helpers.
3. **An unmarked key answers `Missing kind` to rotate (75%).** The glossary says a signing key is given or generated "for life",
   so a given key at a generated key's item is the other kind. No new reason on `SecretMissing`.
4. **The declaration stops exposing its rotate proof key (75%).** Today `Generated.rotate` is a `Context.Key`
   (`kalfa/secrets/src/SigningKey.ts:91`). The ticket wants `rotate` to be the call. The option keeps its name, `rotate`, as the
   protocol wrote it; the key is held in the closure. No caller reads the field today (only its type law,
   `SigningKey.types.test.ts:82`).
5. **Two slices, not one (70%).** One pull request of about 2,000 lines also works. Two lets the store side be reviewed on its
   own, and the second never waits on a store question.

## What exists

Built by 2053, 2474 (https://github.com/kamp-us/tea-fabrika/pull/2751) and 2107 (https://github.com/kamp-us/tea-fabrika/pull/2775):

| Acceptance line                                                                                   | State                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| When a given signing key shows a new version, Secrets records one `Rotated` when it first sees it | **Built.** `internal/use.ts:159-172`: the first sign of a version reads the kept keys and records `Rotated` when older ones are kept, under the name's lock (`internal/kept.ts`). On the ledger the id `rotated:v:<version>` makes a resend one entry (`LedgerSlots.ts:107-118`). Laws K2, K9, L5. Only a sign sees it; `publicKey` and `publicKeys` record nothing, which the README says. |
| Kalfa has no rotate call for a secret or a given signing key                                      | **Built.** `SigningKey.types.test.ts:132-136` refuses `AppKey.generate` and `AppKey.rotate`.                                                                                                                                                                                                                                                                                                |
| A declaration names the loosest place it accepts; a looser store is `RouteRefused`                | **Built** for both kinds: `internal/start.ts:98-105`, law R4. The client-key law (place memory, 0074) is new.                                                                                                                                                                                                                                                                               |
| `Rotated` holds the name, the store and the version                                               | **Built:** `Recorder.ts:44-49`, law R6. `Generated` is new.                                                                                                                                                                                                                                                                                                                                 |
| Every older version's public key stays readable and an old signature checks                       | **Built** for a given key: the `PublicKeys` slot, `publicKeys`, `Signer.verify`, law L6. New: the same after `rotate`.                                                                                                                                                                                                                                                                      |
| `SigningKey.make(name, { algorithm, sign, rotate, place })`                                       | **Declared only** (`SigningKey.ts:162-191`, "generate and rotate come with their own ticket").                                                                                                                                                                                                                                                                                              |

Not built: `generate`, `rotate`, the `generates` port, the mark, `NameTaken`, `StoreCannot`, `Generated` and its ledger entry,
`Signer.generate`, the memory store's third port, the `/test` laws for it, `RouteRefused` port `generates`, the two spans.

## What I read

- `AGENTS.md`; `.agents/skills/plan/references/design.md`.
- The ticket and both comments; the protocol, https://github.com/kamp-us/tea-fabrika/issues/1752, its ruling comment
  (`Generates { generate(item, algorithm): Effect<StoreVersion, StoreFailed | ItemTaken>; rotate(item, algorithm):
  Effect<Option<StoreVersion>, StoreFailed> }`, the errors list with `NameTaken` and `StoreCannot`, "the store's own login always
  gates them") and the owner's answers on its gaps (issuecomment-7083829451: `Generated` is one of four facts; "if the append
  fails after the store changed, the command reports the key as made and not recorded").
- `kalfa/secrets/README.md`, `GLOSSARY.md`, `package.json`.
- `kalfa/secrets/src/`: `Store.ts`, `SigningKey.ts`, `Signature.ts`, `PublicKeys.ts`, `Recorder.ts`, `Secrets.ts`,
  `internal/start.ts`, `internal/use.ts`, `internal/kept.ts`, `index.ts`, `Errors.ts`, `Name.ts`, `MemoryStore.ts`, `Signer.ts`,
  `CloudflareStore.ts`, `LedgerSlots.ts` whole; `StoreTest.ts` (the `Subject`, `SignsSubject` and M2); the heads and helpers
  of `Sign.test-support.ts`, `Signer.test-support.ts` (`standIn`, `watchedCrypto`), `Fetch.test-support.ts`,
  `LedgerSlots.test-support.ts`, `LedgerRotated.test.ts`, `MemoryStore.test.ts`, `Package.test.ts`, `Errors.test.ts`,
  `Recorder.test.ts`, `SigningKey.test.ts`, `SigningKey.types.test.ts`, `Start.test.ts`.
- `.oxlintrc.json`: max-lines 1,000; `kalfa/secrets/src/Sign.test.ts` is capped at 1,101 and must not grow, so every new law goes
  in a new file.
- Effect 4.1.3, the lockfile's version (`pnpm-lock.yaml:5827`), in `node_modules/effect/dist/crypto/`:
  - `Signature.d.ts:307`: `generateKeyPair(algorithm)`; `Signature.js:388` and `internal/asymmetric.js:166` call
    `subtle.generateKey(params, true, usages)`, so its keys are extractable and their bytes sit in our heap. Not used.
  - `Signature.d.ts:416`: `privateKeyFromCryptoKey(algorithm, cryptoKey)`, "such as a non-extractable one". Used.
  - `Signature.js:176-179`: `rsaPkcs1v15Sha256` generates 3072-bit keys; `internal/asymmetric.js:60-64`: public exponent 65537.
    We match both.
  - `WebCrypto.d.ts:33`: `WebCrypto` is a `Context.Reference<Crypto>`, so a law swaps it with `WebCrypto.layer(stand-in)`.
- `.kalfa/patterns/effect-crypto-through-services.md`: ask for the crypto service, let the edge provide it; a bundled layer is the
  exception.
- Decisions: 0074 (both laptop stores "generate and rotate. Our process makes the key, writes it to the store at once, and gives
  out only the public half"; the client key's place is memory), 0057 (the proof's object), 0105 (the core's Ledger imports).
  Searched `rg -il` for "generate", "rotate", "key rotation", "secrets", "mark" over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. The runbooks hit only Cloudflare token rotation and a deploy, which are not this.
- `.kalfa/quests/secrets-rotated-once-PLAN.md` and `secrets-ledger-PLAN.md`, for the lock and the ids this plan builds on.

## How others do it

| Who                             | Generate and rotate                                                                                                                                                                                                                                                                | What we take                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| HashiCorp Vault, transit engine | `POST transit/keys/:name` makes a key of a named type, not exportable unless asked. `POST transit/keys/:name/rotate` makes a new version under the same name; the latest version signs, older ones still verify. An imported key rotates only when imported with `allow_rotation`. | The whole shape: name, new version, newest signs, old ones check. The mark is our `allow_rotation`: a key put in by hand is never rotated. |
| AWS KMS                         | `CreateKey` with a key spec makes an asymmetric key inside KMS; only `GetPublicKey` gives anything out. Asymmetric keys have no automatic rotation: you make a new key and move the alias. IAM gates every call.                                                                   | The store's own login is the gate; only the public key leaves.                                                                             |
| Google Cloud KMS                | A key holds versions; `CreateCryptoKeyVersion` adds one; for asymmetric keys the caller names the version.                                                                                                                                                                         | A version per key; we keep "newest signs" as the ticket says.                                                                              |
| WebCrypto                       | `generateKey(params, extractable, usages)`: for a key pair, `extractable` applies to the private key; the public key is always exportable.                                                                                                                                         | `Signer.generate` asks for `extractable: false`, so no code of ours can turn the private key into bytes.                                   |
| Elm, Erlang/OTP                 | No key store. The OTP lesson already in use: one owner per name serializes "first time" work (`internal/kept.ts`).                                                                                                                                                                 | Rotate's record and keep run under the name's lock.                                                                                        |

The Vault and KMS rows come from those vendors' pages as I know them; the vendor sites could not be reached from this session,
so they were not read again here. The WebCrypto row was checked against Effect's own use of it, read above.

## The shape

### Store side (slice 1), `src/Store.ts`

```ts
/** The store already holds something at the item: a value, a key put by hand or a key it made. */
export class Taken extends Data.TaggedClass("Taken")<{}> {}

/** The store answered and will not: its own login does not allow it, or it cannot make a key of this algorithm. */
export class Cannot extends Data.TaggedClass("Cannot")<{
  readonly reason: "login" | "algorithm";
}> {}

/** What a store saves with each key it makes. A key put by hand has none, and rotate answers Missing for it. */
export const Mark = Schema.Struct({
  maker: Schema.Literal("kalfa"),
  algorithm: Signature.AlgorithmName,
});

/** The port of a store that makes signing keys. Only the public key comes back. */
export interface Generates<Item, R> {
  readonly generate: (
    item: Item,
    name: SecretName,
    algorithm: Signature.Algorithm,
  ) => Effect.Effect<Found<PublicKey> | Taken | Cannot, Errors.StoreFailed, R>;
  /** A new version at an item that holds a key this store made with a mark of this algorithm. */
  readonly rotate: (
    item: Item,
    name: SecretName,
    algorithm: Signature.Algorithm,
  ) => Effect.Effect<Found<PublicKey> | Missing | Cannot, Errors.StoreFailed, R>;
}

export interface Store<Id extends string, Item, R> {
  // ...as today, plus
  readonly generates?: Generates<Item, R>;
}
// Store.make gains RGenerates = never, and gives Store<Id, Item, RHolds | RSigns | RGenerates>.
```

Rotate's answers, for every store: nothing at the item is `Missing absent`; a value, or a key with no mark, is `Missing kind`;
a mark that names another algorithm is `Missing algorithm`. Generate's: anything held is `Taken`; nothing held (never put, or
taken out) makes a key.

The data key is `maker`, not `by`: the design reference names who acted for what they did. The mark is a Schema so each later
store (keychain, file) writes the same mark beside its key.

### `src/Signer.ts`

```ts
/** Makes a key of the algorithm in WebCrypto that cannot be exported: only its SPKI ever becomes bytes. */
readonly generate: (algorithm: Signature.Algorithm) => Effect.Effect<PrivateKey>;
```

It calls `crypto.subtle.generateKey(params, false, ["sign", "verify"])` on the `WebCrypto` reference, under one
`Effect.tryPromise` with the same `fabrika/no-promises` edge comment `read` has (`Signer.ts:177`). Params: `{ name: "Ed25519" }`,
or `{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 3072, publicExponent: 65537 }`, Effect's own numbers. It
exports the public key as `spki`, wraps the private one with `EffectSignature.privateKeyFromCryptoKey`, and returns
`privateKey(algorithm, spki, sign)` (`Signer.ts:207-223`), so it renders as `read`'s keys do. A failure is a defect, `Broken`,
as in `read`: a key WebCrypto made that cannot be wrapped is a fault under us. Effect's `generateKeyPair` is not used: it makes
extractable keys and holds their bytes.

This serves the memory store, which keeps the key itself. The keychain and file stores (0074) must write bytes, so they will need
a second call that exports PKCS#8 once into a buffer that is zeroed. That is their ticket's.

### Memory store, `src/MemoryStore.ts`

```ts
type Shelved = Data.TaggedEnum<{
  Value: { readonly reveal: (name: SecretName) => Redacted.Redacted<string> };
  Key: { readonly key: Signer.PrivateKey; readonly mark: typeof Store.Mark.Type | undefined };
}>;

// Contents gains:
readonly generate: (item, name, algorithm) => Effect<Found<PublicKey> | Taken, never, Signer.Signer>;
readonly rotate: (item, name, algorithm) => Effect<Found<PublicKey> | Missing, never, Signer.Signer>;

// store gains:
generates: {
  generate: (item: string, name, algorithm) => Contents.use((held) => held.generate(item, name, algorithm)),
  rotate: (item: string, name, algorithm) => Contents.use((held) => held.rotate(item, name, algorithm)),
},
// Store.Needs<typeof store> = Contents | Signer.Signer
```

`putKey` keeps `mark: undefined`, so a hand put over a made key drops the mark with the key (the mark lives with the key, not
the item). Each make counts as a put, so versions go on from the item's count. The memory store never answers `Cannot`: it has
no login and makes both algorithms.

### `/test`, `src/StoreTest.ts`

```ts
export interface GeneratesSubject<Item, R> extends SignsSubject<Item, R> {
  /** A person takes an item's value or key out. */
  readonly remove: (item: Item) => Effect.Effect<void, never, R>;
}
export const generatesSuite: <Item, R>(name: string, subject: GeneratesSubject<Item, R>, options: SuiteOptions) => void;
```

It holds law M3 (below). `MemoryStore.test.ts` runs it twice, as it runs `signsSuite`: once on the stand-in `Signer` with many
runs, once on the real one with a few.

### Core (slice 2)

`src/Errors.ts`:

```ts
export class NameTaken extends Schema.TaggedError<NameTaken, { readonly brand: unique symbol }>()(
  "NameTaken",
  {
    secret: Name.SecretName,
    store: Name.StoreId,
    item: Schema.String,
  },
) {}

export class StoreCannot extends Schema.TaggedError<
  StoreCannot,
  { readonly brand: unique symbol }
>()("StoreCannot", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Literals(["login", "algorithm"]),
}) {}

// RouteRefused.port gains "generates".
```

`src/Recorder.ts`: `Generated`, the same three fields as `Rotated`; `Fact = Fetched | Signed | Rotated | Generated`. `Rotated`'s
doc becomes "met a version newer than the ones kept, or was rotated".

`src/SigningKey.ts`:

```ts
export interface Generated<
  N extends string,
  A extends Signature.Algorithm,
  I,
  J,
> extends SigningKey<A, I> {
  readonly kind: "generated";
  readonly name: N;
  readonly object: `secret:${N}`;
  /** Makes the key at its routed item. Only the public key comes back. */
  readonly generate: Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.NameTaken | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused,
    J | Secrets.Secrets
  >;
  /** Makes a new version under the same name; the newest signs. */
  readonly rotate: Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.SecretMissing | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused,
    J | Secrets.Secrets
  >;
}
```

`SecretsRefused` is in both lists although the protocol's sketch has neither: the ledger can refuse an entry since 2107, and the
sign's list already carries it. 90% sure.

`src/Secrets.ts`: `Use` gains `generate(key, proof)` and `rotate(key, proof)` over `SigningKey.Generated<string, A, any, any>`.

`src/internal/start.ts`: `Routed` gains a third case, so a generated key is never routed without the port:

```ts
export type Routed = Data.TaggedEnum<{
  Secret: Address & { readonly holds: Store.Holds<any, any> };
  Key: Address & { readonly signs: Store.Signs<any, any> };
  Generated: Address & {
    readonly signs: Store.Signs<any, any>;
    readonly generates: Store.Generates<any, any>;
  };
}>;
```

For a signing key the checks run in this order: `signs` (port `signs`), then, for a generated key only, `generates` (port
`generates`), then the place. A given key never needs `generates`.

`src/internal/use.ts`: `keyRoute` takes `Key` or `Generated`, so sign and the public-key reads work for both. Two new uses
(sketch):

```ts
export const generate = (world: World) =>
  Effect.fn("secrets.generate")(function* (
    key: SigningKey.Generated<string, Signature.Algorithm, any, any>,
    proof: Name.Proof,
  ) {
    const routed = yield* generatedRoute(world, key); // dies for a key not declared
    yield* prove(key, proof); // dies for another object, before any store is asked
    const { name, store, unavailable, fromSlot } = about(key, routed);
    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });
    const answer = yield* ask(
      () => routed.generates.generate(routed.item, name, key.algorithm),
      world.context,
      unavailable,
    );
    if (answer instanceof Store.Taken)
      return yield* new Errors.NameTaken({ secret: name, store, item: routed.text });
    if (answer instanceof Store.Cannot)
      return yield* new Errors.StoreCannot({ secret: name, store, reason: answer.reason });
    const publicKey = answer.value;
    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", publicKey.version);
    // Outside the lock: a sign of this version that wins the lock keeps the key, and Generated is still recorded once.
    yield* world.recorder
      .record(new Recorder.Generated({ name, store, version: publicKey.version }))
      .pipe(Effect.mapError(fromSlot));
    yield* world.kept
      .once(name, publicKey.version, world.publicKeys.keep(name, publicKey))
      .pipe(Effect.mapError(fromSlot));
    return publicKey;
  });

export const rotate = (world: World) =>
  Effect.fn("secrets.rotate")(function* (key, proof) {
    // ...route, prove, span, ask routed.generates.rotate; Missing is SecretMissing with its reason, Cannot is StoreCannot.
    // Inside the lock: a sign of the new version that wins it records the same Rotated, so the name gets one, never two.
    yield* world.kept
      .once(
        name,
        version,
        Effect.gen(function* () {
          yield* world.recorder.record(new Recorder.Rotated({ name, store, version }));
          yield* world.publicKeys.keep(name, publicKey);
        }),
      )
      .pipe(Effect.mapError(fromSlot));
    return publicKey;
  });
```

Order, for both: the proof, the store, the fact, the keep, the answer. A failure after the store answered gives no public key,
and `SecretsUnavailable.reason` says which side failed: `StoreFailed` means the store did not change; a slot's failure means the
key was made and not recorded. That is what the command needs for "made, not recorded" (issuecomment-7083829451).

`src/LedgerSlots.ts`: `factEntry` gains `Generated: ({ name, version }) => keys stream, id child(GENERATED, versionId(version))`,
so its id is `generated:v:<version>` and a resend is one entry, as comment 1 asks. `readKeys` already reads only `PublicKey`
entries, so it skips `Generated`. The keeping slots keep only `Signed` (`LedgerSlots.ts:303-325`), so a generate before
`connect` fails `SecretsUnavailable{Unreachable}`; the command generates only once connected (issuecomment-7083829451, point 3).
`PublicKeys.keep` does not change.

### Not in this ticket

- **Cloudflare (85% sure it stays out).** The store only holds and signs nothing (`CloudflareStore.ts:62-75`), so a generated key
  routed there already stops at `RouteRefused` port `signs`. To generate, a Worker would need a Cloudflare API token to write its
  own secret, which is a secret guarding a secret, and each write makes a new Worker version. No caller needs it: the client key
  lives in the keychain or file store (0074), and the GitHub App key is given. A law pins the refusal; nothing is added behind
  the fake fetch.
- `kalfa secrets generate` and `rotate`, the command (the protocol's `/cli`).
- The keychain and file stores and their byte-writing generate.

## One value traced

`ClientKey` above, routed `identity/client` to store `memory`, item `client-key`, on the ledger slots.

1. `ClientKey.generate.pipe(MayManageKeys.guard(...))` gives the proof `{ object: "secret:identity/client" }`.
2. `use.generate`: the route is `Routed.Generated{ store: "memory", item: "client-key", text: "client-key", signs, generates }`;
   the proof's object matches.
3. Span `secrets.generate` gets `kalfa.secrets.name = identity/client`, `kalfa.secrets.store = memory`.
4. The memory port: shelf `client-key` is empty, so `Signer.generate(ed25519)` makes a key WebCrypto will not export. The shelf
   becomes `Key{ key, mark: { maker: "kalfa", algorithm: "ed25519" } }` with 1 put. It answers
   `Found({ version: "1", algorithm: "ed25519", spki })`.
5. The span gets `kalfa.secrets.version = 1`. `Generated{ identity/client, memory, 1 }` is appended to
   `secrets/keys/identity/client` under `generated:v:1`.
6. `kept.once(identity/client, "1", keep)` appends `PublicKey` under `public-key:v:1`.
7. The caller gets `{ version: "1", algorithm: "ed25519", spki }`. Nothing else.
8. Later `ClientKey.rotate`: the shelf holds a marked ed25519 key, so a new key is made, 2 puts, `Found` version `2`. Under the
   lock: `Rotated{ ..., 2 }` under `rotated:v:2`, then `PublicKey` under `public-key:v:2`.
9. `ClientKey.sign(bytes)`: the store signs with version 2; `kept.once` finds 2 kept and does nothing; `Signed{ ..., 2 }` goes on
   `secrets/uses/identity/client`. `publicKeys` gives `[v2, v1]`, and a signature from step 7's key still checks with v1.

## Laws

New ids: `A` for generate and rotate (unused in the package), M3 for the store laws, S6 for the Signer, R7 for the start, L14 for
the ledger, D10 for the errors. Every new law is a new file or a new block in a file under 1,000 lines; `Sign.test.ts` is not
touched.

| Law                                    | Kind           | Inputs                                                       | What holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | -------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M3 generates (`/test`)                 | test, prop     | (g), (r), (a)                                                | Store side, on any subject: generate on (g1), (g2) gives `Found` whose key signs bytes that check against it; on (g3) to (g7) `Taken`, and the item's old key still signs with its old version. Rotate on (r1), (r2) `Missing absent`; (r3), (r4), (r5), (r8), (r9) `Missing kind` and `current` unchanged ("a key put in by hand is never rotated"); (r7) `Missing algorithm`; (r6) `Found` with a new version, `current` is it, the new key signs, and the old public key does not check the new signature. Three rotates give four distinct versions.                                | `generate` answers `Found` over a value (g3); only a key counts as taken (g3); a removed item counts as taken (g2); rotate checks the key's algorithm, not the mark (r4); the mark is kept per item, so a hand put over a made key keeps it (r8); rotate answers `absent` for a value (r3); rotate gives the old version again (r6) |
| S6 generate (`Signer`)                 | test, prop     | (a), drawn bytes                                             | `Signer.generate` gives a key that signs and checks with `verify` against `{ fingerprint(spki), algorithm, spki }`; two calls give two SPKIs; a watched `WebCrypto` sees one `generateKey` with `extractable: false` and usages `sign`, `verify`, no PKCS#8 `exportKey` and no PKCS#8 `importKey`; the RSA key's SPKI decodes to a 3072-bit modulus and exponent 65537; `JSON.stringify`, `String` and `util.inspect` of the key show only its algorithm.                                                                                                                               | `extractable: true`; make the key with Effect's `generateKeyPair` (an export shows up, and the key is extractable); a 2048-bit modulus; return a key object with no rendering guard                                                                                                                                                 |
| A1 generate                            | test, prop     | (g), (a), (n)                                                | Over `Secrets.layer` on memory: generate on (g1), (g2) returns a value whose keys are exactly `version`, `algorithm`, `spki`, equal to the store's `current`; the facts are `[Generated{name, memory, v}]`; the slot holds that one key; a sign after it records `Signed` and no `Rotated`. On (g3) to (g7) it fails `NameTaken{secret, store, item}` with the route's item text, records nothing, keeps nothing.                                                                                                                                                                       | record `Rotated` in place of `Generated`; return the `PrivateKey` or the whole `Found`; skip the keep (the slot is empty); answer `SecretsUnavailable` for `Taken`; record before the store answers (a fact on `Taken`)                                                                                                             |
| A2 rotate                              | test, prop     | (r), (a), (n)                                                | Rotate on (r6) returns the new public key; the facts gain exactly one `Rotated{name, memory, v2}`, and a sign after it adds only `Signed`. On (r1) to (r5), (r7) to (r9) it fails `SecretMissing` with the store's reason and the route's item, records and keeps nothing.                                                                                                                                                                                                                                                                                                              | map `Missing kind` to `absent`; record `Rotated` outside `kept.once` (a sign right after records a second, red here once the keep is also skipped); keep the new key before `Rotated` (order)                                                                                                                                       |
| A3 newest signs                        | test, prop     | (a), (n), drawn bytes                                        | generate, sign, rotate, sign, rotate, sign: three distinct versions, each sign's version is the newest; `publicKeys` is `[v3, v2, v1]`; each signature checks with its own version's key and with no newer one; the facts are exactly `Generated v1, Signed v1, Rotated v2, Signed v2, Rotated v3, Signed v3`.                                                                                                                                                                                                                                                                          | rotate does not keep (the sign records a second `Rotated`); the memory store keeps signing with the first key; `publicKeys` from the store only                                                                                                                                                                                     |
| A4 proof and gate                      | test, prop     | (p), (f)                                                     | A proof for another key's object, and a key not in `declared`, die naming the objects before the port is asked (a spy port counts 0). With the right proof, a store answering `Cannot login` or `Cannot algorithm` gives `StoreCannot` with that reason; no fact, no keep.                                                                                                                                                                                                                                                                                                              | check the proof after the store (count 1); map `Cannot` to `SecretsUnavailable`; take a proof for the `sign` object of another name                                                                                                                                                                                                 |
| A5 failures                            | test, prop     | (f)                                                          | A store that fails gives `SecretsUnavailable{StoreFailed}` and no fact; a store that throws in each of the three ways dies `StoreFailed`; a recorder that fails gives `SecretsUnavailable{RecordFailed}`, keeps nothing, and the store holds the new key (`current` is it); a refusal gives `SecretsRefused`; a keep that fails gives `SecretsUnavailable` and the next sign keeps it.                                                                                                                                                                                                  | keep before recording (a key kept after a failed record); swallow a record failure and return the key; map a refusal to `SecretsUnavailable`                                                                                                                                                                                        |
| A6 races                               | test, prop     | (c)                                                          | (c1) a rotate and a sign of its new version at once leave one `Rotated`; (c2) a generate and a sign of its version at once leave one `Generated` and no `Rotated`; (c3) two names rotate at once and neither waits on the other's lock. Built on a store whose port answers and then waits on a latch, as K9 does.                                                                                                                                                                                                                                                                      | record `Rotated` outside the lock (c1: two); record `Generated` inside the lock (c2: none when the sign wins); one lock for all names (c3)                                                                                                                                                                                          |
| A7 spans                               | test, prop     | (n), (f)                                                     | `secrets.generate` and `secrets.rotate` carry exactly `kalfa.secrets.name`, `kalfa.secrets.store` and, on success only, `kalfa.secrets.version`; the store's own span and the ledger's `ledger.append` are children.                                                                                                                                                                                                                                                                                                                                                                    | drop the version; add `kalfa.secrets.algorithm`; name it `secrets.make`; annotate the version before the store answered                                                                                                                                                                                                             |
| A8 types                               | type           | none                                                         | `generate` and `rotate` have the success and error types above and need `J \| Secrets`; providing the sign proof `I` alone still leaves `J`; `Generated` has no `Context.Key` named `rotate`; a given key still has neither call (kept lines). `Store.make` with `generates` puts its needs in `Store.Needs`; `Store.Needs<typeof SecretsMemory.store>` is `Contents \| Signer`. `catchTag("NameTaken")` and `catchTag("StoreCannot")` compile.                                                                                                                                         | type generate as needing `I`; drop `SecretsRefused`; leave `RGenerates` out of `Store.make`                                                                                                                                                                                                                                         |
| A9 client key                          | test, scenario | the one name 0074 sets; no other input changes what it shows | `SigningKey.make("identity/client", { algorithm: ed25519, sign, rotate, place: "memory" })` routed to memory starts and generates; the same key with `place: "runtime"` stops at `RouteRefused place memory`.                                                                                                                                                                                                                                                                                                                                                                           | skip the place check for generated keys; compare the ranks the other way                                                                                                                                                                                                                                                            |
| R7 start, generated                    | test, prop     | (s)                                                          | A generated key to a store with `signs` and no `generates` is `RouteRefused` port `generates`; to a store with neither (Cloudflare included) port `signs`; to a looser store, after both ports, `place`; a given key to a store with no `generates` builds. The first problem in declared order, as R1.                                                                                                                                                                                                                                                                                 | skip the `generates` check; ask `generates` of a given key too; check `generates` before `signs`; check the place first                                                                                                                                                                                                             |
| L14 ledger                             | test, prop     | (l), (n)                                                     | (l1) a generate leaves `Generated` then `PublicKey` on `secrets/keys/<name>`, under `generated:v:<v>` and `public-key:v:<v>`, the body exactly `_tag`, `name`, `store`, `version`; nothing on the uses stream. (l2) a wrapper that sends each append twice still leaves one of each. (l3) a rotate in one `Secrets.layer` build and a first sign of that version in another over one ledger leave one `Rotated`. (l4) on the keeping slots before `connect`, a generate fails `SecretsUnavailable{Unreachable}` and the memory store holds the new key. `publicKeys` skips `Generated`. | a random id for `Generated` (l2: two); `Generated` on the uses stream; its id from `rotated` (a rotated version and a generated one meet); the keeping slots keep `Generated` (l4)                                                                                                                                                  |
| D10 errors                             | test, prop     | names from (n)                                               | `NameTaken` and `StoreCannot` are tagged errors caught by their tags, encode as exactly their fields, read back equal, and refuse a name or store that is none and a reason off the list; `RouteRefused` reads port `generates`.                                                                                                                                                                                                                                                                                                                                                        | add a `value` field; take any text as a reason; drop `generates` from the port literals                                                                                                                                                                                                                                             |
| R6, E1, D6, SigningKey types (changed) | test and type  | as today                                                     | R6 also covers `Generated` (its fields, its tag, no other tag reads as it). E1: the root gives `NameTaken` and `StoreCannot`. D6: `Store.make` takes three ports. `SigningKey.types.test.ts:82` changes to the new calls.                                                                                                                                                                                                                                                                                                                                                               | as the law's own list                                                                                                                                                                                                                                                                                                               |
| K2, K9, L5 and the rest (kept)         | test           | as today                                                     | The sign's order and the once-per-name lock are unchanged; every helper that starts memory adds `Signer.layer`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | record `Rotated` after the keep                                                                                                                                                                                                                                                                                                     |

No law here runs on the host: no launchd, no Electron, no real process or signal. RSA generation is slow (3072 bits); M3 and S6
draw RSA in a few runs only, and the core laws run on the stand-in `Signer`, which gains a `generate` that counts.

## Generators

- **(g) what the item holds at a generate:** (g1) never put; (g2) put and taken out; (g3) a value; (g4) a key put by hand, same
  algorithm; (g5) a key put by hand, other algorithm; (g6) a made key, same algorithm; (g7) a made key, other algorithm. Every
  class passes the route and proof checks and reaches the store's "is anything held" check.
- **(r) what the item holds at a rotate:** (r1) never put; (r2) taken out; (r3) a value; (r4) a key put by hand, same algorithm,
  which passes an algorithm check on the key and reaches the mark check; (r5) a key put by hand, other algorithm; (r6) a made key
  of this algorithm; (r7) a made key of another algorithm, made under a second name routed to the same item, which reaches the
  mark's algorithm check; (r8) a made key, then a key put by hand over it, which reaches "does the mark go with the key"; (r9) a
  made key, then a value put over it.
- **(a) algorithm:** `rsaPkcs1v15Sha256`, `ed25519`, both drawn in every law that makes a key.
- **(n) names:** the accepted classes of `nameTexture` (one segment, many, digits, 256 characters), so a span, a fact and a ledger
  id each meet the longest name.
- **(p) proofs:** the key's own object; another declared key's object; a key not in `declared`; the sign proof only (type, A8).
- **(f) faults:** the port fails; throws inside the Effect, as a defect, when called; answers `Cannot login`; answers
  `Cannot algorithm`; the recorder fails; the recorder refuses; the keep fails.
- **(c) races:** (c1) rotate with a sign of its version; (c2) generate with a sign of its version; (c3) two names rotate at once.
- **(s) starts:** a generated key to memory; to a store with `signs` only; to a store with `holds` only; to Cloudflare; to a
  store looser than its place; a given key to a store with `signs` only. Declared orders drawn so each problem comes first once.
- **(l) ledger:** (l1) one generate; (l2) a doubling wrapper; (l3) rotate in one build, first sign in another; (l4) keeping slots
  before `connect`.

## Files

| File                                                                                                                                                   | Change                                                                                                          | Product lines expected | Slice |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------- | ----- |
| `kalfa/secrets/src/Store.ts`                                                                                                                           | `Taken`, `Cannot`, `Mark`, `Generates`, `generates` on `Store` and `make`; header says three ports              | 60                     | 1     |
| `kalfa/secrets/src/Signer.ts`                                                                                                                          | `generate`                                                                                                      | 45                     | 1     |
| `kalfa/secrets/src/MemoryStore.ts`                                                                                                                     | the mark on `Key`, `Contents.generate` and `rotate`, the `generates` port                                       | 80                     | 1     |
| `kalfa/secrets/src/StoreTest.ts`                                                                                                                       | `GeneratesSubject`, `generatesSuite` (M3); grows to about 790 lines                                             | 200 (exported laws)    | 1     |
| `kalfa/secrets/src/Signer.test-support.ts`                                                                                                             | `standIn` gains `generate`; `watchedCrypto` watches `generateKey`                                               | test, 50               | 1     |
| `kalfa/secrets/src/MemoryStore.test.ts`                                                                                                                | runs `generatesSuite` twice                                                                                     | test, 30               | 1     |
| `kalfa/secrets/src/SignerGenerate.test.ts`                                                                                                             | new: S6                                                                                                         | test, 180              | 1     |
| `kalfa/secrets/src/Store.types.test.ts`                                                                                                                | D6 with three ports, memory's needs                                                                             | test, 25               | 1     |
| `Fetch.test-support.ts`, `Sign.test-support.ts`, `LedgerSlots.test-support.ts`, `Leak.test-support.ts`, `LedgerKeeping.test.ts`, `Store.types.test.ts` | each start over memory adds `Signer.layer`                                                                      | test, 15               | 1     |
| `kalfa/secrets/README.md`                                                                                                                              | the memory store's third port, the `/test` M3 suite                                                             | prose, 15              | 1     |
| `kalfa/secrets/src/Errors.ts`                                                                                                                          | `NameTaken`, `StoreCannot`, port `generates`                                                                    | 35                     | 2     |
| `kalfa/secrets/src/Recorder.ts`                                                                                                                        | `Generated`, the union, `Rotated`'s doc                                                                         | 15                     | 2     |
| `kalfa/secrets/src/SigningKey.ts`                                                                                                                      | `generate` and `rotate` on `Generated`; the proof key held, not exposed                                         | 40                     | 2     |
| `kalfa/secrets/src/Secrets.ts`                                                                                                                         | `Use.generate`, `Use.rotate`, wired                                                                             | 25                     | 2     |
| `kalfa/secrets/src/internal/start.ts`                                                                                                                  | `Routed.Generated`, the `generates` check                                                                       | 25                     | 2     |
| `kalfa/secrets/src/internal/use.ts`                                                                                                                    | `generate`, `rotate`, `keyRoute` for both cases; grows to about 350 lines                                       | 110                    | 2     |
| `kalfa/secrets/src/LedgerSlots.ts`                                                                                                                     | `GENERATED` and its `factEntry` case                                                                            | 10                     | 2     |
| `kalfa/secrets/src/Generate.test-support.ts`                                                                                                           | new: the declared generated key, its proof key, a spy and a latched generating store, the (g), (r), (f) classes | test, 300              | 2     |
| `kalfa/secrets/src/Generate.test.ts`                                                                                                                   | new: A1 to A5, A7, A9                                                                                           | test, 650              | 2     |
| `kalfa/secrets/src/GenerateRace.test.ts`                                                                                                               | new: A6                                                                                                         | test, 200              | 2     |
| `kalfa/secrets/src/LedgerGenerated.test.ts`                                                                                                            | new: L14                                                                                                        | test, 220              | 2     |
| `kalfa/secrets/src/Generate.types.test.ts`                                                                                                             | new: A8                                                                                                         | test, 80               | 2     |
| `kalfa/secrets/src/Start.test.ts`                                                                                                                      | R7                                                                                                              | test, 90               | 2     |
| `Errors.test.ts`, `Recorder.test.ts`, `Package.test.ts`, `SigningKey.types.test.ts`                                                                    | D10, R6, E1, the rotate lines                                                                                   | test, 110              | 2     |
| `kalfa/secrets/README.md`                                                                                                                              | "Generate and rotate" section; drop "not built yet"; the ledger's `Generated` id; the keeping slots refuse it   | prose, 50              | 2     |
| `kalfa/secrets/GLOSSARY.md`                                                                                                                            | **Mark**                                                                                                        | prose, 3               | 1     |

Product code, slice 1: about 185 lines plus the 200 lines of `/test`. Slice 2: about 260 lines.

## Size

1. **Slice 1, the store side (lands first).** `Store.Generates`, `Store.Mark`, `Signer.generate`, the memory store's port, M3 in
   `/test`, S6, D6, the stand-in's `generate`, `Signer.layer` in the test helpers, the README's store part and the glossary's
   Mark. Nothing outside the laws calls the port yet, and every existing law stays green. About 3 agent hours.
2. **Slice 2, the calls.** The errors, `Generated`, `generate` and `rotate` on the declaration, the start check, the two uses, the
   ledger id, the spans, A1 to A9, R7, L14, D10, the changed laws and the README. About 5 agent hours.

## Glossary

For `kalfa/secrets/GLOSSARY.md`:

**Mark**:
What a secret store saves with each signing key it generates: made by kalfa, with this algorithm. Kalfa rotates only a key with
a mark of the algorithm its declaration names, so a key a person put in by hand is never rotated.
_Avoid_: tag, label, flag, provenance

## What this cannot tell us

- A generate whose record fails leaves a key in the store with no `Generated`. A second generate is then `NameTaken`, and the
  first sign keeps the key without that fact. The ledger never learns the key was made by generate. The command's "made, not
  recorded" report is the only trace.
- A sign that wins the lock while a regenerate (generate after the item was taken out, with older keys still kept) is in flight
  records `Rotated` for the new version beside its `Generated`. Holding the name's lock across the store call would close it, at
  the cost of a second call on `Kept`. Rare, and nothing reads the pair wrongly.
- No real store gates anything here: the memory store has no login, so `StoreCannot` is proved only on a fake port.
- RSA-3072 generation time on CI is not measured; the run counts in M3 and S6 are a guess to tune in the build.
- The Vault and KMS rows were not re-read in this session: their sites were out of reach of this session's network.

## Findings

- Comment 2's gap stays open: a keeping slot's key kept before its `Signed` goes to the ledger without a `Rotated`
  (`kalfa/secrets/src/LedgerSlots.ts:230-234` states it; `:303-318` fills the store only from a later `Signed`). This ticket does
  not change `PublicKeys.keep`, so it is not folded in. It needs its own ticket if it should close before the command's sign-in
  is built.
- `kalfa/secrets/src/Sign.test.ts` sits at its 1,101-line cap in `.oxlintrc.json:99`, so any new sign law must go in another file.
  Not wrong, but the next plan that touches signing should know.

## Unresolved questions

- `StoreCannot` = store refused (login, algorithm)? Lean yes, 65%.
- Memory store needs `Signer` (honest types) vs bundled? Lean needs, 70%.
- Unmarked key on rotate = `Missing kind`, no new reason? Lean yes, 75%.
