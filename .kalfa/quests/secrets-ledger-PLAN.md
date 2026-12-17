# Plan: Secrets records each use on the ledger

Ticket https://github.com/kamp-us/tea-fabrika/issues/2107, with its comment's added Done-when line. Today's tooling: `kalfa/secrets`
only, nothing in `kalfa/ledger` (another lane works there, ticket 2087). Every path below was read on `origin/main` at `2981ae3`.

```ts
// The whole idea. Sketch.
// @kalfa/secrets/ledger fills both slots from one RemoteLedger.
SecretsLedger.layer; // Layer<Recorder | PublicKeys, never, RemoteLedger>

// Each name has two streams. A use is a random id made once; a key's life is an id from the version.
// secrets/uses/github/app-key   Fetched  fetched:4f1c...   Signed  signed:9a07...
// secrets/keys/github/app-key   PublicKey public-key:v:1   Rotated rotated:v:2   PublicKey public-key:v:2

// The Done-when line: a keep that fails after Rotated is written. The next sign sends the same Rotated again,
// under the same id with the same body, and the Ledger answers it as a resend: one Rotated on the stream.
```

## The answer

- **A new entry point, `@kalfa/secrets/ledger` (`src/LedgerSlots.ts`).** It fills `Recorder` and `PublicKeys` from one
  `RemoteLedger`, and gives the keeping recorder for the `kalfa` command's own sign-in. It uses only the root exports of
  `@kalfa/ledger`.
- **The fix for a second `Rotated` is the entry id, as the brief says.** `Rotated` and a kept public key take ids built from the
  version, on a stream named for the secret. A second `Rotated` after a failed keep, or from a second process, is a resend the Ledger
  answers once. The order inside a first sign stays read, `Rotated`, keep, as K2 pins (`.kalfa/quests/secrets-rotated-once-PLAN.md`).
- **The core's errors take the Ledger's own classes.** `SecretsUnavailable`'s reason gains `Unreachable`, `StorageFailed` and
  `BadRow`, and a new `SecretsRefused` carries `AdmissionRefused`, `TooBig` or `IdReused`. That means the core imports the Ledger's
  error classes, as decision 0091 lets Permissions and Identity do. This needs a decision record: see "Doubts first".
- **`Generated` moves to https://github.com/kamp-us/tea-fabrika/issues/2101,** still open, with its id rule fixed here:
  `child("generated", <version id>)` on the keys stream, the same rule as `Rotated`.
- **Size:** about 300 product lines, about 1,300 test lines, three slices, about 8 agent hours.

## Doubts first

1. **Secrets' core imports the Ledger's error classes (85% sure, needs the owner's record).** The owner ruled that every package wraps
   a failed Ledger as `<Package>Unavailable` with the Ledger's failure as its `reason` (issue 1870, posted on Secrets' protocol,
   https://github.com/kamp-us/tea-fabrika/issues/1752#issuecomment-7083189112). Decision 0091 settled the same clash for Permissions
   and Identity: an entry point cannot widen the core's error type, and copies give two names for one fault. Secrets is not one of
   the five packages 0091 covers, and the protocol's entry-point table still says the core imports only `@kalfa/config`. My lean
   applies 0091's reasons to Secrets, as "a stated principle covers every case it fits" asks. The build writes it as a new decision,
   `0105-secrets-core-may-import-the-ledgers-error-classes.md`, with the adr skill, and rewords 0091's line "Program and Transport are
   not covered" to point to it. The owner could still say no, so it goes to them before the build.
2. **The keeping recorder also keeps the public key (75%).** A sign's first step reads and keeps public keys, so before any connection
   the keeping layer must answer both slots. It keeps the key in memory too and appends it, before the `Signed` entry, at connect. The
   ticket only names the `Signed` entry. The other way, a pre-connect key that is never written, loses a fact the gateway may need.
3. **Version ids: plain when the version fits an entry id, encoded when not (70%).** Every store we have makes versions that fit
   (`1`, `sha256:<base64url>`, a Worker version's UUID), but `Version` allows any text up to 128 characters, and a law takes spaces and
   `=` (`kalfa/secrets/src/Secrets.test-support.ts:168`). Narrowing `Version` to the entry id alphabet would be simpler, but it walks back
   that law's choice, so I left `Version` alone.

## What I read

- Ticket 2107 and its comment; https://github.com/kamp-us/tea-fabrika/issues/1752 and its comments (the protocol, the 1870 note, the
  owner's answers in comment 7083829451); https://github.com/kamp-us/tea-fabrika/issues/1870, 1850 and 1864's comments.
- `kalfa/secrets/src/internal/use.ts` (whole), `internal/kept.ts`, `internal/start.ts`, `Secrets.ts`, `Recorder.ts`, `PublicKeys.ts`,
  `Errors.ts`, `Name.ts`, `Secret.ts:18-30`, `SigningKey.ts:36-58`, `MemoryStore.ts:185-228`, `Package.test.ts:1-130`,
  `Sign.test.ts:156-240` (K2 and its faults), `Sign.test-support.ts:195-290` (`tracedMemory`, `slots`), `Secrets.test-support.ts:30-200`,
  `README.md`, `GLOSSARY.md`.
- `.kalfa/quests/secrets-rotated-once-PLAN.md`: K9, the per-name lock, and its Finding 1, which this ticket closes.
- `@kalfa/ledger`, read only: `src/index.ts`, `Ledger.ts` (`RemoteLedger`, `append`, `read`), `EntryId.ts` (`EntryId`, `EntryName`,
  `child`), `Errors.ts` (the five refusals, three failures, `Refusal`, `Failure`), `Entry.ts`, `Settings.ts`, `MemoryLedger.ts:1-60` and
  `:483-560` (`layer(settings, admissions)`), `internal/checks.ts:297-313` (`decide`: same id, same type and an equal body is a resend;
  metadata takes no part), `LedgerMiddleware.ts:1-120` (`wrapRemote`), `LedgerAdmission.ts:1-60`, `GLOSSARY.md`.
- Prior art in the repo: `kalfa/ci/src/CI.ts:95-115` (`fromLedger`: refusals to `CiRefused`, failures to `CiUnavailable`, `BadEntry`
  and `RevisionConflict` die), `kalfa/ci/src/Errors.ts:72-95`, `kalfa/ci/src/Fact.ts:7` and `:82-103` (ids by `child`, and a fact under
  another id is a broken row), `kalfa/permissions/src/Errors.ts:1-40`, `kalfa/permissions/src/Package.test.ts:135-215` (law L1: the core
  imports only the Ledger's error classes, read by `oxc-parser`).
- Decisions 0091, 0076, 0078, 0098 (and issues 2544, 2501 and 2559, all open: no per-package lint mechanism yet), `layer-rules.json:446-462`,
  `boundary-rules.json:79-82`, `package.json:14` (`lint:oxlint` runs with `--disable-nested-config`).
- Patterns: `effect-errors-keep-their-cause.md`, `effect-swallowed-failures-leave-a-trace.md`, `effect-crypto-through-services.md`,
  `effect-state-and-time.md`.
- Effect 4.1.3 (`pnpm-lock.yaml:373`), in `kalfa/secrets/node_modules/effect/src`: `Random.ts:50` (the default is `Math.random`),
  `Effect.ts:5144` (`catchReason`). oxlint 1.90.0's schema has `allowImportNames`.
- Searches: `rg -il "Unavailable|Refused"`, `rg -il "secrets"`, `rg -il "entry id|EntryId|resend|idempoten"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Every hit above was read; the rest were about other packages.

## How others do it

| Who                                                                                           | What they do                                                                                                                            | What we take                                                                                                           |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Event stores (EventStoreDB's idempotent append by event id; recalled, not looked up)          | The writer names the event; the same id again in the same stream is not kept twice.                                                     | The Ledger already does this (`checks.ts:297`). Our part is to make the id from what makes the fact the same.          |
| Stripe's `Idempotency-Key`, Kafka's idempotent producer (recalled)                            | A key fixed before the first try, reused on every retry.                                                                                | `Fetched` and `Signed` ids are made once per use, before the append.                                                   |
| The transactional outbox; Phoenix's JS client buffers pushes until a channel joins (recalled) | Keep what you could not send, send it in order once connected, ids make the resend safe.                                                | The keeping recorder.                                                                                                  |
| Erlang/OTP                                                                                    | One process owns the state and answers one message at a time.                                                                           | The keeping layer's state is one `SynchronizedRef`, as `kept.ts` already holds the kept versions.                      |
| Elm                                                                                           | No answer: Elm has no store or retry of its own.                                                                                        | Nothing.                                                                                                               |
| This repo: CI (`kalfa/ci/src/CI.ts:105`)                                                      | `fromLedger` maps refusals to `CiRefused`, failures to `CiUnavailable`, and lets `BadEntry` and `RevisionConflict` die; ids by `child`. | The same split and the same `child` ids.                                                                               |
| This repo: decision 0091 and Permissions' L1                                                  | The core may import the Ledger's error classes by name and nothing else; a law reads the imports.                                       | The same, for Secrets.                                                                                                 |
| Ticket 1864's ruling                                                                          | A random id only where a repeat cannot happen or does no harm.                                                                          | `Fetched` and `Signed` are one fact per use, so each use is new. A key's life is not, so it is built from the version. |

## The shape

### The core's errors and slots (`src/Errors.ts`, `src/Recorder.ts`, `src/PublicKeys.ts`)

```ts
// src/Errors.ts. Sketch.
import {
  AdmissionRefused,
  BadRow,
  IdReused,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";

export class SecretsUnavailable extends Schema.TaggedError<
  SecretsUnavailable,
  { readonly brand: unique symbol }
>()("SecretsUnavailable", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Union([StoreFailed, RecordFailed, Unreachable, StorageFailed, BadRow]),
}) {
  override readonly cause = this.reason;
}

/** The Ledger will not keep a use's entry. The use gives no value and no signature. */
export class SecretsRefused extends Schema.TaggedError<
  SecretsRefused,
  { readonly brand: unique symbol }
>()("SecretsRefused", {
  secret: Name.SecretName,
  store: Name.StoreId,
  reason: Schema.Union([AdmissionRefused, TooBig, IdReused]),
}) {
  override readonly cause = this.reason;
}

/** What a slot fails with when it cannot write or read: its own failure, or the Ledger's. */
export type SlotFailure = RecordFailed | Unreachable | StorageFailed | BadRow;
/** What a slot fails with when the Ledger will not keep what it wrote. */
export type SlotRefusal = AdmissionRefused | TooBig | IdReused;
```

```ts
// src/Recorder.ts and src/PublicKeys.ts. Only the error types change.
readonly record: (fact: Fact) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;
readonly keep: (name, key) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;
readonly read: (name) => Effect.Effect<ReadonlyArray<typeof PublicKey.Type>, Errors.SlotFailure>;
```

`RecordFailed` stays: it is the failure of a slot that is not a ledger, it is in the owner's sketch of `PublicKeys` (comment
7083829451, answer 2), and every law that injects a slot fault uses it. A read cannot be refused, so `read` has no refusal.

`internal/use.ts`: `about`'s `unavailable` becomes one `fromSlot` that matches by tag, as CI's `fromLedger` does:

```ts
// Sketch.
const fromSlot = (error: Errors.StoreFailed | Errors.SlotFailure | Errors.SlotRefusal) =>
  Match.value(error).pipe(
    Match.tags({
      AdmissionRefused: (reason) => new Errors.SecretsRefused({ secret: name, store, reason }),
      TooBig: (reason) => new Errors.SecretsRefused({ secret: name, store, reason }),
      IdReused: (reason) => new Errors.SecretsRefused({ secret: name, store, reason }),
    }),
    Match.orElse((reason) => new Errors.SecretsUnavailable({ secret: name, store, reason })),
  );
```

`Secrets.Use`, `Secret.Secret` and `SigningKey`'s `sign` gain `SecretsRefused` in their error type. `publicKey` and `publicKeys` do not:
neither writes.

### The entry point (`src/LedgerSlots.ts`, exported as `./ledger`)

```ts
// Sketch.
import { child, EntryId, EntryName, RemoteLedger, Revision, type Failure, type Refusal } from "@kalfa/ledger";

/** The streams of one secret name: its uses, and its keys' life. The prefixes differ and the name follows whole, so no two names share a stream. */
const uses = (name: SecretName) => `secrets/uses/${name}`;
const keys = (name: SecretName) => `secrets/keys/${name}`;

/**
 * A version as part of an entry id: `v:<version>` when the version is an entry id already, else `b:` and the base64url of its UTF-8
 * bytes, cut in parts of at most 200 and joined by `child` (base64url's alphabet is a name's). `child` keeps it in 255 characters and
 * never makes two versions one id.
 */
const versionId = (version: Version): EntryId => /* ... */;

const ids = {
  key: (version: Version) => child(EntryName.make("public-key"), versionId(version)),
  rotated: (version: Version) => child(EntryName.make("rotated"), versionId(version)),
  // 2101 adds: generated: (version) => child(EntryName.make("generated"), versionId(version)),
  use: (tag: "fetched" | "signed") => /* Random: four 32-bit draws as 32 hex digits */ Effect<EntryId>,
};

/** A fact or a key as the entry it is kept as: its type is its tag, its body its own encoding. No metadata: stamps fill that. */
const toEntry: (fact: Recorder.Fact) => { stream: string; id: Effect<EntryId>; entry: NewEntry };
const keyEntry: (name: SecretName, key: PublicKey) => { stream: string; id: EntryId; entry: NewEntry };
// key body: { name, version, algorithm, spki } with spki as base64url, PublicKey's own encoding.

/** A Ledger error as a slot's: failures and refusals pass as they are; a bad entry, a moved head and an empty type list are Secrets' bugs. */
const fromLedger: (error: Refusal | Failure) => Effect.Effect<never, Errors.SlotFailure | Errors.SlotRefusal> =
  Match.type<Refusal | Failure>().pipe(
    Match.tag("BadEntry", Effect.die),
    Match.tag("RevisionConflict", Effect.die),
    Match.orElse(Effect.fail),
  );

/** Both slots on one ledger. A read keeps each `PublicKey` entry of the keys stream, in order; one that does not decode, sits under
 *  another id than its own, or names another secret is `BadRow`. */
export const layer: Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys, never, RemoteLedger>;

/**
 * The keeping recorder, for the one signing before any connection: the client key's signing of the command's own sign-in. Until
 * `connect`, it keeps `Signed` facts and kept keys in memory and answers reads from them; any other fact fails `Unreachable`. `connect`
 * makes both slots strict at once, then appends what was kept, in order, each under the id it was given when kept.
 */
export class Keeping extends Context.Service<Keeping, {
  readonly connect: Effect.Effect<void, never, RemoteLedger>;
}>()("@kalfa/secrets/ledger/Keeping") {}

export const keeping: Layer.Layer<Recorder.Recorder | PublicKeys.PublicKeys | Keeping>;
```

The keeping layer's state, one `SynchronizedRef`:

```ts
// Sketch.
type State = Data.TaggedEnum<{
  Keeping: { readonly pending: ReadonlyArray<Pending> };
  Connected: { readonly ledger: RemoteLedger["Service"]; readonly pending: ReadonlyArray<Pending> };
}>;
interface Pending {
  readonly stream: string;
  readonly id: EntryId;
  readonly entry: NewEntry;
}
```

`connect`: switch to `Connected` first, so every use after it is strict. Then send each pending entry once, in order. `Placed` drops it.
A refusal drops it too, since a retry never helps. A failure keeps it pending, so the next `connect` sends it again under the same id,
and the Ledger answers that once. `connect` never fails: each failure or refusal is written on its own span, `secrets.connect`, as
`error.type`, the way `effect-swallowed-failures-leave-a-trace.md` asks. A command that never calls `connect` loses its pending entries,
which the protocol allows (issue 1752: the gateway's own record of the sign-in is the one trusted).

### Calls, each mine to make

- **Two streams per name, `secrets/uses/<name>` and `secrets/keys/<name>` (80%).** The gateway reads a client's public keys on every
  connection (protocol, "public halves": carry messages, job 7). With one stream, that read would scan every `Signed` entry of the key.
  Keys apart also leave room for an expected-revision check later. Stream names follow CI's `ci/<repository>`.
- **The id is the version; the name is in the stream (90%).** Ticket 1864 ruled an entry's full name is its stream plus its id, so
  "built from the name and the version" holds. The cost: the id alone does not say the name.
- **The entry type is the fact's tag, and the body is the fact's own encoding (90%),** as CI does (`kalfa/ci/src/Fact.ts:82-88`). A key's
  type is `PublicKey`. Laws R5 and R6 already pin each fact's encoding.
- **A random id from Effect's `Random`, not `SecureRandom` (85%).** An id must be unique, not secret, and the README keeps `effect/crypto`
  in `src/Signer.ts`. 128 bits from `Math.random` across processes makes a repeat negligible, and a law can pin it with `Random.withSeed`.
  `effect-crypto-through-services.md` asks for Effect's crypto services for "a random id", but it is written for `next/`.
- **A key entry under another id, or naming another secret, is `BadRow` (70%),** as CI's `fromEntry` treats a fact under another id
  (`kalfa/ci/src/Fact.ts:99-103`). Skipping it instead would let a forged key in the stream read as a gap.
- **The import line is held by the layer rules, and the names by a law.** The rows in `layer-rules.json` and `boundary-rules.json` are
  lint (`pnpm lint:layers`). Which names the core takes from the Ledger needs `allowImportNames` in `no-restricted-imports`, which
  oxlint 1.90 has, but the root config runs with `--disable-nested-config` and decision 0098 forbids growing the root file. Per-package
  lint is issue 2544, still open. So the names are a law (L13), as Permissions' L1 is. Once 2544 lands it becomes a lint rule.
- **Is anything here a setting?** No. The stream names are a protocol between processes, and the id rule must be the same everywhere or
  dedupe breaks.

## One value traced

`github/app-key`, routed to `memory`. Version `1` is kept; a person puts a new key, version `2`. One process. The ledger answers the
first `PublicKey` append for `2` with `StorageFailed`.

1. Sign A asks the store: signature, version `2`, its public key.
2. `kept.once(name, "2", first)` takes the name's lock. `first` reads `secrets/keys/github/app-key` with types `["PublicKey"]`: `[v1]`.
3. `v1` is not `2` and the list is not empty, so `record(Rotated{name, memory, 2})` appends to the keys stream under `rotated:v:2`.
   The Ledger places it at revision 2.
4. `keep(name, key2)` appends `PublicKey` under `public-key:v:2`. The Ledger answers `StorageFailed`.
5. `fromLedger` passes it on; `fromSlot` makes `SecretsUnavailable{reason: StorageFailed}`. `once` marks nothing. Sign A gives no
   signature and writes no `Signed`.
6. Sign B: the store answers version `2` again. `once` runs `first` again. The read gives `[v1]` again.
7. `record(Rotated{name, memory, 2})` appends under `rotated:v:2` with the same body. `decide` finds the id with an equal body and type:
   `Resent`, revision 2 again. Nothing new is kept.
8. `keep` appends `public-key:v:2`: placed at revision 3. `once` marks `2`.
9. `record(Signed)` appends to `secrets/uses/github/app-key` under `signed:<32 hex>`. Sign B returns the signature.

The keys stream holds `PublicKey v1, Rotated 2, PublicKey 2`: one `Rotated`. Today's memory recorder would hold two.

## Laws

All new laws are `it.effect.prop` with `SEED` from `Secrets.test-support.ts` and 200 runs unless the row says why not. Each runs on
`@kalfa/ledger/memory`'s `layer`, handed in as `RemoteLedger`, sometimes through a wrapper built from the root API in the test support.
Each prop law counts the classes it reached and a `reached` law checks each class was hit, as K9 does.

| Law                                  | Kind           | Inputs                                                         | What holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                |
| ------------------------------------ | -------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1 entries                           | test, prop     | (n), (u)                                                       | A fetch leaves one `Fetched` on `secrets/uses/<name>`; a sign leaves one `Signed` there; a first sign of a version leaves `PublicKey` on `secrets/keys/<name>`, and a new one after an older is kept leaves `Rotated` then `PublicKey`. Each body is the fact's encoding, exactly `_tag`, `name`, `store`, `version` (a key: `name`, `version`, `algorithm`, `spki`). Two uses leave two entries. A wrapper that sends each append twice still leaves one each. A guard that denies writes nothing.                                                                           | a constant use id per name (two uses, one entry); the key and `Rotated` on the uses stream; `Rotated` after the keep (K2's order on the ledger); a body with an extra key; a use recorded before the guard's answer                             |
| L2 unavailable                       | test, prop     | (f), (w)                                                       | A Ledger failure at each append or read gives `SecretsUnavailable` with that very reason, its `cause` is the reason, `Effect.catchReason("SecretsUnavailable", "BadRow", ...)` catches the broken row alone, no value or signature comes back, and nothing after the failing step is appended.                                                                                                                                                                                                                                                                                | map `BadRow` to `StorageFailed`; wrap a Ledger failure in `RecordFailed`; return the value when the `Fetched` append fails; append `Signed` after a failed keep                                                                                 |
| L3 refused                           | test, prop     | (q), (w)                                                       | An admission that refuses (`MemoryLedger.layer(settings, [Refuse])`), a size limit the entry is over (`limits.bytes` drawn under the entry's size), and a key under its id with another SPKI each give `SecretsRefused` with that reason; `cause` is the reason; `catchReason("SecretsRefused", "TooBig", ...)` compiles and catches; no value or signature. A wrapper that answers `BadEntry` or `RevisionConflict` dies.                                                                                                                                                    | a refusal mapped to `SecretsUnavailable`; `BadEntry` mapped to `SecretsRefused`; the value returned after a refused `Fetched`                                                                                                                   |
| L4 bad rows                          | test, prop     | (b)                                                            | A key entry that does not decode, sits under another id, or names another secret makes a first sign and `publicKeys` fail `SecretsUnavailable{BadRow}`. Entries of other types on the keys stream are skipped by the read's types.                                                                                                                                                                                                                                                                                                                                            | skip a body that does not decode; take a key under any id; skip the name check                                                                                                                                                                  |
| L5 rotated once (the Done-when line) | test, prop     | (r), (p), (y), (l)                                             | (r1) keeps that fail one to three times after `Rotated`, then succeed: one `Rotated` on the keys stream, one `PublicKey`, and the sign after them returns. (r2) two `Secrets.layer` builds over one ledger race first signs of a new version: one `Rotated`, one `PublicKey`. (r3) a keep fails in process A, then process B signs: one `Rotated`. (r4) two names each rotate to version `2` at once: each name has its own `Rotated`. Order inside each stream: `Rotated` before `PublicKey`.                                                                                | a random `Rotated` id per use (r1, r2, r3 red); a random key id (r2: two `PublicKey`); a time or a process tag added to `Rotated`'s body (IdReused, r1 red); one keys stream for every name with the id from the version alone (r4: `IdReused`) |
| L6 old keys                          | test, prop     | (n)                                                            | Sign with key 1, put key 2, sign: a fresh `Secrets.layer` over the same ledger gives `publicKeys` `[v2, v1]`, `v1`'s SPKI is key 1's, and `Signer.verify` checks the first signature with it.                                                                                                                                                                                                                                                                                                                                                                                 | read the keys from the process's memory, not the ledger; keep only the newest key                                                                                                                                                               |
| L7 spans                             | test, prop     | (n)                                                            | `ledger.append` is a child of `secrets.fetch` or `secrets.sign`; `ledger.read` a child of `secrets.sign` (first sign) and `secrets.public-keys`.                                                                                                                                                                                                                                                                                                                                                                                                                              | record in a forked fiber; run the append under `Effect.withParentSpan` of the layer's span                                                                                                                                                      |
| L8 stamps                            | test, prop     | (n)                                                            | Wrapped with `LedgerMiddleware.wrapRemote` and a stand-in stamp for Identity, each entry read back carries the stamp's slot; Secrets sends no metadata; no body has a field for who or when.                                                                                                                                                                                                                                                                                                                                                                                  | add `at` to a body; send `metadata: { sender }`                                                                                                                                                                                                 |
| L9 keeping                           | test, prop     | (k)                                                            | (k1) sign, never connect: the sign succeeds, nothing is appended, nothing fails. (k2) sign, connect: `PublicKey` then `Signed`, once each. (k3) connect through a wrapper that keeps the append but answers `Unreachable` (a lost answer), then connect again: one `Signed`, same id both times. (k4) a fetch before connect fails `SecretsUnavailable{Unreachable}` with no value. (k5) after connect, a sign on a failing ledger fails. (k6) a refusal at connect drops that entry, the next is still sent, `connect` succeeds, and `secrets.connect` carries `error.type`. | make the id at flush, not when kept (k3: two `Signed`); keep every fact before connect (k4); stay keeping after connect (k5); stop the flush at the first refusal (k6)                                                                          |
| L10 version ids                      | test, prop     | (v)                                                            | `versionId` is plain for a version that is an entry id and encoded otherwise; every accepted version gives a valid `EntryId`; two different versions never give one id; `rotated`, `public-key` and a use id never meet.                                                                                                                                                                                                                                                                                                                                                      | drop the `v`/`b` marker (a version `b:<x>` meets another's encoding); escape by replacing bad characters with `_` (two versions meet)                                                                                                           |
| L11 leak                             | test, prop     | (e)                                                            | No entry, body or metadata, holds the value, the signed bytes or the signature, in any of the forms `Leak.test-support.ts` searches.                                                                                                                                                                                                                                                                                                                                                                                                                                          | put the signature's length and first byte in `Signed`; put the value's fingerprint in `Fetched`                                                                                                                                                 |
| L12 types                            | type           | none                                                           | `SecretsLedger.layer` needs exactly `RemoteLedger`; `keeping` needs nothing; `Keeping.connect` needs `RemoteLedger`; `fetch` and `sign` fail `SecretMissing \| SecretsUnavailable \| SecretsRefused`; `publicKeys` has no `SecretsRefused`; `Effect.catchReason("SecretsRefused", "IdReused", f)` removes only that case.                                                                                                                                                                                                                                                     | ask for `Ledger` in `layer`; add `SecretsRefused` to `publicKeys`                                                                                                                                                                               |
| L13 imports                          | test, scenario | the files at head; no generated input says what a file imports | Core files import from `@kalfa/ledger` only `AdmissionRefused`, `TooBig`, `IdReused`, `Unreachable`, `StorageFailed`, `BadRow`, by name; `LedgerSlots.ts` imports the Ledger's root and nothing else of this repository; `MemoryStore.ts` and `CloudflareStore.ts` import no Ledger; no dynamic import. Copy of Permissions' L1.                                                                                                                                                                                                                                              | import `RemoteLedger` in `use.ts`; import `@kalfa/ledger/memory` in `LedgerSlots.ts`; `import * as Ledger` in `Errors.ts`                                                                                                                       |
| P1, E1, D1, D2, G1, S5, D8 (changed) | test and type  | as today                                                       | P1: three dependencies (`@kalfa/ledger` added), `oxc-parser` a dev dependency, a `./ledger` export to `./src/LedgerSlots.ts`. E1: the root gives `SecretsRefused`. D1, D2, G1: the error unions gain `SecretsRefused`. S5: its classes gain the Ledger's three failures, and an S5 twin holds `SecretsRefused`'s cause.                                                                                                                                                                                                                                                       | drop `./ledger`; leave `SecretsRefused` out of the root; drop its cause line                                                                                                                                                                    |
| K2, K2b, K2c, K9 (kept)              | test           | as today                                                       | One sign's order on the memory slots is unchanged: read, `Rotated`, keep, `Signed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | record `Rotated` after the keep                                                                                                                                                                                                                 |
| layers                               | lint           | `pnpm lint:layers`                                             | A row `kalfa-secrets-ledger` (layer 3, paths `kalfa/secrets/src/LedgerSlots*.ts`, imports `kalfa-secrets`, `kalfa-ledger`); the `kalfa-secrets` row adds `kalfa-ledger`; `boundary-rules.json`'s `kalfa-secrets` adds `kalfa-ledger`.                                                                                                                                                                                                                                                                                                                                         | import `@kalfa/permissions` in `LedgerSlots.ts`                                                                                                                                                                                                 |

Not reachable: a plant where Secrets makes a new id on a resend of the strict path. Secrets never resends there; the transport does,
with the id it was handed, and the Ledger's own laws hold its answer. L9 (k3) is where Secrets itself resends, and it holds the id there.

## Generators

- **(n) a use.** A drawn name (`nameTexture`), a secret or a signing key, a value or bytes (`valueTexture`, `bytesClasses`), and a step
  count of 1 to 4 uses.
- **(u) use mix.** Fetches and signs in a drawn order, with one or two versions.
- **(f) a Ledger failure.** `Unreachable`, `StorageFailed` or `BadRow`, made with a drawn cause text.
- **(w) where it fails.** The `Fetched` append, the `Signed` append, the keys read, the `Rotated` append, the `PublicKey` append. Each
  passes every step before it and reaches only its own.
- **(q) a refusal.** An admission that refuses entries whose stream starts with `secrets/`; a `limits.bytes` drawn between the
  smallest metadata-free entry and the entry's own size; a key entry under `public-key:v:<version>` put first by the law with another
  SPKI (passes the id rule and reaches the Ledger's body check).
- **(b) a bad key row.** Appended first by the law on `secrets/keys/<name>` with type `PublicKey`: (b1) a body that does not decode;
  (b2) a body that decodes, under another id (passes decode, reaches the id check); (b3) a body under its own id that names another
  secret (passes decode and the id check, reaches the name check).
- **(r) a rotation.** (r1) to (r4) as L5 says, the number of failed keeps drawn 1 to 3.
- **(p) processes.** 1 or 2 `Secrets.layer` builds, 2 to 6 racing fibers each.
- **(y) yields.** A `RemoteLedger` wrapper that runs 0 to 3 `Effect.yieldNow()` before each call, the read at least 1, as K9's slots do.
- **(l) how a keep fails.** Not kept and answered `StorageFailed`, or kept and answered `Unreachable` (a lost answer).
- **(k) keeping.** (k1) to (k6) as L9 says.
- **(v) versions.** An entry id of 1 to 128 characters; a version with a space, `=`, `/` or a letter past ASCII; 128 characters of a
  four-byte letter (the longest encoding); a version that reads `b:<x>` for some other version's encoding `x`; pairs that differ in one
  character.
- **(e) leak.** `valueTexture`'s classes (c) to (f), and bytes from `bytesClasses`, as X13 uses them.

## Files

| File                                                                                                          | What changes                                                                                                                                                    | Product lines expected    |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `kalfa/secrets/src/LedgerSlots.ts`                                                                            | new: streams, `versionId`, ids, entries, `fromLedger`, `layer`, `Keeping`, `keeping`                                                                            | about 220                 |
| `kalfa/secrets/src/Errors.ts`                                                                                 | imports the six Ledger error classes; `SecretsUnavailable`'s reason widens; `SecretsRefused`; `SlotFailure`, `SlotRefusal`                                      | about 35                  |
| `kalfa/secrets/src/Recorder.ts`, `src/PublicKeys.ts`                                                          | the slots' error types                                                                                                                                          | about 4                   |
| `kalfa/secrets/src/internal/use.ts`                                                                           | `fromSlot` in place of `unavailable` for the slots; the `ask` path keeps `StoreFailed`                                                                          | about 20 net              |
| `kalfa/secrets/src/Secrets.ts`, `src/Secret.ts`, `src/SigningKey.ts`                                          | `SecretsRefused` in the error unions of `fetch` and `sign`                                                                                                      | about 6                   |
| `kalfa/secrets/package.json`                                                                                  | `@kalfa/ledger` dependency, `oxc-parser` dev dependency, `./ledger` export                                                                                      | 3                         |
| `layer-rules.json`, `boundary-rules.json`                                                                     | the rows above (root files until issue 2501 moves them; decision 0098 allows that)                                                                              | about 8                   |
| `.kalfa/decisions/0105-secrets-core-may-import-the-ledgers-error-classes.md`                                  | new, with the adr skill, once the owner says yes                                                                                                                | 0 (prose)                 |
| `.kalfa/decisions/0091-...md`                                                                                 | the "Program and Transport are not covered" line points to 0105                                                                                                 | 0 (one line)              |
| `kalfa/secrets/README.md`                                                                                     | the imports line; a "The ledger" section (streams, ids, errors, keeping); "What a sign does, in order" drops "until ticket 2107"; the Recorder section's errors | 0 (prose, about 40 lines) |
| `kalfa/secrets/GLOSSARY.md`                                                                                   | **Keeping recorder**                                                                                                                                            | 0 (prose)                 |
| `kalfa/secrets/src/LedgerSlots.test-support.ts`                                                               | new: the ledger wrappers (fail, refuse, lost answer, resend, yield), the stand-in stamp, readers of both streams                                                | 0 (about 300 test lines)  |
| `kalfa/secrets/src/LedgerSlots.test.ts`                                                                       | new: L1 to L4, L6 to L8, L10, L11                                                                                                                               | 0 (about 550)             |
| `kalfa/secrets/src/LedgerRotated.test.ts`                                                                     | new: L5                                                                                                                                                         | 0 (about 200)             |
| `kalfa/secrets/src/LedgerKeeping.test.ts`                                                                     | new: L9                                                                                                                                                         | 0 (about 200)             |
| `kalfa/secrets/src/LedgerSlots.types.test.ts`                                                                 | new: L12                                                                                                                                                        | 0 (about 60)              |
| `kalfa/secrets/src/Package.test.ts`                                                                           | P1, E1, and L13                                                                                                                                                 | 0 (about 90 changed)      |
| `kalfa/secrets/src/Errors.test.ts`, `Secret.types.test.ts`, `SigningKey.types.test.ts`, `Guard.types.test.ts` | S5 and its twin, D1, D2, G1                                                                                                                                     | 0 (about 60 changed)      |

Not touched: anything in `kalfa/ledger/`, `internal/kept.ts`, `Sign.test.ts`, `SignRace.test.ts`, `MemoryStore.ts` (its recorder keeps
every fact, a repeated one too, as it says).

## Size

1. **The core's errors and slot types.** `Errors.ts`, the slot types, `fromSlot`, the unions, the decision 0105 file and 0091's line,
   `package.json`'s dependency, the layer rows, L12's error half, L13, P1, E1, D1, D2, G1, S5. Green with no ledger use yet. About 2
   agent hours.
2. **The strict slots.** `LedgerSlots.ts`'s `layer`, `versionId`, the test support, L1 to L8, L10, L11, the `./ledger` export, the README
   section. L5 is written first and is red on a random `Rotated` id. About 4 agent hours.
3. **The keeping recorder.** `Keeping`, `keeping`, L9, the glossary word, the README's keeping lines. About 2 agent hours.

Checks for each: `nice -n 15 pnpm exec vitest run kalfa/secrets/src/<files>`, then at the end `nice -n 15 pnpm exec turbo run test
typecheck --filter=@kalfa/secrets`, `pnpm lint` (the layer rows), `nice -n 15 pnpm exec turbo run test typecheck --affected`.

## Glossary

For `kalfa/secrets/GLOSSARY.md`:

**Keeping recorder**:
The recorder for the one signing that comes before any ledger connection: a command's own sign-in. It keeps that use's entry, lets the
signature come back, and appends the entry once, as soon as the ledger connects. Every other use is recorded before it returns.
_Avoid_: buffer, outbox, queue, offline recorder

No other new word. "Stream", "entry id" and "resend" are the Ledger's words, used as its glossary has them.

## What this cannot tell us

- **Two processes, two new versions, nothing kept.** Each reads an empty keys stream, so neither records `Rotated`. Ids stop a second
  `Rotated`, not a missing one. An expected-revision check on the keys stream could close it; keys have their own stream so that stays
  open. Not in this ticket.
- **One name routed to two stores in two processes, with one version.** `Rotated`'s body holds the store, so the second process's
  `Rotated` is `IdReused`, and every first sign of that version there fails `SecretsRefused`. The ticket's id rule makes this so. A
  version is the key's fingerprint for held keys, so it happens when one given key sits in two stores of one app. Lean: accept it; the
  refusal is loud and names the clash. See the questions.
- **A lost answer on the strict path leaves an entry for a use that failed.** The Ledger kept `Signed`, the answer was lost, and the
  sign gave no signature. That is how any at-least-once append behaves; "only a use that succeeded is recorded" holds for what the
  caller saw, not for every entry.
- **A real remote ledger.** Every law runs on the memory ledger and wrappers. The transport (decision 0076) is not built, so its latency
  and its own resends are not tested here.
- **The `kalfa` command itself** (https://github.com/kamp-us/tea-fabrika/issues/2109) is not built. L9 tests the keeping recorder on
  its own.
- **`Generated`** is not built (issue 2101). Its id rule is written here and not tested.

## Findings

1. **Finding 1 of `.kalfa/quests/secrets-rotated-once-PLAN.md` closes here**, on the ledger. The memory recorder (`MemoryStore.ts:216`)
   still keeps a second `Rotated` after a failed keep, by its own doc. Nothing reads the memory recorder outside tests, so I left it.
2. **The protocol's entry-point table is behind.** Issue 1752's table says the core imports `@kalfa/config` only; the package has imported
   `@kalfa/diagnostics` too since the hidden cause, and after this ticket the Ledger's error classes. The table is on a closed issue; the
   README is the live record and this PR updates it.

## Unresolved questions

For the owner:

- Secrets' core imports Ledger error classes, like 0091? Yes → decision 0105.

For the lead:

- One name, two stores, same version → `SecretsRefused` forever there. Accept, or put the store in `Rotated`'s id?
- Keeping layer also keeps the public key pre-connect. OK?
