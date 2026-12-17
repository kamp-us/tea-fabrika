# Plan: @kalfa/identity, a human gets back in with the recovery sheet (ticket 2114)

This is the kalfa packages (`kalfa/`), new work in `kalfa/identity`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2114. It builds on four merged tickets: 2110
(https://github.com/kamp-us/tea-fabrika/pull/2721, plan `.kalfa/quests/kalfa-identity-keys-PLAN.md`), 2111
(https://github.com/kamp-us/tea-fabrika/pull/2745, `kalfa-identity-membership-PLAN.md`), 2112
(https://github.com/kamp-us/tea-fabrika/pull/2794, `kalfa-identity-sign-in-PLAN.md`) and 2113
(https://github.com/kamp-us/tea-fabrika/pull/2836, `kalfa-identity-invite-PLAN.md`). The parent is
https://github.com/kamp-us/tea-fabrika/issues/1766 with the owner's answers
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950, answers 5 and 9). Decisions 0023, 0024,
0047, 0063, 0086, 0090 and 0091 apply. Words: `kalfa/identity/GLOSSARY.md`. One pull request, `Closes #2114`. It
touches only `kalfa/identity`. It adds two outside dependencies, `@noble/hashes` and `@scure/bip39`, both at 2.4.0, and
imports nothing new from this repository: not `@kalfa/secrets`, and the Ledger still only through `Errors.ts`.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
// 0. A sheet is 12 words. The app passes its label; Identity never says the app's name.
const sheet = yield * Sheet.make(label); // { words: Redacted<string>, key: KeyId }, words to print, key to keep
// 1. The human lost every device. On a new device they type the words back.
const old = Sheet.signer(typed, label); // Result<Signer<never, never>, WordsRefused>, the key lives in the closure only
const seen = project.revision; // the device read the project, and shows what the recovery takes out
const next = yield * Sheet.make(label); // the next sheet, made on the new device
// 2. The old sheet signs one `added`: the new device, the next sheet, and the revision the device read.
const added =
  yield *
  Signed.make(
    Change.Added.make({ project: "p1", device: newDevice.key, sheet: next.key, seen }),
    old.success,
  );
yield * membership.submit(added);
// The device is in at once, the old sheet is spent, every other key of that human is out, `next` is the one live sheet.
// If any key of that human changed after `seen`: ChangeRefused { reason: "KeysChanged" }. Read again, sign again.
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build: each is one rule and a few laws to flip.

- **A recovery takes out every key of that human that is in (70%).** The ticket says the device "first reads what the
  recovery will take out", and the glossary says a recovery is for a human who lost every device. So the lost devices,
  their client keys, keyed agents and any passkey go out (`recovered { sheet }`), and the sheet is `spent`. Why: a
  thief who holds a lost laptop is put out by the same step, and a leaked sheet used once is loud, since every device of
  that human stops (decision 0086's reason for a one-use sheet). The other way is `next/`'s: the signed `added` names a
  `drops` list the human picks (`next/packages/libfabrika/src/access/Access.ts`, `Add.drops` and `AddSaw.old`). The
  industry leans that way: Keybase's paper key and Apple's recovery key let a new device in and leave the old ones for
  the human to revoke. That costs a list, two more reasons (a drop of another human's key, a drop of the signer) and a
  quiet path for a leaked sheet. This is the one question for the owner (`## Open questions`).
- **One change, `added`, for both a recovery and a new sheet; the signer's kind picks the rule (70%).** 1766 names
  `added` (0023's word) and the ticket uses it for the recovery. Signed by the human's live sheet, it must carry
  `device`; signed by a key of kind `human`, it must not. Two refusals hold that (`NoDevice`, `DeviceCarried`). Two
  tags would move the body's shape into the type, but the signer's kind is in the envelope, so a rule at `apply` is
  needed either way.
- **`@scure/bip39` gives the words (75%).** Decision 0024 says 12 words over 16 bytes of entropy, which is exactly
  BIP39's encoding (128 bits and a 4-bit checksum), and says "not BIP39's PBKDF2 seed". So the plan takes BIP39's
  English list and checksum and skips its seed. `@scure/bip39` 2.4.0 is by noble's author, depends only on
  `@noble/hashes` 2.4.0, which the lockfile already holds under `@noble/curves`, and was published 2026-08-28, past the
  release-age rule. The other way vendors the 2,048 words into the package. The English list only; a list is part of
  the key, fixed for a label.
- **The recovery scenarios through `Membership` go in a new file, not in `/test` (75%).** 2113 put M6 to M9 in
  `MembershipTest.ts`, which `MemoryLog.test.ts` runs, and that file is one of the two over the bar in
  https://github.com/kamp-us/tea-fabrika/issues/2812. The recovery rule is in the pure value, and the log adapter only
  keeps `Kept` values, so a ledger adapter (2118) gains little from running it again. The cost: 2118's adapter does not
  re-run M10 and M11.
- **When each human's keys last changed is private to `Project`, derived in one place (75%).** `#with` compares the new
  key list with the old one, entry by entry, and stamps the next revision on each human whose keys moved. Every path
  that changes a key (grant, revoke and its cascade, an invite's grant, a start-over, a recovery, a new sheet, and
  later 2115's rotate and 2123's passkeys) counts with no code of its own. The other way records a revision on every
  key (wide, but it changes every key's shape and every hand-written expected key in the two slow test files).

## How others do it

- **BIP39** (the BIP, https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki, from memory). 128 bits of
  entropy, a 4-bit SHA-256 checksum, 11 bits per word, 12 words, a fixed list of 2,048. Its seed step (PBKDF2 with
  2,048 rounds and a passphrase) feeds wallet key trees, which 0024 rules out. Trezor's published test vectors include
  12-word entries; law W1 uses them.
- **HKDF** (RFC 5869, from memory). Extract with a salt, expand with an `info` string and a length. An empty salt
  means HashLen zero bytes, and HMAC pads a short key with zeros, so `noble`'s `hkdf(sha256, ikm, undefined, info, 32)`
  and Node's `crypto.hkdfSync("sha256", ikm, Buffer.alloc(0), info, 32)` agree. 0024's "label" is HKDF's `info`. The
  installed `@noble/hashes@2.4.0/hkdf.js:144` exports `hkdf(hash, ikm, salt, info, length)`.
- **Ed25519 from a seed** (RFC 8032, 5.1.5). A private key is a 32-byte seed; the public key comes from SHA-512 of it.
  `@noble/curves@2.4.0`'s `ed25519.getPublicKey(secretKey)` and `ed25519.sign(message, secretKey)` take that seed, and
  so does OpenSSH's `openssh-key-v1` file, which stores the seed and the public key side by side.
- **SSHSIG** (OpenSSH's `PROTOCOL.sshsig`, as `packages/fabrika/src/host/sshsig.ts` quotes it). `ssh-keygen -Y sign`
  signs `"SSHSIG" ‖ string(namespace) ‖ string(reserved) ‖ string(hash) ‖ string(H(message))`, not the message itself.
  So a signature made with `ssh-keygen -Y sign` never checks as a raw signature over a change's text. What it proves is
  that the key is a plain `ssh-ed25519` key: OpenSSH loads it, signs with it, and the signature checks against the
  public key Identity keeps. That is the law (Z1, Z2).
- **Keybase paper keys** (Keybase's docs, from memory). A paper key is a device key printed as words; it provisions a
  new device and is kept. Here the sheet is spent and replaced in the same change (0023, 0086), which shows a leaked
  sheet the first time it is used.
- **Optimistic concurrency** (HTTP's `If-Match`, RFC 9110 13.1.1; event stores' expected version). A write names the
  version it read, and a newer version refuses it. 0090 does this for the whole log; `seen` does it for one human's
  keys, inside the signed text, as answer 5 rules.
- **Erlang/OTP and Elm** have no recovery. Elm's lesson stands as 2113 took it: `apply` reads no clock, and here it reads
  no randomness either. `Sheet.make` is the one Effect that draws bytes.
- **`next/`** (`next/packages/libfabrika/src/access/Access.ts`, read, not ported). An `added` event is signed by a
  person key or a sheet; it adds a device or a sheet; a sheet that signs is `spent`, and a new sheet `replaced` every
  other live one. Its `seen` is never read (1766's gap comment). This plan keeps the words `added`, `spent` and
  `replaced`, and drops `drops` (Doubts).
- **The repo already drives `ssh-keygen` in a test**: `next/packages/libfabrika/src/transport/Sshsig.integration.test.ts`
  writes an `openssh-key-v1` file from a WebCrypto seed, runs `ssh-keygen -Y sign` in a temp folder from a scope, and
  fails loudly when `ssh-keygen` is missing. Its saved vectors live in `next/packages/libfabrika/fixtures/sshsig/`. Z1
  and Z2 take the same shape, written again here (a kalfa package imports nothing from `next/`).

## Searched first

- Ticket 2114 and its comment; 1766 and every comment; 2113's, 2112's, 2111's and 2110's plans whole; 2123, 2124, 2118
  and 2812.
- Decisions 0023, 0024 and 0086, read whole; 0047 (no kalfa code says the app's name), 0063 (spans).
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` and every `kalfa/*/GLOSSARY.md`
  for "recovery|sheet", "mnemonic|bip39|words", "hkdf|label" and "seen|expected revision". Only 0023, 0024, 0086 and
  Identity's glossary speak to this.
- The label: `rg -i "fabrika-recovery|hkdf|bip39|mnemonic"` outside `node_modules` finds the value
  `fabrika-recovery-v1` only in decision 0024. No code in today's app, `next/` or `kalfa/` holds it or derives a key
  from words. No BIP39 list is in the repo.
- Installed: `@noble/curves` 2.4.0 (identity's one crypto dependency) and `@noble/hashes` 2.4.0 (its dependency, with
  `hkdf.js`, `sha2.js` and `utils.js`'s `randomBytes`). No `@scure/*` is installed.
- The code on main at cd876e0: all of `kalfa/identity/src`. The laws that bind new files: L1 (no Node module, no global
  `crypto` in a product file), L2 (noble only in `internal/ed25519.ts`), P1 (the dependency list), P2 (the root's names).
- How integration tests run: `scheduled.yaml`'s `integration` leg on `ubuntu-latest` runs each package's
  `test:integration` script (as `kalfa/git` and `kalfa/config` have it); pull requests run only `test`, which leaves
  `*.integration.*` out. `ssh-keygen` is OpenSSH's client, on GitHub's Ubuntu image and on every Mac.

## The shape

### The words and the key

```ts
// Sheet.ts, a sketch
/** The label a sheet's words are made into a key under: HKDF's info. The app's setting passes it. */
export const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9.-]{0,63}$/u)).pipe(
  Schema.brand("@kalfa/identity/Label"),
);

/** A new sheet: the 12 words to print, never shown in a log, and the public key the project keeps. */
export interface Sheet {
  readonly words: Redacted.Redacted<string>;
  readonly key: KeyId;
}

/** A new sheet from 16 random bytes. The one call that draws bytes; its span names only the key. */
export const make: (label: Label) => Effect.Effect<Sheet>; // span identity.sheet, attribute kalfa.identity.key

/** The signer the typed words are: the key, and a sign function whose closure alone holds the private key. */
export const signer: (words: Redacted.Redacted<string>, label: Label) => Result.Result<Signer<never, never>, WordsRefused>;

// Errors.ts, a sketch
/** Typed words that are no sheet: not 12 words, a word not on the list, or a checksum that fails. No word is in it. */
export class WordsRefused extends Schema.TaggedError<WordsRefused, { readonly brand: unique symbol }>()(
  "WordsRefused",
  { reason: Schema.Literals(["count", "unknown", "checksum"]) },
) {}
```

```ts
// internal/words.ts, a sketch: the one file that holds the word list and HKDF.
import { mnemonicToEntropy, entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";

/** Lower case, one space between words, no space at the ends. */
export const normal = (typed: string): string => typed.trim().toLowerCase().split(/\s+/u).join(" ");
export const entropy = (typed: string): Result<Uint8Array, WordsRefused["reason"]>; // 12 words, each listed, checksum
export const words = (entropy: Uint8Array): string;                                 // 16 bytes to 12 words
export const seed = (entropy: Uint8Array, label: string): Uint8Array =>             // the private key, 32 bytes
  hkdf(sha256, entropy, new Uint8Array(0), new TextEncoder().encode(label), 32);
export const draw = (): Uint8Array => randomBytes(16);

// internal/ed25519.ts gains two lines: the curve stays in one file.
export const publicKeyFrom = (seed: Uint8Array): Uint8Array => ed25519.getPublicKey(seed);
export const sign = (seed: Uint8Array, bytes: Uint8Array): Uint8Array => ed25519.sign(bytes, seed);
```

- `entropy` checks in order: 12 words after `normal` (else `count`; 24 valid words are `count` too), each on the list
  (else `unknown`), then the checksum (else `checksum`). It calls `mnemonicToEntropy` only once the first two pass, and
  maps its throw to `checksum`.
- `signer` makes the seed, the public key and the `KeyId`, and keeps only the seed, inside the sign closure. The words,
  the entropy and the seed are in no value it returns. `sign` is `Effect.sync`.
- No product file reads the global `crypto` (L1): `randomBytes` is noble's. No product file imports a Node module (L1),
  so nothing here can write the words or the key to disk.
- The label is a value the caller passes. No kalfa file says the app's name; the app's setting keeps 0024's value
  (`## Findings`, 4).

### The change

```ts
// Change.ts, a sketch. Field order is the text's order.
export const Added = Schema.TaggedStruct("added", {
  project: ProjectId,
  device: Schema.optionalKey(KeyId), // on a recovery: the new device, of kind human
  sheet: KeyId, // the next sheet: the human's one live sheet once this lands
  seen: Revision, // the project's revision the device read (0023's word)
});
export const Change = Schema.Union([Created, Granted, Revoked, Invited, Accepted, Added]).pipe(
  Schema.toTaggedUnion("_tag"),
);
```

```text
{"_tag":"added","project":"p1","device":"ed25519:<43>","sheet":"ed25519:<43>","seen":7}
{"_tag":"added","project":"p1","sheet":"ed25519:<43>","seen":7}
```

- `added` names no human. The sheet and the device go to the signer's human, so a sheet's public key only ever comes
  in on a change signed by that human's own key or own sheet (criterion 8): `created` (the founder's device),
  `accepted` (the new key, which becomes that human's) or `added` (that human's key or sheet). `granted` still takes no
  kind `recovery`. Law Y6 pins that `added` has no human field, and O1 checks it over histories.
- `seen` is inside the signed text, as answer 5 rules.

### What the project holds

```ts
// Key.ts, a sketch
export const Origin = Schema.TaggedUnion({
  created: {},
  granted: { grantedBy: KeyId },
  added: { addedBy: KeyId },      // new: let in by an `added`, signed by this key (a sheet, or a key of kind human)
});

export const State = Schema.TaggedUnion({
  in: {},
  out: { revokedBy: KeyId, revokedKey: KeyId },
  startedOver: { startedOverBy: KeyId, invite: KeyId },
  recovered: { sheet: KeyId },                 // new: out because its human recovered with this sheet
  spent: { device: KeyId },                    // new: a sheet that let this device in; it lets nothing else in
  replaced: { replacedBy: KeyId, sheet: KeyId }, // new: a sheet a new one replaced: who signed, and the new sheet
});

// Project.ts, private
readonly #keysAt: HashMap.HashMap<HumanId, Revision>; // the revision at which each human's keys last changed
```

- A key that is not `in` is out, whichever case, as 2113 made it: `sender`, the cascade, `NotIn` and `KeyOut` already
  ask `State.guards.in`. A spent or replaced sheet that signs again is `KeyOut`.
- `#keysAt` starts at `{ founder: 1 }` from `created`. `#with`, given a key list, compares it with `this.keys` entry by
  entry (an unchanged key is the same frozen object) and sets the next revision for the human of every entry that is
  new or not the same object. It is an effect `HashMap`, as `internal/held.ts` uses, so the frozen project cannot be
  changed through it.
- A `recovered` key's agents leave by 2113's derived rule (`#present`), with no code of their own.

### What `apply` checks, in order

`apply(kept)` as on main, through `KeyOut`, `BadSignature`, `NotAChange`, `OtherProject`, `AlreadyCreated` and the
accept's `KeyKnown`. Then, before `NotHuman`:

- An `added` signed by a key of kind `recovery` goes to the recovery path; one signed by a key of kind `human`, to the
  new-sheet path. Any other kind is `NotHuman`, as is any other change signed by a sheet (as on main).

**The recovery path** (the signer is the human's live sheet, since a sheet that is not `in` stopped at `KeyOut`):

1. `device` is there, else `NoDevice`.
2. `seen <= this.revision`, else `SeenAhead`. A device cannot have read a revision past the head, and a far-ahead
   `seen` would pass every later check.
3. `#keysAt(human) <= seen`, else `KeysChanged`. A change at exactly `seen` was read.
4. The device and the sheet are no key text the project has used (2113's `#used`), and not one key, else `KeyKnown`.

Then, for the signer's human: every key that is in, other than the signer, goes to `recovered { sheet: signer }`; the
signer goes to `spent { device }`; the device comes in (kind `human`, `added { addedBy: signer }`) and so does the
sheet (kind `recovery`, the same origin). The human's joins do not change: they did not join again.

**The new-sheet path** (the signer is a key of kind `human` that is in):

1. No `device`, else `DeviceCarried`. A device comes in by a grant or an invite.
2. and 3. `SeenAhead` and `KeysChanged`, as above.
3. The sheet is no key text the project has used, else `KeyKnown`.

Then the human's live sheet goes to `replaced { replacedBy: signer, sheet }`, and the new sheet comes in (kind
`recovery`, `added { addedBy: signer }`). 2123 adds its passkey limit here, before step 4 (`## Findings`, 2).

The two signatures and the key's state come before `seen`, as everywhere: nobody without a key learns the revision
rule's answer.

### The reasons

Four new, twenty-eight in all: `NoDevice`, `DeviceCarried`, `SeenAhead`, `KeysChanged`. `KeysChanged` is the one a
device retries after reading again.

### Spans

| Span              | Change                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `identity.sheet`  | new, on `Sheet.make`: `kalfa.identity.key` (the new sheet's public key), nothing else                |
| `identity.sign`   | unchanged: an `added` shows as `kalfa.identity.change` `added`, with the project and the signing key |
| `identity.submit` | adds `kalfa.identity.seen` when the change is an `added`                                             |

`Sheet.signer` and the sheet signer's `sign` make no span, as `check` makes none: the less code that runs beside the
seed, the fewer places it can land.

## Where each key goes

2110's, 2112's and 2113's tables stand. This ticket adds:

| Value                                                   | May go                                                                                                                | Never goes                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The 12 words                                            | the printed sheet, which the app draws, and `Sheet.words` as `Redacted`                                               | the ledger, the wire, a log, a span, an error, the device, any other value Identity makes |
| The 16 bytes of entropy, and the seed (the private key) | a local inside `internal/words.ts`; the seed in the sheet signer's closure                                            | the same list                                                                             |
| The label                                               | the caller's argument; HKDF's info                                                                                    | a span (it is not secret, but it says the app's name)                                     |
| A sheet's public key                                    | `created`, `accepted`, `added`, the project's keys, `spent`, `replaced`, `recovered`, the span's `kalfa.identity.key` | nowhere it is secret: it is public                                                        |

## One value traced: h1 loses every device and comes back

1. The owner's app calls `Sheet.make(label)` with its label setting. It draws 16 bytes, writes 12 words, derives the
   seed with HKDF-SHA256 (empty salt, the label as info), and the public key S1. The app prints the words; the
   `identity.sheet` span carries only S1. D (kind `human`) signs `created { project: p1, human: h1, device: D, sheet:
   S1 }`: revision 1, `#keysAt` is `{ h1: 1 }`.
2. D grants a window key W (revision 2, h1's keys at 2), an agent key A named `lead` (3), and a second device L (4). h2
   joins by invite (revisions 5 to 7); only h2's keys move, so h1 stays at 4.
3. h1 loses D and L. On a new laptop N, h1 types the words with a double space and a capital letter. `Sheet.signer`
   normalizes them, checks 12 words, each listed, the checksum, and answers a signer for S1. The project shows S1 as
   h1's sheet, in.
4. N reads the project at revision 7 and shows what goes out: D, L, W, A's key. h1 confirms. N calls `Sheet.make` for
   S2, and S1 signs `added { project: p1, device: N, sheet: S2, seen: 7 }`.
5. Meanwhile the thief who holds L grants a window key X (revision 8, h1's keys at 8). N submits: the signatures check,
   S1 is in, `device` is there, 7 is not past 8, but h1's keys changed at 8: `KeysChanged`. Nothing is kept.
6. N reads again at revision 8, now shows X too, and S1 signs a new `added` with `seen: 8`. It lands at revision 9:
   D, L, W, X and A's key are `recovered { sheet: S1 }`; S1 is `spent { device: N }`; N and S2 are in, `added { addedBy:
   S1 }`. h1 has one live sheet, S2. `sender(W)` is none, and A has left. h2's keys are as they were. h1's joins are
   still one `created`.
7. The thief tries the old words again: S1 signs an `added`. `KeyOut`. N grants a new agent named `lead`: it lands (A's
   id stays `AgentKnown`).
8. Months later N signs `added { project: p1, sheet: S3, seen: 20 }` to print a fresh sheet. S2 is `replaced {
   replacedBy: N, sheet: S3 }`; S3 is h1's one live sheet.
9. As a check of the key's kind, a person with only the words could derive S1's seed, write it to an `openssh-key-v1`
   file and run `ssh-keygen -Y sign`; the SSHSIG it writes checks against S1 with `ssh-keygen -Y verify` and with
   Identity's strict verify over SSHSIG's signed data. That is what Z1 shows, in a temp folder that is removed.

## Generators

Every generator is an Effect `Arbitrary` in the package's test support. A new `Sheet.test-support.ts` holds the word
and key classes, the SSHSIG reader and the `openssh-key-v1` writer. A new `Recovery.test-support.ts` holds the
recovery scene, its classes and the recovery walker, built on 2113's `inviteFixture` and moves. No existing walker
changes, so Q7, V1 and V2 draw what they drew.

Each class law builds every class it names in every run, from one fixture, so the draw varies only keys, bytes, ids and
the revision gaps, and 20 runs suffice.

- Words: (w1) drawn 16 bytes, their words, and the same words with spaces at the ends, runs of spaces, tabs and capital
  letters; (w2) each refusal with every earlier check passed: 11 and 13 listed words, 24 valid words (32 bytes), the
  empty text (`count`); 12 words with one off the list (`unknown`); 12 listed words whose checksum fails (`checksum`).
- Vectors: (v) Trezor's published 12-word BIP39 vectors (entropy and words), written by hand in the test.
- Derivation: (d) drawn 16 bytes and drawn labels, checked against Node's `crypto.hkdfSync` and Node's Ed25519 from a
  PKCS8 seed (an independent path); two labels on one entropy; labels the schema refuses (empty, upper case, 65
  characters).
- SSH: (z) the derived seed as an `openssh-key-v1` file, a drawn message and namespace.
- Recovery scene: (r) h1 holds two devices, a key of each client kind, a keyed agent, a client key already out by a
  revoke, and the sheet; h2 holds the same kinds; an own invite of h1 accepted and waiting.
- Recoveries: (e1) the sheet of h1 signs a valid `added`, with `seen` at the head, and with `seen` exactly at h1's last
  key change and other humans' changes after it; (e2) each that passes every check before the one it fails: no
  `device`; `seen` one past the head; `seen` before a change to h1's keys of each kind: a grant of a client key to h1,
  a revoke of h1's client key, a revoke of h1's device by h2 (the cascade), an own invite's grant to h1, a new sheet by
  h1's device, h1's start-over; a device or sheet already used (a project key, an invite key, a waiting accepted key or
  sheet) and a device equal to the sheet; (e3) a sheet that is not in signs an `added`: spent, replaced, started over;
  a sheet signs a `granted`, a `revoked` and an `invited`; a window key signs an `added`.
- New sheets: (j1) a key of kind `human` of h1 signs a valid `added` with no device; (j2) each failing one check: a
  `device` carried, `seen` ahead, `seen` stale by each change of (e2), a sheet already used; (j3) h2's device makes a
  sheet while h1's sheet is live.
- Recovery histories: (h) the scene (r), then 8 to 15 drawn moves: grants and revokes by either human, own invites,
  start-overs, recoveries and new sheets by either human with `seen` drawn from the head, one past it, and one to five
  behind it, and devices and sheets drawn fresh or already used.
- Leaks: (l5) `Sheet.make`, `Sheet.signer` on (w1) and (w2), a recovery `added` signed and applied, and `apply` of one
  value of each class of (e2) and (j2).

## Laws

Every law but Z1 runs in memory on every pull request. New laws go in new files, so the two slow files of
https://github.com/kamp-us/tea-fabrika/issues/2812 (`Project.test.ts`, `MemoryLog.test.ts`) gain no law and no change.
Run counts are fixed in each law, no higher than the classes need.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Kind               | Generator                                                                                                                                  | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                            | Where                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| W1, the words: (v) gives the vectors' words and entropy both ways; (w1) round-trips, and each variant gives the same signer key; (w2) each gets its reason; `WordsRefused` holds only its reason. 50 runs                                                                                                                                                                                                                                                                                                                                                          | test               | (w1), (w2), (v)                                                                                                                            | skip the checksum: the checksum line lands, red; skip `normal`: the tab variant is `unknown`, red; take 24 words: red                                                                                                                                                                                                                                                                                                                            | src/Sheet.test.ts                                   |
| W2, the key: `signer(words, label).key` equals Node's HKDF-SHA256 (empty salt, the label as info, 32 bytes) then Node's Ed25519 public key, for every (d); two labels give two keys; the refused labels do not decode. 50 runs                                                                                                                                                                                                                                                                                                                                     | test               | (d)                                                                                                                                        | use the label as the salt: red; use PBKDF2 (BIP39's seed) in place of HKDF: red; take 64 bytes and the first 32: red                                                                                                                                                                                                                                                                                                                             | src/Sheet.test.ts                                   |
| W3, the signer signs: the sheet signer's signature over drawn bytes checks under Identity's strict verify against its key; `Sheet.make`'s words, typed back, give a signer for its key. 50 runs                                                                                                                                                                                                                                                                                                                                                                    | test               | (d)                                                                                                                                        | sign with the entropy as the seed: red                                                                                                                                                                                                                                                                                                                                                                                                           | src/Sheet.test.ts                                   |
| Z2, a saved SSHSIG (the stand-in for Z1): a signature made once by real `ssh-keygen -Y sign` with the key of fixed test words and a fixed label checks under Identity's strict verify over SSHSIG's signed data, against the key `Sheet.signer` gives for those words; the key in the blob equals it; the same signature over a changed text and with another namespace does not                                                                                                                                                                                   | test               | scenario: why not generated: the vector is one real `ssh-keygen` run, saved, so every pull request checks the key's kind without a process | derive with another label: red; derive the public key from the entropy: red                                                                                                                                                                                                                                                                                                                                                                      | src/Sheet.test.ts, fixtures/sheet/                  |
| Z1, `ssh-keygen` takes the key (the ticket's law): for each (z), the seed written as an `openssh-key-v1` file in a temp folder from a scope; `ssh-keygen -y -f` prints `ssh-ed25519` and the key's 32 bytes; `ssh-keygen -Y sign -n <ns>` signs the message; `ssh-keygen -Y verify` with an allowed-signers line written from the `KeyId` accepts it; Identity's strict verify over SSHSIG's signed data accepts its signature. No `ssh-keygen` fails the law, never skips. 3 runs                                                                                 | test (integration) | (z)                                                                                                                                        | any plant of W2: red                                                                                                                                                                                                                                                                                                                                                                                                                             | src/Sheet.integration.test.ts                       |
| B1, a recovery lands: after (e1) on (r), every key of h1 that was in, of every kind, other than the sheet, is `recovered { sheet }`; a key already out keeps its first state; the sheet is `spent { device }`; the device and the new sheet are in, of h1, `added { addedBy: sheet }`; h1 has one live sheet and the same joins; every key and agent of h2 is as before; h1's keyed agent gets no sender, its name lands again on a grant by the new device, its id is `AgentKnown`; the waiting own-invite accept can still be granted by the new device. 20 runs | test               | (r), (e1)                                                                                                                                  | leave the lost devices in: red; take out only kinds `human` and `recovery`: the client-key line red; leave the sheet in: the one-sheet line red; overwrite a key already out: red; let the device in under `granted`: the origin line red; take out h2's keys too: red                                                                                                                                                                           | src/Recovery.test.ts                                |
| B2, recoveries refused: each (e2) gets its reason in the order of `### What apply checks`, and nothing changes. 20 runs                                                                                                                                                                                                                                                                                                                                                                                                                                            | test               | (e2)                                                                                                                                       | skip `NoDevice`: red; drop `SeenAhead`: the one-past-head line lands, red; compare with `<`: the exact-boundary line of (e1) is `KeysChanged`, red; count only keys that came in (not ones that went out): the revoke and cascade lines land, red; stamp the revision for every change, any human: (e1)'s other-human line is `KeysChanged`, red; check `KeyKnown` before `KeysChanged`: a drawn value that hits both gets the other reason, red | src/Recovery.test.ts                                |
| B3, a sheet lets one device in: each (e3) gets `KeyOut` or `NotHuman`, and nothing changes. 20 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                | test               | (e3)                                                                                                                                       | leave the spent sheet in: the second recovery lands, red; let a sheet sign a grant: red                                                                                                                                                                                                                                                                                                                                                          | src/Recovery.test.ts                                |
| J1, a new sheet: (j1) lands with h1's old sheet `replaced { replacedBy, sheet }`, the new one in under `added`, one live sheet, every other key as before; (j2) each gets its reason; (j3) replaces only h2's sheet. 20 runs                                                                                                                                                                                                                                                                                                                                       | test               | (j1), (j2), (j3)                                                                                                                           | leave the old sheet in: red; let a device in on this path: the `DeviceCarried` line lands, red; replace every human's live sheet: (j3) red                                                                                                                                                                                                                                                                                                       | src/Recovery.test.ts                                |
| O1, a sheet's key comes in only by its own human: over every (h) history, for every key of kind `recovery` in the project, the first change that named its public key was signed by a key that is, or becomes, of the sheet's human. 60 runs                                                                                                                                                                                                                                                                                                                       | test               | (h)                                                                                                                                        | give a new sheet to the first human, not the signer's: red; let `granted` take kind `recovery` (widen the literal): the walker's kind forms land, red                                                                                                                                                                                                                                                                                            | src/RecoveryLive.test.ts                            |
| V4, live above through recoveries (Q7 and V2 over recovery histories): after every step, no client key that is in has a granter that is not in, no key that is not in gets a sender, every human has exactly one sheet in, and no key text appears twice across keys, invites and waiting accepts. 60 runs                                                                                                                                                                                                                                                         | test               | (h)                                                                                                                                        | take out only kinds `human` and `recovery` on a recovery: red; leave the old sheet in on a new sheet: the one-sheet line red                                                                                                                                                                                                                                                                                                                     | src/RecoveryLive.test.ts                            |
| V3, the model with recoveries: for every (h) history, each `added`'s answer and the keys after it equal a hand model's, whose per-human last change is found by comparing each key's id and state between steps (never by object identity). 60 runs                                                                                                                                                                                                                                                                                                                | test               | (h)                                                                                                                                        | find the last change by comparing list lengths: a revoke after `seen` lands, red; check `SeenAhead` after `KeysChanged`: a drawn `seen` past the head is `KeysChanged`, red                                                                                                                                                                                                                                                                      | src/RecoveryModel.test.ts                           |
| M10, a recovery through `Membership`: on the memory log, the owner's project made with a sheet from `Sheet.make`; a new device types the words, reads `view`, signs and submits an `added`; the device is in, the old keys out, the next sheet live; the same `added` sent again an hour later on `TestClock` answers its first revision and the log does not grow; a new service over the same log views the same project                                                                                                                                         | test               | scenario: why not generated: the classes run on the pure value in B1 to B3; this shows the words, a service and a log together once        | append before `take`: red; decide `KeysChanged` with the head at catch-up rather than the revision `apply` holds: the replay fails `BadRow`, red                                                                                                                                                                                                                                                                                                 | src/RecoverySubmit.test.ts                          |
| M11, the race: a device reads at revision r, another key of that human submits a grant, the device's `added` with `seen: r` is `KeysChanged` and keeps nothing; read again and signed again, it is kept                                                                                                                                                                                                                                                                                                                                                            | test               | scenario, as M10                                                                                                                           | drop the `KeysChanged` check: the first submit is kept, red                                                                                                                                                                                                                                                                                                                                                                                      | src/RecoverySubmit.test.ts                          |
| C1 (changed), the exact bytes: the pinned texts stay byte for byte, and these are pinned: an `added` with a device and one without                                                                                                                                                                                                                                                                                                                                                                                                                                 | test               | format: written by hand                                                                                                                    | write `seen` before `sheet`: red; write `"device":null`: red                                                                                                                                                                                                                                                                                                                                                                                     | src/Change.test.ts                                  |
| C2 (changed), one text per change: `added` round-trips; `seen` of -1, 1.5 and a string, and an `added` with a `human` key, are `NotAChange`. 100 runs, as today                                                                                                                                                                                                                                                                                                                                                                                                    | test               | changes with `added`                                                                                                                       | read with `onExcessProperty: "ignore"`: red                                                                                                                                                                                                                                                                                                                                                                                                      | src/Change.test.ts                                  |
| Y6, recovery types: `Change.Added` has no `human` field (`make({ human })` does not compile); `Sheet.signer` answers `Result<Signer<never, never>, WordsRefused>`; `Sheet.make` an `Effect<Sheet>` with no error and no need; `Sheet.words` is `Redacted`; `Origin["_tag"]` is `created`, `granted` and `added`                                                                                                                                                                                                                                                    | type               | type                                                                                                                                       | type `words` as `string`: red                                                                                                                                                                                                                                                                                                                                                                                                                    | src/Recovery.types.test.ts                          |
| Y2 and Y5 (changed): the reasons are exactly the twenty-eight; `State["_tag"]` is exactly the six                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | type               | type                                                                                                                                       | add a reason of `string`: red                                                                                                                                                                                                                                                                                                                                                                                                                    | src/Project.types.test.ts, src/Invite.types.test.ts |
| T6, the spans: `Sheet.make` makes one `identity.sheet` with only `kalfa.identity.key`; `Sheet.signer` and the sheet signer's `sign` make none; a kept `added`'s submit span carries `kalfa.identity.seen`. 20 runs                                                                                                                                                                                                                                                                                                                                                 | test               | (d), (e1)                                                                                                                                  | annotate `identity.sheet` with the label: red; leave out `seen`: red                                                                                                                                                                                                                                                                                                                                                                             | src/SheetSpans.test.ts                              |
| X5, no leak: for every flow of (l5), the words (whole), the entropy and the seed are in no span name, attribute, event or end, no `ChangeRefused` or `WordsRefused` shown as `String`, `JSON.stringify`, `Cause.pretty` or inspect, no `Sheet` shown those ways, no `Signed` or `Kept` text and no field of the project, as is, base64, base64url or hex. 50 runs                                                                                                                                                                                                  | test               | (l5)                                                                                                                                       | annotate `identity.sheet` with the words: red; keep `words` as a plain string: red; put the seed on the signer object: red                                                                                                                                                                                                                                                                                                                       | src/SheetLeak.test.ts                               |
| P1, P2, L1, L2 (changed): P1, the dependencies are `@noble/curves`, `@noble/hashes` and `@scure/bip39`, each exactly 2.4.0, and the Ledger; P2, the root adds `Sheet` (exactly `Label`, `make`, `signer`) and `WordsRefused`, and nothing of `internal/`; L1 reads `Sheet.ts` and `internal/words.ts`; L2, noble only in `internal/ed25519.ts` and `internal/words.ts`, `@scure/bip39` only in `internal/words.ts`                                                                                                                                                 | test               | scenario: the package's files at head                                                                                                      | import `@scure/bip39` in `Sheet.ts`: L2 red; read global `crypto` for the bytes: L1 red; export `internal/words.ts`'s `seed`: P2 red                                                                                                                                                                                                                                                                                                             | src/Package.test.ts                                 |

L3 stands: `RecoverySubmit.test.ts` is not reached from `/test`, and `Recovery.test-support.ts` and
`Sheet.test-support.ts` import no package of this repository. Q7 (`SignIn.test.ts`) and V2 (`InviteLive.test.ts`)
stand unchanged and green: no walker they use draws an `added`. V4 states their rules over recovery histories. No new
timing law: a recovery checks one signature, as a grant does, and `#with`'s comparison is one pass over the keys it
already maps.

**How Z1 runs.** The repo's rule makes a law that starts a real process a `*.integration.test.ts` file, and the
skill's rule keeps it off the laptop's plain run. `ssh-keygen` sends no signal, calls no `launchctl` and starts no
Electron, so it breaks no laptop rule, and a person may run the file by hand. The package gains a `test:integration`
script (`vitest run integration.test`, as `kalfa/git` has it), so the scheduled full run's `integration` leg on
`ubuntu-latest` runs it on main. Z2 is its stand-in on every pull request. No stand-in replaces Z1: the claim is that
OpenSSH as installed loads and signs with this key, and only OpenSSH shows that. The laws step makes Z2's vector once
with real `ssh-keygen`, from throwaway test words used for nothing else, and writes how in `fixtures/sheet/README.md`,
as `next/packages/libfabrika/fixtures/sshsig/README.md` does.

The plants are the laws-and-build step's, made in a scratch copy and undone, each a `Plant:` line in the laws commit.
The recovery walker must draw a `seen` that is both past the head and before a change, or V3's second plant stays green.

## Is this a setting?

- The label: yes, the app's (1766: "0024's recovery label becomes an app setting with the same value"). Identity takes
  it as an argument and never reads a setting itself.
- 12 words, 16 bytes, HKDF-SHA256, the empty salt, the English list: no. Decision 0024 fixes them, and changing one
  changes every sheet's key.
- What a recovery takes out, the order of the checks, the span names: no. They are the contract every client meets.

## What fact is lost if it is not recorded now

- **Which sheet let which device in, and which key replaced which sheet**: `spent { device }`, `replaced { replacedBy,
  sheet }`, `added { addedBy }`. A leaked sheet's use must be traceable from the first time (0086).
- **The revision the device read**: `seen`, inside the signed text, kept forever in the log.
- **Why each key went out**: `recovered { sheet }` beside `out` and `startedOver`.
- Derived things wait: when a human's keys last changed rebuilds from the log, so `#keysAt` stays private.

## Calls taken

- A recovery takes out every key of the human (70%). Doubts; the owner's question.
- One `added` change, the signer's kind picks the path (70%). Doubts.
- `@scure/bip39` and the English list (75%). Doubts.
- The Membership scenarios in a new file (75%). Doubts.
- `#keysAt` private, derived in `#with` (75%). Doubts.
- `seen` past the head is `SeenAhead` (85%). Without it a forged far-future `seen` skips answer 5's rule.
- A new sheet is checked against `seen` too (80%). The ticket puts `seen` on every `added`, and a race with another
  new sheet is a race on the human's keys.
- New origin `added { addedBy }`, not `granted` (80%). The glossary says a grant is made by a key of kind `human`, and
  a sheet is not one.
- Three new key states, named for what happened (80%). `next/` uses `spent` and `replaced`; `recovered` names the sheet.
- `WordsRefused` says which check failed but not which word (75%). A position is not secret, but the words are, and
  the app can show "one word is not on the list" without it.
- `Sheet.signer` is a plain call answering a `Result`, and `Sheet.make` an Effect (85%). Only drawing bytes is an
  effect, as `Project.created` is plain.
- Identity makes the sheet's signer (80%). Glossary says Identity never holds a private key; this signer's key exists
  only in its closure while the recovery screen is open, and Secrets would keep it, which 0024 forbids ("never written
  to the device"). The README says so beside the key table.

## Files

| File                                                           | Product lines expected | What                                                                                                                                                                         |
| -------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/identity/src/Sheet.ts                                    | 60                     | `Label`, `Sheet`, `make`, `signer`                                                                                                                                           |
| kalfa/identity/src/internal/words.ts                           | 45                     | `normal`, `entropy`, `words`, `seed`, `draw`                                                                                                                                 |
| kalfa/identity/src/internal/ed25519.ts                         | 10                     | `publicKeyFrom`, `sign`                                                                                                                                                      |
| kalfa/identity/src/Errors.ts                                   | 15                     | `WordsRefused`, the four reasons                                                                                                                                             |
| kalfa/identity/src/Change.ts                                   | 15                     | `Added`, the union                                                                                                                                                           |
| kalfa/identity/src/Key.ts                                      | 15                     | `Origin.added`, `State.recovered`, `spent`, `replaced`                                                                                                                       |
| kalfa/identity/src/Project.ts                                  | 95                     | `#keysAt` and its stamp in `#with`, the dispatch, the recovery path, the new-sheet path                                                                                      |
| kalfa/identity/src/Membership.ts                               | 3                      | `kalfa.identity.seen` on the submit span                                                                                                                                     |
| kalfa/identity/src/index.ts                                    | 15                     | `Sheet`, `WordsRefused`, doc lines                                                                                                                                           |
| kalfa/identity/package.json                                    | 4                      | two dependencies, `test:integration`                                                                                                                                         |
| kalfa/identity/src/Sheet.test-support.ts                       | tests                  | (w), (v), (d), (z), the SSHSIG reader, the `openssh-key-v1` writer, Node's reference path                                                                                    |
| kalfa/identity/src/Recovery.test-support.ts                    | tests                  | (r), (e1) to (e3), (j1) to (j3), (h), (l5), the recovery walker and its model                                                                                                |
| kalfa/identity/src/Sheet.test.ts                               | tests                  | W1, W2, W3, Z2                                                                                                                                                               |
| kalfa/identity/src/Sheet.integration.test.ts                   | tests                  | Z1                                                                                                                                                                           |
| kalfa/identity/fixtures/sheet/                                 | tests                  | Z2's text, signature, public key line and README                                                                                                                             |
| kalfa/identity/src/Recovery.test.ts                            | tests                  | B1, B2, B3, J1                                                                                                                                                               |
| kalfa/identity/src/RecoveryLive.test.ts                        | tests                  | O1, V4                                                                                                                                                                       |
| kalfa/identity/src/RecoveryModel.test.ts                       | tests                  | V3                                                                                                                                                                           |
| kalfa/identity/src/RecoverySubmit.test.ts                      | tests                  | M10, M11                                                                                                                                                                     |
| kalfa/identity/src/Recovery.types.test.ts                      | tests                  | Y6                                                                                                                                                                           |
| kalfa/identity/src/SheetSpans.test.ts                          | tests                  | T6                                                                                                                                                                           |
| kalfa/identity/src/SheetLeak.test.ts                           | tests                  | X5                                                                                                                                                                           |
| kalfa/identity/src/Change.test.ts                              | tests                  | C1, C2 changed                                                                                                                                                               |
| kalfa/identity/src/Project.types.test.ts, Invite.types.test.ts | tests                  | Y2, Y5 changed                                                                                                                                                               |
| kalfa/identity/src/Package.test.ts                             | tests                  | P1, P2, L1, L2 changed                                                                                                                                                       |
| kalfa/identity/README.md                                       | docs                   | the sheet (words, label, HKDF), recovery and new sheet, the order of the checks, `seen` and the retry, the key states, the reasons, the key table rows, Z1 and how to run it |
| kalfa/identity/GLOSSARY.md                                     | docs                   | the words below                                                                                                                                                              |
| pnpm-lock.yaml                                                 | none                   | the two new dependencies of `@kalfa/identity`; `@noble/hashes` adds no package, `@scure/bip39` one                                                                           |

## Size

1. **The words and the key.** `Sheet.ts`, `internal/words.ts`, the curve's two lines, `WordsRefused`, the two
   dependencies, W1 to W3, Z1, Z2, Y6's sheet lines, T6's sheet lines, X5's sheet flows, P1, P2, L1, L2. About 135
   product lines. It lands whole: nothing in the project uses it yet.
2. **Recovery and new sheets.** `Added`, the origin and states, `#keysAt`, both paths, the four reasons, the submit
   attribute, B1 to B3, J1, O1, V3, V4, M10, M11, C1, C2, Y2, Y5, the rest of Y6, T6 and X5. About 145 product lines.
   It needs slice 1 for M10 only.

About 280 product lines in 10 files, and about 14 test files. I am 70% sure of the count; `Project.ts` and the recovery
walker are the parts most likely to grow. Both slices go in one pull request, since the ticket is one change. Steps:
laws-and-build (about 4 agent hours, most of it the recovery walker, its model and the SSHSIG fixtures), review (about
1.5 hours), one or two fix rounds.

## Validation

- The laws-and-build step runs its test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- Z1 by path once on the cloud box (`pnpm exec vitest run src/Sheet.integration.test.ts`, OpenSSH 9.6 there), and its
  result in the pull request. CI runs it on main's scheduled run.
- Each new file's time is given in the pull request, so 2812's lane sees none is near its bar.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.

## Records

- `kalfa/identity/GLOSSARY.md`: the new words below, and these lines changed. Change: lists `added`. Recovery sheet:
  its words become the key by HKDF-SHA256 under the app's label; using it lets one device in and makes the next; a key
  of kind `human` can make a new one, which replaces it. Recovery: by the sheet, every key of the human that was in goes
  out. Created: unchanged.
- `kalfa/identity/README.md`: as in `## Files`.
- No decision record. Each call picks how the code does what 0023, 0024, 0086 and answer 5 say. If the owner picks a
  signed drops list over "every key goes out", that changes 0023's meaning of "what the recovery will drop" and earns
  a short decision then.

## New names

- **Added** (domain word, the change `added`, 0023's word): a change signed by a human's live sheet that lets one new
  device in and brings the next sheet, or by a key of kind `human` that brings a new sheet in place of the live one. It
  carries the revision the device read. _Avoid_: recovered (a key state), reset, restore, enrolled.
- **Seen** (domain word, the field `seen`): the project's revision a device read before it signed an `added`. A change
  to that human's keys after it refuses the `added`. _Avoid_: read, expected, base, version, revision alone.
- **Spent** (key state): a sheet that let a device in. It lets nothing else in. _Avoid_: used, burned, consumed.
- **Replaced** (key state): a sheet a new one took the place of. _Avoid_: superseded, rotated (Rotate's), renewed.
- **Recovered** (key state): a key out because its human got back in with their sheet. _Avoid_: revoked (Revoke's),
  reset, dropped.
- **Label** (domain word, `Sheet.Label`): the text a sheet's words are made into a key under, passed by the app. One
  label per app, never changed, or every sheet's key changes. _Avoid_: salt, namespace, domain, context.
- `Sheet`, `Sheet.make`, `Sheet.signer`, `WordsRefused`, `addedBy`, `replacedBy`, `NoDevice`, `DeviceCarried`,
  `SeenAhead`, `KeysChanged`: code names.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan. No experiment derived a key or ran `ssh-keygen` here; the
  claims rest on the RFCs, the installed packages' source, and `next/`'s Sshsig integration test, which runs that path.
- Whether a thief who holds a lost device can keep a recovery from landing by changing the human's keys between every
  read and submit. Each change bumps the human's revision. A recovery read and submitted inside one gateway round trip
  should win, but nothing here measures it.
- Whether a person types 12 words reliably. `WordsRefused` says which check failed, not which word.
- Whether `@scure/bip39`'s `mnemonicToEntropy` throws only on a bad checksum once the count and the words passed. W1's
  checksum class shows it does for drawn values.
- How the device reads the project and sends the `added` before it can sign in (`## Findings`, 1).

## Open questions

For the owner, one:

1. **When a human comes back with their sheet, do all their old devices go out, or do they pick which?** This plan
   takes all of them out at once (70%): a thief holding the lost laptop is put out, and a leaked sheet shows the first
   time it is used. Picking means a signed list of keys to drop, as `next/` had, and lets a leaked sheet add a device
   quietly. Cost to flip: one rule, two reasons, and the B laws' expected lists.

Unresolved, short:

1. Recovery drops all old keys, no pick list: ok? (lean yes, 70%)
2. One `added` for recovery and new sheet: ok? (lean yes, 70%)
3. Add `@scure/bip39` for the word list: ok? (lean yes, 75%)
4. Recovery Membership laws outside `/test`: ok? (lean yes, 75%)

## Findings

1. **A recovering device has no way to reach the app yet.** It holds no key the project knows but the sheet, and a
   sheet gets no sender (`kalfa/identity/src/Project.ts`, `sender`: `recovery` answers none), so it cannot sign in.
   2124 and Transport's 2070 let a waiting connection send only its `accepted`. Someone must say how a device proves
   the sheet, reads that human's keys and the revision, and sends one `added`: a sign-in by the sheet that may only
   read and submit an `added`, say. Proof: 1766 answer 1, 2124's third criterion, and `### What apply checks`.
2. **2123's limit slots into the new-sheet path, and a recovery does not reset it.** 2123 says that once a human has
   held a passkey, a key of kind `human` alone cannot add a sheet. Its check goes before `KeyKnown` on the new-sheet
   path. A recovery adds no join, so a passkey held before a recovery still counts, as 2113's Finding 5 reads "since
   the last join". Proof: 2123's title, `### What apply checks`.
3. **2118: the entry id of an `added` and where `seen` is checked.** One sheet key is used once, so an id built from
   the new sheet's key fits the Ledger's id rule; a resend is the Ledger's resend. `seen` is checked by `apply` inside
   the same transaction as every rule, so nothing new is needed there. Proof: 2113's Finding 3 for the other changes.
4. **The label's value lives only in decision 0024.** No code holds `fabrika-recovery-v1` today, in any version. The
   app ticket that first shows a sheet must declare the setting with that value and a law that pins it, or the first
   sheet printed makes keys under another label. No open ticket names it. Proof: `rg -i "fabrika-recovery"` outside
   `node_modules` finds only `.kalfa/decisions/0024-recovery-words-are-a-key.md`.
5. **0024's "second path" puts the private key on disk.** Signing with `ssh-keygen -Y sign` needs the seed written as
   an OpenSSH key file, which 0024 forbids on the device. So the second path is a person's own act, outside the app, and
   Z1 does it only in a temp folder it removes. Nothing here offers a command for it. Proof: decision 0024's last
   sentence, `### The words and the key`.
6. **Invites made by keys a recovery takes out stay open for their day**, as 2113's Finding 6 says of a revoke. A thief
   who made an invite from a lost device before the recovery still needs a grant from a key that is in. Proof:
   `### What apply checks` has no rule on invites.
