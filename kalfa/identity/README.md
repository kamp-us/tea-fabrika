# @kalfa/identity

A project's keys, agents and links to accounts on other sites, each change signed over exact bytes, one pure value that applies them
in order, sign-in and the sender it finds, the `Membership` service that keeps the changes in a membership log, and the `Accounts` port
that authorizes our app on another site. The first slice is
https://github.com/kamp-us/tea-fabrika/issues/2110, the service https://github.com/kamp-us/tea-fabrika/issues/2111, sign-in
https://github.com/kamp-us/tea-fabrika/issues/2112, invites https://github.com/kamp-us/tea-fabrika/issues/2113, the recovery sheet
https://github.com/kamp-us/tea-fabrika/issues/2114, a client rotating its own key https://github.com/kamp-us/tea-fabrika/issues/2115, a human's link to an outside account
https://github.com/kamp-us/tea-fabrika/issues/2117. The words are in
[`GLOSSARY.md`](./GLOSSARY.md).

It imports no Node module and no telemetry. Its Ledger adapter imports the Ledger. Of this repository's packages,
the core imports only the Ledger's three failure classes,
`Unreachable`, `StorageFailed` and `BadRow`, by name, in `src/Errors.ts` alone (decision 0091). Its `/memory` and `/test` entry
points import no package of this repository directly; `/test` reaches the Ledger's three classes through the core. Its `/github`
entry point alone imports `@kalfa/github`, which is a dev dependency and an optional peer, so a user of the core never installs it. Its other
dependencies are `@noble/curves`, `@noble/hashes` and `@scure/bip39`, each held at exactly 2.4.0. `@noble/curves` checks an Ed25519
signature with a plain synchronous call; only `src/internal/ed25519.ts` imports the curve. `@noble/hashes` gives HKDF, SHA-256 and
random bytes, and `@scure/bip39` the English word list and its checksum; only `src/internal/words.ts` imports them.

## Who sent a program input

The `/program` entry point imports Program and reads the current step's metadata through Identity's core.

```ts
import * as Identity from "@kalfa/identity/program";

Program.inputs(Ask, function* () {
  const senders = yield* Identity.sender;
  // senders[0] always exists. Each sender has its own actsFor.
});
```

The step gets everyone in the stamp in saved order, including repeats. A connection adds its author after the event's senders.
If a teammate asks another human's agent to act, the step sees both, each acting for their own human.

A missing, empty or malformed stamp fails with `NoSender`. A signed direct entry also has no stamp. The reader ignores claims
in the message body. The door and admission check who may send the message before the step runs.

## The calls

```ts
import { Change, Project, Signed } from "@kalfa/identity";

// A Signer is a key id and a function that signs bytes. Secrets, or a test, makes it. Identity never holds a private key.
const created =
  yield *
  Signed.make(
    Change.Created.make({ project, human, device: deviceId, sheet: sheetId }),
    deviceSigner,
  ); // Effect<Signed, E, R>: the signer's own error and needs, and one span, identity.sign

const started = Project.created(created); // Result<Project, ChangeRefused>, no Effect
const granted =
  yield * Signed.make(Change.Granted.make({ project, key: laptopId, kind: "human" }), deviceSigner);
const kept = new Kept.Kept({ signed: granted, keptAt }); // the time the membership log kept it at
const next = Result.flatMap(started, (project) => project.apply(kept)); // Result<Project, ChangeRefused>
```

- **`Signed.make(change, signer)`** writes the change's exact text, calls the signer once with its UTF-8 bytes, and keeps the text, the
  signer's key and the signature. It is the one Effect here. A signature that is not 64 bytes is a defect, so the error is always the
  signer's own.
- **`Project.created(signed)`** starts a project from a signed `created` change: one human, the device key (kind `human`) and the
  sheet key (kind `recovery`).
- **`project.apply(kept)`** answers the project with one more change, or a `ChangeRefused` that holds only its reason. It never
  changes the project it is called on, and the same value on the same project always gives the same answer. A `Kept` is a signed
  change and the time the membership log kept it at (`keptAt`, whole milliseconds since 1970, as the Ledger's `arrivedAt`). Only an
  accept reads it, to check the invite's day; `apply` never reads a clock, so a replay decides as the first time did. A `Kept` also
  holds `sentBy`, the sender the gateway stamped, when one was handed over; only a `rotated` reads it.
- **`project.keys`** lists every key in the order it came, in or out. A key that is out stays in the list for good, so it can never
  come back in, by a new grant or by an old one sent again.
- **`project.agents`** lists every agent in the order it came, keyed or summoned, here or gone, with its id, its name, its human and
  its key, if it holds one. An agent that left stays in the list, so its id is never used again.
- **`project.agentsFor(human)`** lists the agents of that human that are here, keyed and summoned, in the order they came.
  **`project.agent(human, name)`** gives the sender of that human's agent of that name that is here, or none: a keyed agent's holds
  its key, the very sender `project.sender(key)` gives, and a summoned agent's holds none. Both are plain calls, with no Effect.
- **`project.links`** lists every link in the order it came, here or gone: the account, the human and the key that signed its
  `linked`. **`project.behind(account)`** gives the human of the link that is here for that account, or none.
  **`project.accounts(human)`** lists that human's accounts whose links are here, at most one per site, in the order they came. Both are
  plain calls, with no Effect.
- **`project.humans`** lists every human, each with its `joins`, oldest first: `created`, or `invited` with the invite, who invited
  and who granted. A human who started over has one more join. `project.human(id)` finds one.
- **`project.invites`** lists every invite in the order it came, open, accepted or granted, and never removes one.
- **A project is frozen.** The project, its lists, every key, its origin and its state, every human and its joins, every invite, what
  it brings and its state, every agent, and every link and its account are frozen, and the constructor takes a token only `Project.ts` holds. So even code past
  the types cannot add a key that no change let in.

## Agent grants

A grant of kind `agent` names the agent, its id and its name, and no other grant names one:

```text
{"_tag":"granted","project":"p1","key":"ed25519:<43 characters>","kind":"agent","agent":{"id":"a1","name":"lead"}}\n
```

An agent's id is 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the shape of a Ledger entry's id, and it is never used again. Its
name is 1 to 64 letters, digits, `-` and `_`, unique among its human's agents that are here. A grant of kind `agent` with no
`agent` field, or of another kind with one, is `NotAChange`. Every other grant has the same text it had before agents.

## Summoned agents

An agent is one of two cases. A **keyed** agent dials in on its own with a key of kind `agent`, let in by a grant, and is here while
its key is in. A **summoned** agent is brought in by a key of kind `human` with one signed change, and holds no key (decision 1787):

```text
{"_tag":"joined","project":"p1","agent":{"id":"a1","name":"lead"}}\n   // signed by a key of kind human: the agent acts for its human
{"_tag":"left","project":"p1","agent":"a1"}\n                          // signed by a key of kind human of the agent's own human
```

- A summoned agent is here while the key that summoned it is in and no `left` named it. So every way that key goes out makes the agent
  leave with it: a revoke, by either human, a start-over and a recovery. A key that is out never comes back in, so a leave is for good.
- Ids and names follow the grant's rules, across both cases: an id is never used again, by a grant or a `joined`, keyed or summoned,
  here or gone; a name is unique among the agents of one human that are here, and free again once the agent leaves.
- Any key of kind `human` of the agent's own human that is in may sign the `left`, not only the key that summoned it. A `left` of a
  keyed agent is `NotSummoned`: a keyed agent goes out when its key is revoked.
- A `joined` and a `left` move no key, so neither counts as a change to a human's keys: an `added` whose `seen` is before one still
  lands.
- A summoning key is of kind `human`, and that kind never rotates, so nothing follows a summoner. A rotate of a window or an agent's key
  makes no summoned agent leave.

## Links

A human links an account on another site, such as GitHub, by authorizing our app there. The human's own device runs
`Accounts.authorize`, reads the account's number, and signs one change with its key of kind `human`:

```text
{"_tag":"linked","project":"p1","account":{"site":"github","id":583231}}\n   // signed by a key of kind human: the link goes to its human
```

- The account is the site's short name and the site's own number for it, 1 to 2^53 - 1. Never a login name, which can change and be
  reused, and never a token. A body with a `login`, `token`, `human` or `agent` field is `NotAChange`, so a `linked` names no human:
  the link goes to the signer's. A key of kind `agent` that signs one is `NotHuman`, so no link ever names an agent.
- A link is here while the key that signed its `linked` is in (decision 1830's rule for a device's agents). So a revoke, by either
  human, a start-over and a recovery each take that key's links away with no code of their own. The account and the site are then free
  to link again, from a key that is in. An old device's good links go with it, and the human links again from another device.
- An account is in at most one link that is here, of any human: a second is `AccountKnown`, never a replace. A human has at most one
  link here on each site: a second account on that site is `SiteLinked`. There is no unlink yet.
- Identity cannot ask the site: a replay has no site to ask, and the token is gone by then. So a `linked` is what a human key says,
  as a revoke is. A check at the door, if the app wants one, goes in the app and changes no bytes here.
- A `linked` moves no key, so it is no change to a human's keys: an `added` whose `seen` is before one still lands.

## Accounts

`Accounts` is the port an adapter per site fills, one site per service. Its `authorize` is a stream: `show` (the code, hidden from
every printed form, and the address to type it at), then `authorized` (the account), then the end. It fails `NotAuthorized` (the
person said no, or the code ran out: run it again), `AccountsUnavailable` (unreachable, or rate limited: a retry may help) or
`AppRefused` (the site said no to our app itself: device flow is off there, `switchedOff`; it does not know our client id, `unknownApp`;
or it answered in a way we do not read, `unexpected`; no retry helps until whoever runs the app fixes it), each with the site and the
reason.

```ts
const accounts = yield * Accounts;
yield *
  Stream.runForEach(accounts.authorize, (step) =>
    step._tag === "show" ? print(step) : sign(step.account),
  );
```

- The adapter holds the site's token inside its own run, reads the account's number with it, and drops it before it answers. No value
  the port gives, and so no change, project, span or error, has a token field.
- **`Accounts.make(adapter)`** wraps every adapter the same way: one `identity.authorize` span per run; exactly one `show`, then
  exactly one `authorized` of the adapter's own site, then the end; each value read again through its schema, so a token hung on it
  is dropped; each failure made again from its site and reason, so a token hung on it is dropped too. Anything else is a bug in the
  adapter, and the stream dies; the defect names the fault, never the value. A defect of the adapter's own dies again with no cause
  kept, since what it died with may hold a token. An interrupt passes through.
- `@kalfa/identity/memory` gives `accounts(site)`, a memory site, and `MemorySite`, whose `script` queues what it answers next: an
  authorize of an account and its token, or `deny`, `expire`, `unreachable`, `rateLimited`, or `refuse` with an `AppRefused` reason. `@kalfa/identity/test` gives
  `accounts(name, subject, options)`, the laws every adapter passes, beside `suite`.

### GitHub

`@kalfa/identity/github` is GitHub's adapter (ticket 2121). `layer({ clientId })` gives `Accounts` for the site `github` over any
`GitHub` service of `@kalfa/github`: the live one in an app, the fake in a test. `clientId` is our GitHub App's client id; the app
that wires the command reads it from its own settings. It also exports `site` and `GetUser`, the one route it reads.

1. It runs `GitHub.Login.deviceFlow` and passes GitHub's user code and address on as `show`.
2. Once the person says yes, it reads `GET /user` once with the user token, keeps only the account's numeric `id`, and answers
   `authorized`. The token goes no further than that one call; a refresh token is never read.

| GitHub says                                                                                 | Identity answers                    |
| ------------------------------------------------------------------------------------------- | ----------------------------------- |
| `access_denied`                                                                             | `NotAuthorized` `denied`            |
| `expired_token`, or the code runs out                                                       | `NotAuthorized` `expired`           |
| a rate limit, at any step                                                                   | `AccountsUnavailable` `rateLimited` |
| a 5xx, or no answer, at any step                                                            | `AccountsUnavailable` `unreachable` |
| `device_flow_disabled`                                                                      | `AppRefused` `switchedOff`          |
| `incorrect_client_credentials`                                                              | `AppRefused` `unknownApp`           |
| anything else: another OAuth code, a 4xx on `GET /user`, an answer or id that does not read | `AppRefused` `unexpected`           |

The last three rows are GitHub saying no to our app itself, so nothing GitHub answers makes the adapter die. The App's settings page has
an "Enable Device Flow" box: with it off, GitHub answers `device_flow_disabled`, and the command's hint says to turn on device flow.
Nothing here can read or change that box. On such a refusal the `identity.authorize` span holds `kalfa.github.refused`: GitHub's OAuth
code when it is one plain word (`device_flow_disabled`), else the reason's tag (`ClientError`, `Undecodable`). GitHub's free text, its
`error_description`, goes on no span.

## Link an outside account

`link` is the flow that links the device's human to their account on a site. It needs three ports and builds none: `Accounts` (the
site), `Membership` (the project) and `Device` (the device's key of kind `human`, and signing with it). It gives `show` (the site's
code and address, passed on as the site gave them), then `linked` (the account and the revision it was kept at).

1. It reads the project and asks `project.checkLink(key, site)`, a pure read: the key is known, in, of kind `human`, and its human has
   no link here on this site. A refusal ends the run there, so the person is never sent to the site only to be refused after.
2. It runs `Accounts.authorize` and passes the `show` on.
3. On `authorized`, it signs the `linked` with the device's key and submits it with no sender. The project decides: a second link of
   the account is `AccountKnown`, and a key revoked meanwhile is `KeyOut`.

Nothing is retried, and no limit lives here: the code's expiry is the site's. An interrupt stops the site's wait, and nothing is signed.
One `identity.link` span per run holds the site, the answer and, when linked, the account's number and the revision. It fails with
`NotAuthorized`, `AccountsUnavailable`, `AppRefused`, `ChangeRefused`, `IdentityUnavailable` or `DeviceUnavailable`, the device could
not sign.
`@kalfa/identity/test` gives `linkLaws(name, subject, options)`, the flow's laws over an adapter, with the subject `accounts` takes.

### The command

`@kalfa/identity/cli` gives `command({ sites })`, the `identity` command with one verb, `identity link <site>`, and `codes`, the
codes it reports. `sites` maps each site's name to the layer of its `Accounts` adapter. It needs `Membership`, `Device` and
`Diagnostics` and nothing else, so it writes no file. It prints three lines:

```text
To link your github account, open https://github.com/login/device and enter the code ABCD-1234.
Waiting for you to say yes on github.
Linked github account 583231 to you.
```

Each failure is one error report: `identity/unknown-site`, `identity/not-authorized`, `identity/site-unavailable`,
`identity/app-refused`, `identity/link-refused`, `identity/device-unavailable` or `identity/unavailable`. An `identity/app-refused`
hint names what whoever runs the app fixes: turn on device flow, check the client id, or update kalfa and report it. A Ctrl-C is no failure and reports nothing.

**Not in the `kalfa` command yet.** The command needs live layers that do not exist: a `Device` over the device's human key in
Secrets (tickets 2124 and 2838) and a `Membership` that reaches the running app (decision 1853). GitHub's adapter exists, at
`@kalfa/identity/github`: `sites` takes it as `new Map([[GitHubAccounts.site, GitHubAccounts.layer({ clientId })]])`. Each plugs in as one more layer, and `Subcommand.make(command({ sites }), { layer, diagnostics: codes })` with
`"kalfa": { "cli": "./cli" }` puts it in the bin. Once wired, it takes `--direct` as one more `Membership` layer over a remote Ledger
(decision 1885).

## Invites

An invite is a one-time key pair. The project knows its public key as the invite's id; the link the app makes holds its private half,
and that half signs one thing, the accept text. It brings one of three things:

| `brings`                                                      | What the grant does                                                                                                                                                                           |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `newHuman`                                                    | the human named in the invite joins, with the accepting key (kind `human`) and its sheet                                                                                                      |
| `sameHuman`                                                   | the human starts over: every key of theirs that is in, of every kind, the sheet included, goes to `startedOver`, and the new key and sheet come in; the human keeps their id and gains a join |
| `ownKey` (`kind`: `human`, `window`, `computer` or `command`) | one more key of the inviter's own human comes in; nothing goes out, no sheet, no join                                                                                                         |

```ts
// 1. A key of kind human makes the invite. The invite key is drawn by the app; its private half goes in the link.
const invited =
  yield *
  Signed.make(
    Change.Invited.make({
      project,
      invite: inviteKey.key,
      human: "h2",
      brings: { _tag: "newHuman" },
    }),
    device,
  );
// 2. The new device answers: its own key signs the change, and the invite key signs the accept text inside it.
const accepted =
  yield * Signed.accept({ project, kind: "human", sheet: sheetId }, newDevice, inviteKey);
// 3. A human already in grants that key, naming the invite. Only now is anything let in.
const granted =
  yield *
  Signed.make(
    Change.Granted.make({ project, key: newDevice.key, kind: "human", invite: inviteKey.key }),
    device,
  );
```

The accept text is a fixed first line, the project, the invite and the accepting key, each ending in a line feed:

```text
kalfa-identity-accept\n<project>\n<invite>\n<key>\n
```

It starts with `k`, as the sign-in text does, and its first line differs from that one, so an invite signature never reads as a
change or a sign-in proof. Only the link's holder can make it, and it names one accepting key, so a member who copies it from the log
cannot use it for another key.

An invite may be accepted until one day (86,400,000 ms) after the time its `invited` was kept, by the `keptAt` of the `accepted`;
exactly one day is still in time. The day bounds the accept, not the grant: a key accepted in time is granted whenever a human gets to
it. One public key has one use in a project: a key, a sheet, an invite, or a key or sheet waiting on an accepted invite. Who may
invite whom is the app's Permissions rule, not Identity's. A key of kind `human` may revoke another human's device or client key.

When a human starts over, every agent of theirs leaves in the same step: a keyed agent is here only while its key is in, and a summoned
one while the key that summoned it is in. Its key gets no sender, `project.agent` gives none, its name is free again for that human,
and its id stays used.

## A passkey proof of one message

`Presence.registered(policy, challenge, answer)` reads what a browser's page sends after it made a new passkey, in the
parts that `Presence.RegistrationResponse` names, each in unpadded base64url. It checks the type, the app's own
challenge, the address, that the person was there and verified, and that the ES256 key the browser reports is the one
in the authenticator's data. It returns the `key` and `passkey` for the grant, or `PresenceRefused`. It asks for no
attestation, so it says nothing about who made the authenticator, and it saves nothing: the app makes the challenge
and takes one answer to it.

A human device then signs the grant. Use `kind: "passkey"`, the
`PasskeyId` (`es256:` and the uncompressed 65-byte P-256 public point in unpadded base64url), and
`passkey: { credential, backupEligible, backedUp }`. The credential is the browser's raw id in unpadded base64url.
The grant belongs to the signing human. Only their own live human devices may revoke it. A revoked
credential and public point stay used.

After the first passkey in a join, a device alone gets `PasskeyRequired` for another passkey or a replacement
sheet. This still holds after revocation and device recovery by sheet. Only starting over as the same human
clears that rule. [Adding another passkey or sheet](https://github.com/kamp-us/tea-fabrika/issues/2123)
is separate work. A passkey never signs in or signs a membership change.

```ts
import { Presence } from "@kalfa/identity";
import { Result } from "effect";

const policy = { origin: "https://pay.shop.example", rpId: "shop.example" };
const proposed = Presence.message(policy, stream, id, Order, order);
const challenge = Result.map(proposed, Presence.fingerprint);

// A reader can repeat the check using the kept text and the project at that revision.
const kept = Presence.read(policy, stream, id, Order, body);
const answer = Result.flatMap(kept, (message) => Presence.check(project, assertion, message));
```

1. Load the expected HTTPS origin and RP id from trusted settings. Authorize the exact host or its parent domain
   there. Holders default to open. To restrict them, pass `holders: { _tag: "only", keys }` with passkey ids whose
   holders the app trusted at registration. An empty list denies all. Backup flags tell you nothing about the provider.
2. Allocate a fresh, unpredictable id before asking. Scope the stream and message to this project. Show the exact
   action and payload on the app's page and keep its schema-ordered JSON with one trailing line feed.
   The challenge is SHA-256 of the UTF-8 line `kalfa-identity-passkey-v1`, then the JSON tuple
   `[stream,id,base64url(sha256(messageBytes))]`, each followed by a line feed.
3. Ask for user verification without extensions. Keep the assertion separately. Its `credential`, `authenticatorData`,
   `clientDataJSON` and DER `signature` are the original bytes in unpadded base64url. The verifier checks the signed
   origin, challenge, RP id hash, user presence, verification and backup eligibility. The counter can stay zero.
4. Compare the returned `Present.human` with the human the app's permission rule requires. Every failed proof
   gives `PresenceRefused`. The check is pure, opens no span and keeps no used values. Ledger enforces one write
   per stream and id. The app's admission must refuse direct entries for guarded acts.

## Sign-in

```ts
import { SignIn } from "@kalfa/identity";

// The client, on a connection: it signs the gateway's challenge inside Identity's sign-in text.
const proof = yield * SignIn.prove(projectId, challenge, signer); // Effect<Proof, E, R>, one span, identity.prove

// The gateway, in the app: a plain call.
const answer = SignIn.check(project, proof, challenge); // Result<Sender, UnknownKey | SignInRefused>
project.sender(key); // Option<Sender>: the sender check gives, or none
```

The gateway draws 32 bytes for each connection, makes the challenge with `SignIn.fromBytes` (43 base64url characters, one text per
value), and spends it once. That is the app's: `check` cannot tell a fresh challenge from one used before. A proof is the client's
key and its signature, and claims nothing else. The client signs exactly these bytes:

```text
kalfa-identity-sign-in\n<project id>\n<challenge>\n
```

The text starts with `k` and every change text starts with `{`, so a sign-in text is never a change and a change text is never a
sign-in text. It holds the project, so a proof made for one project is no proof at another, even for a key both hold. It holds no
key: the signature checks against the key the proof names.

`check` runs four steps, in order:

1. The signature checks against the proof's key over the sign-in text of this project and challenge, else `SignInRefused`. It comes
   first, so nobody can name a key they do not hold and learn it is unknown.
2. The project never had the key, in or out: `UnknownKey` with that key. The gateway keeps the connection waiting.
3. The key is in and of a client kind: its sender.
4. Else `SignInRefused`: the key is out, or of a kind that never signs in (`human`, `passkey`, `recovery`).

`SignInRefused` has no field and one message, so a refusal never tells who is in. `UnknownKey` holds only the key that proved itself.

### Sender

`Sender` is a Schema of four kinds, each with `actsFor`, the human it acts for:

| Kind                            | Fields                                                                 |
| ------------------------------- | ---------------------------------------------------------------------- |
| `window`, `computer`, `command` | `key`, `actsFor`                                                       |
| `agent`                         | `id`, `name`, `actsFor`, and `key` for an agent that signs in with one |

A key of kind `window`, `computer` or `command` acts for its own human, who is the human of the key that granted it. An agent's key gives
the agent its grant named. `project.sender(key)` gives the same sender `check` gives, without a proof.

Every key above a sender is live: only a key of kind `human` grants, every such key is a root, and a revoke takes out every client key
its target let in. Law Q7 holds that over every history.

## Membership

```ts
import { Membership } from "@kalfa/identity";
import * as MemoryLog from "@kalfa/identity/memory";

const program = Effect.gen(function* () {
  const membership = yield* Membership;

  yield* membership.view; // Option.none(): the log is empty
  yield* membership.submit(created); // 1, the revision it was kept at
  yield* membership.submit(created); // 1 again: a resend is kept once
  yield* membership.submit(forged); // fails ChangeRefused { reason: "BadSignature" }, keeps nothing
  yield* membership.view; // Option.some(project), project.revision === 1
});

program.pipe(Effect.provide(Membership.layer), Effect.provide(MemoryLog.layer));
```

- **`view`** answers the project now, or none before a `created` lands. An empty log is no failure.
- **`submit(signed, sentBy?)`** answers the revision the change was kept at, or `ChangeRefused` with the project's reason, or
  `IdentityUnavailable` when the log could not answer. A refused change writes nothing. `sentBy` is the sender the gateway stamped
  on the input that carried the change: the gateway holds the sender `SignIn.check` gave the connection and hands it over with every
  signed change that comes on it. It is kept with the change, in `Kept.sentBy`. A caller with no connection, a test or a seed
  script, gives none; only a `rotated` needs it.
- **`changes`** gives the project now, if there is one, then one project per change that lands, from this service or another on the
  same log, none skipped and none for a refusal. A failure ends it, after every good project before it.
- **`project.revision`** is how many changes built the project: the revision of its newest change. `created` gives 1.

### The membership log

`MembershipLog` is the port, in the Ledger's words: `read(after)` gives every change kept after a revision, oldest first;
`append(kept, expected)` keeps a change and its time at `expected + 1` while the head is still `expected`, else fails `RevisionConflict`; and
`wait(after)` answers once the log has grown past a revision. A log checks the revision: what is in it was accepted. A log with admissions, as on
the Ledger, may also refuse a change `ChangeRefused` with `NotAdmitted`; `Membership` answers that as refused, keeps nothing and does not try again.
`RevisionConflict` is Identity's own class with the Ledger's name and fields; no caller of `Membership` ever meets it.

`@kalfa/identity/memory` is a log kept in the process. It keeps each change, its time and its stamp as one text (`Kept.Json`), so changing a
kept value after `append` changes nothing kept. `@kalfa/identity/test` holds the laws every log passes (G1 to G5 on the port, M1 to M9
through `Membership` over it): `MembershipTest.suite(name, { log: layer }, { runs, timeout })`. It needs `@effect/vitest` and
`vitest`, both optional peers.

### Catch-up, and the race

The service holds the newest project and reads only the changes kept after its revision, so a warm service checks one signature
per new change, never the whole log. Each try of a `submit` reads `Clock` once, decides with that time and appends the same `Kept`; a
lost race reads the clock again. A catch-up never reads the clock: it takes each `Kept` as the log gives it. No rule asks that the
times rise, since two services on one log may have clocks a little apart. Every call runs one at a time under one permit and starts by catching up. `submit` reads,
decides and appends once with the revision it read (decision 0090). When another writer landed first, it reads again and decides
again. After 8 lost races in a row the log is broken, and the call dies: no rule refused the change and no log failed.

A host that replays the whole log on each read does not pay for the curve each time. `src/internal/proven.ts` remembers which signatures
and key points already passed, each under all its exact bytes. It remembers no project and no refusal. It lives in memory only, up to
4,096 signatures and as many keys; the oldest goes first. A replay reads in order, so a log with more than 4,096 changes finds none of
them remembered and pays for every check on each read. A host may keep the projects it worked out itself, as Kalfa OS does, and then
applies only the changes it does not hold.

A kept change that the project refuses is a broken row: `IdentityUnavailable` with reason `BadRow`, and the good part before it stays
held. A log whose `append` answers another revision than the one expected breaks its contract, and the call dies naming both.

### Resend

A resend is the same signed change, byte for byte: the same key, body and signature. It gets the revision it was first kept at and
is kept once, whatever the time: an `accepted` sent again a day later still gets its first revision. Ed25519 signing is deterministic, so a client that lost its answer and signs again sends the same bytes. A change
with the same key and body but other signature bytes is no resend: the project checks it and refuses it. A new service builds its
index from the log, so a resend after a restart is found too.

### Unavailable

`IdentityUnavailable` holds one of the Ledger's own three failures as its `reason`, which is also its `cause`. A caller tells the
one a retry cannot help from the two it can with `Effect.catchReason("IdentityUnavailable", "BadRow", ...)`. On a wire the reason's
cause is written as `<redacted>`.

### Spans

| Span                 | Attributes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity.submit`    | `kalfa.identity.change` and `kalfa.identity.project` when the body reads as a change, `kalfa.identity.invite` when the change names an invite, `kalfa.identity.seen` for an `added`, `kalfa.identity.replaces` (the key it replaces) for a `rotated`, `kalfa.identity.agent` (the agent's id) for a `joined` and a `left`, `kalfa.identity.site` and `kalfa.identity.account` (the account's number) for a `linked`, `kalfa.identity.key`, `kalfa.identity.answer` (`kept`, `resent` or `refused`), `kalfa.identity.revision` when kept or resent, `kalfa.identity.keptAt` when kept, `kalfa.identity.reason` when refused |
| `identity.view`      | `kalfa.identity.project` and `kalfa.identity.revision` when a project is held                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `identity.changes`   | one per catch-up a subscriber's stream runs, with the project and revision after it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `identity.prove`     | `kalfa.identity.project` and `kalfa.identity.key`; the signer's span is its child                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `identity.accept`    | `kalfa.identity.project`, `kalfa.identity.key` (the accepting key) and `kalfa.identity.invite`; the invite signer's span and `identity.sign` are its children                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `identity.sheet`     | `kalfa.identity.key`, the new sheet's public key, and nothing else: no label, no word                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `identity.authorize` | one per run of `Accounts.authorize`: `kalfa.identity.site`; `kalfa.identity.answer`, `authorized`, `denied`, `expired`, `unreachable` or `rateLimited`; `kalfa.identity.account` (the number) when authorized. Never the code, the address or a token                                                                                                                                                                                                                                                                                                                                                                      |

`SignIn.check` and `project.sender` make no span: they are plain calls, and the gateway's span is the app's.

A stream held open for days writes a span per wake, since a span is written only when it ends. No signature, body or private key
goes in a span or an error.

## On the Ledger

`@kalfa/identity/ledger` keeps the membership log on the Ledger, over the `RemoteLedger`, so it runs in the app, in a command and in an object
alike. It also gives Identity's admission, which checks the senders of every new entry inside the Ledger's own append. An app puts both
together:

```ts
const ledger = MemoryLedger.layer(defaults, [MembershipLedger.Admission]).pipe(
  Layer.provide(MembershipLedger.admission),
);
const membership = Membership.layer.pipe(
  Layer.provide(MembershipLedger.layer),
  Layer.provide(ledger),
);
```

**The stream.** A project's changes are kept on one stream, `identity/membership` (`STREAM`), one entry per change, its revision the change's.
The name never changes: a new name reads an empty project. **The entry.** Its type is the change's tag. Its body is the `Kept`: the signed change,
`keptAt`, and `sentBy` when a gateway stamped one. The membership log writes this change without metadata. It reads
`Kept.sentBy` from the body alone, independently of the step's list in metadata.

**The id.** `entryId(signed)` is `child(<the change's tag>, <parent>)`, a function of the signed change alone, so a resend is one id:

| Change                | Parent                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `created`             | the project                                                                                                   |
| `granted`, `revoked`  | the key                                                                                                       |
| `invited`, `accepted` | the invite                                                                                                    |
| `added`               | the new sheet                                                                                                 |
| `rotated`             | the next key                                                                                                  |
| `joined`              | the agent's id, so a caller's id like `left:a7` is kept as `joined:left:a7` and never meets another kind's id |
| `left`                | the agent's id                                                                                                |
| `linked`              | `<signer's key>:<site>:<account>`, so a relink by another key is a new id                                     |

**The Ledger object's sign-in check.** `signIn` is what an app passes the Ledger object's class as `LedgerObject(settings, { ..., signIn })`, so each
connection to the Ledger signs in against the membership log on that very Ledger. `issue` draws a challenge of 32 random bytes for each connection.
`check` reads the project through the `RemoteLedger` and runs `SignIn.check`: a sender of a client kind is answered `SignedIn` with its `sender`
(`LedgerAnswer`); an unknown or revoked key, a bad signature and no project yet each get the same `Refused`, which names no reason.
Historical `hands` grants replay but never sign in. A membership log that cannot be read dies, so the connection ends as a failed handler. The
shape fits the Ledger's `SignIn` as it is; Identity's product files import nothing of the Ledger's transport.

**What each Ledger answer becomes.**

| Ledger                                      | Identity                                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Placed` at `expected + 1`                  | that revision                                                                                               |
| `RevisionConflict`                          | Identity's `RevisionConflict`, so `Membership` reads again                                                  |
| `IdReused`, or `Placed` at another revision | reads after `expected`: entries there are a lost race (`RevisionConflict`); none, and it dies naming the id |
| `AdmissionRefused`                          | `ChangeRefused` with `NotAdmitted`; the Ledger span names the admission and omits its reason                |
| `TooBig`, `BadEntry`                        | dies naming the bytes and limit, or the part: Identity built the entry                                      |
| `Unreachable`, `StorageFailed`, `BadRow`    | `IdentityUnavailable` holding that very failure; a body that is no `Kept` is `BadRow`                       |

**The admission.** On every new write, Identity reads the membership stream through the append's transaction. It sees changes earlier in the same
step. Each Ledger provider has its own cached project. Identity reuses the next change only after the provider confirms that it committed
with the same id, revision and body. It reads any later changes through this transaction. Without a
[provider prefix](../ledger/docs/reference/LedgerAdmission.md#prefix), it reads from the start.
A broken membership row stops writes on every stream with `StreamBroken`.

On `identity/membership`, the project must take the signed change and its type and id must match. A refusal gives the project's reason,
`NotKept`, `WrongType` or `WrongId`. This stream alone can omit `metadata.identity`, including at creation. When present, the slot must pass
the same checks as on other streams, against the project **before** the change. A command rotating its key can still send the rotation with its old key.

- For a stamped entry the gateway or computer supplies all senders. Each must still be the same client or agent acting for the same human.
  A new agent with an old name cannot write as the old agent. Different senders can act for different humans.
- For a direct entry the command calls `signDirect` after filling the other slots. Identity checks the signature over the project, stream,
  entry id, type, body, other slots and sender, then checks the command is still in the project. A mismatched signature gives `BadSignature`.
- A missing or malformed slot gives `NoSender`, a valid slot before creation gives `NotCreated`, and a sender that no longer matches gives `OtherSender`.

The host is responsible for who can stamp an entry. The app adds its own admission for acts that need a passkey proof. Ledger runs the list
in order. A refusal keeps nothing and returns `AdmissionRefused` with the admission's key and reason. The enclosing `ledger.append` or
`ledger.transaction` span records `error.type` and `kalfa.ledger.admission`. The admission makes no span and logs no reason, body or signature.

The `admissions` law in `@kalfa/identity/test` checks these sender decisions against sign-in and the project's current agents.
An `AdmissionSubject` replays a history and tries each sender on a fresh entry.

## The recovery sheet

A human's sheet is 12 words. They are BIP39's English words over 16 random bytes, with its 4-bit checksum, and not BIP39's PBKDF2
seed (decision 0024). The key is HKDF-SHA256 over the 16 bytes, an empty salt and the label as info, 32 bytes, then Ed25519 from that
seed. The label is the app's setting, passed in: Identity never names the app. One label per app, never changed, or every sheet's
key changes.

```ts
import { Sheet } from "@kalfa/identity";

const sheet = yield * Sheet.make(label); // { words: Redacted<string>, key: KeyId }: the words to print, the key to keep
const old = Sheet.signer(typed, label); // Result<Signer<never, never>, WordsRefused>
```

- **`Sheet.make(label)`** draws 16 bytes and answers the words, redacted, and the public key. It is the one call that draws bytes. Its
  span, `identity.sheet`, names only the key.
- **`Sheet.signer(words, label)`** reads typed words: lower case, any white space between them and at the ends. 12 words, each on the
  list, then the checksum, else `WordsRefused` with `count`, `unknown` or `checksum`, and no word. It answers a signer whose closure
  alone holds the private key, so the key is in no value Identity makes. Identity never keeps a private key otherwise: this signer
  lives while the recovery screen is open, and nothing writes it down (decision 0024 forbids the device).
- The key is a plain `ssh-ed25519` key: its seed, written as an `openssh-key-v1` file, loads in OpenSSH and signs with
  `ssh-keygen -Y sign`. That is a person's own act outside the app, since it puts the private key on disk. Law Z1
  (`src/Sheet.integration.test.ts`) does it in a temp folder it removes: `pnpm run test:integration` in this folder, with
  `ssh-keygen` installed; it fails, never skips, without it. The scheduled full run calls it. Z2 (`src/Sheet.test.ts`) checks a
  signature `ssh-keygen` made once (`fixtures/sheet/`) on every pull request.

## Recovery and a new sheet

One change, `added`, does both. It names no human: what it brings goes to the signer's human. `seen` is the project's revision the
device read, inside the signed text.

```text
{"_tag":"added","project":"p1","device":"ed25519:<43>","sheet":"ed25519:<43>","seen":7}\n
{"_tag":"added","project":"p1","sheet":"ed25519:<43>","seen":7}\n
```

- **A recovery**, signed by the human's live sheet, carries `device`. The device comes in (kind `human`) and so does the next sheet;
  both have origin `added { addedBy }`. Every other key of that human that is in, of every kind, goes to `recovered { sheet }`, and
  the sheet goes to `spent { device }`: it lets nothing else in. The human's joins do not change. Their keyed agents leave, as on a
  start-over. A leaked sheet shows the first time it is used, since every device of that human stops.
- **A new sheet**, signed by a key of kind `human`, carries no `device`. The human's live sheet goes to `replaced { replacedBy, sheet }`
  and the new one comes in.
- **`seen` and the retry.** If any key of that human changed after `seen`, the change is `KeysChanged`: read again, show what goes out,
  sign again. A change at exactly `seen` was read. A `seen` past the head is `SeenAhead`, since no device read it. The project keeps
  when each human's keys last changed, privately; every path that moves a key counts.

A key that is not `in` is out, whichever state: it gets no sender, signs nothing, and never comes back.

## Rotate

A client replaces its own key in one step: the old key is out the moment the new one is in. Secrets makes the new key; the new key
signs one change that names the old one:

```text
{"_tag":"rotated","project":"p1","key":"ed25519:<43>","next":"ed25519:<43>"}\n
```

`key` is the key it replaces and `next` the new key. The change goes over the connection the old key signed in on, so the gateway
hands over the sender it stamped there: `membership.submit(rotated, sender)`. Both proofs are in one change: the old key proved
itself at sign-in, and the new key signs the change.

- **Who may rotate.** Only a key that has a sender: kinds `window`, `agent`, `computer` and `command`, while in. A key of kind `human`,
  a sheet and a passkey never sign in, so no stamp names them. A device's new id would also orphan every key it granted.
- **The stamp is matched whole.** It must equal `project.sender(key)` field for field: its kind, key, human, and for an agent its id
  and name. One rule covers a stamp of another key, of the right key with another kind, human or agent name, and a key that is out
  or has no sender.
- **What lands.** The old key goes to `rotated { next }`. The new key comes in last, with the old key's kind, human and origin, so
  a revoke of the device that granted the old key still takes the new one out. An agent whose key it was keeps its place, id and
  name, with the new key, and `project.sender(next)` is the old sender with its key swapped. Nothing else moves.
- **A replay.** The stamp is kept with the change (`Kept.sentBy`), so a new service over the same log checks the `rotated` as the
  first try did. A log that drops it replays a `rotated` with no stamp, and the service fails `BadRow`.
- **A resend** is found by its bytes before any rule, so the same `rotated` sent again over the new key's connection, or with no
  stamp, gets its first revision.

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

1. `signed.key` is a key of the project. If not, and the body is an `accepted`, the accept path below runs; if it is a `rotated`,
   the rotate path; else `UnknownKey`.
2. It is in, else `KeyOut`.
3. The signature checks against it over the body's bytes, else `BadSignature`.
4. The body reads as a change (its exact text), else `NotAChange`.
5. The change names this project, else `OtherProject`.
6. It is not a `created`, else `AlreadyCreated`. It is not an `accepted` or a `rotated`, else `KeyKnown`: a change that brings a new
   key is signed by that key, which the project never had. This comes before the kind check, so a window key that signs its own
   `rotated` is `KeyKnown`.
7. An `added` signed by a sheet takes the recovery path below, and one signed by a key of kind `human` the new-sheet path; by any other
   kind it is `NotHuman`. Any other change: the signing key is of kind `human`, else `NotHuman`.
8. A grant with no invite: the key was never used in the project, as a key in or out, an invite, or a waiting key or sheet, else `KeyKnown`. A grant of kind `agent`: its id is no agent's id in the
   project, keyed or summoned, now or before, else `AgentKnown`; its name is not the name of an agent of the signer's human that is
   here, else `NameTaken`. A passkey also needs an unused credential and must be the first in this join. The key comes in with its granter's human, and the agent with it.
9. A revoke: the key is in the project and in, else `NotIn`; it is not the signer, else `SelfRevoke`; it is not the sheet, else
   `SheetNotRevoked`. A passkey must belong to the signer's human, else `OtherHuman`. It goes out, and so does every key that is in, of kind `window`, `agent`, `computer` or `command`, that it let in.
   A key of kind `human` never goes out with another: every device is an equal root. The agents a key summoned leave with it.

10. An invite: the invite key was never used in the project, else `KeyKnown`. A new human is not in the project, else `HumanKnown`;
    the same human is, else `UnknownHuman`; an own key is the signer's human's, else `OtherHuman`. It is open, made by the signer at
    the `keptAt`.
11. A grant that names an invite: the project has it, else `UnknownInvite`; it was accepted by this key, else `NotAccepted`; the key is
    not in the project, else `KeyKnown`; the kind is the accepted kind, else `WrongKind`; a new human is still not in, else
    `HumanKnown`; an own key's grant is signed by a key of that human, else `OtherHuman`. Then it lands as the table under
    "Invites" says, and the invite is granted.
12. A `joined`: its id is no agent's id in the project, keyed or summoned, now or before, else `AgentKnown`; its name is not the name
    of an agent of the signer's human that is here, else `NameTaken`. The agent comes in, summoned by the signer, for its human.
13. A `left`: the project has an agent of this id, else `UnknownAgent`; it is summoned, else `NotSummoned`; it acts for the signer's
    human, else `OtherHuman`; it is here, else `AgentLeft` (it left already, or the key that summoned it is out). Its `leftBy` is the
    signer.
14. A `linked`: the account is in no link that is here, of any human, else `AccountKnown`; the signer's human has no link here on the
    account's site, else `SiteLinked`. The link goes last on `links`, for the signer's human, linked by the signer. No key moves.

**The accept path**, for an `accepted` signed by a key the project does not have. The two signatures come first, so nobody without
the link learns whether an invite exists, is taken or is out of time:

1. The envelope names the accepting key, and the signature checks against it, else `BadSignature`.
2. The change names this project, else `OtherProject`.
3. The invite signature checks against the invite's id over the accept text, else `BadSignature`.
4. The project has the invite, else `UnknownInvite`; `keptAt` is at most one day after it was kept, else `InviteExpired`; it is open,
   else `InviteTaken`.
5. A new or the same human: kind `human`, else `WrongKind`; a sheet, else `NoSheet`. An own key: the invite's kind, else `WrongKind`;
   no sheet, else `SheetCarried`.
6. The key and the sheet were never used in the project and are not one key, else `KeyKnown`.

Then the invite is accepted, with the key, its kind and the sheet. Nothing is let in: `SignIn.check` still answers `UnknownKey`.

**The rotate path**, for a `rotated` signed by a key the project does not have. The signature comes first, so nobody without the new
key learns anything from the stamp rules:

1. The envelope names `next`, and the signature checks against it, else `BadSignature`.
2. The change names this project, else `OtherProject`.
3. A stamp came with it (`Kept.sentBy`), else `NoSender`.
4. The stamp equals the sender the replaced key gets now, `project.sender(key)`, else `OtherSender`. A key that is out, of a kind
   with no sender, or one the project never had gets no sender, so each stops here.
5. `next` was never used in the project, as a key in or out, an invite, or a waiting key or sheet, else `KeyKnown`.

Then it lands as "Rotate" says, in one step that counts as a change to that human's keys, so an `added` whose `seen` is before it
is `KeysChanged`.

**The recovery path**, for an `added` signed by the human's sheet, which is in (a spent or replaced sheet stopped at `KeyOut`):

1. It carries a device, else `NoDevice`.
2. `seen` is not past the project's revision, else `SeenAhead`.
3. The human's keys last changed at or before `seen`, else `KeysChanged`.
4. The device and the sheet were never used in the project and are not one key, else `KeyKnown`.

**The new-sheet path**, for an `added` signed by a key of kind `human`: no device, else `DeviceCarried`; then `SeenAhead` and
`KeysChanged` as above; then the sheet was never used, else `KeyKnown`. A human who held a passkey in this join gets `PasskeyRequired`. The signatures and the key's state come first, so nobody
without a key learns the `seen` rule's answer.

`Project.created` reads the body first, since the key is inside it: `NotAChange`, `NotCreated`, `BadSignature` (the envelope names
the device and the signature checks against it), then `KeyKnown` when the device and the sheet are one key.

## Where each key goes

| Value                                              | May go                                                                                                                                   | Never goes                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A private key                                      | the Signer's closure, owned by Secrets or a test                                                                                         | any value Identity makes or keeps, a span, an error                                                              |
| A public key (a `KeyId`)                           | changes, `Signed.key`, the project, `Proof.key`, `UnknownKey.key`, `Sender.key`, the span's `kalfa.identity.key`                         | nowhere it is secret: it is public                                                                               |
| A signature                                        | `Signed.signature` only                                                                                                                  | the project, a `Key`, `ChangeRefused`, a span                                                                    |
| The signed text                                    | `Signed.body`                                                                                                                            | a span, `ChangeRefused`                                                                                          |
| A proof's signature                                | `Proof.signature`, from the client to the gateway                                                                                        | `Sender`, `UnknownKey`, `SignInRefused`, a span                                                                  |
| The sign-in text, with the challenge               | the bytes handed to the signer, and the check's verify                                                                                   | a span, an error                                                                                                 |
| An invite key's private half                       | the link, which the app makes, and the invite `Signer`'s closure                                                                         | any value Identity makes or keeps, a span, an error                                                              |
| An invite key's public key (its id)                | `invited`, `accepted`, `granted`, `Invite.id`, a join's `invite`, `startedOver.invite`, the span's `kalfa.identity.invite`               | nowhere it is secret: it is public                                                                               |
| The invite signature                               | `Accepted.inviteSignature`, so `Signed.body`                                                                                             | `ChangeRefused`, a span, the project                                                                             |
| A sheet's 12 words                                 | the printed sheet, which the app draws, and `Sheet.words` as `Redacted`                                                                  | the ledger, the wire, a log, a span, an error, the device, any other value Identity makes                        |
| A sheet's 16 bytes, and its seed (the private key) | locals inside `internal/words.ts`, and inside `Sheet.make` and `Sheet.signer` in `src/Sheet.ts`; the seed in the sheet signer's closure  | the same list                                                                                                    |
| The label                                          | the caller's argument; HKDF's info                                                                                                       | a span (it is not secret, but it says the app's name)                                                            |
| A sheet's public key                               | `created`, `accepted`, `added`, the project's keys, `spent`, `replaced`, `recovered`, the span's `kalfa.identity.key`                    | nowhere it is secret: it is public                                                                               |
| The replaced key and the new key (public)          | `rotated`, `Signed.key`, the project's keys, the state `rotated { next }`, the span's `kalfa.identity.key` and `kalfa.identity.replaces` | nowhere it is secret: they are public                                                                            |
| The new key's signature over the `rotated` text    | `Signed.signature` only                                                                                                                  | the project, `ChangeRefused`, a span                                                                             |
| The stamp (`Sender`)                               | `Kept.sentBy`, so the log                                                                                                                | a span, `ChangeRefused`                                                                                          |
| A site's token                                     | inside the adapter's own run of `authorize` only                                                                                         | any value Identity makes or keeps, the port's values, a change, the project, the ledger, a span, a log, an error |
| The code an authorize shows, and its address       | `show`, the code as `Redacted`, and the person's screen                                                                                  | a span, a log, an error, the project, a change                                                                   |
| An outside account (the site and its number)       | `linked`, so `Signed.body`, the project's links, `authorized`, the spans' `kalfa.identity.site` and `kalfa.identity.account`             | nowhere it is secret: the site shows it to anyone                                                                |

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
seconds to rebuild cold, so a caller that keeps a log should keep the project too, and check only new entries. `Membership` does.

T3 (`src/MembershipTiming.test.ts`) times a cold `view` over a memory log of 100 kept changes, then 100 submits, and records both
with `annotate` (`pnpm exec vitest run src/MembershipTiming.test.ts --reporter=verbose`). Its line is 3,000 ms for both on the CI
runner. A cloud box measured 329 ms for the cold view and 438 ms for the 100 submits, run alone.

T4 (`src/LedgerTiming.test.ts`) times, over a memory ledger with Identity's admission that holds 100 kept changes, a cold `view` and a new
admission's first admit inside the ledger's transaction, and records both (`pnpm exec vitest run src/LedgerTiming.test.ts --reporter=verbose`).
Its line is 1,000 ms for each. A cloud box measured 223 ms for the cold view and 208 ms for the cold admit, run alone. A cold admit applies the
whole stream inside one synchronous transaction, so 1,000 changes would hold the Ledger for about 1.4 s.
