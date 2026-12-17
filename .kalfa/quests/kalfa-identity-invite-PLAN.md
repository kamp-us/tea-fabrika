# Plan: @kalfa/identity, invite a human, accept on a new device, grant its key (ticket 2113)

This is the kalfa packages (`kalfa/`), new work in `kalfa/identity`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2113. It builds on three merged tickets: 2110 in
https://github.com/kamp-us/tea-fabrika/pull/2721 (plan `.kalfa/quests/kalfa-identity-keys-PLAN.md`), 2111 in
https://github.com/kamp-us/tea-fabrika/pull/2745 (plan `.kalfa/quests/kalfa-identity-membership-PLAN.md`) and 2112 in
https://github.com/kamp-us/tea-fabrika/pull/2794 (plan `.kalfa/quests/kalfa-identity-sign-in-PLAN.md`). The parent is
https://github.com/kamp-us/tea-fabrika/issues/1766 with the owner's answers
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950). Decisions 0022, 1786, 1787, 1830, 1911,
1912, 0090 and 0091 apply. Words: `kalfa/identity/GLOSSARY.md`. One pull request, `Closes #2113`. It touches only
`kalfa/identity`. It imports nothing new: the Ledger only through the three error classes `Errors.ts` already takes,
and nothing from `@kalfa/secrets`.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
// 1. A human key in the project makes an invite. The invite is a one-time key pair: the link holds its private half.
const invited =
  yield *
  Signed.make(
    Change.Invited.make({
      project,
      invite: inviteKey.key,
      human: "h2",
      brings: { _tag: "newHuman" },
    }),
    ownerDevice,
  );
// 2. The new device answers with its own new key and its new sheet. Both its key and the invite key sign.
const accepted =
  yield * Signed.accept({ project, kind: "human", sheet: sheetId }, newDevice, inviteKey);
// 3. A human already in grants that key, naming the invite. The key and the sheet come in, and h2 has joined.
const granted =
  yield *
  Signed.make(
    Change.Granted.make({ project, key: newDevice.key, kind: "human", invite: inviteKey.key }),
    ownerDevice,
  );
// Every change now carries the time the membership log kept it, so "good for one day" is a pure rule:
project.apply(kept); // kept: Kept { signed, keptAt }, Result<Project, ChangeRefused>
yield * membership.submit(accepted); // Membership reads its Clock once per try; the public call is unchanged
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build. Each is one rule and a few laws to flip.

- **The time a change was kept goes into the membership log, and `apply` takes it (70%).** "Good for one day" needs a
  clock, and `apply` is pure and runs again on every catch-up. So the decision's time must be kept with the change, or a
  replay a week later refuses what it took. This plan adds `Kept { signed, keptAt }`: `Membership.submit` reads
  `Clock.currentTimeMillis` once per try, decides with it, and the log keeps it. `project.apply(kept)` replaces
  `project.apply(signed)`, as 1766's sketch already wrote it (`apply(change: Kept)`). The public `submit(signed)` does
  not change; the `MembershipLog` port does (it reads and appends `Kept`). The other ways: check the day only at the
  door and trust every kept change on replay (loses when an accept happened, and puts the rule in two places), or let
  the signer write its own time (an untrusted clock, and a skew number with no source). Cost: every `apply` call in
  the tests changes, which meets the lane on https://github.com/kamp-us/tea-fabrika/issues/2812 in `Project.test.ts`.
- **The day bounds the accept, not the grant (70%).** Decision 1786 says the link is good for one day, and a link is
  used to accept. An `accepted` kept more than one day after its `invited` is `InviteExpired`. A grant of a key that
  accepted in time lands whenever a human gets to it. The other way refuses a late grant, so a granter away for a day
  makes the invitee start again.
- **An invite is a one-time key pair, and the link holds its private half (75%).** The `invited` change names the
  invite key's public key, and every member can read it. If that were all the link held, any member could accept
  another person's invite first, with a key they hold, and a granter could not tell. So the `accepted` change carries
  the invite key's signature over a fixed text that names the accepting key. Only someone holding the link can make
  it. This is Keybase's seitan invite token (`## How others do it`). Identity takes the invite key as a `Signer`, as it
  takes every key, so it never holds a private key. What the link's text looks like and drawing the QR code are the
  app's and 2124's.
- **A key of kind `human` may revoke another human's key, as on main (70%).** 2110's plan, Finding 2, asked this ticket
  to add "a key of kind `human` revokes only its own human's keys". That was a plan's suggestion, not a decision.
  Decision 1830 reasons about "a human whose every key was revoked", which only another human can do, since no key
  revokes itself. And the ticket puts who may act on whom in the app's Permissions rule. So Identity adds no
  same-human check on a revoke, and law R3 pins that. If the lead wants the check, it is one `if` and one reason.
- **An own invite brings a key of kind `human`, `window`, `hands` or `command`, never `agent` (70%).** The ticket names a
  second laptop, the `kalfa` command on a server and a hands machine. A key of kind `agent` needs the agent's id and
  name on its grant (2112), and a keyed agent is granted directly by the device it runs beside. Adding `agent` later
  is one literal and one field.
- **A key put out when its human starts over gets its own state, `startedOver` (75%).** The other way reuses `out`
  with the grant's signer as `revokedBy`, but no revoke happened, and the ticket asks for fields named for what was
  done. The glossary lists "reset" under _Avoid_ for recovery and says the invite "starts the human over", so the case
  is `startedOver`, not `reset`.
- **The invite names the new human's id (75%).** A human's id is "named by their caller" (2110). The inviter names it,
  so the app's Permissions rule sees which human an invite makes before anyone accepts, and an accepter cannot pick an
  id.

## How others do it

- **Keybase's seitan invite tokens** (Keybase's team docs and client source, from memory, not fetched). A team invite
  is a secret token sent out of band. The team's signed chain stores only a public key derived from the token. The
  invitee proves they hold the token by signing their acceptance with the derived private key, and an admin then adds
  them. Here: the link holds the invite's private key, `invited` holds its public key, and `accepted` carries the
  invite key's signature over the accepting key. A human already in grants, as Keybase's admin adds.
- **OAuth 2.0 authorization codes** (RFC 6749, 4.1.2 and 10.5, from memory). A code is short-lived, used once, and a
  second use is refused. Here: one `accepted` per invite (`InviteTaken`), and one day.
- **JWT expiry** (RFC 7519, 4.1.4, from memory). The verifier checks `exp` against its own clock at the moment it
  decides. Here the moment is when Membership decides, and that time is kept, so a replay decides the same.
- **Elm** (the Elm guide's Time section, from memory). `update` never reads the clock: the time arrives in a message,
  as data. Here `apply` never reads a clock: the time arrives in `Kept`, and only the Effect edge (`Membership`) reads
  `Clock`, as the repo's pattern `.kalfa/patterns/effect-state-and-time.md` says.
- **Event-sourced deciders** (the "decider" pattern, from memory). A decision takes the command, the state and the
  time, and the log keeps what was decided. 0090 is the read, decide and append half of this.
- **Erlang/OTP** has no invite. Its trust is decided once at the door (1766). Nothing here changes that: an invite only
  gets a key into the project, and sign-in stays the door.
- **`next/`** has no invite: `rg -i invite next/packages/libfabrika/src/access next/packages/libfabrika/src/transport`
  finds none. Its `access` folder joins people by a grant alone.

## Searched first

- Ticket 2113 and its comment, 1766 and all its comments, and the sibling tickets 2114, 2115, 2116, 2118, 2123, 2124,
  Transport's 2070 and the test-speed ticket 2812.
- Decisions 0022, 0023, 1786, 1787, 1830, 1874, 1911, 1912, 0090 and 0091, read whole. `rg -il` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research` and every
  `kalfa/*/GLOSSARY.md` for "invite|invitation", "same human|start.* over|full reset", "one day|expir|ttl" and
  "clock|arrivedAt|now()". Every hit in a decision, glossary or pattern was read. None fixes what a link holds, where
  the day's clock comes from, or who may revoke another human's key.
- The pattern `.kalfa/patterns/effect-state-and-time.md` ("time comes from `Clock`", a law runs on `TestClock`) and
  `.kalfa/patterns/effect-pure-domain-returns-result.md`.
- The code on main at f10bd08: all of `kalfa/identity/src`, and `kalfa/ledger/src/Entry.ts` (`arrivedAt`, the Ledger's
  own clock in milliseconds).
- Versions in `pnpm-lock.yaml`: `effect` 4.1.3 with the repo's patch, `@noble/curves` 2.4.0. In the installed Effect:
  `Clock.currentTimeMillis` (`effect/src/Clock.ts:270`), `TestClock.adjust` and `TestClock.setTime`
  (`effect/src/testing/TestClock.ts:647`, `:685`). `Schema.optionalKey`, `Schema.TaggedUnion` and `Schema.makeFilter`
  are used in this package already; `exactOptionalPropertyTypes` is on.

## The shape

### Kept: the time a change was kept

```ts
// Kept.ts, a sketch
export class Kept extends Schema.Class<Kept, { readonly brand: unique symbol }>("@kalfa/identity/Kept")({
  signed: Signed,
  /** The membership log's time when the change was decided and kept, in milliseconds since 1970, as the Ledger's arrivedAt. */
  keptAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}) {}
export const Json = Schema.fromJsonString(Kept); // the one text a log keeps

// MembershipLog.ts: read gives Kept, append takes Kept. Nothing else changes.
readonly read: (after: Revision) => Effect.Effect<ReadonlyArray<Kept>, IdentityUnavailable>;
readonly append: (kept: Kept, expected: Revision) => Effect.Effect<Revision, RevisionConflict | IdentityUnavailable>;

// Project.ts
static created(signed: Signed): Result<Project, ChangeRefused>; // unchanged: no rule of created reads a time
apply(kept: Kept): Result<Project, ChangeRefused>;               // was apply(signed)
```

- `Membership.submit(signed)` keeps its signature and its errors. Inside each try it reads `Clock.currentTimeMillis`
  once, makes `Kept`, decides with `held.take(kept)` and appends that same `Kept`. A lost race reads the clock again.
- Catch-up never reads the clock: it takes each `Kept` the log gives, so a new service decides as the first one did.
- A resend is still found by its `Signed` bytes alone (`Held.find`), before any time is read. So the same `accepted`
  sent again gets its first revision, inside the day and after it: 2111's resend rule, unchanged.
- `MemoryLog` keeps `Kept.Json` text. `Held.take` takes `Kept`; its index is still keyed by `Signed.Json`.
- No rule checks that times rise. Two services on one log may have clocks a little apart, and a rule on order would
  turn a kept change into a broken row.

### The changes

```ts
// Key.ts, a sketch
/** The kinds of key an invite for a key of one's own may bring. */
export const OwnKind = Schema.Literals(["human", "window", "hands", "command"]);

/** What an invite brings: a new human, the same human back (they start over), or one more key of the inviter's own. */
export const Brings = Schema.TaggedUnion({
  newHuman: {},
  sameHuman: {},
  ownKey: { kind: OwnKind },
});

// Change.ts, a sketch. Field order is the order the text is written in.
export const Invited = Schema.TaggedStruct("invited", {
  project: ProjectId,
  invite: KeyId, // the invite key's public key: the invite's id
  human: HumanId, // the human it makes, brings back, or adds a key to
  brings: Brings,
});

export const Accepted = Schema.TaggedStruct("accepted", {
  project: ProjectId,
  invite: KeyId,
  key: KeyId, // the accepting key; the Signed envelope names it and it signs the change
  kind: OwnKind, // the kind of that key
  sheet: Schema.optionalKey(KeyId), // the new recovery sheet's public key, for a new human or one who starts over
  inviteSignature: Schema.Uint8ArrayFromBase64Url.check(/* exactly 64 bytes, as Signed's */),
});

export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId,
  key: KeyId,
  kind: Schema.Literals(["human", "window", "agent", "hands", "command"]),
  agent: Schema.optionalKey(Schema.Struct({ id: AgentId, name: AgentName })),
  invite: Schema.optionalKey(KeyId), // new: the invite whose accepted key this grant lets in
}).check(/* 2112's agent check, unchanged */);

export const Change = Schema.Union([Created, Granted, Revoked, Invited, Accepted]).pipe(
  Schema.toTaggedUnion("_tag"),
);
```

The texts, one line each with a line feed at the end:

```text
{"_tag":"invited","project":"p1","invite":"ed25519:<43>","human":"h2","brings":{"_tag":"newHuman"}}
{"_tag":"invited","project":"p1","invite":"ed25519:<43>","human":"h1","brings":{"_tag":"ownKey","kind":"command"}}
{"_tag":"accepted","project":"p1","invite":"ed25519:<43>","key":"ed25519:<43>","kind":"human","sheet":"ed25519:<43>","inviteSignature":"<86>"}
{"_tag":"granted","project":"p1","key":"ed25519:<43>","kind":"human","invite":"ed25519:<43>"}
```

- Every grant with no `invite` has the same text as on main, and so do `created` and `revoked`. Before v0.0.0 a
  changed shape wipes the data, so nothing kept breaks.
- The invite's id is a `KeyId`, a public key, as 2110 made every key's id its public key. It is a separate brand only
  in name: the rule below keeps an invite key from ever being a key of the project.
- `kind` is on `accepted` because the ticket asks the accepted key to name its kind. For a new human or one who
  starts over it must be `human`, the new device.

### The text the invite key signs

```ts
// internal/accept.ts, a sketch: the one text an invite key ever signs.
export const text = (project: ProjectId, invite: KeyId, key: KeyId): string =>
  `kalfa-identity-accept\n${project}\n${invite}\n${key}\n`;

// Signed.ts, a sketch: the one call that makes an accepted change.
export const accept = Effect.fn("identity.accept")(function* <E1, R1, E2, R2>(
  answer: { readonly project: ProjectId; readonly kind: OwnKind; readonly sheet?: KeyId },
  device: Signer<E1, R1>, // the accepting key
  invite: Signer<E2, R2>, // the invite key, from the link
) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.project": answer.project,
    "kalfa.identity.key": device.key,
    "kalfa.identity.invite": invite.key,
  });
  const inviteSignature = yield* invite.sign(
    encoder.encode(text(answer.project, invite.key, device.key)),
  );
  return yield* make(
    Change.Accepted.make({ ...answer, invite: invite.key, key: device.key, inviteSignature }),
    device,
  );
}); // Effect<Signed, E1 | E2, R1 | R2>, the span identity.accept, the parent of identity.sign
```

- The text starts with `k`, like the sign-in text, and its first line differs from it. A change text starts with `{`.
  So the invite key's signature never reads as a change or a sign-in proof, and no other signature reads as it
  (SSHSIG's namespace idea, as 2112 took it).
- It names the project, the invite and the accepting key. The sheet and the kind are under the accepting key's own
  signature, on the change. A member who reads the kept `accepted` can copy the invite signature, but it names that
  one key, and only that key's holder can sign the change around it.
- `text` stays internal. The README writes the bytes out, and law F1 pins them.

### What the project holds

```ts
// Key.ts, a sketch
/** How a human came in: with the project, or by an invite. A human who started over has one more. */
export const Join = Schema.TaggedUnion({
  created: {},
  invited: { invite: KeyId, invitedBy: KeyId, grantedBy: KeyId },
});
export interface Human {
  readonly id: HumanId;
  readonly joins: NonEmptyReadonlyArray<Join>; // oldest first; was `origin`
}

/** A key is in, out by a revoke, or out because its human started over. */
export const State = Schema.TaggedUnion({
  in: {},
  out: { revokedBy: KeyId, revokedKey: KeyId },
  startedOver: { startedOverBy: KeyId, invite: KeyId },
});

export interface Invite {
  readonly id: KeyId;
  readonly human: HumanId;
  readonly brings: Brings;
  readonly invitedBy: KeyId;
  readonly invitedAt: number; // the keptAt of its invited change; it may be accepted until invitedAt + one day
  readonly state: InviteState; // open | accepted { key, kind, sheet: Option<KeyId> } | granted { key, kind, sheet: Option<KeyId>, grantedBy }
}

// Project.ts
class Project {
  readonly invites: ReadonlyArray<Invite>; // in the order they came, frozen, never removed
  human(id: HumanId): Option<Human>;
}
```

- A key that is not `in` is out, whichever case. `sender`, the revoke's cascade and its `NotIn` already ask
  `State.guards.in`, so a key that started over gets no sender and is never revoked again. A revoke never touches a
  key already out, of either case, as today.
- **One public key, one use.** A key text is used once in a project: as a key, a sheet, an invite, or an accepted key
  or sheet that waits. Every check that today says "not in the project, in or out" (`KeyKnown`) now also counts
  invites and waiting accepts. So a direct grant cannot take a key that waits on an invite, and an invite key can
  never sign as a key of the project. Old histories have no invites, so they get the same answers.

### What `apply` checks, in order

`apply(kept)`, with `signed = kept.signed`:

1. `signed.key` is no key of the project: read the body. Unless it is an `accepted`, the answer is `UnknownKey`, as on
   main (every old class keeps its reason). An `accepted` goes to the accept path below.
2. Then as on main: `KeyOut`, `BadSignature`, `NotAChange`, `OtherProject`, `AlreadyCreated`.
3. New, before `NotHuman`: an `accepted` signed by a key of the project is `KeyKnown`. The accepting key is new.
4. `NotHuman`, as on main. Then by tag: `granted`, `revoked` as on main and below, and `invited`.

**The accept path** (the signer is no key of the project):

1. The envelope names the accepting key (`signed.key === change.key`), else `BadSignature`, as `created` checks its
   device.
2. The signature checks against it over the body, else `BadSignature`.
3. The change names this project, else `OtherProject`.
4. The invite signature checks against `change.invite` over the accept text, else `BadSignature`.
5. The project has the invite, else `UnknownInvite`.
6. `kept.keptAt <= invite.invitedAt + DAY`, else `InviteExpired`. `DAY` is 86,400,000 ms.
7. The invite is open, else `InviteTaken`: one accepted per invite, by any key, with any sheet.
8. The kind and the sheet fit what the invite brings. A new human or the same human: kind `human`, else `WrongKind`;
   a sheet, else `NoSheet`. Its own key: the invite's kind, else `WrongKind`; no sheet, else `SheetCarried`.
9. The key and the sheet are no key text the project has used, and not one key, else `KeyKnown`.

Then the invite is `accepted` with the key, its kind and the sheet. Nothing is let in: no key, no human, no sender.

The two signatures come first, and the invite's state after (85%). Nobody without the link learns whether an invite
exists, is taken or is out of time, as 2112 checks a sign-in's signature before it looks the key up.

**`invited`**, signed by a key of kind `human` that is in:

1. The invite key is no key text the project has used, else `KeyKnown`.
2. A new human: the human is not in the project, else `HumanKnown`. The same human: the human is in the project, else
   `UnknownHuman`. Its own key: the human is the signer's human, else `OtherHuman`.

Then the invite is open, with `invitedBy` the signer and `invitedAt` the `keptAt`. Who may invite, and who may invite
whom as the same human (the owner included), is the app's Permissions rule (the ticket; decision 1912, point 6).

**`granted` with an `invite`**, signed by a key of kind `human` that is in:

1. The project has the invite, else `UnknownInvite`.
2. It was accepted, by the key this grant names, else `NotAccepted`.
3. The key is not in the project already, else `KeyKnown` (a second grant of one accepted key).
4. The grant's kind is the accepted kind, else `WrongKind`.
5. A new human: the human is still not in the project (another invite may have made it since), else `HumanKnown`.
   Its own key: the signer is a key of that human, else `OtherHuman`. The same human: no check.
6. It lands, by what the invite brings:
   - **A new human**: the human is added with `joins: [invited { invite, invitedBy, grantedBy }]`. The key comes in
     (kind `human`, that human, granted by the signer) and so does the sheet (kind `recovery`, that human, granted by
     the signer). The new human has one live sheet.
   - **The same human**: every key of that human that is in, of every kind (devices, client keys, passkeys once they
     exist, the sheet), goes to `startedOver { startedOverBy: signer, invite }`. Keys already out keep their first
     state. Then the new key and sheet come in as for a new human, and the human gains one more `invited` join. The
     human keeps their id: the same human after the start-over.
   - **Its own key**: the key comes in, of the invite's kind, of that human, granted by the signer. Nothing goes out,
     no sheet comes, no join is added: no new human joins. A client key hangs under the key that granted it and drops
     with it; a key of kind `human` is a root (0022).
   - The invite is `granted` with `grantedBy`.

A grant with no `invite` is as on main, with the wider `KeyKnown`. The day does not bound a grant (Doubts).

**`revoked`**: as on main. A key of kind `human` may revoke another human's key (Doubts), and the cascade takes the
client keys that key let in, which are always of the same human, since a grant gives its key the signer's human.

### Agents leave with the keys that started over

An agent is here while its key is in: `#present` already derives it from the key's state, never from a stored flag.
When a human starts over, every key of theirs goes out, so every keyed agent of theirs leaves in the same step: its
key gets no sender, its name is free again for that human, and its id stays used (`AgentKnown`). The `agents` list
is unchanged, as a revoke leaves it.

**How 2116 slots in.** 2116 adds summoned agents with no key, each summoned by one key of kind `human`, with a parent
for a subagent. Presence stays derived: an agent is here while its own key (if any) is in, the key that summoned it
is in, its parent (if any) is here, and it has not left. A start-over puts every key of the human out, so every agent
they summoned, and every subagent under it, leaves by the same rule with no code in the start-over path. A rotate
(2115) puts no key out in this sense: the new key takes the old one's place, so its agents stay. The law I6 below
checks presence through `sender` and the name rule, so 2116 widens it to summoned agents without changing it.

### NameTaken across two humans

`#grant`'s name check already compares the agent's human (`Project.ts:219`, with a comment that 2113 adds its law).
Law N1 reaches it: two humans each grant an agent named `lead`, and both land; the same human's second `lead` is
`NameTaken`.

### The reasons

Ten new reasons, twenty-four in all: `UnknownInvite`, `InviteExpired`, `InviteTaken`, `NotAccepted`, `WrongKind`,
`NoSheet`, `SheetCarried`, `OtherHuman`, `HumanKnown`, `UnknownHuman`. The ticket's three own-invite refusals are
`OtherHuman` (not signed, or not granted, by that human's key of kind `human`), `SheetCarried` and `WrongKind`.

### Spans

| Span              | Change                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity.accept` | new: `kalfa.identity.project`, `kalfa.identity.key` (the accepting key), `kalfa.identity.invite`; the invite signer's span and `identity.sign` are its children |
| `identity.submit` | adds `kalfa.identity.keptAt` when the change is kept, and `kalfa.identity.invite` when the change names an invite                                               |

No invite link, no invite signature and no private key goes in a span (law X4). An invite's id is a public key.

## Where each key goes

2110's and 2112's table stands. This ticket adds:

| Value                                | May go                                                                                                                       | Never goes                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| The invite key's private half        | the link, which the app makes, and the invite `Signer`'s closure                                                             | any value Identity makes or keeps, a span, an error       |
| The invite key's public key (its id) | `invited`, `accepted`, `granted`, `Invite.id`, `Join.invite`, `State.startedOver.invite`, the span's `kalfa.identity.invite` | nowhere it is secret: it is public                        |
| The invite signature                 | `Accepted.inviteSignature`, so `Signed.body`                                                                                 | `ChangeRefused`, a span, the project                      |
| A new sheet's public key             | `accepted`, then the project's keys                                                                                          | nowhere it is secret: the words stay on the device (2114) |

## One value traced: a second human joins, starts over, and adds a server

1. The owner's device D (kind `human`, human h1) made p1 at `keptAt` 0, with sheet S.
2. D's app draws an invite key I and makes a link holding I's private half. D signs
   `invited { invite: I, human: "h2", brings: newHuman }`. Membership's clock says 1,000; the invite is open, invited
   by D at 1,000.
3. h2's new laptop L2 opens the link. Its `kalfa identity accept` makes L2 (kind `human`) and a sheet S2, and calls
   `Signed.accept({ project: "p1", kind: "human", sheet: S2 }, signerL2, signerI)`. The invite signer is called once
   with the bytes of `kalfa-identity-accept\np1\n<I>\n<L2>\n`; L2's signer once with the change text.
4. L2's connection waits (2112's `UnknownKey`). It submits the `accepted` at clock 60,000. The two signatures check;
   the invite is open and 59,000 ms old; kind `human` with a sheet fits a new human; L2 and S2 are fresh. The invite is
   accepted. `SignIn.check` for L2 still answers `UnknownKey`.
5. A second run of the command sends the same bytes at clock 600,000. `Held.find` finds them: the first revision, and
   the log does not grow.
6. D signs `granted { key: L2, kind: "human", invite: I }`. h2 is added with `joins: [invited { I, invitedBy: D,
   grantedBy: D }]`; L2 and S2 are in, of h2, granted by D. Two humans, each with one live sheet.
7. L2 grants a window key W2 and an agent key A2 named `lead`. D has an agent named `lead` too; both land (N1).
   `sender(W2)` acts for h2.
8. h2 loses L2. An admin's device M (of h1) makes invite J for h2, `brings: sameHuman`. h2's new device L3 accepts with
   sheet S3; M grants L3 naming J. L2, W2, A2's key and S2 all go to `startedOver { startedOverBy: M, invite: J }`;
   L3 and S3 come in. h2 has two joins and one live sheet. A2 has left: `sender(A2)` is none, and L3 can grant a new
   agent named `lead` (a new id; A2's id stays `AgentKnown`).
9. h2's server has no key of kind `human`. L3 makes invite K for `h2`, `brings: ownKey { kind: "command" }`. The
   server's command key C accepts with kind `command` and no sheet; L3 grants C naming K. C is in, of h2, under L3.
   Nothing went out, h2 still has one sheet and two joins. Had C's `accepted` carried a sheet: `SheetCarried`; kind
   `hands`: `WrongKind`; had D (of h1) signed invite K: `OtherHuman`.
10. A stranger with a copy of an old link accepts invite I at clock 90,000,000 with key Z: the signatures check, and the
    invite is `InviteTaken` (and would be `InviteExpired` past one day had it been open).

## Generators

Every generator is an Effect `Arbitrary` in the package's test support, as 2110 to 2112 made theirs. A new
`Invite.test-support.ts` holds the invite fixture, the classes and the invite walker. `History.test-support.ts`
changes only where a second human needs it: each model row gets its human (the created human by default), a grant's
row takes its signer's human, the name rule compares humans, `keysFor` and `agentsFor` write each row's human, and
`judge` counts invite and accept keys as used. `historyFor` itself is unchanged, so every old law draws what it drew.

Each class law builds every class it names in every run, from one fixture: two humans, h1 with devices and a key of
each client kind, h2 joined by invite with a window key and a keyed agent, an open invite, an accepted invite and an
own invite. The draw varies only keys, ids, names and times, so a law needs few runs.

- Times: (t) `keptAt` at exactly `invitedAt + DAY`, at `+ DAY + 1`, at 0 after an invite kept at a later time (a clock
  behind), and drawn times between.
- Invites: (i1) one of each `brings`, valid; (i2) each that passes `NotHuman` and fails one later check: a new human
  already in, the same human not in, an own invite signed by another human's key of kind `human`, and an invite key
  that is a key of the project, an earlier invite, a waiting accepted key or a waiting sheet.
- Accepts: (a1) one for each `brings`, valid; (a2) each that passes every check before the one it fails: the envelope
  naming another key; the envelope signed over another text; another project; the invite signature by another key,
  over another accepting key, over another project, over the bare key id with no frame, and over a sign-in text; an
  invite the project never had; (t)'s late time; an invite accepted by another key, and by the same key with another
  sheet; a new or same human with kind `window`; with no sheet; an own invite with another kind; with a sheet; a key
  or sheet already used (an invite key, a project key, a waiting sheet) and a sheet equal to the key; (a3) an
  `accepted` signed by a key of the project that is in, and one that is out.
- Invite grants: (g1) one for each `brings`, valid; (g2) each that passes `NotHuman` and fails one later check: an
  invite the project never had, an open invite, a key that did not accept it, a second grant, a kind that is not the
  accepted kind, a new human made since by another invite, an own key granted by another human's key; (g3) a grant
  with no `invite` of a waiting accepted key, a waiting sheet and an invite key.
- Start-over scenes: (s) the human starting over holds a second device, a key of each client kind, a keyed agent, a
  client key already out by a revoke, and the sheet; another human holds the same kinds; the grant is signed by
  (s1) another human's key, and (s2) a key of the human who starts over.
- Own keys: (o) an own invite of kind `human` and one of kind `command`, granted, then the granting key revoked.
- Two humans: (m) agents of one name under two humans, and a second agent of one name under one human.
- Across humans: (x) a key of kind `human` of h2 revokes a device of h1 that let in client keys.
- Frames: (f) accept texts for drawn projects and keys; the same keys' sign-in texts and change texts.
- Invite histories: (v) `historyFor`'s moves mixed with invite, accept and invite-grant moves of every class above,
  and clock steps of 0, a few minutes, and more than a day, so some accepts land late.
- Kept values: (k) drawn `keptAt` from 0 to 2^53 - 1; and -1, 1.5 and `NaN`, which no `Kept` takes.
- Leaks: (l3) a `Signed.accept` that succeeds, one whose device signer fails, one whose invite signer fails, and
  `apply` of one value of each class of (a2), (g2) and (i2).

## Laws

Every law runs in memory on every pull request. None is host-only. New laws go in new files, so the two slow files of
https://github.com/kamp-us/tea-fabrika/issues/2812 grow by no law; they change only where `apply`'s argument and the
human's `joins` change. Run counts are fixed in each law and no higher than the classes need: a class law builds each
class in every run, so 20 runs vary only keys and ids; the two walker laws need more draws for the mixes.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Kind | Generator                                                                                                                                         | Plant                                                                                                                                                                                                                                                                                                                                                            | Where                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| I1, invites: (i1) lands with the invite open, its id, human and `brings` as signed, `invitedBy` the signer and `invitedAt` the `keptAt`; nothing else changes; (i2) each gets its reason. 20 runs                                                                                                                                                                                                                                                                                                           | test | (i1), (i2), (t)                                                                                                                                   | skip `HumanKnown`: red; let any key of kind `human` sign an own invite: `OtherHuman` line red; check the invite key against `keys` only: the earlier-invite and waiting-sheet lines red                                                                                                                                                                          | src/Invite.test.ts        |
| I2, accepts: (a1) lands with the invite accepted, and the keys, humans, agents and every key's sender as before, and `SignIn.check` of the accepting key still `UnknownKey`; (a2) and (a3) each get their reason, in the order of `### What apply checks`. 20 runs                                                                                                                                                                                                                                          | test | (a1), (a2), (a3), (t)                                                                                                                             | drop the envelope-names-key check: red; skip the invite signature: red; leave the project out of the accept text: the other-project signature line red; count the day with `<`: the exact-day line red; check `InviteTaken` before the signatures: a forged accept of a taken invite gets `InviteTaken`, red; let the accepted key in at once: the keys line red | src/Invite.test.ts        |
| I4, invite grants refused: (g2) and (g3) each get their reason, and nothing changes. 20 runs                                                                                                                                                                                                                                                                                                                                                                                                                | test | (g2), (g3)                                                                                                                                        | drop the accepted-key match: the other-key line red; count waiting keys out of `KeyKnown`: (g3) lands, red; skip `HumanKnown` at the grant: red; skip `OtherHuman` on an own grant: red                                                                                                                                                                          | src/Invite.test.ts        |
| I3, a new human joins: after (g1)'s new-human grant, `humans` is h1 then h2, h2's joins are one `invited` with the invite, `invitedBy` and `grantedBy`; h2's key is in, of kind `human`, granted by the signer, and the sheet in, of kind `recovery`; each human has exactly one sheet in; a window key h2's key grants acts for h2. 20 runs                                                                                                                                                                | test | (g1)                                                                                                                                              | give the new key the signer's human: red; leave the sheet out: the one-sheet line red; record the inviter as `grantedBy`: red                                                                                                                                                                                                                                    | src/Join.test.ts          |
| I5, an own key joins with no start-over: after (o), each key is in, of the invite's kind and the human, granted by the signer; every key of that human that was in is still in, the human has one sheet, its joins and the humans list are as before; revoking the granter takes the `command` key out and leaves the `human` key in. 20 runs                                                                                                                                                               | test | (o)                                                                                                                                               | run the start-over for an own key: red; record a join for an own key: red; let the own key of kind `command` stay under a revoked granter: red                                                                                                                                                                                                                   | src/Join.test.ts          |
| I6, the same human starts over: after (s1) and after (s2), every key of the human that was in, of every kind, the sheet included, is `startedOver` with the signer and the invite; a key already out keeps its first state; the new key and sheet are in; the human has one sheet, the same id and one more join; every key and agent of every other human is as before; every keyed agent of the human gets no sender, its name lands again on a grant by the new key, and its id is `AgentKnown`. 20 runs | test | (s), (s1), (s2)                                                                                                                                   | start over only keys of kind `human` and the sheet: the client-key line red; leave the old sheet in: red; overwrite a key already out: red; start over the signer's human instead of the invite's: (s1) red; count an agent here while its key is `startedOver` (write `#present` as "not `out`"): red                                                           | src/Join.test.ts          |
| N1, a name is unique per human: (m)'s two `lead` agents under two humans both land; the same human's second is `NameTaken`. 20 runs                                                                                                                                                                                                                                                                                                                                                                         | test | (m)                                                                                                                                               | drop the human from the name check: the second human's `lead` is `NameTaken`, red                                                                                                                                                                                                                                                                                | src/Join.test.ts          |
| R3, a revoke across humans: (x) lands, the device goes out with the client keys it let in, and the other human's keys stay as they were. 20 runs                                                                                                                                                                                                                                                                                                                                                            | test | (x)                                                                                                                                               | refuse a revoke of another human's key: red; take out every key of the target's human: red                                                                                                                                                                                                                                                                       | src/Join.test.ts          |
| F1, the accept text: `Signed.accept` calls the invite signer once with exactly the UTF-8 bytes of `kalfa-identity-accept\n<project>\n<invite>\n<key>\n`, written by hand in the test, and the device signer once with the change text; the change carries what each answered; every accept text is `NotAChange` to `Change.read` and equals no sign-in text of the same values. 50 runs                                                                                                                     | test | (f)                                                                                                                                               | drop the last line feed: red; sign the key id alone: red; sign with the device signer: red                                                                                                                                                                                                                                                                       | src/Invite.test.ts        |
| V1, the model with invites: for every invite history, each step's answer and the keys, humans, agents and invites after it equal the model's. 100 runs                                                                                                                                                                                                                                                                                                                                                      | test | (v)                                                                                                                                               | check `NoSheet` after `KeyKnown`: a drawn accept that hits both gets the other reason, red; decide the day from the accept's own time: late accepts land, red                                                                                                                                                                                                    | src/InviteModel.test.ts   |
| V2, live above through start-overs (2112's Q7 over invite histories): after every step, no client key that is in has a granter that is not in, no key that is not in gets a sender, every human has exactly one sheet in, and no key text appears twice across keys, invites and accepts. 60 runs                                                                                                                                                                                                           | test | (v), (s)                                                                                                                                          | start over only keys of kind `human`: a client key in under a granter that started over, red; let a direct grant take a waiting key: the once line red                                                                                                                                                                                                           | src/InviteLive.test.ts    |
| K1, kept values: every (k) value round-trips through `Kept.Json`; -1, 1.5 and `NaN` are refused. 50 runs                                                                                                                                                                                                                                                                                                                                                                                                    | test | (k)                                                                                                                                               | drop the integer check: 1.5 red                                                                                                                                                                                                                                                                                                                                  | src/Kept.test.ts          |
| G1 to G4 (changed), the port: read gives the `Kept` values appended, `keptAt` included                                                                                                                                                                                                                                                                                                                                                                                                                      | test | as 2111's, with drawn times                                                                                                                       | the memory log writes `keptAt` 0: G1 red                                                                                                                                                                                                                                                                                                                         | src/MembershipTest.ts     |
| M6, a new human through `Membership` (the ticket's first `/test` law): invite, accept and grant through `submit` end with two humans, each with one live sheet; the `accepted` sent again an hour later on `TestClock` answers its first revision and the log does not grow                                                                                                                                                                                                                                 | test | scenario: why not generated: the classes run on the pure value in I1 to I6; this shows the path through a service and a log, once per log adapter | answer a resend after the clock moved with a new revision: red; append before `take`: red                                                                                                                                                                                                                                                                        | src/MembershipTest.ts     |
| M7, an own key through `Membership`: the key is in after the grant, the human has one live sheet and every earlier key; an `accepted` for it that carries a sheet is `SheetCarried`, and one of another kind `WrongKind`, each keeping nothing                                                                                                                                                                                                                                                              | test | scenario, as M6                                                                                                                                   | run the start-over for an own key: red                                                                                                                                                                                                                                                                                                                           | src/MembershipTest.ts     |
| M8, the same human through `Membership`: the human's old keys and sheet are `startedOver` once the new key is granted, and the new ones are in. 2123 adds the same law for passkeys                                                                                                                                                                                                                                                                                                                         | test | scenario, as M6                                                                                                                                   | leave the old sheet in: red                                                                                                                                                                                                                                                                                                                                      | src/MembershipTest.ts     |
| M9, time is kept: an `accepted` submitted at exactly one day after its invite on `TestClock` is kept; one a millisecond later is `InviteExpired`; a new service over the same log, with the clock two days on, views the same project                                                                                                                                                                                                                                                                       | test | scenario, as M6                                                                                                                                   | decide with the clock at catch-up instead of `keptAt`: the new service fails `BadRow`, red; read the clock once when the service is made: the late accept is kept, red                                                                                                                                                                                           | src/MembershipTest.ts     |
| C1 (changed), the exact bytes: the pinned texts stay byte for byte, and these are pinned: an invite of each `brings`, an accepted with and without a sheet, a grant with an invite                                                                                                                                                                                                                                                                                                                          | test | format: changes and texts written by hand                                                                                                         | write `brings` before `human`: red; write `"sheet":null` on an own accept: red                                                                                                                                                                                                                                                                                   | src/Change.test.ts        |
| C2 (changed), one text per change: the new changes round-trip; a 63-byte `inviteSignature`, a `brings` with an extra key, `ownKey` with kind `agent` and a grant with `"invite":null` are `NotAChange`. 100 runs                                                                                                                                                                                                                                                                                            | test | changes with invites and accepts                                                                                                                  | read with `onExcessProperty: "ignore"`: red                                                                                                                                                                                                                                                                                                                      | src/Change.test.ts        |
| A1, A3, A5 (changed): A1 reads `joins` where it read `origin`; A3 runs on `apply(kept)` with `keptAt` 0; A5 adds `invites`, each invite and its state, and each human's `joins` to what must be frozen                                                                                                                                                                                                                                                                                                      | test | as 2110's                                                                                                                                         | drop the freeze of `invites`: A5 red                                                                                                                                                                                                                                                                                                                             | src/Project.test.ts       |
| Y2 (changed), the project's types: `reason` is exactly the twenty-four; `apply` takes `Kept`, and a `Signed` does not compile there                                                                                                                                                                                                                                                                                                                                                                         | type | type                                                                                                                                              | widen `reason` to `string`: red                                                                                                                                                                                                                                                                                                                                  | src/Project.types.test.ts |
| Y5, invite types: `Signed.accept` gives `Effect<Signed, E1 \| E2, R1 \| R2>`; `Brings["_tag"]` is exactly the three; `ownKey` with kind `agent` does not compile; `Human["joins"]` is non-empty; `State["_tag"]` is exactly `in`, `out` and `startedOver`                                                                                                                                                                                                                                                   | type | type                                                                                                                                              | let `OwnKind` take `agent`: red; type `joins` as a plain array: red                                                                                                                                                                                                                                                                                              | src/Invite.types.test.ts  |
| T5, the spans: `Signed.accept` makes one `identity.accept` with the project, the accepting key and the invite, the parent of the invite signer's span and of `identity.sign`; a kept submit carries `kalfa.identity.keptAt`, and one naming an invite `kalfa.identity.invite`. 20 runs                                                                                                                                                                                                                      | test | (a1)                                                                                                                                              | name it `identity.accepted`: red; leave out `keptAt`: red                                                                                                                                                                                                                                                                                                        | src/Spans.test.ts         |
| X4, no leak: for every flow of (l3), no span name, attribute, event or end, no `ChangeRefused` shown as `String`, `JSON.stringify`, `Cause.pretty` or inspect, and no field of the project holds the invite key's private bytes or the invite signature, as is, base64, base64url or hex. 50 runs                                                                                                                                                                                                           | test | (l3)                                                                                                                                              | annotate `identity.accept` with the invite signature: red; keep the signature on the invite record: red                                                                                                                                                                                                                                                          | src/Leak.test.ts          |
| P2 (changed), the root: 2112's names plus `Kept`, the type `Invite` beside the other types, `Signed` with `accept`, nothing from `internal/`                                                                                                                                                                                                                                                                                                                                                                | test | scenario: the root entry point                                                                                                                    | export `internal/accept.ts`'s `text`: red                                                                                                                                                                                                                                                                                                                        | src/Package.test.ts       |

L1, L2 and L3 stand unchanged: the new product files import only `effect` and Identity's own files, `Clock` comes
from `effect`, and `Invite.test-support.ts` imports no package of this repository (L3 follows it from
`MembershipTest.ts`). P1 stands: no new dependency.

No new timing law. An accept checks two signatures, about 2.8 ms on the box 2110 measured. T1 and T3 keep their
histories, which hold no invites, so their numbers move only by the `Kept` wrapping; the pull request gives them
beside 2112's.

The plants are the laws-and-build step's, made in a scratch copy and undone, each a `Plant:` line in the laws commit.
The invite walker must draw accepts that fail both `NoSheet` and `KeyKnown`, or V1's first plant cannot turn red.

## Is this a setting?

- One day: no. Decision 1786 fixes it, and a setting would let one app keep an invite open longer than it says.
- The accept text, the order of the checks, the kinds an own invite may bring: no. They are the contract between
  every client and every app.
- The span names: no (decision 1807).

## What fact is lost if it is not recorded now

- **When each change was kept.** Without `keptAt`, nobody can tell later when an invite was made or accepted, and the
  day cannot be checked again on a replay. This is the one fact this plan adds to every change.
- **Who invited and who granted each human, for every join.** 1786 and the ticket: it cannot be rebuilt.
- **Why a key went out.** `startedOver` with the grant's signer and the invite, beside a revoke's `out`.
- **The kind a key came in as, from an own invite,** on the accept and the grant both, so a reader sees what was asked
  and what was let in.
- Derived things wait: an invite's accept and grant times rebuild from the log's `keptAt`.

## Calls taken

- `Kept { signed, keptAt }` through the log, `apply(kept)` (70%). Doubts.
- The day bounds the accept only (70%). Doubts.
- The invite is a key pair, and `accepted` carries the invite key's signature (75%). Doubts.
- No same-human check on a revoke (70%). Doubts.
- An own invite brings `human`, `window`, `hands` or `command` (70%). Doubts.
- `startedOver` as a third key state (75%). Doubts.
- The invite names the new human's id (75%). Doubts.
- The two signatures come before the invite's state (85%). `### What apply checks`.
- One public key, one use: `KeyKnown` counts invites and waiting accepts (85%). Old histories answer the same, and it
  closes the way around the invite.
- `granted` names the invite, rather than `apply` guessing from the key (85%). The granter signs what it means.
- `accepted` carries the sheet; the grant does not name it (80%). 2114 says a sheet's public key comes in only on a
  change signed by that human's own key, and the accept is signed by the new device.
- A start-over takes out every key of the human, and agents leave by the derived rule (85%). `### Agents leave`.
- `Signed.accept` lives beside `Signed.make` (80%). It answers a `Signed`, and every client would otherwise write the
  accept text by hand.
- `invites` is a read-only list on the project, frozen as `keys` are (80%). The app shows open invites from it.
- The time is plain milliseconds, unbranded, as the Ledger's `arrivedAt` (80%).

## Files

| File                                                                                                        | Product lines expected | What                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/identity/src/Kept.ts                                                                                  | 25                     | `Kept`, `Json`                                                                                                                                      |
| kalfa/identity/src/MembershipLog.ts                                                                         | 5                      | `read` and `append` in `Kept`                                                                                                                       |
| kalfa/identity/src/MemoryLog.ts                                                                             | 5                      | keeps `Kept.Json`                                                                                                                                   |
| kalfa/identity/src/internal/held.ts                                                                         | 10                     | `take(kept)`                                                                                                                                        |
| kalfa/identity/src/Membership.ts                                                                            | 15                     | the clock read per try, `Kept`, the two span attributes                                                                                             |
| kalfa/identity/src/Change.ts                                                                                | 40                     | `Invited`, `Accepted`, `granted`'s `invite`, the union                                                                                              |
| kalfa/identity/src/Key.ts                                                                                   | 50                     | `OwnKind`, `Brings`, `Join`, `Human.joins`, `State.startedOver`, `Invite` and its state                                                             |
| kalfa/identity/src/Errors.ts                                                                                | 12                     | the ten reasons                                                                                                                                     |
| kalfa/identity/src/internal/accept.ts                                                                       | 10                     | the accept text                                                                                                                                     |
| kalfa/identity/src/Signed.ts                                                                                | 30                     | `accept`                                                                                                                                            |
| kalfa/identity/src/Project.ts                                                                               | 170                    | `apply(kept)`, the accept path, `#invite`, the invite grant, the start-over, the used-key check, `invites`, `human`, their freeze                   |
| kalfa/identity/src/index.ts                                                                                 | 25                     | `Kept`, the type `Invite`, doc lines                                                                                                                |
| kalfa/identity/src/Invite.test-support.ts                                                                   | tests                  | the invite fixture, (t) to (x), (f), (v), (k), (l3)                                                                                                 |
| kalfa/identity/src/History.test-support.ts                                                                  | tests                  | a human per row, invite moves in `judge`, a `kept` helper                                                                                           |
| kalfa/identity/src/Invite.test.ts                                                                           | tests                  | I1, I2, I4, F1                                                                                                                                      |
| kalfa/identity/src/Join.test.ts                                                                             | tests                  | I3, I5, I6, N1, R3                                                                                                                                  |
| kalfa/identity/src/InviteModel.test.ts                                                                      | tests                  | V1                                                                                                                                                  |
| kalfa/identity/src/InviteLive.test.ts                                                                       | tests                  | V2                                                                                                                                                  |
| kalfa/identity/src/Kept.test.ts                                                                             | tests                  | K1                                                                                                                                                  |
| kalfa/identity/src/Invite.types.test.ts                                                                     | tests                  | Y5                                                                                                                                                  |
| kalfa/identity/src/MembershipTest.ts                                                                        | tests                  | G1 to G4 changed; M6 to M9                                                                                                                          |
| kalfa/identity/src/Change.test.ts                                                                           | tests                  | C1, C2 changed                                                                                                                                      |
| kalfa/identity/src/Project.test.ts                                                                          | tests                  | A1, A3, A5 changed; every `apply(signed)` becomes `apply(kept(signed))`                                                                             |
| kalfa/identity/src/Project.types.test.ts                                                                    | tests                  | Y2 changed                                                                                                                                          |
| kalfa/identity/src/Spans.test.ts                                                                            | tests                  | T5 added                                                                                                                                            |
| kalfa/identity/src/Leak.test.ts                                                                             | tests                  | X4 added                                                                                                                                            |
| kalfa/identity/src/Package.test.ts                                                                          | tests                  | P2 changed                                                                                                                                          |
| The other test files that call `apply` (`Signed`, `SignIn`, `Revoke`, `Held`, `Timing`, `MembershipTiming`) | tests                  | `apply(kept(signed))`, nothing else                                                                                                                 |
| kalfa/identity/README.md                                                                                    | docs                   | Invites (the three kinds, the accept text, the order of the checks), the start-over, `Kept` and the day, the reasons, the key table rows, the spans |
| kalfa/identity/GLOSSARY.md                                                                                  | docs                   | the words below                                                                                                                                     |

No root file changes: no new import, no new dependency, no new entry point. `pnpm-lock.yaml` does not move.

## Size

1. **Kept.** `Kept.ts`, the port, `MemoryLog`, `Held`, `Membership`'s clock, `apply(kept)` and every test call site,
   K1, the changed G1 to G4, Y2 and the M9 scenario's first half (a new service replays the same project). About 60
   product lines. It lands whole: nothing reads `keptAt` yet, and every old law passes.
2. **A new human.** `Invited` and `Accepted` for a new human, `granted`'s `invite`, `Signed.accept`, the accept path,
   `#invite`, the invite grant, `invites`, `Human.joins`, the used-key check, I1 to I4, F1, N1, R3, M6, the rest of
   M9, C1, C2, A1, A5, T5, X4 and P2. About 230 product lines. It needs slice 1.
3. **The same human and own keys.** `startedOver`, the start-over, the own invite and its three refusals, I5, I6, V1,
   V2, Y5, M7 and M8. About 90 product lines. It needs slice 2.

About 380 product lines in 12 files, and about 20 test files. I am 70% sure of the count; `Project.ts` and the invite
walker are the parts most likely to grow. All three slices go in one pull request, since the ticket is one change.
Steps: laws-and-build (about 5 agent hours, most of it the invite walker and its model, and the `apply` call sites),
review (about 1.5 hours), one or two fix rounds. If the 2812 lane lands first, its split of `Project.test.ts` makes
this lane's `apply` edits a mechanical rebase.

## Validation

- The laws-and-build step runs its test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- T1 and T3 numbers are read again and given in the pull request beside 2112's, and the times of `Project.test.ts`
  and `MemoryLog.test.ts` beside 2812's table, so the new scenarios' cost shows.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.

## Records

- `kalfa/identity/GLOSSARY.md`: the new words below, and these lines changed. Invite: an invite is a one-time key
  pair, the link holds its private half, and it brings a new human, the same human or a key of one's own. Accept:
  signed by the new key, carrying the invite key's signature, the kind, and for a human the new sheet. Grant: a grant
  may name an invite. Change: lists `invited` and `accepted`. Revoke: unchanged.
- `kalfa/identity/README.md`: as in `## Files`.
- No decision record. Each call picks how the code does what 1786, 1912 and the ticket say. If the owner overturns the
  cross-human revoke or the grant's day, that is a rule flipped, still no decision, unless the owner wants it recorded.

## New names

- **Kept** (domain word, the code name `Kept`): a signed change with the time the membership log kept it at. Every
  change the log holds is one, and a project is built from them. _Avoid_: stored, saved, entry (the Ledger's), record.
- **Invite key** (domain word): the one-time key pair an invite is. The project knows its public key as the invite's
  id; the link holds its private half, and it signs one thing, the accept text. _Avoid_: token, code, secret, password.
- **Start over** (domain word, the key state `startedOver`): what an invite as the same human does when its key is
  granted: every key of that human that was in goes out, and the new key and sheet come in. _Avoid_: reset (the
  glossary's _Avoid_ for recovery), wipe, re-enroll.
- **Own invite** (domain word, the `brings` case `ownKey`): an invite a human makes for a key of their own; it adds the
  key to the same human with no start-over. _Avoid_: self-invite, device code, pairing.
- `Invited`, `Accepted`, `Brings`, `OwnKind`, `Join`, `Invite`, `invites`, `accept`, `inviteSignature`, `invitedBy`,
  `invitedAt`, `grantedBy`, `startedOverBy`, `keptAt`, and the ten reasons: code names.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- Whether `Schema.TaggedUnion` nested as a field (`brings`) writes `_tag` first and reads back one text. C1 and C2 fail
  at once if not, and then `brings` becomes a literal and a `kind`, checked by a filter.
- Whether the walker can reach every class often enough at 100 runs. V1's plant count says so once the laws exist; if
  a plant stays green, the run count or the roll's weights move, not the law.
- Whether an hour of clock skew between two services matters. A late `accepted` kept by a service whose clock is
  behind gets more than a day. No rule here bounds skew, and none has a source for a number.
- How a granter tells the right device from a wrong one when a link leaked. Only the link holder can accept, and the
  granter sees the accepted key, but nothing here shows the granter a code to compare. That is the app's, if it wants
  one; the ticket says the own invite replaced a code on the screen.
- Whether the app can show "invite taken" without telling who holds an invite. `ChangeRefused` goes only to the
  accepter, who holds the link.

## Open questions

For the owner: none. Each doubt picks how the code does what 1786, 1912 or the ticket says, and each flips with one
rule and a few laws. If the lead wants one asked anyway, the cross-human revoke is the one: it is the only call that
leaves a power open rather than closed.

Unresolved, short:

1. Keep time on every change (`Kept`), `apply(kept)`: ok? (lean yes, 70%)
2. Day bounds accept only, not grant: ok? (lean yes, 70%)
3. Any human key may revoke another human's key: ok? (lean yes, 70%)
4. Own invite kinds exclude `agent`: ok? (lean yes, 70%)

## Findings

1. **A new human's first device cannot sign in after its grant, and 2124 accepts with a key of kind `command`.** 2112
   refuses sign-in to a key of kind `human` (`kalfa/identity/src/Project.ts:180`, `sender` answers none). This ticket
   says a new human's accepting key is their device, of kind `human`. 2124 says `kalfa identity accept` "makes the
   command's own client key, of kind `command`" and, "on a fresh device", accepts with it and then signs in. For a new
   human that would make a human with no key of kind `human`, who could never grant or invite. 2124's plan should
   accept with the device key of kind `human` on a fresh device, then grant the command key from it, and 2070 or 2124
   must say how that grant reaches the app when nothing on the device can sign in yet. Proof: 2124's first and third
   criteria, and `### What apply checks`, accept step 8.
2. **The gateway must send only an `accepted` whose `key` is the waiting connection's proven key.** `apply` checks that
   the change is signed by its key, but not that it came over that key's connection. 2070's app rule ("only its
   signed `accepted` change") should compare `accepted.key` with `UnknownKey.key`. Proof: 2112's plan, Finding 4, and
   2070's second criterion.
3. **2118: the entry id of each new change, and where `keptAt` lives.** `invited`: built from the invite's id, a key
   the inviting client drew at random (an id its caller handed in; one use per key). `accepted`: built from the invite's
   id, since an invite takes one accept, so a second, different accept meets the Ledger's id rule only after Identity
   refused it, and a resend is the Ledger's resend. `granted` with an invite: built from the granted key, as every
   grant, since a key is granted once. And the ledger log must keep the `keptAt` Membership decided with, in the entry,
   or decide inside the transaction with the time it stamps as `arrivedAt`; a `keptAt` and an `arrivedAt` that differ
   by a millisecond at the day's edge turn a replay into a broken row. Proof: 2118's criterion on entry ids,
   `### Kept`.
4. **2116 should keep agents' presence derived, and name the summoning key.** A summoned agent is here while the key
   that summoned it is in, its parent is here, and it has not left. Then a start-over and a revoke both make it leave
   with no code of their own. Proof: `### Agents leave with the keys that started over`, and 2116's "Revoking a key
   makes every agent it summoned leave".
5. **2123's "counts as never having held a passkey" needs the last join.** A passkey revoked before a start-over is
   `out`, not `startedOver`, so "held a passkey" must mean "since the human's last join": the keys after the key that
   join brought in, in `keys` order (the join's invite names it). Proof: 2123's fifth criterion and
   `### What the project holds`.
6. **An invite outlives the key that made it, and nothing withdraws one.** A device revoked after it invited leaves
   its invite open for the rest of the day, and an accepted key that nobody grants waits forever. Neither lets a key
   in alone, since a grant is still needed. A later ticket could refuse an invite whose inviting key is out, and add a
   withdraw change. Proof: `### What apply checks` has no such rule, and the ticket names none.
7. **2110's Finding 3 is still open.** `kalfa/quality/src/vitest/Depth.ts:25` reads `KALFA_QUALITY_VITEST_DEPTH`, and
   `turbo.json:5` hashes only `FABRIKA_TEST_DEPTH`. This plan uses fixed run counts, so it is not affected.
