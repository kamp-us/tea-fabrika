# Identity

Who is acting: the keys, the clients that sign in with them, and the humans and agents they act for, in one project.
What someone may do is not here; that belongs to Permissions.

## Language

**Project**:
What a created entry starts: the humans who belong together, their agents and every key. Its roles (one owner, admins and members) are Permissions'; who invited and who granted each human is recorded from the start.
_Avoid_: fabrika, team, workspace, organization; `Access` (the retired app's name for a project as read)

**Human**:
One person who belongs to a project, acting through keys of kind `human`. kalfa's tree calls a human a user and keeps each one's home under `/users`.
_Avoid_: person, account, member; user outside kalfa's tree; person (the retired app's name, as an id and as a key's rank)

**Client**:
A browser tab, app window, agent bridge, a computer (Program's word), or the `kalfa` command on a device, signed in
with its own key. A computer signs in once for every process on it.
_Avoid_: who, session, connection, user

**Client key**:
The key pair one client signs in with; Secrets keeps its private key, and only its public key ever leaves.
_Avoid_: identity, credential

**Kind**:
What a key acts as: `human` (lets keys in and removes them), `window`, `agent`, `computer` or `command` (sign in as a client), `passkey` (approves one message and nothing else), `recovery` (the sheet), or `email` (the app's own key, which signs an `added` only after a right email code).
_Avoid_: hands, rank, role, as, type, person key, device key, root key; `Rank`, `as`, `Role` (the retired app's names)

**Device**:
One machine a human owns, holding a key of kind `human`; every device is an equal root, so dropping one never drops another.
In code, `Device` is the port a flow signs through: the id of the device's key of kind `human` and a function that signs with it. Identity declares it and never provides it.
_Avoid_: machine, host, computer (Program's word for anything that runs processes; a device is named for the `human` key it holds)

**Agent**:
Something that acts for a human, with a name unique among that human's agents, and can do no more than its human may. An agent that another agent summoned has a parent, acts for its parent's human, and has a name unique among its parent's agents. Its writes are its own, never its human's. A summoned agent holds no key, and the computer it runs on stamps its writes; an agent that dials in on its own signs in with a key of kind `agent`. No agent holds a key of kind `human`. An agent's id names the entry that joined it and is never used again; its name can be.
_Avoid_: bot, assistant, delegate, a bare `for` (name the field for what it means: `actsFor`)

**Summoned agent**:
An agent a key of kind `human` brings in with a `joined`, holding no key. It is here while the key that summoned it is in and no `left` named it. In code, `Agent` case `summoned`, with `summonedBy` and `leftBy`.
_Avoid_: spawned agent, child, subagent (an agent's own summon), session

**Keyed agent**:
An agent that dials in on its own with a key of kind `agent`, let in by a grant. It is here while its key is in, and leaves when the key goes out. In code, `Agent` case `keyed`.
_Avoid_: bridged agent, dial-in agent, external agent

**Joined**:
The change that summons an agent, signed by a key of kind `human`.
_Avoid_: summoned (the agent's case), spawned, added (a sheet's)

**Left**:
The change that makes a summoned agent leave, signed by a key of kind `human` of its own human.
_Avoid_: dismissed (Agents'), removed, revoked (a key's)

**Parent**:
The agent that summoned another agent. When a parent leaves, every agent it summoned leaves with it.
_Avoid_: owner, summoner, supervisor (Program's)

**Created**:
The first entry of a project, naming its first human, that human's first device key and the public key of that human's printed recovery sheet. Every later entry is checked against what it set up.
_Avoid_: founding, founded, init, setup, bootstrap; `founded`, `Founder` (the retired app's names)

**Change**:
One signed fact about a project's members and keys: created, granted, revoked, invited, accepted, added, rotated, joined, left or linked, and later the rest. Its text is one exact line of JSON, and that text is what the signature covers.
_Avoid_: event, entry (the Ledger's), operation, fold; `MemberEvent` (the retired app's name). A refused try is no change: the retired app's `denied` went to telemetry

**Membership**:
The one service an app reads a project from and submits signed changes to.
_Avoid_: registry, directory, roster, members; `ClientManager` (the retired app's name)

**Membership log**:
Where a project's accepted changes are kept, in order, one per revision. It checks the revision, and what is in it was accepted; a log with admissions, as on the Ledger, may also refuse a change `NotAdmitted`.
_Avoid_: history, journal, event store, stream (the Ledger's)

**Membership stream**:
The one Ledger stream, `identity/membership`, that a membership log on the Ledger keeps a project's changes on, one entry per change, its revision the change's.
_Avoid_: identity stream, log stream, the log (the log is the port); `gateway/access` (the retired app's name)

**Revision**:
A change's place in the membership log, counting up from 1 with no gaps, as the Ledger's word means. A project's revision is its newest change's.
_Avoid_: version, seq, count, height

**Resend**:
The same signed change, byte for byte, sent again. It gets the revision it was first kept at, and is kept once.
_Avoid_: retry, duplicate, replay

**Signer**:
What a client hands over to sign a change: a key id and a function that signs bytes with that key. Identity calls the function and never holds the private key. Secrets has a Signer service of its own, which signs with a private key it holds; the two live in different packages.
_Avoid_: sender (Identity's, who an input came from), key, credential

**Invite**:
A one-time link, also shown as a QR code, that a human makes so another human can join, they can start over, or a key of their own can come in. The invite is a one-time key pair, and the link holds its private half. It brings a new human, the same human or a key of one's own, and it may be accepted for one day after it was kept.
_Avoid_: invitation, referral, join link

**Invite key**:
The one-time key pair an invite is. The project knows its public key as the invite's id; the link holds its private half, and it signs one thing, the accept text.
_Avoid_: token, code, secret, password

**Accept**:
The new key answering an invite: signed by the new key, carrying the invite key's signature, the key's kind, and for a human the new sheet's public key. It lets nothing in alone: a human already in still grants that key.
_Avoid_: knock, claim, redeem

**Own invite**:
An invite a human makes for a key of their own, of kind human, window, computer or command; once granted it adds the key to the same human with no start-over.
_Avoid_: self-invite, device code, pairing

**Start over**:
What an invite as the same human does when its key is granted: every key of that human that was in goes out (`startedOver`), and the new key and sheet come in. The human keeps their id and gains a join.
_Avoid_: reset (the word for recovery is avoided), wipe, re-enroll

**Kept**:
A signed change with the time the membership log kept it at, and the sender the gateway stamped on it, when one was handed over. Every change the log holds is one, and a project is built from them.
_Avoid_: stored, saved, entry (the Ledger's), record

**Join**:
A human or agent coming into a project. A human joins when the key from their accepted invite is granted; an agent joins when a human summons it, in one step. When an agent summons one, the join carries the stamp of the computer it runs on and no signature, since a summoned agent holds no key. Joining a talk is Conversation's, not this.
_Avoid_: enroll, onboard, sign up; enrollment (the retired app's name)

**Leave**:
A summoned agent going out of a project: its human dismisses it, its parent dismisses it or leaves, or the key that summoned it is revoked. No other human can make it leave. Its name is free again, and its id is never used again. An agent whose harness ended has not left.
_Avoid_: remove, revoke (a key's), drop, dismiss (Agents')

**Grant**:
A signed entry, made by a key of kind `human`, that lets one new key in. A grant of kind `agent` names the agent's id and name. A grant may name an invite: it then lets in the key that accepted it.
_Avoid_: approval, admission, invite; `under` (the retired app's name for the key that granted a key)

**Rotate**:
A client replacing its own key with a new one in one signed entry. The new key keeps the old one's kind, its human and who granted it, so a key can replace only itself. Making the new key is Secrets' rotate; this is the entry that tells the project.
_Avoid_: renew, roll, re-key

**Revoke**:
A signed entry that takes a key out, together with every client key (of kind window, agent, computer or command) it let in and every agent it summoned. A key of kind human it let in stays: the human's own keys are equal roots.
_Avoid_: drop, remove, delete, ban

**Ceremony**:
How a human signed a grant, revoke or `added`: the way it was done (a match code, a link or the command), the check (a touch or a click), and where. It is recorded with the change and decides nothing.
_Avoid_: saw (too near **Seen**), context, method alone; `Saw`, `Took`, `AddSaw` (the retired app's names)

**Sender**:
One client or agent behind a send. The input cannot choose its senders. A sender is one of four kinds, `window`, `computer`, `command` or `agent`.
Each keeps its own `actsFor`. The first three name their `key`. An agent names its `id`, its `name` and, when it signs in with one, its `key`.
_Avoid_: writer, signer, author, who, a bare `by` (a field names what was done: `sentBy`, `createdBy`); `Writer`, `Who`,
`Session` (the retired app's names; the retired app's `person` case is a `window` sender). Filling it in is Identity's stamp
(the Ledger's word), so the retired app's `SessionManager` is that stamp, not a session

**Stamped**:
The gateway or computer supplied a nonempty list of senders. A send through a connection keeps the event's senders and the connection's author.
When a teammate asks another person's agent to act, the agent still acts for its own human.
A stamp from another computer is taken only for the person that computer's key acts for, or one of their agents.
_Avoid_: claimed, signed

**Direct**:
The command names only itself as sender and signs the entry with its client key. No gateway stamps it.
_Avoid_: unguarded, unstamped, a separate direct flag

**Sign-in**:
A client proving its key to the gateway, which admits it or refuses it.
_Avoid_: hello, initialize, knock, handshake, login; knock, `Admission`, `Admissions` (the retired app's names)

**Sign-in proof**:
A client key and its signature over the sign-in text for one challenge. It claims no sender: the check finds the sender. In
code, `SignIn.Proof`.
_Avoid_: proof alone (Permissions' word for a passed check), credential, token, assertion, hello (Transport's frame)

**Unknown key**:
A key that proved itself at sign-in and that the project never had, in or out. The gateway keeps its connection waiting. A key
that is out is no unknown key.
_Avoid_: stranger, pending, new key, waiting (Transport's: the connection waits)

**Match code**:
The short code an unknown key's screen and the granting human's screen both show, so the human grants the right key.
_Avoid_: pairing code, device code, safety number, verification code

**Acts for**:
The human a sender acts for, whose permissions bound what it may do. The field is `actsFor`.
_Avoid_: for, owner, on behalf of, principal

**Recovery**:
A human getting back in after losing every device: by the printed sheet, by an email code sent to their recovery email, or by an invite as the same human from someone above them. By the sheet, every key of that human that was in goes out (`recovered`), and one new device and the next sheet come in. The invite starts the human over: their old keys, passkeys and sheets are out. Nobody can invite the owner as the same human.
_Avoid_: reset, restore, a new project

**Passkey**:
A browser's own key of kind `passkey`, used with user verification. It gives a passkey proof and does nothing else: it never signs a client in, grants or revokes. A synced passkey counts, and its grant records whether it is backed up. A human's first passkey ever is granted by one of their keys of kind `human`; every later one needs a passkey proof from a passkey they hold, or the recovery sheet.
_Avoid_: WebAuthn key, security key

**Passkey holder**:
The authenticator or provider that keeps and uses the passkey.
_Avoid_: human, sender, backup state

**Assertion**:
The browser's signed WebAuthn response for one challenge.
_Avoid_: sign-in proof, permission proof, approval

**Recovery sheet**:
The printed words that are a key of kind `recovery`, used once. Its 12 words become the key by HKDF-SHA256 under the app's label. Each human always has one live sheet of their own: using it lets one device in and makes the next. Before the first passkey, a key of kind `human` alone can replace it. It is the last way back, and the owner's only one.
_Avoid_: seed phrase, backup codes, mnemonic

**Recovery email**:
The one email address a human sets up to get back in by. It is kept secret, and it is used only to send an email code.
_Avoid_: email alone (a message), contact email, address

**Email code**:
The 6-digit code sent to a human's recovery email. It lasts minutes and allows a few tries, and a right one lets the key of kind `email` sign one `added`.
_Avoid_: challenge (Transport's, for sign-in), OTP, token, PIN; `Challenge` (the retired app's name)

**Added**:
A change signed by a human's live sheet or, after a right email code, by the key of kind `email`, that lets one new device in and brings the next sheet; or by a key of kind `human` that brings a new sheet in place of the live one. It carries the revision the device read. The field is `added`; the key it lets in has origin `added { addedBy }`.
_Avoid_: recovered (a key state), reset, restore, enrolled

**Seen**:
The project's revision a device read before it signed an `added`. A change to that human's keys after it refuses the `added`; the device reads again and signs again.
_Avoid_: read, expected, base, version, revision alone

**Spent**:
A sheet that let a device in. It lets nothing else in.
_Avoid_: used, burned, consumed

**Replaced**:
A sheet a new one took the place of, with the key that signed and the new sheet.
_Avoid_: superseded, rotated (Rotate's), renewed

**Recovered**:
A key out because its human got back in with their sheet, naming that sheet.
_Avoid_: revoked (Revoke's), reset, dropped

**Rotated**:
A client key out because a new key took its place, naming that key.
_Avoid_: replaced (a sheet's), revoked (Revoke's), superseded, renewed, expired

**Label**:
The text a sheet's words are made into a key under, passed by the app (`Sheet.Label`). One label per app, never changed, or every sheet's key changes.
_Avoid_: salt, namespace, domain, context

**Outside account**:
An account on another site, such as GitHub, known by its numeric id and never by its login name. A host account (Code hosting) and a chat app's account (Conversation) are each one.
_Avoid_: alias, identity, login, user

**Link**:
The fact that an outside account belongs to a human, made when the human authorizes our app on that site and the site tells us the account's id. A link never lets a key in. It is here while the key that signed its `linked` is in, so it goes when that key goes out.
_Avoid_: connect, bind, proof

**Linked**:
The change a key of kind `human` signs to link an outside account to its own human.
_Avoid_: connected, bound, claimed

**Site**:
The other site an outside account lives on, by its short name, such as `github`.
_Avoid_: provider (Chat's, for a channel's app), host (Code hosting's), platform, service

**Account id**:
A site's own number for an account, never its login name.
_Avoid_: login, username, handle, user id

**Authorize**:
The human saying yes to our app on the site, which tells us the account's id.
_Avoid_: log in, sign in (Identity's own), connect, OAuth

**Accounts**:
The port the core declares, which runs an authorize on one site and answers the account, and never a token.
_Avoid_: login service, OAuth client, connector

**App refused**:
The site saying no to our app itself, not to the person: device flow is off in the app's settings there (`switchedOff`), it does not know our app's client id (`unknownApp`), or it answered in a way we do not read (`unexpected`). Only whoever runs the app can end it; running the link again does not. In code, `AppRefused`.
_Avoid_: misconfigured, crash, OAuth error, invalid client, not authorized (the person's no)

**Passkey proof**:
Proof that a human was there and approved one message, given with a passkey. An app asks for it only on the acts
its own rules name.
_Avoid_: presence (Transport's: who is online now), approval (Delivery's yes), confirmation, second factor, step-up, sudo
