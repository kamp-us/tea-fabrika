# Plan: @kalfa/identity, a client rotates its own key (ticket 2115)

This is the kalfa packages (`kalfa/`), new work in `kalfa/identity`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2115. It builds on five merged tickets: 2110
(https://github.com/kamp-us/tea-fabrika/pull/2721, plan `.kalfa/quests/kalfa-identity-keys-PLAN.md`), 2111
(https://github.com/kamp-us/tea-fabrika/pull/2745, `kalfa-identity-membership-PLAN.md`), 2112
(https://github.com/kamp-us/tea-fabrika/pull/2794, `kalfa-identity-sign-in-PLAN.md`), 2113
(https://github.com/kamp-us/tea-fabrika/pull/2836, `kalfa-identity-invite-PLAN.md`) and 2114
(https://github.com/kamp-us/tea-fabrika/pull/2868, `kalfa-identity-recovery-PLAN.md`). The parent is
https://github.com/kamp-us/tea-fabrika/issues/1766, with the owner's answer 7
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950). Decisions 0022, 0026, 1874, 0090 and 0091
apply. Words: `kalfa/identity/GLOSSARY.md`. One pull request, `Closes #2115`. It touches only `kalfa/identity`, adds no
dependency, and imports nothing new from this repository: not `@kalfa/secrets`, and the Ledger still only through
`Errors.ts`.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
// 0. The client W signed in on a connection. The gateway holds the sender check gave it.
const sender = SignIn.check(project, proof, challenge); // Result.succeed(window { key: W, actsFor: h1 })
// 1. Secrets rotates the client's key (not this ticket). The NEW key W2 signs one change naming the old key.
const rotated =
  yield * Signed.make(Change.Rotated.make({ project: "p1", key: W, next: W2 }), newSigner);
// 2. It goes over the connection W opened, so the gateway hands over the sender it stamped there.
yield * membership.submit(rotated, sender.success); // 9, the revision it was kept at
// W is out (`rotated { next: W2 }`); W2 is in, kind window, human h1, granted by the key that granted W.
// Without the stamp: ChangeRefused { reason: "NoSender" }. With another key's stamp: "OtherSender". Signed by W: "KeyKnown".
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build: each is one rule and a few law lines to flip.
None needs the owner: each picks how the code does what answer 7 already says.

- **The stamp is kept with the change, as `Kept.sentBy` (75%).** `apply` is pure and takes a `Kept`, and a new
  service rebuilds the project from the log. If the stamp were checked only at submit and not kept, a replay could
  not run the rotate rule, and `apply` would answer differently on a replay than the first time. So `Kept` gains an
  optional `sentBy: Sender`, beside `keptAt`, and the log keeps it. This is the same move 2113 made for time: the fact
  `apply` reads comes in the value, never from the side. Membership keeps the stamp with any change it is handed with,
  not only a `rotated`: who sent a change is a fact lost forever if not written when it lands (the design
  reference's "data shape comes first", and 0026: the gateway stamps every input). Only the rotate path reads it.
  The other way, keeping it only on a `rotated`, records less and needs one more branch.
- **A `rotated` signed by a key the project has is `KeyKnown` (70%).** This mirrors `accepted`: "the new key is new".
  It covers the ticket's "signed by the old key" case. The other way, `BadSignature`, reads better for that one case,
  but it would split the rule that every change bringing a new key is signed by that key, which the project never
  had. Cost to flip: one line in `apply`, one law line.
- **Two new reasons, `NoSender` and `OtherSender` (75%).** No stamp at all is a gateway that forgot to pass it; a stamp
  that is not the replaced key's sender is the wrong connection or a forged claim. The package already pairs reasons
  this way (`NoSheet` and `SheetCarried`, `NoDevice` and `DeviceCarried`). One reason for both would also work.
- **The new key's field is `next` (75%).** Answer 7's sketch says `publicKey`, and it says it was not type-checked. In
  this package every `KeyId` is a public key, and `publicKey` is already the name of the call in `Ids.ts` that turns a
  `KeyId` into bytes. `key` stays the replaced key, as in the sketch and as `revoked.key` names the key that goes out.
  `next` is the glossary's own word ("brings the next sheet").

## How others do it

- **ACME account key rollover** (RFC 8555, section 7.3.5, from memory). A `keyChange` request is an inner JWS signed by
  the new key, naming the account and the old key, wrapped in an outer JWS signed by the old key. Both keys prove
  themselves in one request. Here the outer proof is the sign-in: the gateway checked the old key's signature over a
  fresh challenge on this connection, and its stamp says so. The new key signs the change. Same two proofs, one
  change.
- **Keybase sibkeys** (Keybase's sigchain docs, from memory). Adding a key takes a link signed by an existing key and a
  "reverse signature" by the new key, so nobody can claim a key they do not hold. Our new key signs the whole change,
  which is the reverse signature.
- **Erlang/OTP's `gen_server:call`.** The runtime puts `From` beside the message; the message never claims who sent it.
  The stamp is that `From`: it comes from the gateway, outside the signed body, as the glossary's **Sender** says.
- **Elm.** `update` gets every fact as data. 2113 put the time into `Kept` for this reason, and the stamp goes the same
  way, so `apply` stays a plain function of the project and one value.
- **SSH and TLS certificates** rotate by issuing a new certificate and letting the old one expire. That keeps two keys
  in at once. Answer 7 rules a single step: the old key is out the moment the new one is in.
- **`next/`** has no rotate (`rg -il rotat next/packages` finds nothing in its access code).
- **Secrets** has its own `rotate` and a `Rotated` fact (`kalfa/secrets`, ticket 2101). That makes the new key. Nothing
  here calls it; 2125's command joins the two.

## Searched first

- Ticket 2115 and its comment; 1766's answer 7 and the "What this cannot tell us" list under it; 2118, 2125 and 2116;
  the five earlier identity plans, the sign-in plan's Q7 notes and Finding 5 in full.
- `rg -il "rotat"`, `rg -il "stamp|sender"` and `rg -il "direct entry"` over `.kalfa/decisions .kalfa/glossary
  .kalfa/patterns .kalfa/runbooks`. Decisions read whole: 0022 (each client its own key, device keys are equal roots),
  0026 (the gateway stamps every input), 1873 (the stores make and rotate keys), 1874 (a direct entry is a case of
  Identity's sender), 1885. The other hits are Secrets' and Cloudflare's token rotation, not this.
- The code on main at 4983193: all of `kalfa/identity/src`, mainly `Project.ts`, `Membership.ts`, `Kept.ts`,
  `Sender.ts`, `SignIn.ts`, `internal/held.ts`, `MembershipTest.ts`, `History.test-support.ts`,
  `Recovery.test-support.ts` and `SignIn.test-support.ts`.
- Effect 4.1.3 (the installed one, catalog version): `Equal.equals` compares plain objects by structure
  (`node_modules/effect/src/Equal.ts`, header), so a decoded stamp and the sender `project.sender` makes compare
  equal when their fields are.

## Which kinds may rotate

Only a key that has a sender: kinds `window`, `agent`, `hands` and `command`. Answer 7 makes the stamp part of the
proof, and `project.sender` gives one only to an in key of those kinds; decision 0022 makes every device key a root
that other keys hang under by `grantedBy`, so a device key that changed its id would orphan them. A `human` key, a
sheet and a passkey never sign in, so no stamp can name them, and the rule below refuses them with no code of their
own. (90%.)

A rotated client key has nothing under it: only a key of kind `human` grants. So the new key takes the old one's
`origin` whole, and a later revoke of the device that granted the old key takes the new one out by the cascade that
is already there. That keeps 2112's law Q7 green.

## The shape

### The change

```ts
// Change.ts, a sketch
/**
 * A client replaces its own key: the key it replaces and the new key. The new key signs it, and it goes over the connection the old key opened, so the
 * sender the gateway stamped names the old key.
 */
export const Rotated = Schema.TaggedStruct("rotated", {
  project: ProjectId,
  key: KeyId,
  next: KeyId,
});

export const Change = Schema.Union([
  Created,
  Granted,
  Revoked,
  Invited,
  Accepted,
  Added,
  Rotated,
]).pipe(Schema.toTaggedUnion("_tag"));
```

Its one text, with the field order the schema gives:

```text
{"_tag":"rotated","project":"p1","key":"ed25519:<43>","next":"ed25519:<43>"}\n
```

### The key state

```ts
// Key.ts, a sketch: one more case. The old key names the key that took its place.
export const State = Schema.TaggedUnion({
  in: {},
  out: { revokedBy: KeyId, revokedKey: KeyId },
  startedOver: { startedOverBy: KeyId, invite: KeyId },
  recovered: { sheet: KeyId },
  spent: { device: KeyId },
  replaced: { replacedBy: KeyId, sheet: KeyId },
  rotated: { next: KeyId },
});
```

### The stamp, kept

```ts
// Kept.ts, a sketch
export class Kept extends Schema.Class<Kept, { readonly brand: unique symbol }>(
  "@kalfa/identity/Kept",
)({
  signed: Signed,
  keptAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The sender the gateway stamped on the input that carried this change, when one was handed over. Never a sender the input claimed. */
  sentBy: Schema.optionalKey(Sender),
}) {}
```

A `Kept` with no `sentBy` writes the same `Kept.Json` text it writes today, with no `sentBy` key, so a log written
before this reads the same. `Sender` already is a Schema (2112 made it one so a Ledger entry can hold it).

### Membership.submit: the smallest shape

```ts
// Membership.ts, a sketch: one optional argument; the errors are the same two.
readonly submit: (signed: Signed, sentBy?: Sender) => Effect.Effect<Revision, ChangeRefused | IdentityUnavailable>;

// inside, the one clock read of a try:
const kept = new Kept({ signed, keptAt: yield* Clock.currentTimeMillis, ...(sentBy === undefined ? {} : { sentBy }) });
```

How the gateway passes it: at sign-in the gateway gets a `Sender` from `SignIn.check` and holds it for that
connection. For every input on that connection that carries a signed change, it calls
`membership.submit(signed, sender)`. Callers with no connection (a test, a seed script) call `submit(signed)` as today;
only a `rotated` needs the stamp. An options object (`{ sentBy }`) was the other shape; one optional argument is
smaller and reads as a sentence. (80%.)

A resend is still found by the signed text alone (`Held.find`), before any rule, so the same `rotated` sent again over
the new key's connection, or with no stamp, answers its first revision.

### What `apply` checks, the new lines

`apply` today starts by finding `signed.key` among the project's keys. Two places change:

1. **The signer is not a key of the project.** If the body is an `accepted`, the accept path runs (as today); if it is
   a `rotated`, the rotate path runs; else `UnknownKey`.
2. **The signer is a key of the project.** Step 6 grows: it is not a `created` (`AlreadyCreated`), and it is not an
   `accepted` or a `rotated`, else `KeyKnown`: a change that brings a new key is signed by that key, which the
   project never had. This sits before the `NotHuman` check, so a window key that signs its own `rotated` gets
   `KeyKnown`, not `NotHuman`. A key that is out and signs one stops earlier at `KeyOut`, as every change does.

**The rotate path**, for a `rotated` signed by a key the project does not have:

1. The envelope names `next`, and the signature checks against it, else `BadSignature`.
2. The change names this project, else `OtherProject`.
3. A stamp came with it (`kept.sentBy`), else `NoSender`.
4. The stamp equals the sender the replaced key gets now, `project.sender(change.key)`, by `Equal.equals`, else
   `OtherSender`. This one check covers a stamp of another key, a stamp of the right key with another kind, human or
   agent name, a summoned agent's stamp with no key, a replaced key that is out, one of kind `human`, `recovery` or
   `passkey`, and one the project never had: `sender` answers none for each of the last four.
5. `next` was never used in the project (a key in or out, an invite, a waiting key or sheet), else `KeyKnown`.

Then, in one `#with` step:

- the replaced key's state becomes `rotated { next }`;
- the new key is added last: `{ id: next, kind: old.kind, human: old.human, origin: old.origin, state: in }`;
- an agent whose key is the replaced key keeps its place, id and name, and its `key` becomes `Some(next)`.

Nothing else moves. Signatures first, as on the accept path, so nobody without the new key learns anything from the
stamp rules. `#with` stamps the human's "keys last changed" on its own, since a key object changed and one came in, so
a recovery `added` whose `seen` is before a rotate of that human's key is `KeysChanged` (2114's rule, no new code).

```ts
// Project.ts, a sketch of the rotate path
#rotate(kept: Kept, change: Rotated): Result.Result<Project, ChangeRefused> {
  const signed = kept.signed;
  if (signed.key !== change.next || !signs(signed)) return refuse("BadSignature");
  if (change.project !== this.id) return refuse("OtherProject");
  const stamp = kept.sentBy;
  if (stamp === undefined) return refuse("NoSender");
  if (!Option.exists(this.sender(change.key), (now) => Equal.equals(now, stamp))) return refuse("OtherSender");
  if (this.#used(change.next)) return refuse("KeyKnown");
  // sender(change.key) was some, so the key is in the project and in.
  ...
}
```

### The reasons

Two new, thirty in all: `NoSender`, `OtherSender`. `ChangeRefused` keeps its one field. `Membership.submit`'s error
type is unchanged.

### Spans

| Span              | Change                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `identity.sign`   | unchanged: a `rotated` shows as `kalfa.identity.change` `rotated`, with the project and the signing (new) key                         |
| `identity.submit` | adds `kalfa.identity.replaces`, the replaced key, when the change is a `rotated`; `kalfa.identity.key` stays the envelope's (new) key |

No signature bytes, no body and no stamp go in a span. The stamp holds only public keys and ids, but the span does not
need it: `replaces` already names the key the stamp must name.

## Where each key goes

The earlier tables stand. This ticket adds:

| Value                                           | May go                                                                                                                                   | Never goes                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| The replaced key and the new key (public)       | `rotated`, `Signed.key`, the project's keys, the state `rotated { next }`, the span's `kalfa.identity.key` and `kalfa.identity.replaces` | nowhere it is secret: they are public |
| The new key's signature over the `rotated` text | `Signed.signature` only                                                                                                                  | the project, `ChangeRefused`, a span  |
| The stamp (`Sender`)                            | `Kept.sentBy`, so the log                                                                                                                | a span, `ChangeRefused`               |

## One value traced: W rotates to W2

1. D (h1's device, kind `human`) created the project (revision 1, h1's keys at 1). D grants a window key W (2), an agent
   key A named `lead` (3). h2 joins by invite (4 to 6). h1's keys last changed at 3.
2. W signs in: the gateway draws a challenge, W proves it, `SignIn.check` answers `window { key: W, actsFor: h1 }`. The
   gateway holds that sender for the connection.
3. Secrets makes W2 (not this ticket). W2 signs `rotated { project: p1, key: W, next: W2 }`. The client sends it on W's
   connection.
4. The gateway calls `submit(signed, window { key: W, actsFor: h1 })`. Membership catches up, finds no resend, reads the
   clock once, makes `Kept { signed, keptAt, sentBy }`, and `take` calls `apply`.
5. `apply`: W2 is no key of the project, the body is a `rotated`, so the rotate path. The envelope names W2 and the
   signature checks. The project is p1. A stamp is there. `project.sender(W)` is `window { key: W, actsFor: h1 }`,
   equal to the stamp. W2 was never used. It lands at revision 7: W is `rotated { next: W2 }`; W2 is in, kind `window`,
   human h1, `granted { grantedBy: D }`. h1's keys last changed at 7. A, h2 and every invite are as they were.
6. The log keeps `Kept.Json` with `sentBy`. A new service over the same log replays it with that stamp and gets the same
   project.
7. The client lost its answer, signs in with W2 (`check` gives `window { key: W2, actsFor: h1 }`) and sends the same
   bytes again. `Held.find` finds them: revision 7, the log does not grow.
8. A thief who copied W's private key signs in with W: `SignInRefused`. W signs a `rotated` to a key of their own: W is
   out, so `KeyOut`.
9. Later h1's laptop is lost, and h1's other device revokes D. The cascade takes out every client key D granted that
   is in: W2 goes out, as W would have. Q7 holds.
10. A, the agent, rotates the same way: its stamp is `agent { id, name: lead, actsFor: h1, key: A }`, and after it lands
    the agent keeps its id and name, with key A2, and `sender(A2)` is that agent with `key: A2`.

## Generators

Every generator is an Effect `Arbitrary` in the package's test support. A new `Rotate.test-support.ts` holds the rotate
move, its model, the rotate scene, its classes and the rotate walker, built on `Recovery.test-support.ts`'s moves and
model, and `SignIn.test-support.ts`'s `modelSender` for the stamp. `History.test-support.ts` gains one `Out` case
(`{ rotated: number }`) and its line in `stateFor`; no existing walker draws it, so Q7, V2 and V4 draw what they drew.

Each class law builds every class it names in every run from one fixture, so a run varies only keys, ids and bytes,
and 10 runs suffice.

- Scene: (s) h1 holds device D, a window W, hands H, command C, a keyed agent A named `lead`, a window X already out by
  a revoke, and sheet S; h2 holds device E and window W2h; an invite of h1 is open (key I), and an invite as a new
  human is accepted and waiting (its key K and sheet KS).
- Rotates that land: (o1) each of W, H, C and A rotates to a fresh key with the stamp `project.sender(old)`; then the
  new key of W rotates again (a chain of two).
- Refused on the rotate path, each passing every earlier check: (o2)
  - `BadSignature`: the envelope names a fresh key that is not `next`; the envelope names `next` and another key signs.
  - `OtherProject`: a valid rotate of W that names another project.
  - `NoSender`: a valid rotate of W with no stamp.
  - `OtherSender`: W's rotate stamped as W2h; stamped as H (same human); stamped `hands { key: W, actsFor: h1 }` (right
    key, wrong kind); stamped `window { key: W, actsFor: h2 }` (wrong human); A's rotate stamped with another agent
    name, and with another id; A's rotate stamped as an agent with no key; a rotate of X (out) stamped
    `window { key: X, actsFor: h1 }`; of D and of S, each stamped `window { key: <it>, actsFor: h1 }`; of a key the
    project never had, stamped as a window of it.
  - `KeyKnown`: a valid rotate of W whose `next` is I, K or KS.
- Refused because a key of the project signs: (o3) W signs its own `rotated` (`KeyKnown`); D signs one (`KeyKnown`); X
  signs one (`KeyOut`).
- Stamps kept: (k) a kept change with no stamp, and with a stamp of each of the four sender kinds, an agent with and
  without `key`.
- Changes: (c) 2110's change arbitrary with `rotated` added.
- Rotate histories: (h) the scene (s), then 8 to 15 drawn moves: grants, revokes, own invites, start-overs, recoveries
  and new sheets as the recovery walker draws them, and rotates (about one in four moves), each of a key drawn from
  every key in or out of any kind, to a key fresh or already used, signed by the new key, an old key or a stranger,
  with the right stamp most of the time and otherwise another key's, no stamp, or a bent field. Each run ends with a
  fixed tail: rotate h1's newest window key, then a recovery `added` by S with `seen` one before that rotate, then h2's
  device revokes h1's device. So the cascade line, the `KeysChanged` line and the chain are reached in every run, not
  only when the draw finds them.
- Leaks: (l6) a rotate signed and applied, and `apply` of one value of each class of (o2) and (o3).

## Laws

Every law runs in memory on every pull request. New laws go in new files, so the two slow files of
https://github.com/kamp-us/tea-fabrika/issues/2812 (`Project.test.ts`, `MemoryLog.test.ts`) gain no law and no change.
`MembershipTest.ts` changes one helper of G1, which `MemoryLog.test.ts` runs at its present count. Run counts are fixed
in each law, no higher than the classes need.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Kind | Generator                                                                                                                          | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Where                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| R1, a rotate lands: after each (o1) on (s), the old key is `rotated { next }`; the new key is in, last, with the old key's kind, human and origin; every other key, human and invite is the very value it was; the agent of A keeps its place, id and name with key `Some(next)`; `sender(new)` is `sender(old)` before, with `key` swapped; `sender(old)` is none; `SignIn.check` with the old key is `SignInRefused` and with the new one gives that sender; the old key signing a grant is `KeyOut`; the revision is one more; the chain rotates the new key the same way. 10 runs | test | (s), (o1)                                                                                                                          | leave the old key in: red; give the new key `granted { grantedBy: old }`: the origin line red; leave the agent's key as the old one: the agent's sender line red; put out every client key of that human: the "every other key" line red                                                                                                                                                                                                                 | src/Rotate.test.ts                                  |
| R2, rotates refused: each (o2) and (o3) gets its reason, by the order of `### What apply checks`, and the project is the very value it was. 10 runs                                                                                                                                                                                                                                                                                                                                                                                                                                   | test | (o2), (o3)                                                                                                                         | drop the stamp check: the `OtherSender` lines land, red; compare only the stamp's `key`: the wrong-kind, wrong-human and agent-name lines land, red; check the stamp before the signature: the `BadSignature` line with no stamp gets `NoSender`, red; let a known signer take the rotate path: W signing its own lands, red; drop `#used(next)`: the invite-key line lands, red; check `next` against `keys` only: the waiting K and KS lines land, red | src/Rotate.test.ts                                  |
| V5, rotate histories: for every (h) history, after every step, each answer, the keys and the agents equal a hand model's (the model finds "keys last changed" by comparing each key's number and why it is out, never by object identity); no client key that is in has a granter that is not in; no key that is not in gets a sender; every human has exactly one sheet in; no key text appears twice across keys, invites and waiting accepts; and a rotate that lands changes only its old key, its new key and the old key's agent. 40 runs                                       | test | (h)                                                                                                                                | the R1 origin plant: the tail's revoke leaves the new key in under a device that is out, red; the "every client key" plant of R1: red; build the project in `#rotate` without `#with` (so h1's "keys last changed" is not moved): the tail's `added` lands, red; check `KeyKnown` before `OtherSender`: a drawn rotate that hits both gets the other reason, red                                                                                         | src/RotateLive.test.ts                              |
| M12, a rotate through `Membership`: on the memory log, W signs in with `SignIn.prove` and `check`; W2 signs a `rotated`; `submit(signed)` with no stamp is `NoSender` and keeps nothing; with h2's window sender it is `OtherSender` and keeps nothing; with W's sender it is kept at the next revision; a new service over the same log views the same project; W2 signs in and gets W's sender with `key: W2`, and the same `rotated` sent again with W2's sender, or with none, answers its first revision and the log does not grow; W's sign-in is `SignInRefused`               | test | scenario: why not generated: the classes run on the pure value in R2 and V5; this shows sign-in, a service and a log together once | build `Kept` without `sentBy` in `submit`: the right-stamp submit is `NoSender`, red; keep `sentBy` at submit but have the memory log drop it: the new service fails `BadRow`, red                                                                                                                                                                                                                                                                       | src/RotateSubmit.test.ts                            |
| G1 (changed), read: `keptFor` gives every second value a stamp, and `wholeOf` holds the stamp's `Kept.Json` text, so a log that keeps a change and its time but drops the stamp is red. 100 runs, as today, through `MemoryLog.test.ts` unchanged                                                                                                                                                                                                                                                                                                                                     | test | 2111's histories, now with stamps                                                                                                  | make the memory log write `{ signed, keptAt }` only: red                                                                                                                                                                                                                                                                                                                                                                                                 | src/MembershipTest.ts                               |
| K2, the stamp kept: for each (k), `Kept.Json` round-trips the stamp field for field; a `Kept` with no stamp writes the same text as before, with no `sentBy` key (pinned); a `sentBy` that is no `Sender` (an unknown tag, a `window` with no key) is refused by the text. 20 runs                                                                                                                                                                                                                                                                                                    | test | (k)                                                                                                                                | write `"sentBy":null` when there is none: the pinned text red; type `sentBy` as `Schema.Unknown`: the refusal lines land, red                                                                                                                                                                                                                                                                                                                            | src/Kept.test.ts                                    |
| C1 (changed), the exact bytes: the pinned texts stay byte for byte, and a `rotated` is pinned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test | format: written by hand                                                                                                            | write `next` before `key`: red                                                                                                                                                                                                                                                                                                                                                                                                                           | src/Change.test.ts                                  |
| C2 (changed), one text per change: `rotated` round-trips; one with an extra key or with `next` missing is `NotAChange`. 100 runs, as today                                                                                                                                                                                                                                                                                                                                                                                                                                            | test | (c)                                                                                                                                | read with `onExcessProperty: "ignore"`: red                                                                                                                                                                                                                                                                                                                                                                                                              | src/Change.test.ts                                  |
| Y7, rotate types: `Membership["Service"]["submit"]` is exactly `(signed: Signed, sentBy?: Sender) => Effect<Revision, ChangeRefused \| IdentityUnavailable>`; `Kept["sentBy"]` is `Sender \| undefined`; `Change.Rotated.Type` has exactly `_tag`, `project`, `key` and `next`                                                                                                                                                                                                                                                                                                        | type | type                                                                                                                               | add a new error class to `submit`: red; make `sentBy` required: red                                                                                                                                                                                                                                                                                                                                                                                      | src/Rotate.types.test.ts                            |
| Y2 and Y5 (changed): the reasons are exactly the thirty; `State["_tag"]` is exactly the seven                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | type | type                                                                                                                               | add a reason of `string`: red                                                                                                                                                                                                                                                                                                                                                                                                                            | src/Project.types.test.ts, src/Invite.types.test.ts |
| T7 and X6, spans and no leak: a kept `rotated`'s submit span carries `kalfa.identity.change` `rotated`, `kalfa.identity.key` (the new key) and `kalfa.identity.replaces` (the old key); for every flow of (l6), the signature (as is, base64, base64url, hex), the body and the stamp's JSON are in no span name, attribute, event or end, and no `ChangeRefused` shown as `String`, `JSON.stringify`, `Cause.pretty` or inspect. 10 runs                                                                                                                                             | test | (o1), (l6)                                                                                                                         | leave out `replaces`: red; annotate the submit span with the signature: red; annotate it with the stamp: red                                                                                                                                                                                                                                                                                                                                             | src/RotateSpans.test.ts                             |

Q7 (`SignIn.test.ts`), V2 (`InviteLive.test.ts`) and V4 (`RecoveryLive.test.ts`) stand unchanged and green: no walker
they use draws a `rotated`. V5 states their rules over rotate histories. P2 stands: the root exports the same names,
and `Change` grows by `Rotated` inside its namespace. L3 stands: `RotateSubmit.test.ts` is not reached from `/test`, and
`Rotate.test-support.ts` imports no package of this repository. No new timing law: a rotate checks one signature, as a
grant does, and the stamp check is one `sender` call and one structural compare.

The plants are the laws-and-build step's, made in a scratch copy and undone, each a `Plant:` line in the laws commit.

## Is this a setting?

- Which kinds may rotate: no. Answer 7 and the sender rule fix it.
- The order of the checks, the reasons, the span attribute: no. They are the contract every client meets.
- Whether to keep the stamp: no. A replay needs it to decide as the first time did.

## What fact is lost if it is not recorded now

- **Who sent each change**: `Kept.sentBy`, on every change Membership is handed a stamp with. A log written without it
  never gets it back.
- **Which key replaced which**: `rotated { next }` on the old key, and the `rotated` change in the log.
- Derived things wait: a key's chain of rotations rebuilds from the states.

## Calls taken

- The stamp is kept as `Kept.sentBy`, on every change handed one (75%). Doubts.
- A `rotated` signed by a known key is `KeyKnown` (70%). Doubts.
- `NoSender` and `OtherSender`, two reasons (75%). Doubts.
- The new key's field is `next`, the old one's `key` (75%). Doubts.
- Only `window`, `agent`, `hands` and `command` keys rotate (90%). `### Which kinds may rotate`, decision 0022 and
  answer 7.
- `submit(signed, sentBy?)`, one optional argument (80%). `### Membership.submit`.
- The stamp must equal `project.sender(old)` whole, not only name its key (80%). One rule then covers a wrong kind, a
  wrong human, an out key and a key with no sender, with no reason of its own each.
- The new key takes the old one's origin whole and goes last in `keys` (85%). The ticket: "keeps who granted it"; last
  keeps `keys` in the order keys came.
- The agent's key moves to the new key in place (85%). 2113's plan: "a rotate puts no key out in this sense: the new key
  takes the old one's place, so its agents stay".
- `kalfa.identity.replaces` on the submit span (75%). The trace would lose which key went out otherwise.

## Files

| File                                                           | Product lines expected | What                                                                                                                                                                                                                   |
| -------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/identity/src/Change.ts                                   | 12                     | `Rotated`, the union                                                                                                                                                                                                   |
| kalfa/identity/src/Key.ts                                      | 3                      | `State.rotated` and its doc line                                                                                                                                                                                       |
| kalfa/identity/src/Errors.ts                                   | 4                      | `NoSender`, `OtherSender`, the count in the doc                                                                                                                                                                        |
| kalfa/identity/src/Kept.ts                                     | 4                      | `sentBy`                                                                                                                                                                                                               |
| kalfa/identity/src/Project.ts                                  | 45                     | the dispatch in both branches, `#rotate`, the agent move                                                                                                                                                               |
| kalfa/identity/src/Membership.ts                               | 8                      | `sentBy` on `submit` and into `Kept`, `kalfa.identity.replaces`                                                                                                                                                        |
| kalfa/identity/src/History.test-support.ts                     | tests                  | the `Out` case and its `stateFor` line                                                                                                                                                                                 |
| kalfa/identity/src/Rotate.test-support.ts                      | tests                  | the move, its model, (s), (o1) to (o3), (h), (l6), the walker                                                                                                                                                          |
| kalfa/identity/src/Rotate.test.ts                              | tests                  | R1, R2                                                                                                                                                                                                                 |
| kalfa/identity/src/RotateLive.test.ts                          | tests                  | V5                                                                                                                                                                                                                     |
| kalfa/identity/src/RotateSubmit.test.ts                        | tests                  | M12                                                                                                                                                                                                                    |
| kalfa/identity/src/RotateSpans.test.ts                         | tests                  | T7, X6                                                                                                                                                                                                                 |
| kalfa/identity/src/Rotate.types.test.ts                        | tests                  | Y7                                                                                                                                                                                                                     |
| kalfa/identity/src/MembershipTest.ts                           | tests                  | G1's `keptFor` and `wholeOf`                                                                                                                                                                                           |
| kalfa/identity/src/Kept.test.ts                                | tests                  | K2                                                                                                                                                                                                                     |
| kalfa/identity/src/Change.test.ts                              | tests                  | C1, C2 changed                                                                                                                                                                                                         |
| kalfa/identity/src/Project.types.test.ts, Invite.types.test.ts | tests                  | Y2, Y5 changed                                                                                                                                                                                                         |
| kalfa/identity/README.md                                       | docs                   | the rotate: the change and its text, who may rotate, the stamp and how the gateway passes it, the order of the checks, the state, the reasons, the span attribute, the key table rows; "twenty-eight" becomes "thirty" |
| kalfa/identity/GLOSSARY.md                                     | docs                   | the words below                                                                                                                                                                                                        |

## Size

1. **The stamp kept.** `Kept.sentBy`, `submit`'s optional argument, G1 changed, K2, Y7's `submit` and `Kept` lines.
   About 12 product lines. It lands whole: nothing reads the stamp yet, and every caller of `submit(signed)` still
   compiles.
2. **The rotate.** `Rotated`, the state, the two reasons, the rotate path and the agent move, the span attribute, R1,
   R2, V5, M12, C1, C2, Y2, Y5, the rest of Y7, T7 and X6. About 64 product lines. It needs slice 1.

About 76 product lines in 6 files, and about 12 test files touched. I am 75% sure of the count; `Project.ts` and the
rotate walker's model are the parts most likely to grow. Both slices go in one pull request, since the ticket is one
change. Steps: laws-and-build (about 3 agent hours, most of it the walker and its model), review (about 1 hour), one
fix round.

## Validation

- The laws-and-build step runs its test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- Each new file's time is given in the pull request, so 2812's lane sees none is near its bar, and the time of
  `MemoryLog.test.ts` before and after G1's change.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.

## Records

- `kalfa/identity/GLOSSARY.md`: the new word below, and these lines changed. **Change**: lists `rotated`. **Kept**: a
  signed change with the time the log kept it at, and the sender the gateway stamped, when one was handed over.
  **Rotate**: unchanged; it already says what this builds.
- `kalfa/identity/README.md`: as in `## Files`.
- No decision record. Each call picks how the code does what answer 7, 0022 and 0026 say.

## New names

- **Rotated** (key state): a client key out because a new key took its place, naming that key. _Avoid_: replaced (a
  sheet's), revoked (Revoke's), superseded, renewed, expired.
- `Change.Rotated`, `next`, `sentBy` on `Kept`, `NoSender`, `OtherSender`, `kalfa.identity.replaces`: code names.
  `sentBy` is the glossary's own field name for a sender.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- Whether a gateway holds one sender per connection for the connection's life. This plan assumes it, as 2112's plan
  and answer 1 do; no gateway exists yet in `kalfa/`.
- How a key of kind `human` would rotate. It cannot here: no stamp names it, and a device's new id would orphan the
  keys it granted, whose revoke cascade follows `grantedBy`. If one ever must, that cascade has to follow the rotation
  too.
- Whether a stamp that is right at sign-in can be stale by submit. If the replaced key was revoked in between,
  `sender(old)` is none and the rotate is `OtherSender`; the client is out anyway.

## Open questions

None for the owner. Every call above picks how the code does what answer 7 already says.

Unresolved, short:

1. Stamp kept on every change, not only rotate: ok? (lean yes, 75%)
2. Old-key-signed rotate is `KeyKnown`, not `BadSignature`: ok? (lean yes, 70%)
3. Two reasons `NoSender` + `OtherSender`: ok? (lean yes, 75%)
4. Field `next`, not answer 7's `publicKey`: ok? (lean yes, 75%)

## Findings

1. **A direct `rotated` must not pass on a claimed sender.** Decision 1874 makes a direct entry's sender a claim
   signed by the command's own key, not a gateway stamp. If 2118's ledger admission handed that claimed sender to
   `apply` as `sentBy`, the stamp half of the proof would be the new key's word alone. A direct rotate would need the
   old key's own signature, 1874's `direct` case, which this ticket does not check. Until someone designs that, 2118
   and 2125 should pass `sentBy` only from a gateway stamp. Proof: 1874's `Sent` sketch, and the rotate path's step 4.
2. **2118's ledger log must keep `sentBy`.** A log that keeps only the signed change and its time replays a `rotated`
   with no stamp, which `apply` refuses, so a restart fails `BadRow`. G1 (changed) turns red for such a log. 1874 puts
   the sender in Identity's slot of the entry's metadata, which fits. 2118 also picks a `rotated`'s entry id: one built
   from `next` fits, since one public key has one use. Proof: 2118's criteria on `/test` and on entry ids;
   `kalfa/ledger/src/Entry.ts` header ("who wrote it is a slot of its metadata").
3. **The old key's connection keeps a stale sender after a rotate lands, as after a revoke.** The rotate goes over the
   old key's connection, and the gateway still holds `window { key: W }` there. Nothing in Identity closes that
   connection; the app's gateway must drop or re-check a connection whose key went out, for any reason. 2125 already
   signs in again with the new key. Proof: `SignIn.check` is pure and the gateway holds the sender; `### One value
   traced`, step 7.
