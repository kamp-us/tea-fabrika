# Plan: @kalfa/identity, a client signs in and gets its sender (ticket 2112)

This is the kalfa packages (`kalfa/`), new work in `kalfa/identity`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2112. Its blockers merged: 2110 in
https://github.com/kamp-us/tea-fabrika/pull/2721 (plan `.kalfa/quests/kalfa-identity-keys-PLAN.md`) and 2111 in
https://github.com/kamp-us/tea-fabrika/pull/2745 (plan `.kalfa/quests/kalfa-identity-membership-PLAN.md`). The parent is
the settled protocol, https://github.com/kamp-us/tea-fabrika/issues/1766, with the owner's answers
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950). Decisions 0022, 1787, 1807, 1853, 1874,
1878, 1911 and 0091 apply. Words: `kalfa/identity/GLOSSARY.md`. One pull request, `Closes #2112`. It touches only
`kalfa/identity`, and uses no other kalfa package.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
import { SignIn } from "@kalfa/identity";

// The client, on a connection: sign the gateway's challenge inside Identity's own sign-in text.
const proof = yield * SignIn.prove(projectId, challenge, signer); // Effect<Proof, E, R>, one span, identity.prove
// signs exactly: "kalfa-identity-sign-in\n" + projectId + "\n" + challenge + "\n"

// The gateway, in the app: a pure check, no Effect.
const answer = SignIn.check(project, proof, challenge); // Result<Sender, UnknownKey | SignInRefused>
//   Sender        -> admitted: { _tag: "command", key, actsFor: "h1" }
//   UnknownKey    -> the key proved itself, and the project never had it: keep the connection waiting
//   SignInRefused -> one answer, no fields, for every other reason

project.sender(key); // Option<Sender>: the same sender the check gives, or none
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build. Each is one rule and a few laws to flip.

- **A keyed agent's grant carries the agent's id and name (70%).** The ticket says an agent that dials in gets an agent
  sender, and an agent sender carries its id and its name. Today a `granted` of kind `agent` holds neither, so nothing
  in the project could fill them. This plan adds one optional field to `granted`, `agent: { id, name }`, present
  exactly when the kind is `agent`, and two refusals, `AgentKnown` and `NameTaken`. It follows decision 1787 ("Identity
  records an agent by its name ... a key is optional", "granted as 0022 says") and the glossary's Agent line (an id
  never used again, a name unique among the human's agents). The other way is a `joined` change with a key, which is
  2116's change and reads against 1787's "granted". It changes the bytes of an agent grant only; every other change's
  text stays byte for byte. Before v0.0.0 a changed shape wipes the data, so nothing kept breaks.
- **The sign-in text is a plain fixed frame, not SSHSIG (75%).** Decision 0022 names "SSHSIG's shape" for grants; 2110
  took the idea (sign exact bytes, keep them) and not the format. This plan takes SSHSIG's other idea, a namespace the
  signature is bound to, in the same plain-text form `next/`'s gateway already signs (`helloText`,
  `next/packages/libfabrika/src/transport/Hello.ts`, `"fabrika-hello\n<url>\n<tab>\n<nonce>"`). Full SSHSIG would need
  SHA-512 and SSH's wire encoding, a second byte format beside the change text, and a direct import of `@noble/hashes`.
  Its one gain is checking a proof with `ssh-keygen -Y`, and no kalfa client holds an SSH key: keys live in Secrets and
  sign through WebCrypto.
- **"Every key above it, up to a root, is live" is held by the cascade, not by a second walk in the check (75%).** Only
  a key of kind `human` grants (`NotHuman`), every key of kind `human` is a root (decision 0022), and a revoke already
  takes out every client key its target let in. So no project can hold a client key that is in under a granter that is
  out. A walk in `sender` would guard a state no change can make, and its plant could never turn a law red. Law Q7
  holds the ticket's line over every history instead, so 2113's reset and 2115's rotate turn it red if they break it.
- **A keyed agent's name is free again once its key is out (75%).** The glossary frees a name when an agent leaves. A
  keyed agent whose key is out can never sign in again, so this plan counts it as gone for the name. 2116 adds the
  leave of a summoned agent beside it.
- **`AgentId` takes the Ledger's entry id shape (75%).** 2116 says an agent's id is its joined entry's id. The core may
  not import the Ledger's `EntryId` (decision 0091 allows only three error classes), so `AgentId` repeats its pattern,
  1 to 255 of letters, digits, `-`, `_`, `.` and `:`, under Identity's own brand. Then every entry id is an agent id,
  and 2116 and 2118 need no mapping.

## How others do it

- **SSH's sign-in and SSHSIG** (OpenSSH's `PROTOCOL` and `PROTOCOL.sshsig`, from memory, not fetched). SSH public-key
  sign-in signs a blob that holds the session id, the user, the service and a fixed method name, so the signature is
  good for one session and one use. SSHSIG puts a namespace inside what is signed, so a signature made for one use can
  never pass as another. Here the sign-in text starts with a fixed word no change text can start with, and holds the
  project and the challenge. 2110's plan asked for this in its Finding 1.
- **WebAuthn** (W3C Web Authentication Level 2, from memory). The relying party makes a random challenge of at least
  16 bytes for each ceremony and uses it once; the authenticator signs data that holds the challenge and the origin.
  Here the gateway makes and spends the challenge (the ticket keeps that in the app), and Identity fixes its shape at
  32 bytes.
- **`next/`'s gateway** (`next/packages/libfabrika/src/transport/Hello.ts`, read). It checks the signature before it
  asks whether the key is let in, and only then spends the nonce. It signs a plain text with a fixed first line. Its
  admitted answer is a live `window`, `agent` or `hands` key "whose every key above is live"
  (`next/packages/libfabrika/src/access/AccessMachine.laws.test.ts`). This plan keeps that order and that rule.
- **Erlang/OTP** (from memory). Trust is decided once at the door (the distribution cookie, or TLS), and after that
  the runtime knows each process's sender without a key. 1766 cites this. `check` is the door; `Sender` is what the
  runtime knows after it.
- **Elm** (from memory). A pure function answers a value that says what happened, and the caller decides what to do.
  `check` answers a `Result`, and the gateway, not Identity, turns `UnknownKey` into a waiting connection.

## Searched first

- Ticket 2112 (no comments), 1766 and all its comments, 2110, 2111, 2113, 2115, 2116, 2118, 2119, 2124 and Transport's
  2070 (the waiting connection).
- Decisions 0022, 0026, 1786, 1787, 1827, 1853, 1874, 1878, 1911 and 1912, read whole. `rg -il` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research` and every `kalfa/*/GLOSSARY.md` for
  "sign-in|signin|sign in", "challenge|nonce", "namespace|domain separat|context string|frame", "Sender|actsFor" and
  "waiting|unknown key|not granted". Every hit in a decision or a glossary was read. None fixes what a sign-in signs.
  Transport's glossary fixes the words Challenge, Hello and Answer (admitted, waiting, refused): Transport carries the
  app's challenge and proof and never reads them.
- The code on main: all of `kalfa/identity/src`, `kalfa/transport/src/Hello.ts` and the hello's test app in
  `kalfa/transport/src/Transport.test-support.ts`, `kalfa/ledger/src/EntryId.ts`, and `next/`'s `Hello.ts`,
  `Sshsig.ts` and `access/` for the shape that runs today.
- Versions in `pnpm-lock.yaml`: `effect` 4.1.3 with the repo's patch, `@noble/curves` 2.4.0. In the installed Effect I
  read `Schema.toTaggedUnion`: it throws on two members with one tag, so an agent grant cannot be a second
  `granted` struct beside the first (`## The shape`). `Schema.optionalKey`, `Schema.TaggedUnion` with field records and
  `Schema.makeFilter` are used in this package already. `tsconfig.base.json` sets `exactOptionalPropertyTypes`.

## The shape

### The sign-in text, the challenge and the proof

```ts
// SignIn.ts, a sketch
const PREFIX = "kalfa-identity-sign-in\n";

/** The gateway's one-time value: 32 bytes in base64url, 43 characters, one text per value (the write-back check KeyId uses). */
export const Challenge = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/u), writesBack).pipe(
  Schema.brand("@kalfa/identity/Challenge"),
);
export const fromBytes: (bytes: Uint8Array) => Challenge; // 32 bytes, else a defect. The app draws them.

/** What a client sends in its hello: its key and a signature over the sign-in text. It claims nothing else. */
export const Proof = Schema.Struct({
  key: KeyId,
  signature: Schema.Uint8ArrayFromBase64Url.check(/* exactly 64 bytes, as Signed's */),
});

/** The exact bytes a sign-in signs: a fixed first line, the project and the challenge, each ending in a line feed. */
const text = (project: ProjectId, challenge: Challenge): string => `${PREFIX}${project}\n${challenge}\n`;
```

- The text is one fixed line and two values that can hold no line feed (`ProjectId` is letters, digits, `-` and `_`;
  a challenge is base64url), so it splits back one way only.
- It starts with `k`. Every change text starts with `{`, so a sign-in text never reads as a change and a change text
  is never a sign-in text, whatever tags come later. A key of kind `human` that is tricked into proving can never have
  signed a grant (2110's Finding 1).
- It holds the project, so a proof made for one project's gateway is no proof at another's, even for a key both hold.
- It holds no key, as SSHSIG holds none: the signature checks against the key the proof names.
- `text` stays inside `SignIn.ts`. The README writes the bytes out, and law Q3 pins them.

### The two calls

```ts
// SignIn.ts, a sketch
/** The client's half: signs the sign-in text once with the signer, and answers the proof. */
export const prove = Effect.fn("identity.prove")(function* <E, R>(
  project: ProjectId,
  challenge: Challenge,
  signer: Signer<E, R>,
) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.project": project,
    "kalfa.identity.key": signer.key,
  });
  const signature = yield* signer.sign(encoder.encode(text(project, challenge)));
  return Proof.make({ key: signer.key, signature });
}); // Effect<Proof, E, R>: the signer's own error and needs, as Signed.make

/** The gateway's half: pure, no span. */
export const check = (
  project: Project,
  proof: Proof,
  challenge: Challenge,
): Result.Result<Sender, UnknownKey | SignInRefused> => {
  /* the four steps below */
};
```

`check` runs four steps, in this order:

1. The signature checks against `proof.key` over the bytes of `text(project.id, challenge)`, by `internal/ed25519.ts`'s
   `verifies`, else `SignInRefused`. A wrong-length signature reads as `false` there, so it is a refusal, never a throw.
2. `project.key(proof.key)` is none: `UnknownKey { key: proof.key }`. The key has proved it holds its private key, and
   the project never had it, in or out.
3. `project.sender(proof.key)` is some: that sender.
4. Else `SignInRefused`: the key is out, or of a kind that never signs in.

The signature comes first (90%). If the lookup came first, anyone could name a key they do not hold and be told it is
unknown, and a gateway that keeps such a connection waiting would admit it the moment that key is granted. `next/`'s
gateway checks in the same order. Every path checks exactly one signature, so no refusal is faster than another.

`check` takes the challenge as given. It cannot tell a fresh challenge from one used before: making it, one per
connection, and spending it once is the gateway's, in the app (the ticket's criterion; `## Findings`, item 3).

### The answers

```ts
// Errors.ts, a sketch
/** A sign-in refused: one answer for every reason, so it never tells who is in. No fields. */
export class SignInRefused extends Schema.TaggedError<
  SignInRefused,
  { readonly brand: unique symbol }
>()("SignInRefused", {}) {
  override get message(): string {
    return "sign-in refused";
  }
}

/** A key that proved itself and that the project never had. The gateway keeps its connection waiting. */
export class UnknownKey extends Schema.TaggedError<UnknownKey, { readonly brand: unique symbol }>()(
  "UnknownKey",
  { key: KeyId },
) {}
```

- **The name is `UnknownKey` (80%).** It is the same fact `apply` already calls `UnknownKey` ("`signed.key` is not a key
  of the project"), Transport's 2070 says "a key the app does not know", and "waiting" is Transport's word for what the
  gateway then does with the connection. A new word (`Stranger`, `Waiting`, `NotGranted`) would name the same fact
  twice, and "not granted" also fits a revoked key, which must get `SignInRefused`.
- It carries the key that proved itself, so the gateway holds the proven key, never one the hello only claimed. It
  carries nothing else: a key id is public.
- `SignInRefused` carries no field (85%). A reason inside it would be one log line away from the client. A person who
  wants to know why reads `project.key(key)` on the app's side.
- Both are `Schema.TaggedError`, so the gateway can `Effect.fromResult` and `catchTag`, and so each can cross a wire
  in the app's answer schema.

### Sender

```ts
// Sender.ts, a sketch
export const Sender = Schema.TaggedUnion({
  window: { key: KeyId, actsFor: HumanId },
  hands: { key: KeyId, actsFor: HumanId },
  command: { key: KeyId, actsFor: HumanId },
  agent: { id: AgentId, name: AgentName, actsFor: HumanId, key: Schema.optionalKey(KeyId) },
});
export type Sender = typeof Sender.Type;
```

- Four kinds, each with `actsFor`, the human it acts for. The fields are `key`, `actsFor`, `id` and `name`: none is a
  bare `for` or `by` (law Q10).
- It is a Schema, so 2119's stamp can write it into the Ledger's metadata and read it back, and the app can turn it
  into a Permissions subject from `actsFor` (and the agent's id).
- **Built so the next tickets add without reshaping it:**
  - 2115 (rotate) reads `key` from the stamped sender: every sender that signed in has one.
  - 2116 (a summoned agent) makes `agent` senders with no `key`, already optional. A parent, if it needs one, is one
    more optional field.
  - 2119 (the stamp) wraps a `Sender` in `stamped` or `direct`. Decision 1874's sketch puts `actsFor` beside the
    sender; here it is inside every case already, so the slot does not need its own.
- A `command` sender acts for the human of its key, who is the human of the device key that granted it (answer 8). A
  reading command and a write command sign in the same way and get the same sender (decision 1878).

### What changes in the project

```ts
// Ids.ts, a sketch
export const AgentId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/identity/AgentId"),
); // the Ledger's entry id shape, under Identity's brand
export const AgentName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u)).pipe(
  Schema.brand("@kalfa/identity/AgentName"),
);

// Change.ts, a sketch: one optional field on granted, written after kind
export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId,
  key: KeyId,
  kind: Schema.Literals(["human", "window", "agent", "hands", "command"]),
  agent: Schema.optionalKey(Schema.Struct({ id: AgentId, name: AgentName })),
}).check(
  Schema.makeFilter(
    (granted) =>
      (granted.kind === "agent") === (granted.agent !== undefined) ||
      "an agent's grant names the agent, and only an agent's",
  ),
);

// Key.ts, a sketch
export interface Agent {
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  readonly key: Option.Option<KeyId>; // always some here; 2116's summoned agents have none
}

// Project.ts, a sketch
class Project {
  readonly agents: ReadonlyArray<Agent>; // in the order they came, frozen, never removed
  sender(key: KeyId): Option.Option<Sender>;
}
```

- **The bytes.** `optionalKey` writes nothing when the field is absent, so every grant that is not of kind `agent` has
  the same text as on main. An agent's grant is
  `{"_tag":"granted","project":"p1","key":"ed25519:…","kind":"agent","agent":{"id":"a1","name":"lead"}}` and a line
  feed. `read` keeps its write-back rule, so a grant of kind `agent` with no `agent`, or of another kind with one, is
  `NotAChange`. The one-field check is on the struct because `toTaggedUnion` refuses two members tagged `granted`.
  The build confirms `Change.Change.guards.granted` and `Change.match` still see the checked struct (law C2).
- **`apply` on a grant**, after its `KeyKnown` step and only for kind `agent`: the agent's id is no agent's id in the
  project, now or before, else `AgentKnown`; its name is not the name of an agent of the signer's human whose key is
  in, else `NameTaken`. Then the key comes in as today, and the agent goes on `agents` with the signer's human and
  `Option.some(key)`. Two new reasons, fourteen in all.
- **`project.sender(key)`**: none unless the key is in the project and in. Then by its kind: `window`, `hands` and
  `command` give that case with `key` and `actsFor: key.human`; `agent` gives the agent case from the agent whose key
  it is, with `id`, `name`, `actsFor` and `key`; `human`, `passkey` and `recovery` give none. The match on the kind is
  exhaustive, so a new kind will not compile until it is placed.
- A revoke changes nothing new: an agent's key goes out as any client key does, and the name is free once it is out.

## Where each key and secret goes

2110's table stands. Sign-in adds:

| Value                                 | May go                                                                       | Never goes                                      |
| ------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| A client's private key                | the Signer's closure                                                         | any value Identity makes, a span, an error      |
| The proof's signature                 | `Proof.signature`, from the client to the gateway                            | `Sender`, `UnknownKey`, `SignInRefused`, a span |
| The sign-in text (with the challenge) | the bytes handed to the signer, and the check's verify                       | a span, an error                                |
| The proof's key (a `KeyId`)           | `Proof.key`, `UnknownKey.key`, `Sender.key`, the span's `kalfa.identity.key` | nowhere it is secret: it is public              |

## One value traced: a command, an agent and a new laptop sign in

1. The owner's device D (kind `human`) made p1 for human h1, with sheet S. D grants W (`window`), C (`command`) and A
   (`agent`, with `agent: { id: "a1", name: "lead" }`). The project now lists agent a1, named lead, of h1, with key A.
2. A connection opens. The gateway draws 32 bytes and makes challenge c (43 characters).
3. The `kalfa` command calls `prove("p1", c, signerC)`. Its signer is called once, with the bytes of
   `kalfa-identity-sign-in\np1\n<c>\n`. The proof is `{ key: C, signature }`. One span, `identity.prove`, with the
   project and C.
4. The gateway calls `check(project, proof, c)`. The signature checks against C. C is a key of p1, in, of kind
   `command`. The answer is `Sender.command { key: C, actsFor: "h1" }`, and `project.sender(C)` is the same value.
5. Agent A signs in the same way and gets `Sender.agent { id: "a1", name: "lead", actsFor: "h1", key: A }`.
6. A new laptop with key X, not granted, proves on its own connection. The signature checks against X; p1 never had X.
   The answer is `UnknownKey { key: X }`, and the gateway keeps that connection waiting. Someone who only knows X's
   public key and sends a proof naming X with any other signature gets `SignInRefused`.
7. D's own key proves: the signature checks, D is in, but D is of kind `human`. `SignInRefused`. The sheet S: the same.
8. D revokes W. W proves again on a new connection: the signature checks, W is known and out. `SignInRefused`, equal
   in every field and in its text to step 7's.
9. C's proof from step 3, sent on a new connection with challenge c2: the bytes signed held c, so `SignInRefused`. The
   same proof sent to project p2's gateway with c: `SignInRefused`.
10. D grants another key of kind `agent` named lead, id a2: `NameTaken`, since A is in. D revokes A; now the same grant
    lands. A grant that reuses id a1: `AgentKnown`, though A is out.

## Generators

Every generator is an Effect `Arbitrary` in the package's test support, as 2110 and 2111 made theirs. Histories come
from `History.test-support.ts` (`historyFor`, `judge`), which grows agent grants with drawn ids and names. A new
`SignIn.test-support.ts` holds challenges, proofs and the classes below. Each law that names a class makes one value of
it in every run. Each class aimed at a check passes every check before it.

- Challenges: (q0) 32 drawn bytes through `fromBytes`, and texts that are no challenge: 42 or 44 characters, a `=`, a
  character outside base64url, and a last character with spare bits set (the write-back class, as 2110's (u)).
- Sign-in, passing the signature check: (q1) a key of each of `window`, `hands`, `command` and `agent` that is in;
  (q2) a key of kind `human` that is in, and the sheet, each proving validly; (q3) a client key that is out, revoked
  by name, and one out with its granter; (q4) a key the project never had, proving validly.
- Sign-in, failing the signature check, each with a key that would pass every later step: (q5) a key the project never
  had, with a signature by another key or over another text; (q6) a key in and of a client kind, with a signature over
  another challenge, over another project's text, over the challenge alone with no frame, over the text with no last
  line feed, and over a change text; (q7) a proof whose envelope names one client key that is in and whose signature
  is another's that is in; (q8) a signature of 0, 63 or 65 bytes, made with `makeUnsafe` past the schema.
- Crossing uses: (q9) a sign-in text signed by a key of kind `human` that is in, given to `apply` and to
  `Membership.submit` as a `Signed`; (q10) one key in two projects (the device of both), proving for one and checked
  against the other.
- Agent grants: (n1) a grant of kind `agent` whose id is an agent's id in the project, with that agent's key in and
  with it out; (n2) a name held by an agent of the same human whose key is in; (n3) a name held by an agent whose key
  is out; (n4) bodies, signed validly: kind `agent` with no `agent` field, and kind `window` with one.
- Leaks: (l2) sign-in flows: a prove that succeeds, a prove whose signer fails with its own error, and a check of one
  proof of each class above.

## Laws

Every law runs in memory on every pull request. None is host-only and none is an `.integration.` test: the curve is
pure JavaScript, and the test support signs with Node's own Ed25519, as 2110's does. Run counts are fixed numbers in
each law, as 2110's and 2111's are.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind | Generator                                                | Plant                                                                                                                                                                        | Where                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Q1, the check and the model: for every history and a drawn proof of (q1) to (q7), `check` answers a sender exactly when the model says the key is in and of a client kind and the signature is over this project's text with this challenge; `UnknownKey` with that key exactly when the signature checks and the model never had the key; `SignInRefused` otherwise. Expected senders are written from the model, not from `sender`. 200 runs | test | (q1) to (q7) over `historyFor`                           | answer `UnknownKey` for any key the project lacks: (q4) passes, (q5) red; give a sender to a key that is out: (q3) red; let kind `human` in: (q2) red                        | src/SignIn.test.ts        |
| Q2, the signature first: (q5) is `SignInRefused`, never `UnknownKey`; (q6) and (q7) are `SignInRefused`                                                                                                                                                                                                                                                                                                                                        | test | (q5), (q6), (q7)                                         | look the key up before the verify: (q5) red; verify against the first key of the project: (q7) red                                                                           | src/SignIn.test.ts        |
| Q3, the exact bytes: `prove` calls the signer once, with exactly the UTF-8 bytes of `kalfa-identity-sign-in\n<project>\n<challenge>\n`, written by hand in the test; `Proof.key` is the signer's key and `Proof.signature` what the signer answered. 200 runs                                                                                                                                                                                  | test | (q0), drawn project ids                                  | drop the last line feed: red; put the challenge before the project: red; sign the challenge alone: red; call the signer twice: red                                           | src/SignIn.test.ts        |
| Q4, a sign-in and a change never meet: for every project and every text the `Challenge` schema takes, the sign-in text starts with the fixed first line and is `NotAChange` to `Change.read`; (q9) given to `apply` is refused (`NotAChange`) and to `submit` is `ChangeRefused` with nothing kept; (q6)'s proof signed over a change text is `SignInRefused`. 200 runs                                                                        | test | (q0), (q6), (q9), and change texts offered as challenges | widen `Challenge` to any text and sign the challenge alone: a change text offered as a challenge passes the schema and the signed proof lands in `apply`, red                | src/SignIn.test.ts        |
| Q5, bound to its challenge and project: a proof for challenge c is refused under any other challenge; (q10)'s proof is refused at the other project. 200 runs                                                                                                                                                                                                                                                                                  | test | (q0), (q6), (q10)                                        | leave the project out of the text: (q10) red; check against the proof's own copy of the challenge: red                                                                       | src/SignIn.test.ts        |
| Q6, the kinds: (q1)'s `window`, `hands` and `command` keys get that case with `key` and `actsFor` the key's human; an `agent` key gets the agent case with its grant's id and name, its key and its human; (q2) is refused; a `command` key granted by a device key acts for that device's human. 200 runs                                                                                                                                     | test | (q1), (q2)                                               | answer the `window` case for every client kind: the `hands` and `command` lines red; drop the agent's name: red; answer an agent sender with no `key` for a keyed agent: red | src/SignIn.test.ts        |
| Q7, every key above is live: after every history, no key of a client kind that is in has a granter that is out, and `sender` gives none for every key that is out. 300 runs                                                                                                                                                                                                                                                                    | test | `historyFor`, with (n1) to (n3) mixed in                 | stop the revoke's cascade for `command` keys: red; skip the in check in `sender`: (q3) red                                                                                   | src/SignIn.test.ts        |
| Q8, one answer outside: every `SignInRefused` that any class makes is equal to every other in `Equal`, in `Schema.encode` to JSON, in `message` and in `String`; it has no own field but `_tag`                                                                                                                                                                                                                                                | test | (q2), (q3), (q5) to (q8)                                 | add a `reason` field: red; write the kind into the message: red                                                                                                              | src/SignIn.test.ts        |
| Q9, the same sender twice: for every history and every key, `project.sender(key)` is `Option.some(s)` exactly when a valid proof by that key checks to `s`, and none when it checks to `UnknownKey` or `SignInRefused`. 200 runs                                                                                                                                                                                                               | test | `historyFor`, (q1) to (q4)                               | make `sender` answer some for a known key that is out while `check` refuses it: (q3) red; let `check` build its own sender that names `hands` keys `window`: red             | src/SignIn.test.ts        |
| Q10, Sender on a wire: every case encodes to JSON and decodes back to an equal value, an agent with no key included; the set of field names across all four cases is exactly `key`, `actsFor`, `id` and `name`, never `for` or `by`. 200 runs                                                                                                                                                                                                  | test | drawn senders of each case                               | rename `actsFor` to `for`: red; make an agent's `key` required: the no-key line red                                                                                          | src/Sender.test.ts        |
| A8, a wrong-length signature is refused, never thrown: (q8) given to `check` is `SignInRefused`                                                                                                                                                                                                                                                                                                                                                | test | (q8)                                                     | drop the catch in `internal/ed25519.ts`: red with noble's `RangeError`                                                                                                       | src/SignIn.test.ts        |
| G2, agent grants: an agent grant brings its key in and the agent onto `agents` with its id, name, the signer's human and the key; (n1) is `AgentKnown` with the old key in and out; (n2) is `NameTaken`; (n3) lands; (n4) is `NotAChange`. 200 runs                                                                                                                                                                                            | test | `historyFor`, (n1) to (n4)                               | check only ids of agents whose key is in: (n1)'s out case red; count an out agent's name as taken: (n3) red; drop the name check: (n2) red; drop the struct check: (n4) red  | src/Project.test.ts       |
| C1 (changed), the exact bytes: the pinned texts of 2110 stay byte for byte, and one more is pinned: an agent grant, `agent` written after `kind`, `id` before `name`                                                                                                                                                                                                                                                                           | test | format: three changes and their texts, written by hand   | write `agent` before `kind`: red; write `"agent":null` on a window grant: the old pin red                                                                                    | src/Change.test.ts        |
| C2 (changed), one text per change: agent grants round-trip, and (n4) is refused with `NotAChange`. 300 runs                                                                                                                                                                                                                                                                                                                                    | test | changes with agent grants, (n4)                          | read with `onExcessProperty: "ignore"`: red                                                                                                                                  | src/Change.test.ts        |
| A3 (changed), the model: the model tracks agents, and each step's answer, every key and every agent after it equal the model's. 300 runs                                                                                                                                                                                                                                                                                                       | test | `historyFor` with agent grants                           | check `NameTaken` before `AgentKnown`: a drawn grant that hits both gets the other reason, red; add the agent before the `KeyKnown` check: red                               | src/Project.test.ts       |
| A5 (changed), frozen: `agents` and every `Agent` are frozen as `keys` are                                                                                                                                                                                                                                                                                                                                                                      | test | `historyFor`                                             | drop the freeze of `agents`: red                                                                                                                                             | src/Project.test.ts       |
| Y2 (changed), the project's types: `reason` is exactly the fourteen reasons; `sender` answers `Option<Sender>`                                                                                                                                                                                                                                                                                                                                 | type | type                                                     | widen `reason` to `string`: red                                                                                                                                              | src/Project.types.test.ts |
| Y4, sign-in's types: `check` answers `Result.Result<Sender, UnknownKey \| SignInRefused>` and holds no Effect or Promise; `prove` gives `Effect<Proof, E, R>` with the signer's `E` and `R`; `Sender["_tag"]` is exactly the four kinds; an agent sender compiles with and without `key`, a `window` sender without `key` does not; `Challenge` and `KeyId` do not stand in for each other                                                     | type | type                                                     | make `check` answer an Effect: red; type the failure `unknown`: red; make `window`'s key optional: red                                                                       | src/SignIn.types.test.ts  |
| T4, the spans: `prove` makes one span, `identity.prove`, with `kalfa.identity.project` and `kalfa.identity.key`, the parent of the signer's span; `check` and `sender` make none. 100 runs                                                                                                                                                                                                                                                     | test | (q0)                                                     | name it `identity.sign-in`: red; open a span in `check`: red                                                                                                                 | src/Spans.test.ts         |
| X3, no leak: for every flow of (l2), no span name, attribute, event or end, no `SignInRefused` or `UnknownKey` as `String`, `JSON.stringify`, `Cause.pretty` and inspect, and no field of a `Sender`, holds the private key bytes, the signature or the sign-in text, as is, base64, base64url and hex. 200 runs                                                                                                                               | test | (l2)                                                     | annotate the span with the signature: red; put the challenge in the span: red; keep the proof on `UnknownKey`: red                                                           | src/Leak.test.ts          |
| P2 (changed), the root: exactly 2111's names plus `AgentId`, `AgentName`, `Sender`, `SignIn`, `SignInRefused` and `UnknownKey`, each the value its file makes, type `Agent` beside them, nothing from `internal/`                                                                                                                                                                                                                              | test | scenario: the root entry point                           | export `SignIn`'s `text`: red                                                                                                                                                | src/Package.test.ts       |

L1, L2 and L3 stand unchanged: `SignIn.ts` and `Sender.ts` import only `effect` and Identity's own files, and
`SignIn.test-support.ts` is not reached by `/test`. P1 stands: no new dependency.

No timing law: a check is one verify and one lookup, about 1.4 ms on the cloud box 2110 measured. T1 and T3 still run
on histories that now hold agent grants, so a slow agent rule shows there.

The plants are the laws-and-build step's, made in a scratch copy and undone, each a `Plant:` line in the laws commit.
The history model must draw (n1) to (n3) so that some draws hit both `AgentKnown` and `NameTaken`, or A3's first plant
cannot turn red.

## Is this a setting?

- The sign-in text, the challenge's 32 bytes, the order of the check and the one refusal: no. They are the contract
  between every client and every gateway, and a setting would let one app check another way.
- The id and name patterns: no, a wire shape.
- The span name: no (decision 1807).

## What fact is lost if it is not recorded now

- **A keyed agent's id and name.** They exist only when the human grants the key. Without the field, an agent that
  dialed in could never be named on a sender or found by `project.agent(human, name)` (2116). Before v0.0.0 nothing
  kept is lost, but every agent grant from now on would be.
- Nothing else: a sender is derived from the project each time, and the check records nothing.

## Calls taken

- `UnknownKey` is the unknown-key answer's name, and it carries the proven key (80%). `### The answers`.
- The signature is checked first, and `UnknownKey` needs a good one (90%). `### The two calls`.
- The sign-in text is `kalfa-identity-sign-in\n<project>\n<challenge>\n` (75%). Doubts.
- The challenge is exactly 32 bytes in base64url, one text per value (85%). WebAuthn asks for 16 bytes or more; 32
  matches a key's size and Identity never has to say how many is enough.
- `SignInRefused` has no field (85%). `### The answers`.
- `prove` lives in Identity beside `check` (85%). The ticket names only `check`, but every client would otherwise
  write the sign-in text by hand, as 2110 put `Signed.make` beside `apply`. It reuses the `Signer` 2110 made.
- `check` makes no span and `prove` makes one (80%): 2110's rule that the pure calls make none. The gateway's span is
  the app's.
- `Sender` is a Schema `TaggedUnion` and an agent's `key` is `optionalKey` (85%). It crosses into the Ledger (2119), and
  1787 says the key is optional.
- An agent grant carries `agent: { id, name }`; `AgentKnown` and `NameTaken` (70%). Doubts.
- `Agent.key` is an `Option`, always some here (80%): 2116 adds agents with none, without a reshape.
- "Every key above is live" is a law over every history, not a walk (75%). Doubts.

## Files

| File                                       | Product lines expected | What                                                                                                          |
| ------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| kalfa/identity/src/SignIn.ts               | 75                     | `Challenge`, `fromBytes`, `Proof`, the sign-in text, `prove`, `check`                                         |
| kalfa/identity/src/Sender.ts               | 30                     | `Sender`, its four cases                                                                                      |
| kalfa/identity/src/Errors.ts               | 25                     | `SignInRefused`, `UnknownKey`, the reasons `AgentKnown` and `NameTaken`                                       |
| kalfa/identity/src/Ids.ts                  | 15                     | `AgentId`, `AgentName`                                                                                        |
| kalfa/identity/src/Change.ts               | 12                     | `granted`'s optional `agent` field and its check                                                              |
| kalfa/identity/src/Key.ts                  | 12                     | `Agent`                                                                                                       |
| kalfa/identity/src/Project.ts              | 60                     | `agents`, the two agent rules in the grant, `sender`, the freeze of `agents`                                  |
| kalfa/identity/src/index.ts                | 30                     | the new names and their doc lines                                                                             |
| kalfa/identity/src/SignIn.test-support.ts  | tests                  | challenges, proofs, classes (q0) to (q10), (l2)                                                               |
| kalfa/identity/src/History.test-support.ts | tests                  | agent grants with drawn ids and names in moves and in the model; (n1) to (n4)                                 |
| kalfa/identity/src/SignIn.test.ts          | tests                  | Q1 to Q9, A8                                                                                                  |
| kalfa/identity/src/SignIn.types.test.ts    | tests                  | Y4                                                                                                            |
| kalfa/identity/src/Sender.test.ts          | tests                  | Q10                                                                                                           |
| kalfa/identity/src/Change.test.ts          | tests                  | C1, C2 changed                                                                                                |
| kalfa/identity/src/Project.test.ts         | tests                  | G2 added; A3, A5 changed                                                                                      |
| kalfa/identity/src/Project.types.test.ts   | tests                  | Y2 changed                                                                                                    |
| kalfa/identity/src/Spans.test.ts           | tests                  | T4 added                                                                                                      |
| kalfa/identity/src/Leak.test.ts            | tests                  | X3 added                                                                                                      |
| kalfa/identity/src/Package.test.ts         | tests                  | P2 changed                                                                                                    |
| kalfa/identity/README.md                   | docs                   | Sign-in (the text, the check's order, the answers), Sender, agent grants, the new reasons, the key table rows |
| kalfa/identity/GLOSSARY.md                 | docs                   | the words below                                                                                               |

No root file changes: no new import, no new dependency, no new entry point. `pnpm-lock.yaml` does not move.

## Size

1. **Agent grants carry the agent.** `Ids.ts`, `Change.ts`, `Key.ts`, the grant rules and `agents` in `Project.ts`, the
   two reasons, the model's agents, G2 and the changed C1, C2, A3, A5 and Y2. About 80 product lines. It lands whole:
   a project that records its agents breaks no caller.
2. **Sign-in and Sender.** `SignIn.ts`, `Sender.ts`, the two answers, `project.sender`, the exports, Q1 to Q10, A8,
   Y4, T4, X3 and P2. About 180 product lines. It needs slice 1 for the agent sender.

About 260 product lines in 8 files, and about 10 test files. I am 75% sure of the count; `Project.ts` and the history
model are the parts most likely to grow. Both slices go in one pull request. Steps: laws-and-build (about 3 agent
hours, most of it the model's agents and the sign-in classes), review (about 1 hour), one likely fix round.

## Validation

- The laws-and-build step runs its test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- T1 and T3 numbers are read again, since histories now hold agent grants, and given in the pull request beside 2110's
  and 2111's.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.

## Records

- `kalfa/identity/GLOSSARY.md`: the words below, and two lines changed. Sender lists its four kinds and names its
  fields. Grant says a grant of kind `agent` names the agent's id and name.
- `kalfa/identity/README.md`: as in `## Files`.
- No decision record. Each call picks how the code does what 1766, 0022, 1787, 1874 and 1878 say. If the owner
  overturns the agent grant's field, that is a change of the text of one change, still no decision.

## New names

- **Unknown key** (domain word): a key that proved itself at sign-in and that the project never had, in or out. The
  gateway keeps its connection waiting. A key that is out is no unknown key. _Avoid_: stranger, pending, new key,
  waiting (Transport's: the connection waits).
- **Proof** (domain word, Transport's "the app's own sign-in proof"): a client key and its signature over the sign-in
  text for one challenge. It claims no sender: the check finds the sender. _Avoid_: credential, token, assertion,
  hello (Transport's frame).
- **Acts for** (domain word, the field `actsFor`): the human a sender acts for, whose permissions bound what it may
  do. _Avoid_: for, owner, on behalf of, principal.
- **Challenge** stays Transport's word, with Transport's meaning; Identity fixes its shape. No new entry.
- `SignIn`, `prove`, `check`, `SignInRefused`, `UnknownKey`, `Sender`, `Agent`, `AgentId`, `AgentName`, `AgentKnown`,
  `NameTaken`, `fromBytes`: code names. `SignInRefused` is the protocol's; `UnknownKey` is the reason's word reused.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- Whether `toTaggedUnion` keeps the `granted` guard on a struct that carries a `.check`. It walks the AST for the tag
  literal and should find it; C2 and every `apply` law fail at once if it does not, and then the check moves onto
  `read`'s write-back step.
- Whether binding the project id stops a relay. A gateway that relays another gateway's challenge to a client gets a
  proof only for the project the client names. Where the client learns its project id (its own setting, or the
  gateway's word) is the app's and 2124's, and decides how much that binding is worth. No origin is bound, as `next/`
  binds its URL, because `check` is not given one.
- `UnknownKey` and `SignInRefused` can be told apart from outside, so a revoked key and a key never seen look
  different. 1766's owner answer names this and did not weigh it.
- Whether a passkey key is refused: no `granted` of kind `passkey` exists until 2122, so Q6 cannot reach one. `sender`
  answers none for the kind already, and the exhaustive match keeps it so.

## Open questions

For the owner: none. Each doubt at the top picks how the code does what a note already says, and each is one rule and
a few laws to flip. If the lead wants one asked anyway, the first doubt (the agent grant's field) is the one.

Unresolved, short:

1. Keyed agent id+name on `granted`: ok? (lean yes, 70%)
2. Sign-in text plain frame, not SSHSIG: ok? (lean yes, 75%)

## Findings

1. **2116 builds on this plan's agents.** Its `joined` should reuse `AgentKnown` and `NameTaken`, put summoned agents on
   the same `agents` list with `key: Option.none()`, and make its ids `AgentId`s. Its sender is the `agent` case with
   no key. Proof: 2116's criteria ("an agent's name is unique among its human's agents", "its id is its joined entry's
   id") and `### What changes in the project`.
2. **2118 should use the agent's id as the entry id of an agent grant.** The glossary says an agent's id is the id of
   the entry that joined it, and 2118 picks each kind's entry id. "An id its caller handed in" fits. Proof: 2118's
   criterion on entry ids and the glossary's Agent line.
3. **The gateway must hold the challenge one per connection and spend it once, before it answers.** `check` cannot see a
   reused challenge. `next/` spends its nonce only after every other check passed, so a refused hello does not use it
   up. 2070 or the app's own gateway ticket should say the same, with a law. Proof: the ticket's criterion ("making
   it ... is the gateway's") and `next/packages/libfabrika/src/transport/Hello.ts`, `Admissions.consume` last.
4. **2070's waiting connection should keep `UnknownKey.key`, never the key the hello claimed.** They are equal on every
   path `check` answers `UnknownKey`, but only the first is proven. Proof: `### The two calls`, step 2.
5. **2113's reset and 2115's rotate must keep law Q7 green.** A reset that puts a human's keys out one by one without
   the cascade would leave their client keys in under a granter that is out. Q7 runs over the shared histories, so it
   turns red when their moves join the model. Proof: Doubts, third item.
6. **2110's Finding 3 is still open.** `kalfa/quality/src/vitest/Depth.ts` reads `KALFA_QUALITY_VITEST_DEPTH`, and CI
   sets `FABRIKA_TEST_DEPTH`. This plan uses fixed run counts, so it is not affected. Proof: 2110's plan, Findings 3.
