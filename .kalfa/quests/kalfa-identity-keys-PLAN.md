# Plan: @kalfa/identity, a project's keys, signed and applied in one pure value (ticket 2110)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2110, the first build ticket of `@kalfa/identity`. It has no blockers.
Its parent is the settled protocol, https://github.com/kamp-us/tea-fabrika/issues/1766, with the owner's answers on its
gaps (https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950) and decisions 0022, 0085, 0086 and 0091. Words: `kalfa/identity/GLOSSARY.md`. The folder holds only that glossary on main today, so this plan is the whole
ticket, one pull request that says `Closes #2110`.

This is the second try. The first, https://github.com/kamp-us/tea-fabrika/pull/2408, was built and reviewed, then
closed unmerged. Its branch `origin/fabrikalfa/kalfa-identity-keys` shares no history with main. Its product code is
sound and its review found no blocking fault, so this plan keeps its design and rewrites what main no longer has: the
custom lint, the layer test and the mutation guard were cut by https://github.com/kamp-us/tea-fabrika/issues/2610, and
each package now owns its own parts (decision 0098). `## What changes from PR 2408` lists each difference.

The owner already said yes to `@noble/curves` for a synchronous Ed25519 check. 2.4.0 is still its latest release
(published 2026-08-27, npm, read 2026-11-30), with one dependency, `@noble/hashes` 2.4.0. Neither is in
`pnpm-lock.yaml` or the catalog today.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
import { Change, Project, Signed } from "@kalfa/identity";

// A Signer is a key id and a sign function. Secrets (or a test) makes it; Identity never sees a private key.
const created =
  yield *
  Signed.make(
    Change.Created.make({ project, human, device: deviceId, sheet: sheetId }),
    deviceSigner,
  ); // Effect<Signed, E, R>: the signer's own error and needs, and one span, identity.sign

const started = Project.created(created); // Result<Project, ChangeRefused>, no Effect
const laptop =
  yield * Signed.make(Change.Granted.make({ project, key: laptopId, kind: "human" }), deviceSigner);
const next = Result.flatMap(started, (p) => p.apply(laptop)); // Result<Project, ChangeRefused>

// Signed holds the exact text that was signed:
// {"_tag":"granted","project":"p1","key":"ed25519:<43 characters>","kind":"human"}\n
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build.

- **A key of kind `human` cannot revoke itself (70%).** Same call as PR 2408, and the review held it: nothing in 1766 or
  in decisions 0022, 0070, 0085 and 0086 rules on it. It keeps one fact true: a human always holds at least one key of
  kind `human` until a recovery. The cost: a human with one device cannot take that device out alone; the sheet (ticket 2114) can. Changing it later is one rule and one law, and no stored signature depends on it yet.
- **The timing law's line is 1,000 ms on the CI runner for a cold apply of 100 entries (75%).** The first build measured
  178 to 255 ms on a laptop and 169 ms in the review's one run. This plan adds a point check per new key (`## Calls
  taken`), which should add well under 20 ms. The line is far above both, so the law catches a wrong library or a check
  per key per change and does not flake. The pull request gives the measured number. If it is above 250 ms, the lead
  says so on the ticket before 2111 starts (the first build already did once:
  https://github.com/kamp-us/tea-fabrika/issues/2110#issuecomment-7248751473).
- **This pull request cannot pass `pnpm lint` alone (90% sure it fails).** `lint:boundaries` runs code-graph with
  `"libraryRoots": ["next", "kalfa"]`, and code-graph refuses a package under a library root that no library names
  (its rule B11, `library-undeclared`, read in its installed `dist/index.js`). So `kalfa/identity/package.json` needs a
  row in the root `boundary-rules.json`. The brief puts that file in another lane, so the edit is not planned here:
  open question 1.

## What changes from PR 2408

Kept as built: the ids, the seven kinds, the three changes and their exact bytes, `Signed` and the `Signer`, the check
order, the cascade, the reasons, strict verify, the span, and the timing law. The code on that branch is the starting
point; the laws-and-build step may copy it file by file and change only what this list says.

1. **Package setup copies Secrets and the Ledger as they are on main.** A `test` script, a `vitest.config.ts` that
   exports `@kalfa/quality/vitest`'s `base`, and Secrets' `tsconfig.json` with its Effect language service rules. PR
   2408 had no `test` script and no vitest config, so `turbo run test` would never have run its laws.
2. **The import rules are a test, not lint.** PR 2408 held L1 and L2 in two `.oxlintrc.json` overrides. Main's
   `.oxlintrc.json` is four lines and `lint:oxlint` runs with `--disable-nested-config`, so a package cannot scope its
   own `no-restricted-imports`. Permissions holds the same kind of rule as a law in its own `Package.test.ts`, reading
   imports with `oxc-parser` (`kalfa/permissions/src/Package.test.ts`, L1). This plan copies that shape.
3. **No layer test.** `oxlint-plugins/layers.test.ts` is gone. Identity imports no kalfa package in this slice, and its
   folder is not under `layer-rules.json`'s `roots`, so `lint:layers` does not reach it. 2111 adds the Ledger import
   and the layer row (decision 0091).
4. **A project is frozen at runtime** (the review's finding 2). The arrays and every `Key` are frozen, and the
   constructor refuses a call that does not carry a module-private token. New law A5.
5. **A key id must be a real Ed25519 public key** (the review's last note: a sheet or a granted key that is no curve
   point was let in). New classes (x) and (y). `## Calls taken` says why now.
6. **R1 reaches the plant it claimed and missed** (the review's finding 3): new class (z), a client key revoked by name
   before its granter is revoked.
7. **The glossary's Revoke line matches the cascade** (the review's finding 5): only client kinds go out with their
   granter.
8. **Test support split per module** (decision 0098): keys and signers in one file, histories and the model in
   another.
9. **Test signing uses Node's own Ed25519** (`node:crypto` `sign`, native), so generators stop paying for noble's slow
   pure-JS sign. PR 2408's slowest laws took 10 to 12 s and had their counts cut for it. Only the check under test runs
   noble. It also means every law checks noble's verify against a second implementation's signatures.

## How others do it

- **Keybase's sigchain** (from memory, not fetched): each device holds its own key, and every device key is an equal
  root that can add another device. Revoking a device revokes the keys it made for itself and never the other device
  keys. Each link signs exact bytes, and a reader checks every link from the first. That is this plan's shape: equal
  roots of kind `human`, a cascade to the client keys a key let in, and `Project.created` as the first link. Decision
  0022 names Keybase and Apple for the same rule.
- **SSHSIG and JWS** (from memory, not fetched): both sign exact bytes and keep them, so the checker never rebuilds
  the bytes from a parsed value. Here `Signed` keeps the exact text. SSHSIG also adds a namespace, so one key's
  signature for one use cannot be replayed for another (`## Findings`, item 1).
- **RFC 8785, JSON canonicalization** (from memory): it sorts keys. Decision 0085 fixed another rule, schema order plus
  a line feed, so this plan keeps schema order and checks it on read: a body counts only when reading it and writing it
  back gives the same text.
- **Erlang/OTP** (from memory): `public_key:verify/4` is a plain synchronous call. The check here is too.
- **Elm** (from memory): `update` is a total function that returns the next model, and a refusal is a `Result`. That
  is `apply`, as `.kalfa/patterns/effect-pure-domain-returns-result.md` describes.
- **noble-curves 2.4.0**, read from its packed tarball (`abstract/edwards.js` and `.d.ts`):
  - `ed25519.verify(sig, msg, publicKey, { zip215: false })` is synchronous. With `zip215: false` it decodes points
    strictly (y below 2^255 - 19) and refuses a small-order public key (`if (!zip215 && A.isSmallOrder()) return false`).
    It checks the cofactored equation.
  - It throws on a signature or key of the wrong length (`abytes`) and answers `false` for a bad point.
  - `ed25519.Point.fromBytes(bytes, zip215)` decodes a point and throws if it is none; `isSmallOrder()` is on the point.
    `ed25519.utils.isValidPublicKey` decodes only and does not refuse small order, so this plan does not use it.

## Searched first

- Ticket 2110 and both comments, PR 2408's body and its review comment, and the earlier plan
  (`git show origin/fabrikalfa/kalfa-identity-keys:.kalfa/quests/kalfa-identity-keys-PLAN.md`).
- Issue 2610 (closed: which tooling went), 2501 and 2544 (open: per-package layer and lint rules, not on main), 2559
  (open), 2111 and 2118 (the next Identity tickets, open).
- Decisions 0022, 0024, 0047, 0063, 0070, 0074, 0085, 0086, 0091, 0098 and 0100, read whole.
  `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `.kalfa/research` for
  "noble|ed25519", "exact bytes|line feed|schema-ordered|schema order" and "revoke|recovery sheet|equal root". Every hit
  was read. None names a library. `effect-crypto-through-services.md` is for `next/` and asks for Effect's crypto
  services, which are async; the ticket asks for a synchronous pure-JS check, so `internal/ed25519.ts` says why in its
  doc block.
- Main's package shapes: `kalfa/secrets`, `kalfa/ledger` (its one outside dependency, `fast-sha256` 1.3.0, held exact
  in its own `package.json`, not the catalog) and `kalfa/permissions` (a core with no kalfa import but the Ledger's
  errors, its `Package.test.ts` with P1, P2 and L1). `kalfa/quality/src/vitest/Base.ts` and `Depth.ts`.
- Root config on main: `.oxlintrc.json`, `package.json`'s `lint:*` scripts, `boundary-rules.json`,
  `layer-rules.json`, `turbo.json`, the root `vitest.config.ts` (it finds `kalfa/*/vitest.config.ts` by glob, so no
  root edit for tests), `scripts/typecheck.ts` (`pnpm -r typecheck`, so no root edit for types).
- Secrets on main: `SigningKey.sign` answers `{ signature, version, algorithm }` and needs `Secrets`;
  `PublicKeys.PublicKey` keeps an SPKI. The `Signer` here wraps that without importing it.
- Versions in `pnpm-lock.yaml` and the catalog: `effect` 4.1.3 with the repo's patch, `@effect/vitest` 4.1.3,
  `vitest` 5.1.2, `oxc-parser` 0.157.0. In Effect 4.1.3's `dist/Schema.d.ts` I confirmed `TaggedStruct`,
  `toTaggedUnion`, `fromJsonString`, `decodeUnknownResult`, `makeFilter`, `Uint8ArrayFromBase64Url` and `TaggedError`,
  and `effect/encoding`'s `Base64Url`. PR 2408 type-checked against the same version.

## The shape

### The package

```text
kalfa/identity/
  package.json            private; dependency @noble/curves 2.4.0, exact; peer effect
  tsconfig.json           as Secrets' and Permissions' (they are the same file)
  vitest.config.ts        exports @kalfa/quality/vitest's base, as Secrets' does
  README.md               the calls, the bytes, the check order, the key id, where keys go, strict verify, T1's number
  GLOSSARY.md             exists; gains Change and Signer; Created and Revoke lines fixed
  src/
    index.ts              the root entry point
    Ids.ts                ProjectId, HumanId, KeyId, fromPublicKey, publicKey
    Key.ts                Kind, Origin, State, Key, Human
    Change.ts             Created, Granted, Revoked, Change; text and read, the exact bytes
    Signed.ts             Signed, Signer, make (the one Effect and the one span)
    Project.ts            Project: created, apply, key; frozen
    Errors.ts             ChangeRefused and its reasons
    internal/ed25519.ts   the one file that imports @noble/curves: isKey and verifies
```

`package.json`, a sketch:

```json
{
  "name": "@kalfa/identity",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "typecheck": "tsc --noEmit -p ."
  },
  "exports": { ".": "./src/index.ts", "./package.json": "./package.json" },
  "dependencies": { "@noble/curves": "2.4.0" },
  "peerDependencies": { "effect": "catalog:" },
  "devDependencies": {
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "effect": "catalog:",
    "oxc-parser": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:"
  },
  "engines": { "node": ">=26" }
}
```

### Ids

```ts
// a sketch
const NAME = /^[A-Za-z0-9_-]{1,64}$/u; // fits a Ledger stream name and entry id later
export const ProjectId = Schema.String.check(Schema.isPattern(NAME)).pipe(Schema.brand("@kalfa/identity/ProjectId"));
export const HumanId = Schema.String.check(Schema.isPattern(NAME)).pipe(Schema.brand("@kalfa/identity/HumanId"));

// "ed25519:" and the 32 bytes in base64url, 43 characters, no padding. Three checks, in order:
// the pattern; decode and write back gives the same text (class (u)); the 32 bytes are a strict
// Ed25519 point that is not of small order (classes (x) and (y)), by internal/ed25519.ts's isKey.
export const KeyId = Schema.String.check(Schema.isPattern(KEY), writesBack, isAKey).pipe(Schema.brand("@kalfa/identity/KeyId"));
export const fromPublicKey: (bytes: Uint8Array) => KeyId; // not a key: a defect
export const publicKey: (id: KeyId) => Uint8Array;        // the 32 bytes back
```

A key's id is its public key, so the two can never disagree and no table maps one to the other. The spelling matches
Transport's test data (`"ed25519:AAAA"` in `kalfa/transport/src/Transport.test-support.ts`). A passkey (2122) is
another algorithm and gets its own prefix there.

### Keys

```ts
// a sketch
export const Kind = Schema.Literals([
  "human",
  "window",
  "agent",
  "hands",
  "command",
  "passkey",
  "recovery",
]);
export const Origin = Schema.TaggedUnion({ created: {}, granted: { grantedBy: KeyId } });
export const State = Schema.TaggedUnion({ in: {}, out: { revokedBy: KeyId, revokedKey: KeyId } });
// revokedBy signed the revoke; revokedKey is the key it named: this key, or the key that let this one in.

export interface Key {
  readonly id: KeyId;
  readonly kind: Kind;
  readonly human: HumanId;
  readonly origin: Origin;
  readonly state: State;
}
export interface Human {
  readonly id: HumanId;
  readonly origin: typeof Origin.cases.created.Type;
} // 2113 adds invited
```

A key that is out stays in the project for good, so it can never come back, by a new grant or an old grant sent again.

### Changes and their exact bytes

```ts
// a sketch. Field order is the order of the bytes.
export const Created = Schema.TaggedStruct("created", { project: ProjectId, human: HumanId, device: KeyId, sheet: KeyId });
export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId, key: KeyId, kind: Schema.Literals(["human", "window", "agent", "hands", "command"]), // 2122 adds passkey
});
export const Revoked = Schema.TaggedStruct("revoked", { project: ProjectId, key: KeyId });
export const Change = Schema.Union([Created, Granted, Revoked]).pipe(Schema.toTaggedUnion("_tag"));

export const text: (change: Change) => string;                          // schema-ordered JSON plus "\n"
export const read: (body: string) => Result.Result<Change, "NotAChange">; // only if text(read(body)) === body
```

- `text` encodes with `Schema.fromJsonString(Change)` and adds one line feed. Law C1 pins two exact texts, so a change
  in Effect's key order turns red.
- `read` decodes with `onExcessProperty: "error"`, writes the value back with `text`, and refuses the body unless the
  two are equal. So a change has one text: no spaces, no other key order, no extra key, one line feed. The Ledger's
  "same id, same body" rule (2111, 2118) can then compare texts.
- `granted` names no human: the key joins its granter's human. A grant to another human comes with an invite (2113).
- No version field: before v0.0.0 a changed shape wipes the data, and a new kind of change is a new tag.

### Signed and the Signer

```ts
// a sketch
export class Signed extends Schema.Class<Signed, { readonly brand: unique symbol }>("@kalfa/identity/Signed")({
  key: KeyId,              // the key that signed
  body: Schema.String,     // the exact text that was signed
  signature: Schema.Uint8ArrayFromBase64Url.check(/* exactly 64 bytes */),
}) {}

export interface Signer<E, R> {
  readonly key: KeyId;
  readonly sign: (bytes: Uint8Array) => Effect.Effect<Uint8Array, E, R>;
}

export const make: <E, R>(change: Change, signer: Signer<E, R>) => Effect.Effect<Signed, E, R>;
```

`make` is `Effect.fn("identity.sign")`, as Secrets names `secrets.sign`. It writes `text(change)`, encodes it as UTF-8,
calls `signer.sign` once with those bytes, and builds `Signed`. A signature that is not 64 bytes got past the types;
the schema's check makes it a defect, never a typed error, so the error stays the signer's own. The span carries
`kalfa.identity.change` (the tag), `kalfa.identity.project` and `kalfa.identity.key`, all public. Decision 0063 puts
OpenTelemetry's names first; none fits these.

A caller with a Secrets key makes a Signer as
`{ key, sign: (bytes) => signingKey.sign(bytes).pipe(Effect.map((s) => s.signature)) }`, so the core never imports
Secrets.

### The project and its rule

```ts
// a sketch
const TOKEN: unique symbol = Symbol("@kalfa/identity/Project"); // not exported

export class Project {
  private constructor(
    token: typeof TOKEN,
    id: ProjectId,
    humans: ReadonlyArray<Human>,
    keys: ReadonlyArray<Key>,
  );
  // throws (a defect) unless token === TOKEN; freezes humans, keys and every Key, its origin and its state
  static created(signed: Signed): Result.Result<Project, ChangeRefused>;
  apply(signed: Signed): Result.Result<Project, ChangeRefused>; // never changes `this`
  readonly id: ProjectId;
  readonly humans: ReadonlyArray<Human>;
  readonly keys: ReadonlyArray<Key>; // in the order they came, in or out
  key(id: KeyId): Option.Option<Key>;
}

export const Reason = Schema.Literals([
  "NotAChange",
  "NotCreated",
  "AlreadyCreated",
  "OtherProject",
  "UnknownKey",
  "KeyOut",
  "BadSignature",
  "NotHuman",
  "KeyKnown",
  "NotIn",
  "SelfRevoke",
  "SheetNotRevoked",
]);
export class ChangeRefused extends Schema.TaggedError<
  ChangeRefused,
  { readonly brand: unique symbol }
>()(
  "ChangeRefused",
  { reason: Reason }, // only the reason: no body, no signature, no key text
) {}
```

`Project.created(signed)` checks in this order. It reads the body first, since the key is inside it.

1. `read(signed.body)`, else `NotAChange`. A device or sheet that is no key fails here, inside `KeyId`.
2. The change is a `created`, else `NotCreated`.
3. `signed.key` is the change's `device`, and the signature checks against it over the body's bytes, else
   `BadSignature`.
4. `device` and `sheet` differ, else `KeyKnown`.

The new project has the human, the device key (kind `human`) and the sheet key (kind `recovery`), both from `created`
and in.

`project.apply(signed)` checks in this order. It checks the signature before it reads the body.

1. `signed.key` is a key of the project, else `UnknownKey`.
2. It is in, else `KeyOut`.
3. The signature checks against it over the body's bytes, else `BadSignature`.
4. `read(signed.body)`, else `NotAChange`.
5. The change names this project, else `OtherProject`.
6. It is not a `created`, else `AlreadyCreated`.
7. The signing key is of kind `human`, else `NotHuman`.
8. Then `Change.match` on the tag (`.kalfa/patterns/effect-tagged-value-is-matched.md`):
   - `granted`: the key is not in the project, in or out, else `KeyKnown`. It comes in with the signer's human,
     granted by the signer, in.
   - `revoked`: the key is in the project and in, else `NotIn`; it is not the signer, else `SelfRevoke`; it is not of
     kind `recovery`, else `SheetNotRevoked`. It goes out, and so does every key that is in, of kind `window`,
     `agent`, `hands` or `command`, granted by it. A key already out keeps its first `revokedBy` and `revokedKey`. A
     key of kind `human` never goes out with another: every device is an equal root (decision 0022). Only keys of
     kind `human` grant, so the cascade is one level deep.

The verify is `internal/ed25519.ts`'s `verifies`: `ed25519.verify(signature, bytes, publicKey(key), { zip215: false })`,
with a throw read as `false`. The schemas already hold both lengths, so a throw means a value got past them (law A6).

A revoke checks no human: only `created` makes a human in this ticket. 2113 adds a second human and the same-human
check (`## Findings`, item 2).

## Where each key and secret goes

Private keys never enter Identity. It holds a `Signer`'s key id and calls its `sign`; it never stores the Signer. Law
X1 holds that nothing else carries them.

| Value                                 | Where it may go                                                     | Where it never goes                                 |
| ------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------- |
| A private key (device, client, sheet) | the Signer's closure, owned by Secrets or the test                  | any value Identity makes or keeps, a span, an error |
| A public key (a `KeyId`)              | changes, `Signed.key`, the project, the span's `kalfa.identity.key` | nowhere it is secret: it is public                  |
| A signature                           | `Signed.signature` only                                             | the project, a `Key`, `ChangeRefused`, a span       |
| The signed text                       | `Signed.body`                                                       | a span, `ChangeRefused`                             |

## One value traced: a laptop is let in, the first device is revoked, and old grants come back

1. The owner's device holds key D (kind `human`) and has printed sheet S. It signs
   `{"_tag":"created","project":"p1","human":"h1","device":"ed25519:D…","sheet":"ed25519:S…"}` plus a line feed.
   `Project.created` reads the body (D and S are real points), sees `created`, sees the envelope names D, checks the
   signature with D, sees D is not S. Project p1 has human h1, D in, S in, both from `created`, all frozen.
2. D signs `granted { project: p1, key: L, kind: human }`, a laptop. `apply`: D is known, in, the signature checks, the
   body reads, it names p1, it is no `created`, D is of kind `human`, L is new. L is in, human h1, granted by D. The
   old project still has two keys.
3. D grants W (kind `window`) and C (kind `command`). L grants A (kind `agent`).
4. D revokes C by name: C is out (revoked by D, key named C).
5. L signs `revoked { key: D }`: D is in, D is not L, D is no sheet. D goes out (revoked by L, key named D). W goes out
   with it (revoked by L, key named D). C stays out with its first reason, named C (class (z)). L stays, though D let
   it in: it is of kind `human`, an equal root. A stays: L let it in. S stays.
6. Step 2's grant of L sent again: L is known, so `KeyKnown`. Step 3's grant of W again: W is known and out, so
   `KeyKnown`, and W never comes back. Anything D signs now: `KeyOut`.
7. The owner made project p2 with the same device key D. Step 3's grant of W, sent to p2, checks against D and reads,
   then names p1: `OtherProject`.

## Generators

Every generator is an Effect `Arbitrary` or a fast-check arbitrary in the package's test support, as Permissions and
the Ledger do theirs. Two files, one per concern (decision 0098):

- `src/Keys.test-support.ts`: keys from 32 drawn seed bytes through `node:crypto` (`createPrivateKey` from a PKCS#8
  prefix, as PR 2408's T1 did), the stand-in Signer that signs with `node:crypto` `sign` inside `Effect.sync`, a
  failing Signer, and a recording tracer.
- `src/History.test-support.ts`: `histories`, which draws a `created` and then 1 to 40 grants and revokes, valid and
  not, with its own small model (a plain list of keys) that gives the answer each step must get; the classes below; and
  `signFlows`.

Each law that names a class makes one value of that class in every run, so every class is reached every run. Each
class aimed at a check passes every check before it.

- Revoke and cascade: (a) a key of kind `human` let in by the key that is later revoked; (b) a client key let in by
  another key of kind `human`; (c) a revoked key that let in one key of each of `window`, `agent`, `hands` and
  `command`, beside a revoked key that let in nothing; (z) a client key revoked by name, then its granter revoked.
- Signer checks in `apply`: (d) a key of each of `window`, `agent`, `hands` and `command`, in the project, signing a
  `granted` and a `revoked` validly; (e) a key that is out, revoked by name and revoked with its granter, signing
  validly; (f) a key the project never had, signing validly; (g) a body that is another valid change than the one the
  signature was made over, sent with a key that is in and of kind `human`; (h) a signature by another key that is in,
  with the envelope naming a key that is in.
- Body checks: (i) a validly signed body not in its exact form: a space added, keys in another order, an extra key, no
  line feed, two line feeds, `\r\n`; (j) a validly signed change naming another project, by a device key in both
  projects; (k) a validly signed `created` sent to `apply` by a key of kind `human` that is in; (w) a validly signed
  `granted` whose kind is `passkey` or `recovery`.
- Grant checks: (m) a grant of a key that is in; (n) a grant of a key that is out.
- Revoke checks: (o) a revoke of a key the project never had; (p) a revoke of a key that is out; (q) a key of kind
  `human` revoking itself; (r) a revoke of the sheet.
- `Project.created` checks: (s) a `created` signed by its sheet's key, and one signed by a stranger's key, each signing
  validly with the envelope naming itself; (t) a `created` whose device and sheet are one key; (v) a validly signed
  `granted` or `revoked` given to `Project.created`.
- Ids: (u) a key id whose last of 43 characters carries bits a 32-byte key never sets, so it decodes to the same bytes
  as the real id; (x) 32 bytes that are no Ed25519 point (drawn, then kept only if `Point.fromBytes` throws, about half
  of all draws); (y) each of the 8 small-order points (noble's `ED25519_TORSION_SUBGROUP`). In a change body, (x) and
  (y) pass the pattern and the write-back and reach only the point check.
- Signatures: (l) a `Signed` whose signature is 0, 63 or 65 bytes, made with `Signed.makeUnsafe` past the schema.
- Leaks: `signFlows` draws a sign that succeeds, a sign whose Signer fails with its own error, and an `apply` of one
  value of each class above.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the only crypto
is pure JavaScript in the process, plus Node's own crypto in the test support. Run counts are fixed numbers in each
law, as Permissions does (`runsFor` is for laws over real input and output, `Depth.ts`). Each count is set so the file
stays under about 10 s on a quiet box; with native signing in the test support, the plan's counts should fit.

| Law                                                                                                                                                                                                                                                                                                                                                                         | Kind | Generator                                                                                                | Plant                                                                                                                                                                                                                                                                                      | Where                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| I1, ids: `fromPublicKey` gives `ed25519:` and 43 base64url characters, and `publicKey` gives the same 32 bytes back; a key id with another prefix, 42 or 44 characters, a `=`, a character outside base64url, (u), (x) or (y) is refused; `ProjectId` and `HumanId` take 1 to 64 letters, digits, `-` and `_`, and refuse 0, 65 and any other character. 300 runs           | test | Effect Arbitrary: ids, (u), (x), (y)                                                                     | drop the write-back: (u) red; drop the point check: (x) red; decode with `zip215: true` and skip `isSmallOrder`: (y) red; let 44 characters through: red; let `.` into `HumanId`: red                                                                                                      | src/Ids.test.ts           |
| C1, the exact bytes: `text` of a fixed `created` and a fixed `granted` is exactly the pinned text, keys in field order, one line feed                                                                                                                                                                                                                                       | test | format: two changes and their texts, written by hand from decision 0085's rule                           | sort the keys by name: red; leave out the line feed: red; indent by two spaces: red                                                                                                                                                                                                        | src/Change.test.ts        |
| C2, one text per change: `read(text(c))` gives `c` back for every change, and `read` refuses (i), (w) and a body naming an (x) or (y) key with `NotAChange`. 300 runs                                                                                                                                                                                                       | test | Effect Arbitrary: changes, (i), (w), (x), (y)                                                            | read with `onExcessProperty: "ignore"` and no write-back: (i) red; widen `granted`'s kind to all seven: (w) red                                                                                                                                                                            | src/Change.test.ts        |
| S1, what `make` signs: `Signed.body` is `text(change)`, `Signed.key` is the Signer's key, `Signed.signature` is what the Signer answered, and the Signer was called once, with exactly the UTF-8 bytes of the body. 200 runs                                                                                                                                                | test | Effect Arbitrary: changes                                                                                | sign the body without its line feed: red; call `sign` twice: red; put the change's own key in `Signed.key`: red                                                                                                                                                                            | src/Signed.test.ts        |
| S2, Secrets' kind of signature checks here: an Ed25519 key made in the test by WebCrypto, through Effect's crypto as Secrets signs, is the Signer for a `created` and a `granted`; `Project.created` and `apply` take both, and refuse each with one byte of the body changed. 20 runs                                                                                      | test | Effect Arbitrary: changes                                                                                | verify a SHA-512 hash of the body (Ed25519ph): red; verify with `zip215: true` and a small-order key: the strict line red                                                                                                                                                                  | src/Signed.test.ts        |
| S3, the error is the Signer's: a Signer that fails with its own error makes `make` fail with that same value, no `Signed` is made, and the span ends with that error                                                                                                                                                                                                        | test | Effect Arbitrary: signFlows                                                                              | turn the error into a defect: red; catch it and answer a `Signed` with an empty signature: red                                                                                                                                                                                             | src/Signed.test.ts        |
| S4, a wrong-length signature gets past the types only as a defect: a Signer cast to answer 63 or 65 bytes makes `make` die, and no `Signed` is made                                                                                                                                                                                                                         | test | scenario: one Signer cast past its type per length; no generated input reaches past the types            | build `Signed` with `makeUnsafe`, skipping the check: red                                                                                                                                                                                                                                  | src/Signed.test.ts        |
| Y1, `make`'s types: a Signer literal over `Effect.succeed` gives `Effect<Signed, never, never>`; explicit `<E, R>` give `E` and `R`; a union error and two needs pass through whole; a Signer shaped like Secrets' sign (written in the test, needing a stand-in `Secrets` tag) shows its needs; a Signer without `key`, or whose `sign` takes a string, does not compile   | type | type: the compiler is the generator                                                                      | type `make`'s error as `unknown`: the union line red; drop `R`: the needs line red; make `key` optional: the no-key line compiles, red                                                                                                                                                     | src/Signed.types.test.ts  |
| Y2, the project's types: `Project.created` and `apply` answer `Result.Result<Project, ChangeRefused>`, neither holds an Effect or a Promise; `new Project(...)` does not compile; `reason` is exactly the twelve reasons; an `out` without `revokedBy` does not compile                                                                                                     | type | type                                                                                                     | make `apply` answer an Effect: red; make the constructor public: red; widen `reason` to `string`: red                                                                                                                                                                                      | src/Project.types.test.ts |
| A1, created: an accepted `created` gives one human, the device key of kind `human` and the sheet of kind `recovery`, both in and from `created`; (s) and a tampered `created` are `BadSignature`, (t) is `KeyKnown`, (v) is `NotCreated`, (i) and a sheet of (x) are `NotAChange`. 200 runs                                                                                 | test | Effect Arbitrary: histories                                                                              | drop the envelope-names-device check: (s) red; drop the device-is-not-sheet check: (t) red; take any change first: (v) red; give the sheet kind `human`: red                                                                                                                               | src/Project.test.ts       |
| A2, the signer's checks in `apply`, each with its reason: (f) `UnknownKey`, (e) `KeyOut`, (g) and (h) `BadSignature`, (i) `NotAChange`, (j) `OtherProject`, (k) `AlreadyCreated`, (d) `NotHuman`. 200 runs                                                                                                                                                                  | test | Effect Arbitrary: histories                                                                              | delete the in check: (e) red; sign over the body without its line feed: (g) red; verify against the first key of the project: (h) red; delete the project compare: (j) red; let a `created` through: (k) red; delete the kind check: (d) red; read the body before the key lookup: (f) red | src/Project.test.ts       |
| A6, a wrong-length signature on a `Signed` is refused, never thrown: (l) given to `apply` and `Project.created` answers `BadSignature`                                                                                                                                                                                                                                      | test | Effect Arbitrary: (l)                                                                                    | delete the catch in `internal/ed25519.ts`: red with noble's `RangeError`                                                                                                                                                                                                                   | src/Project.test.ts       |
| G1, grants: a key of kind `human` lets in a new key of each of the five kinds, with its own human, granted by it, in; (m) and (n) are `KeyKnown`. 200 runs                                                                                                                                                                                                                  | test | Effect Arbitrary: histories                                                                              | check only keys that are in: (n) red; delete the known check: (m) red; record the grant as by the first device: red                                                                                                                                                                        | src/Project.test.ts       |
| R1, the cascade and the equal roots: after a revoke of K, K is out (revoked by the signer, key named K); every key that was in, of a client kind and granted by K is out, key named K; (a), (b) and the sheet are still in; (z) keeps its first reason. Expected out-lists written by hand from the rule, not from the model. 100 runs                                      | test | Effect Arbitrary: histories, with fixed forks for (a), (b), (c) and (z)                                  | take out every key K let in, of any kind: (a) red; take out every key of K's human: (b) red; take out only `window`: (c) red; drop the in check from the cascade: (z) red; record the key named as the signer: red                                                                         | src/Revoke.test.ts        |
| R2, revoke refusals: (o) and (p) are `NotIn`, (q) is `SelfRevoke`, (r) is `SheetNotRevoked`. 100 runs                                                                                                                                                                                                                                                                       | test | Effect Arbitrary: histories                                                                              | treat a key never seen as in: (o) red; delete the in check: (p) red; delete the self check: (q) red; delete the sheet check: (r) red                                                                                                                                                       | src/Revoke.test.ts        |
| A3, the model: for every history, each step's answer (accepted, or refused with which reason) and every key's id, kind, human, origin and state after it equal the model's. 300 runs                                                                                                                                                                                        | test | Effect Arbitrary: histories                                                                              | let a grant of kind `human` hang under its granter: (a) red; refuse a revoke whose key let nothing in: (c) red                                                                                                                                                                             | src/Project.test.ts       |
| A4, a pure value: `apply` never changes the project it is called on, accepted or refused; the same `Signed` on the same project gives an equal answer twice; after any accepted history the one human holds at least one key of kind `human` that is in, and exactly one sheet that is in. 200 runs                                                                         | test | Effect Arbitrary: histories                                                                              | change the keys list in place and return `this`: red; allow (q): the last line red                                                                                                                                                                                                         | src/Project.test.ts       |
| A5, frozen at runtime: after any accepted history, `keys`, `humans`, every `Key`, its `origin` and its `state` are frozen, a push or an assignment from untyped code throws, and `Reflect.construct(Project, [...])` without the token throws, so no project holds a key no change let in. 100 runs                                                                         | test | Effect Arbitrary: histories                                                                              | drop the freeze of each `Key`: red; drop the token check: the construct line red                                                                                                                                                                                                           | src/Project.test.ts       |
| T1, the time: alone in its file so noble is cold, `Project.created` and 99 `apply`s of signed grants and revokes take under 1,000 ms, and the number is written into the test report with `annotate`                                                                                                                                                                        | test | scenario: one history of 100 entries, keys from fixed seeds; no drawn input says what a cold start costs | check every signature ten times: red on the runner                                                                                                                                                                                                                                         | src/Timing.test.ts        |
| T2, the span: `make` makes one span, `identity.sign`, with `kalfa.identity.change`, `kalfa.identity.project` and `kalfa.identity.key`, and it is the Signer's span's parent; `Project.created` and `apply` make none                                                                                                                                                        | test | Effect Arbitrary: changes                                                                                | name it `identity.make`: red; leave out the project: red                                                                                                                                                                                                                                   | src/Spans.test.ts         |
| X1, nothing but `Signed` carries a private key, a signature or the signed text: for every sign flow, no span name, attribute, event or end, no `ChangeRefused` as `String`, `JSON.stringify`, `Cause.pretty` and inspect, no property of the project or a `Key`, holds the test's private key bytes, the signature, or the body, as is, base64, base64url and hex. 200 runs | test | Effect Arbitrary: signFlows                                                                              | annotate the span with the signature in base64url: red; put the body in `ChangeRefused`'s message: red; keep the signature on the `Key` it let in: red                                                                                                                                     | src/Leak.test.ts          |
| P1, the manifest: a private package named `@kalfa/identity`; its one dependency is `@noble/curves` at exactly 2.4.0; `effect` is its one peer, not optional; no package of this repository in any list but `@kalfa/quality` in the dev list; its exports are the root and the manifest, each to a file that exists                                                          | test | scenario: the manifest at head                                                                           | add `@kalfa/ledger` to the dependencies: red; write `^2.4.0`: red; add a `./memory` export: red                                                                                                                                                                                            | src/Package.test.ts       |
| P2, the root exports exactly `Change`, `ChangeRefused`, `HumanId`, `KeyId`, `Kind`, `Project`, `ProjectId` and `Signed` (types `Key`, `Human`, `Signer` beside them), and nothing from `internal/`                                                                                                                                                                          | test | scenario: the root entry point                                                                           | export `internal/ed25519.ts`'s `verifies`: red                                                                                                                                                                                                                                             | src/Package.test.ts       |
| L1, the core stands alone: the product files import no `@kalfa/*`, `@kampus/*` or `@tea-fabrika/*`, no `@opentelemetry/*`, no Node module, no `effect/crypto` or its subpaths; every dynamic import names a quoted module; and no product file uses the global `crypto`, `console`, `process` or `Buffer`                                                                   | test | scenario: each product file's imports read by `oxc-parser`, as Permissions' L1                           | import `@kalfa/ledger` in `Project.ts`: red; import `effect/crypto/Signature` in `Signed.ts`: red; call `crypto.subtle` in `internal/ed25519.ts`: red                                                                                                                                      | src/Package.test.ts       |
| L2, one file holds the curve: `@noble/curves` and `@noble/hashes` are imported by `src/internal/ed25519.ts` and no other product file                                                                                                                                                                                                                                       | test | scenario: as L1                                                                                          | import `@noble/curves/ed25519.js` in `Project.ts`: red                                                                                                                                                                                                                                     | src/Package.test.ts       |

L1 and L2 are tests, not lint, and the design reference says a shape check is lint. Lint cannot hold them today: the
repo's own oxlint plugins were cut (2610), root `.oxlintrc.json` is a central file decision 0098 says not to grow, and
`--disable-nested-config` stops a package config. `## Findings`, item 4.

The plants are the laws-and-build step's, made in a scratch copy and undone, each recorded as a `Plant:` line in the
laws commit, as `.agents/skills/laws-and-build/SKILL.md` says.

## The new dependency

`@noble/curves` 2.4.0 is in no lockfile entry, so `pnpm install --offline` cannot add it. After the manifest is
written, one networked `pnpm install` in the worktree adds it; then the lockfile diff must hold only the
`kalfa/identity` importer, `@noble/curves@2.4.0` and `@noble/hashes@2.4.0`. Both were published 2026-08-27, well past
the release-age rule, and neither has an install script. It goes in the package's own `package.json`, exact, as the
Ledger holds `fast-sha256` (decision 0098), not in the catalog.

Why `@noble/curves` (owner's yes; 85% on the pick): the one maintained, audited, pure-JS library with a synchronous
Ed25519 verify that needs no setup. `@noble/ed25519` verifies synchronously only after a program sets a global hash
function, which a second caller could change. `tweetnacl` has not changed since 2019 and has no strict mode. WebCrypto
and Effect's `Signature` are async, which the ticket rules out.

Why strict RFC 8032 (`zip215: false`, 80%): Secrets signs through WebCrypto, so the two agree on every signature a
real signer makes (law S2), and strict mode refuses a small-order key, which could make two messages check under one
key. Moving to the looser rule later accepts more, so no kept change would stop checking.

## Is this a setting?

- The seven kinds, the reasons, the key id spelling, the point check and the exact bytes: no. They are the contract
  every reader of the log checks against; a setting would let one app read the same log another way.
- The id rule of 1 to 64 characters: no. It is the wire shape, chosen to fit the Ledger's names.
- `zip215: false`: no. A security rule a setting could loosen quietly.
- The span name and attributes: no (decision 0063).
- T1's 1,000 ms line: no, a test bound no product code reads.

## What fact is lost if it is not recorded now

- **Which key signed each change.** It is outside the body, in `Signed.key`. 2111 and 2118 must keep `Signed` whole,
  or the cascade cannot be rebuilt, since `grantedBy` comes from it. The README says so.
- **Why each key went out.** `revokedKey` tells a key revoked by name from one that went out with its granter. Only
  `apply` knows it, and decision 0070's agents and a human reading the project need it.

## Calls taken

- A key's id is its public key text, `ed25519:` and base64url (80%). One value cannot disagree with itself, and it
  matches Transport's test data. The cost is a long id.
- `Signed` keeps the exact text and `apply` checks the signature before it reads the text (85%). This is how SSHSIG
  and JWS work, and a change in how Effect writes JSON can never break an old signature.
- `granted` names no human: the key joins its granter's human (80%). With one human per project here, a human field
  would only open a way to name the wrong one. 2113 adds the field it needs.
- A grant's kind list stops at the five kinds the ticket names (85%). 2122 widens it.
- The sheet cannot be revoked (85%). Decision 0086: a human always has one live sheet, and only spending it (2114) or
  an invite as the same human (2113) ends one.
- `ChangeRefused` carries only its reason (90%). It goes back to whoever sent the change and must say nothing new.
- `Signed.make` does not check its own signature (80%). `apply` does, and checking twice doubles the cost of a sign
  for a fault `apply` already reports.
- **A key id must be a strict Ed25519 point that is not of small order (80%), new in this plan.** Decision 0086 says
  each human always has one live sheet; a `created` whose sheet is no point would start a project whose sheet can
  never sign, so the owner would have no way back from the first entry. The check sits in `KeyId`, so a bad key is
  never representable, and a body naming one is `NotAChange`, with no new reason. Cost: one point decode per key id
  decoded, well under a millisecond. The plan reads PR 2408's review note (a non-point key was let in) as a real gap,
  not a later ticket, because the sheet case breaks a decided rule.
- **The project is frozen, and only this module can construct one (85%), new in this plan.** The ticket says `Project`
  is a pure value; at runtime a plain JS caller could push a key no change let in (the review proved it). Freezing
  costs one `Object.freeze` per array and per new `Key`, about 3 lines, and the token check one line.
- Test signing uses `node:crypto`, and only the code under test uses noble (85%). It makes generators fast and checks
  noble against a second implementation on every law.
- Fixed run counts, not `runsFor` (80%). `Depth.ts` keeps `runsFor` for laws over real input and output, and
  Permissions, the closest neighbor, uses fixed counts.

## Files

| File                                       | Product lines expected | What                                                                                                                  |
| ------------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| kalfa/identity/package.json                | config                 | new: private, `@noble/curves` 2.4.0 exact, peer `effect`, the root export, `test` and `typecheck` scripts; P1 pins it |
| kalfa/identity/tsconfig.json               | config                 | new, a copy of `kalfa/secrets/tsconfig.json`                                                                          |
| kalfa/identity/vitest.config.ts            | config                 | new, a copy of `kalfa/secrets/vitest.config.ts`                                                                       |
| kalfa/identity/README.md                   | docs                   | new: the calls, the bytes, the check order, the key id, where each key goes, strict verify, T1's number               |
| kalfa/identity/GLOSSARY.md                 | docs                   | adds Change and Signer; Created names the sheet; Revoke names only client kinds                                       |
| kalfa/identity/src/index.ts                | 15                     | the root entry point                                                                                                  |
| kalfa/identity/src/Ids.ts                  | 60                     | `ProjectId`, `HumanId`, `KeyId` with its three checks, `fromPublicKey`, `publicKey`                                   |
| kalfa/identity/src/Key.ts                  | 45                     | `Kind`, `Origin`, `State`, `Key`, `Human`                                                                             |
| kalfa/identity/src/Change.ts               | 55                     | `Created`, `Granted`, `Revoked`, `Change`, `text`, `read`                                                             |
| kalfa/identity/src/Signed.ts               | 45                     | `Signed`, `Signer`, `make` and its span                                                                               |
| kalfa/identity/src/Project.ts              | 165                    | `Project`, `created`, `apply`, `key`, the cascade, the freeze and the token                                           |
| kalfa/identity/src/Errors.ts               | 30                     | `ChangeRefused`, `Reason`                                                                                             |
| kalfa/identity/src/internal/ed25519.ts     | 30                     | `isKey` and `verifies`, the only noble calls                                                                          |
| kalfa/identity/src/Keys.test-support.ts    | tests                  | keys from seeds by `node:crypto`, the stand-in and failing Signers, a recording tracer                                |
| kalfa/identity/src/History.test-support.ts | tests                  | `histories`, the model, classes (a) to (z), `signFlows`                                                               |
| kalfa/identity/src/Ids.test.ts             | tests                  | I1                                                                                                                    |
| kalfa/identity/src/Change.test.ts          | tests                  | C1, C2                                                                                                                |
| kalfa/identity/src/Signed.test.ts          | tests                  | S1 to S4                                                                                                              |
| kalfa/identity/src/Signed.types.test.ts    | tests                  | Y1                                                                                                                    |
| kalfa/identity/src/Project.types.test.ts   | tests                  | Y2                                                                                                                    |
| kalfa/identity/src/Project.test.ts         | tests                  | A1 to A6, G1                                                                                                          |
| kalfa/identity/src/Revoke.test.ts          | tests                  | R1, R2                                                                                                                |
| kalfa/identity/src/Timing.test.ts          | tests                  | T1, alone in its file                                                                                                 |
| kalfa/identity/src/Spans.test.ts           | tests                  | T2                                                                                                                    |
| kalfa/identity/src/Leak.test.ts            | tests                  | X1                                                                                                                    |
| kalfa/identity/src/Package.test.ts         | tests                  | P1, P2, L1, L2                                                                                                        |
| pnpm-lock.yaml                             | generated              | the one networked install: the importer and two noble packages, nothing else                                          |

### Root files this needs, not planned here

The brief keeps root config in other lanes, so none of these is planned as an edit:

- `boundary-rules.json`: a library `"kalfa/identity": "kalfa-identity"` and a type
  `"kalfa-identity": { "imports": [], "pure": false }`. Without it `pnpm lint` fails (B11). Open question 1.
- `kalfa/AGENTS.md`: one rank sentence, as Permissions and Program have ("Identity imports no kalfa package in this
  slice and ranks lowest, beside Source control and Program"). A guideline no check reads, so nothing fails without
  it. Open question 2.
- `layer-rules.json`: not needed in this slice (the folder is under no `roots` entry). 2111 adds the row with the
  Ledger import, or #2501 moves it beside the package.

## Size

1. Identity's keys, signed and applied: about 445 product lines in 8 files, beside config, docs and about 15 test
   files. It lands whole: the rule, the bytes and the check have no use apart.

I am 75% sure of the line count: `Project.ts` is the part most likely to grow. PR 2408's code covers about 85% of it.
Steps: laws-and-build (about 3 agent hours, most of it the laws and their plants, copied and changed from PR 2408),
review (about 1 hour), and one likely fix round.

## Validation

- The laws-and-build step runs its own test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- It reads T1's number from `kalfa/identity/.turbo/test-report.json` (the `annotate` line) for the pull request.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.
- `pnpm lint`'s `lint:boundaries` stays red until open question 1 is answered; every other lint script should pass.

## Records

- `kalfa/identity/GLOSSARY.md`: Change and Signer (below), Created names the sheet's public key (decision 0086),
  Revoke names only client kinds (decision 0022).
- `kalfa/identity/README.md`: the calls, the exact bytes, the check order, the key id and its point check, where each
  key goes, why strict verify, and T1's measured number.
- No decision record: each call picks how the code does what 1766, 0022, 0085, 0086 and 0091 say. If the owner
  overturns the self-revoke call, that is a rule change, still no decision.

## New names

- **Change** (domain word, for `kalfa/identity/GLOSSARY.md`): one signed fact about a project's members and keys:
  `created`, `granted`, `revoked`, and later the rest of 1766's tags. Its text is one exact line of JSON, and that text
  is what the signature covers. _Avoid_: event, entry (the Ledger's), operation, fold.
- **Signer** (domain word, for the glossary): what a client hands over to sign a change: a key id and a function that
  signs bytes with that key. Identity calls the function and never holds the private key. Secrets has a `Signer`
  service of its own, which signs with a key it holds; each glossary says what its own means. _Avoid_: sender
  (Identity's, who an input came from), key, credential.
- `Signed`, `Project`, `ChangeRefused`, `Kind`, `Created`, `Granted`, `Revoked`: the protocol's and the glossary's.
- `ProjectId`, `HumanId`, `KeyId`, `Origin`, `State`, `Reason`, `text`, `read`, `isKey`, `verifies`, `grantedBy`,
  `revokedBy`, `revokedKey`: code names, no glossary entry. `in` and `out` are the glossary's plain words.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan. The design was built once, in PR 2408, on the same Effect
  version, and its laws passed there; the changes listed above were not.
- The cost of the new point check. Noble's point decode is one square root, so it should be small, but T1 is the
  first number.
- Whether 100 cold entries in about 200 ms is fast enough inside a Durable Object's synchronous transaction. 2118
  times it on the ledger. A log of a few thousand entries would take seconds to rebuild cold, so 2111 should plan a
  kept project or a check of new entries only, as the ticket comment says.
- Whether Effect 4.1.3 writes a struct's keys in field order in every case. C1 shows two; a third shape could differ.
- Whether WebCrypto and noble agree on every real signature. S2 checks keys made in the test, not a real keychain.
  Noble checks the cofactored equation; OpenSSL's may not, and the two can differ only on signatures a real signer
  never makes.
- Whether the owner wants a self-revoke refused.

## Open questions

1. `boundary-rules.json` needs a `kalfa-identity` row or `pnpm lint` fails. Add it in this PR, or the root-config lane?
   Lean: this PR, 4 lines, as #2674 and #2692 did for Permissions and Secrets (85%).
2. `kalfa/AGENTS.md` rank sentence: this PR or the lane that owns that file? Lean: this PR, one line (75%).
3. Self-revoke of a key of kind `human`: refused, as built? (owner's call; lean yes, 70%)

## Findings

1. **Sign-in must not sign raw bytes the gateway chose.** A key of kind `human` that signs a gateway's challenge as is
   could be made to sign a valid `granted` body, since a change has no prefix of its own beyond its JSON. 2112's plan
   should sign a challenge inside a fixed frame that can never read as a change (SSHSIG's namespace is the known way).
   Proof: `### Changes and their exact bytes` above, and 2112's ticket, which names `SignIn.check` but no frame.
2. **The same-human check on a revoke waits for a second human.** This plan checks no human on a revoke, since every
   key belongs to the one human `created` made. 2113 brings a second human; its plan must add "a key of kind `human`
   revokes only its own human's keys", with a class that reaches it. Proof: 2113's criteria list grants and resets,
   and no revoke rule.
3. **The test depth setting is read under one name and set under another.** `kalfa/quality/src/vitest/Depth.ts` reads
   `KALFA_QUALITY_VITEST_DEPTH`, and nothing in the repo sets it. CI sets `FABRIKA_TEST_DEPTH: full`
   (`.github/workflows/scheduled.yaml:95`, `host.yaml:148`, `:176`, `:203`), `turbo.json` hashes only
   `FABRIKA_TEST_DEPTH`, and the laws-and-build skill says to run new laws at `FABRIKA_TEST_DEPTH=full`. So every
   kalfa law that uses `runsFor` runs at `fast` even on the scheduled full run, and a run at `full` would replay a
   cached fast result. Proof: `rg -n "FABRIKA_TEST_DEPTH|KALFA_QUALITY_VITEST_DEPTH"` outside `packages/` and `next/`.
4. **The design reference still says a shape check is lint "in `oxlint-plugins/`".**
   `.agents/skills/plan/references/design.md`, "Checks a plan picks". That folder is gone since 2610, root
   `.oxlintrc.json` holds no rules, and Permissions holds its import rule as a test. Until #2544 gives packages their
   own lint config, a plan has no lint home for a package's import rule.
5. **A Secrets key needs one step to become a `KeyId`.** Secrets keeps a public key as an SPKI
   (`kalfa/secrets/src/PublicKeys.ts`, `spki`). For Ed25519 that is 12 fixed bytes and then the 32 bytes
   `fromPublicKey` takes. The ticket that first wires a Secrets key to Identity (2124, `kalfa identity accept`) should
   add `KeyId.fromSpki` with its law, rather than each caller cutting bytes by hand.
