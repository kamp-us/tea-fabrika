# @kalfa/secrets

Secrets by name: a value few may read, known to everyone else only by its name. The package so far holds the words a secret store is
built from, the laws every store passes, declaring, routing and fetching a secret, signing with a given signing key, generating and
rotating a generated signing key, three stores, owner-only files (`@kalfa/secrets/file`), memory (`@kalfa/secrets/memory`) and a Cloudflare Worker's secrets
(`@kalfa/secrets/cloudflare`), and the slots that record each use on the ledger (`@kalfa/secrets/ledger`). The words are in
[`GLOSSARY.md`](./GLOSSARY.md).

It imports `@kalfa/config`, `@kalfa/diagnostics` and `@kalfa/ledger`, no other package of this repository, and no telemetry. Only the private file adapter edge uses Node. The core takes from the Ledger only its six error classes, by name
([decision 2775](../../.kalfa/decisions/2775-secrets-core-may-import-the-ledgers-error-classes.md), a law reads every import);
`@kalfa/secrets/ledger` takes the Ledger's root, and the stores take nothing of it. Its laws also import `@kalfa/permissions`, as a
dev dependency only. A failed cleanup can warn without including the path or value.

## Names

`SecretName` is a name such as `transport/turn-key`: lowercase segments of letters and digits with single hyphens, joined by `/`,
a part at most 64 characters and the whole name at most 256. `StoreId` is a store's id in a route, such as `memory` or `env`. `Version` is a store's own label for one
value, or one signing key, that a name has held: not empty, at most 128 characters. Each is a branded text, so a plain text is no
name, and a refusal's message holds no part of the text.

## Declare, route and fetch

```ts
import { Secret, Secrets, SecretsSettings } from "@kalfa/secrets";
import * as SecretsMemory from "@kalfa/secrets/memory";
import { Effect } from "effect";

// Declared once, by the app. `MayFetchSecret` is the app's Permissions class: a Context key whose value, the proof, has an `object` text.
const TurnKey = Secret.make("transport/turn-key", { fetch: MayFetchSecret });

TurnKey.object; // "secret:transport/turn-key", the text the app's guard checks

// Fetched by yielding it, with the app's guard piped on.
const value = yield * TurnKey.pipe(MayFetchSecret.guard(subject, TurnKey.object));
// Redacted<string>; fails SecretMissing | SecretsUnavailable | SecretsRefused (and Denied | PermissionsUnavailable from the guard)

// Wired once. `values` is what the app's own settings group gave for `SecretsSettings.all`.
Secrets.layer({ stores: [SecretsMemory.store], declared: [TurnKey], settings: values });
// Layer<Secrets, RouteMissing | RouteRefused, Recorder | PublicKeys | SecretsMemory.Contents | Signer>
```

```toml
# A route, in the app's settings file: a name to a store and that store's item, one route for each name.
[secrets.routes."transport/turn-key"]
store = "memory"
item = "turn-key"
```

- **A name is written in code.** `Secret.make` takes a literal name: a name typed as plain text, as a union, with a hole of plain text
  or as `any` does not compile, and a name `SecretName` refuses throws when the module that declares it loads.
- **The proof.** The package's code imports nothing of Permissions; only its `Guard*` laws do, and they build a real Permissions proof,
  so a change on either side that breaks the fit turns a Secrets law red. It reads one thing from a proof, its `object`, and that must be
  `secret:<name>`, which `Name.object` writes. A proof made for another object makes the fetch die, naming both objects, before any
  store is asked. So does a secret that is not in `declared`: it is checked by reference, so a copy of the same name is refused.
- **The start check.** `Secrets.layer` checks every declared secret before the first use, in the order they are declared, and fails on
  the first problem: `RouteMissing` for a name with no route, and `RouteRefused` for a route to a store no one listed (`store`), an
  item the store does not read (`item`), or a store without the port the secret needs (`port`, naming `holds`, `signs` or
  `generates`). Two stores with one
  id, or two declarations of one name, are faults in code and die. A declaration listed twice is one. The private route checks below apply even to undeclared names.
- **A fetch** reads the routed item, records `Fetched` with the name, the store and the store's version, and only then gives the
  value, hidden, labeled with the name. A store that cannot answer, or a recorder that cannot write, is `SecretsUnavailable` with that
  failure as its reason (a ledger's failure is that reason as it is), a ledger that will not keep the record is `SecretsRefused`, and
  each reason is also the error's JavaScript `cause`, so a printed error and a failed span's exception name the failure and end at
  the placeholder of its hidden cause (`<redacted>`, or `<redacted:label>` for a labeled one). It gives no value. An item with nothing in it is `SecretMissing`, never an empty value. Nothing is kept
  between fetches. A store that throws instead of failing is a defect of the fetch, and it is re-raised as a `StoreFailed` that holds the thrown error as a hidden cause, so the text it quotes shows nowhere. A fetch is one span, `secrets.fetch`, with `kalfa.secrets.name`, `kalfa.secrets.store` and, on success,
  `kalfa.secrets.version`.
- **`secrets.routes`** is a table from each secret name to its store and item, so a name has at most one
  route. The app reads it as a list of routes, a name that is an array index (such as `7`, not `07`) first. Its JSON Schema is exact, so the editor
  takes what the start takes.

### With Permissions

The app opens a fetch with its Permissions guard, piped on, on the secret's own object. The guard's errors join the fetch's, and its
`RelationshipStore` takes the place of the proof key:

```ts
const value = yield * TurnKey.pipe(MayFetchSecret.guard("person:ann", TurnKey.object));
// fails SecretMissing | SecretsUnavailable | SecretsRefused | Denied | PermissionsUnavailable; needs Secrets | RelationshipStore
```

Secrets records only what a fetch did: `Fetched`, with the name, the store and the version. It records nothing for a refused check,
since no fetch ran. The app records who asked, as its own decision, allowed and refused, with check, record, `provide`, the shape
Permissions' README gives:

```ts
MayFetchSecret.check("person:ann", TurnKey.object).pipe(
  Effect.tap(({ subject, permission, object }) =>
    record({ subject, permission, object, result: "allowed" }),
  ),
  Effect.tapErrorTag("Denied", ({ subject, permission, object }) =>
    record({ subject, permission, object, result: "refused" }),
  ),
  Effect.flatMap((proof) => TurnKey.pipe(MayFetchSecret.provide(proof))),
);
```

The decision comes first, then Secrets' `Fetched`. A proof for another secret passes the check, so its decision reads allowed, and then
the fetch dies, naming both objects, before any store is asked.

## Sign with a given key

```ts
import { Signature, SigningKey } from "@kalfa/secrets";

// Declared once, by the app: a name, an algorithm, the loosest place its private key may sit, and the app's proof key.
const AppKey = SigningKey.given("github/app-key", {
  algorithm: Signature.rsaPkcs1v15Sha256,
  sign: MaySignWith,
  place: "memory",
});

// Used by yielding its call, with the app's guard piped on.
const signed = yield * AppKey.sign(bytes).pipe(MaySignWith.guard(subject, AppKey.object));
// { signature: Uint8Array, version: Version, algorithm: Signature.RsaPkcs1v15 }; fails SecretMissing | SecretsUnavailable | SecretsRefused

yield * AppKey.publicKey; // the public key the store holds now: needs no proof, records nothing
yield * AppKey.publicKeys; // every public key kept for the name, newest first
```

- **A signing key is not a secret.** It has its own declaration and its own port. `Secrets.layer` takes both in `declared`. A fetch of
  a signing key is no call, and a sign of a secret is no call. A route to a store without `signs` is `RouteRefused` with port `signs`,
  and a route to a store whose place is looser than the key accepts is `RouteRefused` with reason `place`.
- **The checks are a fetch's.** A key that is not in `declared`, and a proof made for another object, die before any store is asked.
  `SigningKey.given` throws at call for a name `SecretName` refuses, an algorithm that is none of `Signature.all` and a place that is none
  of the three.
- **What a sign does, in order.** The store signs. The first sign of a version in the process reads the kept public keys: a version not
  kept is kept now, and `Rotated` is recorded first when older ones are kept. Signs of one name that run at once take that step one at
  a time, so a process reads, records and keeps a version once; signs of two names never wait on each other. On the ledger, a second
  `Rotated` for one version, from another process or after a keep that failed, is a resend the ledger answers once. Then `Signed` is
  recorded, and
  only then the signature comes back. A store, a keep or a record that fails gives no signature. A key's text and the signed bytes show
  nowhere: not in a fact, a kept key, a span, a log or an error.
- **A kept public key** holds a version, an algorithm and its SPKI bytes. The `PublicKeys` service is the slot an app fills with its
  ledger, `@kalfa/secrets/ledger`; `SecretsMemory.publicKeys` keeps them in a list for tests. Every version stays readable, so a signature made before a
  replacement still checks, with `Signer.verify`. A key is kept with the store it came from; only the keeping slots use that store, to name it in
  the `Rotated` they send before the key.
- **A version is the fingerprint of the public key**, `sha256:` and the SHA-256 of its SPKI in base64url. It is never a hash of the
  key's text, so a ledger holds nothing to test a guess against.
- **Spans** are `secrets.sign`, `secrets.public-key` and `secrets.public-keys`, with `kalfa.secrets.name`, `kalfa.secrets.store` and,
  on success, `kalfa.secrets.version`, and no other attribute.

## Generate and rotate a generated key

```ts
import { Signature, SigningKey } from "@kalfa/secrets";

// Declared once, by the app: `rotate` is the proof key of its permission to generate and rotate the key.
const ClientKey = SigningKey.make("identity/client", {
  algorithm: Signature.ed25519,
  sign: MaySignAsClient,
  rotate: MayManageKeys,
  place: "memory",
});

yield * ClientKey.generate.pipe(MayManageKeys.guard(subject, ClientKey.object));
// PublicKey; fails NameTaken | StoreCannot | SecretsUnavailable | SecretsRefused
yield * ClientKey.rotate.pipe(MayManageKeys.guard(subject, ClientKey.object));
// PublicKey; fails SecretMissing | StoreCannot | SecretsUnavailable | SecretsRefused
```

- **Only a generated key has these calls.** A given key has neither: a person puts it in and replaces it in its store. The declaration
  holds its `rotate` proof key and does not show it. A generated key signs, and reads its public keys, as a given key does.
- **The route.** A generated key's store needs both `signs` and `generates`: a store without `signs` is `RouteRefused` port `signs`, one
  without `generates` port `generates`, in that order, then the place. The Cloudflare store has neither, so a generated key routed there
  stops the start at port `signs`.
- **The checks are a sign's.** A key not in `declared`, and a proof for another object, die before any store is asked.
- **Generate** makes the key at its routed item, which must hold nothing: an item that holds a value, a key a person put there or a key
  made before is `NameTaken`, naming the secret, the store and the item, and nothing is made. The store's answer is recorded as
  `Generated`, the public key is kept, and only then the public key comes back: its version, its algorithm and its SPKI, never the
  private key.
- **Rotate** makes a new version under the same name, only of a key the store made, with a mark of the key's algorithm: nothing there is
  `SecretMissing` `absent`, a value or a key a person put in by hand (over a made one too) `kind`, and a made key of another algorithm
  `algorithm`. `Rotated` is recorded and the new key kept under the name's lock, so a first sign of the new version that runs at once
  records the same `Rotated`, and the name gets one. The newest version signs, and every older one's public key stays, so an old
  signature still checks.
- **A store that will not** answers `StoreCannot`: `login` when its own login does not allow it, `algorithm` when it cannot make a key of
  that algorithm. A retry will not help.
- **A failure after the store answered** gives no public key. `SecretsUnavailable` with `StoreFailed` means the store did not change; a
  slot's failure, or `SecretsRefused`, means the key was made and not recorded. A second generate is then `NameTaken`, and the first sign
  keeps the key without a `Generated`.
- **Spans** are `secrets.generate` and `secrets.rotate`, with `kalfa.secrets.name`, `kalfa.secrets.store` and, on success,
  `kalfa.secrets.version`, and no other attribute. The store's spans and the ledger's are its children.

### Held keys and the non-extractable key

`Store.signingFromHeld(store)` makes a store that only holds into one that signs: each sign reads the held text into a key, signs and
drops it. Its place is `memory`, since the key is in our process while it signs. The `Signer` service does the reading: it takes a key
as PKCS#8 or, for RSA, PKCS#1 PEM, imports it into WebCrypto as a key that cannot be exported (`extractable: false`, usage `sign`), zeroes
the buffers it decoded, and hands back a `PrivateKey` that shows only its algorithm, its SPKI and a `sign`. The key is frozen, and every
rendering of it, `JSON.stringify` and `util.inspect` included, shows only its algorithm.

### Effect's crypto

`effect/crypto` is unstable. The signer and file adapter use it for key material and public fingerprints.
`Signature.all` holds our algorithms as plain data, and a pinned law checks each name against Effect's value of that name. A bump of
Effect that moves a name, a format or a signature fails that law and the vector laws, which sign a known payload with a known key and
compare the signature byte for byte.

## A store's side

```ts
import { Store } from "@kalfa/secrets";
import { Effect, Schema } from "effect";

const store = Store.make({
  id: "env",
  item: Schema.NonEmptyString,
  place: "store",
  holds: { read: (item: string) => Effect.succeed(new Store.Missing({ reason: "absent" })) },
});
```

`Store.make` gives a store its types from what it is given: its id, the type of its items (as a route's text decodes to them) and
what its three ports need. `Store.Needs` of a store, or of a union of stores, is what they need.

- **`holds`** reads an item, for the secret `name` that was asked for. It answers `Found`, with the value as a `Redacted` that the store has already labeled with that name, and a `Version`, or `Missing`, with a reason:
  `absent` (nothing is there; an empty text is nothing), `kind` (the other kind of secret is) or `algorithm` (a key of another
  algorithm). It fails with `StoreFailed` when the store cannot answer. A store's own client may quote a value it read, so the
  failure holds its cause as a `Hidden.Cause` (`@kalfa/diagnostics/Hidden`), a `Redacted` that no rendering shows and that every
  codec writes as `<redacted>`: make it with `Redacted.make(cause)`, and read it on purpose with `Redacted.value(error.cause)`. A
  cause that is not a `Redacted` does not compile.
- **`signs`**, for a signing key, takes `sign(item, name, algorithm, bytes)` and `current(item, name, algorithm)`. A sign answers `Found` with
  the signature, the version that made it and its public key, or `Missing` with `absent`, `kind` or `algorithm`. `current` answers the
  public key now. A store that signs may hold nothing readable.
- **`generates`**, for a generated signing key, takes `generate(item, name, algorithm)` and `rotate(item, name, algorithm)`. The store makes
  the key inside itself, or in our process and writes it at once, and gives back only its public key. It saves a mark with each key it
  makes (`Store.Mark`: made by kalfa, with this algorithm), so a key a person put in by hand is never rotated. A generate on an item that
  holds anything is `Taken`. A rotate makes a new version only of a key the store made with a mark of the algorithm asked: nothing there
  is `Missing absent`, a value or a key without a mark `Missing kind`, and a mark of another algorithm `Missing algorithm`. Either call
  answers `Cannot` when the store will not and a retry will not help: `login` (its own login does not allow it) or `algorithm` (it cannot
  make a key of that algorithm).
- **`place`** is where a signing key's private key sits while it signs: `store`, `runtime` or `memory`, tight to loose.
- **A port runs in the caller's fiber.** Its spans are children of the use's span, and it sees the caller's tracer and references. The
  services it needs come from the start, unless the caller provides its own copy, which wins, as in Effect's `HttpClient.layerMergedContext`.

## The Recorder

A use of a secret leaves a fact. `Fetched` holds the name, the store and the version of one fetch, and nothing else; `Signed` is the same
for one sign, `Rotated` marks a name that met a version newer than the ones kept or was rotated, and `Generated` a generated key's first
version. Each is a Schema,
so a ledger saves exactly those and refuses a name, a store id or a version that is none. The `Recorder` service takes a fact. A slot of
its own fails with `RecordFailed` when it cannot write, which holds its cause as a `Hidden.Cause`, as `StoreFailed` does; a slot on the
ledger fails with the Ledger's own `Unreachable`, `StorageFailed` or `BadRow`, and is refused with its `AdmissionRefused`, `TooBig` or
`IdReused`. The `PublicKeys` slot fails the same ways, and its read is never refused.

## The ledger

`@kalfa/secrets/ledger` fills both slots from one `RemoteLedger`, so every use is on the ledger before it returns.

```ts
import * as SecretsLedger from "@kalfa/secrets/ledger";

Secrets.layer({ stores, declared, settings }).pipe(Layer.provide(SecretsLedger.layer));
// SecretsLedger.layer: Layer<Recorder | PublicKeys, never, RemoteLedger>
```

- **Two streams for each name.** `secrets/uses/<name>` holds `Fetched` and `Signed`; `secrets/keys/<name>` holds a key's life,
  `Generated`, `PublicKey` and `Rotated`. Keys live apart so a read of the public keys never scans the uses.
- **Ids.** A use's id is its kind and 32 random hex digits, drawn once, before the first send, so two uses are two entries and a
  resent use is one. A key's id is built from its version: `public-key:v:<version>`, `rotated:v:<version>` and
  `generated:v:<version>`. A version that is
  no entry id as it stands (a space, a `/`, a letter past ASCII) is written as `b:` and its UTF-8 bytes in base64url instead. So a
  second `Rotated` of one version, after a failed keep or from another process, is a resend the ledger answers once.
- **Entries.** An entry's type is the fact's tag and its body the fact's own encoding: `_tag`, `name`, `store` and `version`. A
  `PublicKey` body is `name`, `version`, `algorithm` and `spki` in base64url. Secrets sends no metadata, so the stamps fill it.
- **Errors.** A ledger failure is `SecretsUnavailable` with that failure as its reason, so `Effect.catchReason("SecretsUnavailable",
  "BadRow", ...)` takes the broken row a retry cannot help. A refusal is `SecretsRefused`, and the use gives no value or signature. A
  bad entry and a moved head are Secrets' own bugs, so they die. A `PublicKey` entry that does not decode, sits under another id or
  names another secret is a broken row.
- **One name, two stores, one version.** `Rotated` names the store, so a second store answering the same version meets the first
  one's `Rotated` under the same id and is refused, `SecretsRefused` with `IdReused`, on every first sign there. That is a route
  mistake, and the refusal names it.
- **The keeping slots**, `SecretsLedger.keeping`, are for the one signing that comes before any ledger connection: a command's own
  sign-in. Until `Keeping.connect`, they keep each `Signed` and each kept key in memory, under the id each got when kept, and answer
  reads from memory; any other fact fails `Unreachable`, so a generate or a rotate before `connect` fails `SecretsUnavailable` with
  `Unreachable` after the store made the key: a command generates only once connected. `connect` makes both slots strict at once, then sends what was kept, in
  order. A kept key goes as a first sign would keep it: when the ledger holds older keys of its name, `Rotated` goes first, naming the
  store the key was kept from. A failure stays kept, and the next `connect` sends it again under the same id; a refusal is dropped. `connect` never fails:
  what went wrong is on its span, `secrets.connect`, as `error.type`. A command that never connects loses what it kept.

## The memory store

`@kalfa/secrets/memory` is the store `memory`, in the place `memory`. A person puts a value in with `Contents`, and the store reads
it back.

```ts
import * as SecretsMemory from "@kalfa/secrets/memory";

const layer = SecretsMemory.layer({ values: { "app-key": "a value" } }); // Layer<Contents>
```

Each put makes the next version of its item, counted from 1, and so does each key it makes. A seed is what a person had already put,
as version 1. The empty text is nothing. Two builds of one layer share nothing.

It also makes signing keys, with the `Signer`: `Signer.generate` makes a key in WebCrypto that cannot be exported (`extractable: false`),
so only its public key ever becomes bytes. An RSA key is 3072 bits with exponent 65537, as Effect's own. So an app that lists
`SecretsMemory.store` provides `Signer.layer`, as it does for `Store.signingFromHeld`: `Store.Needs<typeof SecretsMemory.store>` is
`Contents | Signer`. The mark goes with the key: a key put by hand over a made one has none. It never answers `Cannot`: it has no login,
and it makes keys of both algorithms. `SecretsMemory.recorder` is a recorder that keeps every fact in order, and
`Recorded` reads them.

## The file store

Choose `file` in your own configuration file. The item must match the secret name exactly. Use the same
`SecretsSettings.all` values for the two layers, with the absolute user configuration home the app resolved
from its home override or its dot folder under `HOME`.

```toml
[secrets.private-routes."identity/client"]
store = "file"
item = "identity/client"

[secrets.file]
dir = "keys"
```

```ts
import { SecretName, Secrets } from "@kalfa/secrets";
import * as SecretsFile from "@kalfa/secrets/file";
import { Layer } from "effect";

const live = Secrets.layer({
  stores: [SecretsFile.store],
  declared: [ClientKey],
  settings: values,
}).pipe(Layer.provide(SecretsFile.layer({ home, settings: values })));

// A person can use this file name to install a given key or a secret.
const leaf = yield * SecretsFile.filename(SecretName.make("identity/client"));
```

Supply the recorder, the public key slot and the signer as usual. A key must allow the `memory` place.
The store works alone. There is no automatic switch to another store. The two settings above accept only the
user file. Project files, flags and environment variables cannot set them. The start refuses a name in both
route tables, a personal store (`file`, or the reserved `keychain`) in `secrets.routes`, or any other store in
`secrets.private-routes`.

The folder defaults to `keys` under the configuration home. An absolute path can point elsewhere. Relative
paths must stay under that home. Provide the parent directories first. Generate creates the last folder if needed.
The file name is the lowercase SHA-256 hex of the UTF-8 public name followed by `.key`. A file holds the exact
UTF-8 value, including whitespace, or a supported PEM signing key. Empty means absent. Replace a value by renaming
a fresh private file over it. Its version uses the opened file's device, inode and change and modification times.
Use a local filesystem with stable file IDs, precise timestamps, exclusive creation, hard links and atomic rename.

Use mode `700` on the folder and `600` on its files. Own both. Keep links out of the path and protect the
parents against replacement by other users. On macOS remove extra access grants, including inherited grants.
Windows requires a protected access list with your user as owner and only your user granted access.
The store checks metadata through the system's ACL listing on macOS and Windows PowerShell on Windows.
It refuses an object whose protection it cannot confirm. The repair hint is on the `StoreFailed` reason.

Generate writes a marked key in a private sibling, syncs and closes it, then links it into place without
replacing an existing file. The prefix `kalfa-key-` is reserved for these records. Only marked keys can rotate.
Rotation and replacement of an empty file reserve a `.lock` sibling, recheck the original and rename the new file
over it. The lock coordinates store writers. Avoid hand edits while they work. Someone running as you can change
the files. After an abrupt stop, check which version is current before retrying. Once all writers are stopped,
remove only leftover `.lock` and `.tmp` siblings. A leftover link to the new file prevents reads until removed.
The file sync does not guarantee the directory change survives a power loss.

## The Cloudflare store

`@kalfa/secrets/cloudflare` is the store `cloudflare`. It reads a Worker's secrets on the env of the Worker version that runs, and it
imports no other kalfa package and no Cloudflare package. It only holds: it signs nothing, so a route of a signing key to it stops the
start with `RouteRefused` port `signs`. The app's Worker hands it its env and its running version once, and declares a
`version_metadata` binding for that.

```ts
import * as SecretsCloudflare from "@kalfa/secrets/cloudflare";
import { env } from "cloudflare:workers";

const AppKey = Secret.make("github/app-key", { fetch: MayFetchSecret });

Secrets.layer({ stores: [SecretsCloudflare.store], declared: [AppKey], settings }).pipe(
  Layer.provide(SecretsCloudflare.layer({ env, version: env.CF_VERSION_METADATA })),
);

// route: name = "github/app-key", store = "cloudflare", item = "GITHUB_APP_KEY"
```

- **The item** is the secret's binding name on the Worker, such as `GITHUB_APP_KEY`: a JavaScript identifier in ASCII, as Cloudflare's
  config asks. A secret's own name pasted there, such as `github/app-key`, stops the start with `RouteRefused` reason `item`.
- **The owner sets the value** with `wrangler secret put GITHUB_APP_KEY` or the dashboard. Neither shows it again, and no agent sees it.
- **The version** of every value is the running Worker version's id. Cloudflare keeps no version for one secret, but each change to a
  secret makes a new Worker version, so a rotation shows in the ledger as a new version from the first fetch after it. A code-only
  deploy shows a new version too, for a value that did not change. An id `Version` refuses is a broken runtime, so `layer` dies.
- **What reads `Missing absent`**: no binding of that name, the empty text, and any binding that is not text, such as a KV binding, a
  JSON variable or the version binding itself.
- **A plain text variable** of that name reads the same as a secret: to a Worker there is no difference. Cloudflare refuses both under
  one name in one version, so put a key in a secret, never a variable.
- **Each fetch reads the env again**: the store keeps nothing. A read that throws dies as `StoreFailed`, as any store's does.

## The store laws

`@kalfa/secrets/test` gives `suite(name, subject, { runs, timeout })`: the laws every store passes. A runner says how to make an
empty store of its own kind and how a person puts a value into it. A store that passes them answers as every other one does: a
value is read back byte for byte and hidden, each put is a new version, an item never put is `Missing absent`, and no answer shows
a value.

The subject's `versions` says what a version labels: `"each item"`, whose version moves only with its own puts and take-outs, as the
memory store's does, or `"whole store"`, one version for every item at once, as a Cloudflare Worker version is.

`signsSuite` holds the laws of a store that signs (M2), and `generatesSuite` those of a store that makes keys (M3): a generate on an item
that holds nothing makes a key that signs and checks, one on an item holding anything is `Taken` and changes nothing, and a rotate gives a
new version only to a made key of the algorithm asked, refusing nothing, a value, a key put by hand and a made key of another algorithm
for the reasons above.

## What never shows a value

A value is a `Redacted` from the moment a store hands it out. Nothing this package makes holds it as text: not an answer's display,
a fact, the contents of the memory store, a log line or a span. A failure's cause may quote a value, so it is a `Hidden.Cause`
and no rendering of the failure, its properties or the error under it shows it. That holds through every codec: `Schema.toCodecJson` of a
failure, alone or inside an `Exit`, writes the cause as `<redacted>`, so a failure that crosses a socket carries no cause.
