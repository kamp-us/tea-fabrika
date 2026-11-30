# @kalfa/identity

A project's keys, each change signed over exact bytes, and one pure value that applies them in order. This is the first slice
(https://github.com/kamp-us/tea-fabrika/issues/2110). The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports no other package of this repository, no Node module and no telemetry. Its one dependency is `@noble/curves`, held at
exactly 2.4.0, which checks an Ed25519 signature with a plain synchronous call. Only `src/internal/ed25519.ts` imports it.

## The calls

```ts
import { Change, Project, Signed } from "@kalfa/identity";

// A Signer is a key id and a function that signs bytes. Secrets, or a test, makes it. Identity never holds a private key.
const created = yield* Signed.make(
  Change.Created.make({ project, human, device: deviceId, sheet: sheetId }),
  deviceSigner,
); // Effect<Signed, E, R>: the signer's own error and needs, and one span, identity.sign

const started = Project.created(created); // Result<Project, ChangeRefused>, no Effect
const granted = yield* Signed.make(Change.Granted.make({ project, key: laptopId, kind: "human" }), deviceSigner);
const next = Result.flatMap(started, (project) => project.apply(granted)); // Result<Project, ChangeRefused>
```

- **`Signed.make(change, signer)`** writes the change's exact text, calls the signer once with its UTF-8 bytes, and keeps the text, the
  signer's key and the signature. It is the one Effect here. A signature that is not 64 bytes is a defect, so the error is always the
  signer's own.
- **`Project.created(signed)`** starts a project from a signed `created` change: one human, the device key (kind `human`) and the
  sheet key (kind `recovery`).
- **`project.apply(signed)`** answers the project with one more change, or a `ChangeRefused` that holds only its reason. It never
  changes the project it is called on, and the same value on the same project always gives the same answer.
- **`project.keys`** lists every key in the order it came, in or out. A key that is out stays in the list for good, so it can never
  come back in, by a new grant or by an old one sent again.
- **A project is frozen.** The project, its lists, every key, its origin and its state are frozen, and the constructor takes a token
  only `Project.ts` holds. So even code past the types cannot add a key that no change let in.

## The exact bytes

A change is written as JSON in its schema's field order, with no spaces, and one line feed at the end:

```text
{"_tag":"granted","project":"p1","key":"ed25519:<43 characters>","kind":"human"}\n
```

`Change.read` takes a body only when writing the change it reads gives back the same text, so a change has one text: no spaces, no
other key order, no extra key, exactly one line feed. `Signed` keeps the text that was signed, and a checker never rebuilds the bytes
from a parsed value, so a change in how JSON is written can never break an old signature. Before v0.0.0 a changed shape wipes the
data: there is no version field, and a new kind of change is a new tag.

## A key's id

A key is known by its public key: `ed25519:` and the 32 bytes in base64url, 43 characters, no padding. An id and a public key can
never disagree. The check has three steps, in order:

1. The text is `ed25519:` and 43 base64url characters.
2. Decoding them and writing them back gives the same text, so only the one text a key has is an id.
3. The 32 bytes are a strict Ed25519 point that is not of small order. A sheet or a granted key that is no point could never sign,
   and a project started with such a sheet would have no way back. So a change that names one is `NotAChange`.

## What `apply` checks, in order

1. `signed.key` is a key of the project, else `UnknownKey`.
2. It is in, else `KeyOut`.
3. The signature checks against it over the body's bytes, else `BadSignature`.
4. The body reads as a change (its exact text), else `NotAChange`.
5. The change names this project, else `OtherProject`.
6. It is not a `created`, else `AlreadyCreated`.
7. The signing key is of kind `human`, else `NotHuman`.
8. A grant: the key is not in the project, in or out, else `KeyKnown`. It comes in with its granter's human.
9. A revoke: the key is in the project and in, else `NotIn`; it is not the signer, else `SelfRevoke`; it is not the sheet, else
   `SheetNotRevoked`. It goes out, and so does every key that is in, of kind `window`, `agent`, `hands` or `command`, that it let in.
   A key of kind `human` never goes out with another: every device is an equal root.

`Project.created` reads the body first, since the key is inside it: `NotAChange`, `NotCreated`, `BadSignature` (the envelope names
the device and the signature checks against it), then `KeyKnown` when the device and the sheet are one key.

## Where each key goes

| Value | May go | Never goes |
|---|---|---|
| A private key | the Signer's closure, owned by Secrets or a test | any value Identity makes or keeps, a span, an error |
| A public key (a `KeyId`) | changes, `Signed.key`, the project, the span's `kalfa.identity.key` | nowhere it is secret: it is public |
| A signature | `Signed.signature` only | the project, a `Key`, `ChangeRefused`, a span |
| The signed text | `Signed.body` | a span, `ChangeRefused` |

2111 and 2118 keep `Signed` whole when they store a change: `grantedBy` comes from `Signed.key`, which is outside the signed body, so
a log of bodies alone could never rebuild the cascade.

## Why strict RFC 8032

The check is `ed25519.verify(signature, bytes, publicKey, { zip215: false })`. Secrets signs through WebCrypto, whose verify is strict,
so the two answer the same on every signature a real signer makes. Strict mode also refuses a small-order public key, which could
otherwise make two different messages check under one key. Moving to the looser rule later accepts more, so no kept change stops
checking.

## How long it takes

T1 (`src/Timing.test.ts`) rebuilds a project from 100 signed entries in a cold process and records the time it measured with Vitest's
`annotate`. Vitest's JSON report does not keep that note; Vitest's verbose output prints it:
`pnpm exec vitest run src/Timing.test.ts --reporter=verbose`, in this folder. The line it must stay under is 1,000 ms on the CI runner. The first build measured 178 to 255 ms on a laptop. With the point
check on every key id, a cloud box measured 310 to 351 ms alone, cold, and about 560 ms with every test file running at once, with noble's one-time setup in the number. The line is far above that,
so it catches a wrong library or a check per key per change, and never flakes.

One signature check costs about 1.4 ms on that box, and it is most of the time of an apply. A log of a few thousand entries takes
seconds to rebuild cold, so a caller that keeps a log should keep the project too, and check only new entries.
