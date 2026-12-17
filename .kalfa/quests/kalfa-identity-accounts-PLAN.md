# Plan: link a human's outside account (2117)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2117. Package: `kalfa/identity` (a kalfa package, neither `next/`
nor today's app). Branch `fabrikalfa/kalfa-identity-accounts`, off main at a27f2fd.

## The doubt first

- **A link is what a key of kind `human` says (70%).** The human's own device runs `Accounts.authorize`, reads the
  account's id, and signs `linked` with its key of kind `human`. `apply` checks the signer, the shape and the clashes. It
  cannot check the site: a replay has no site to ask, and the token is gone by then. So a human key can link any account
  to its own human. That is the trust Identity already gives a human key: it can revoke any key, of any human, and
  Permissions decides who may. What it costs: a member can take an account before its owner links it, and a forged
  link shows up as that human. The fix, if the owner wants one, goes at the door and changes no bytes: the app runs the
  flow itself and passes only a `linked` whose account matches what it saw, as 2070's door passes only the waiting
  key's own `accepted`. Links kept before that rule would not say they were checked. The owner can say no without
  going against any decision, so this is the owner's call. My lean is this design.
- **A link goes out with the key that made it (85%).** A link is here while the key that signed its `linked` is in.
  This is decision 0070's rule ("a stolen device's agents go with the device") applied to links. Without it, a thief
  with a stolen device links the thief's own chat account to the victim, keeps speaking as the victim after the revoke,
  and nothing can unlink it, since this ticket has no unlink. With it, a revoke, a start-over and a recovery all drop
  that key's links with no code of their own. That gives 2296's "a link removed" and 0080's "a human whose link is
  gone" a real meaning. The cost: an old device's good links go with it, and the human links again from another
  device.

## The whole idea

```ts
// On the human's device: authorize our app on the site. The adapter holds the token, reads the id, drops it.
Accounts.authorize // Stream<Authorizing, NotAuthorized | AccountsUnavailable>
//   show { code: Redacted, address }  then  authorized { account: { site: "github", id: 583231 } }
// The device's key of kind human signs one change. No token, no login name, no human field.
{"_tag":"linked","project":"p1","account":{"site":"github","id":583231}}\n
// Pure reads on the project. Only links whose key is still in count.
project.behind({ site: "github", id: 583231 }) // Option<HumanId>: some(h1)
project.accounts(h1)                           // ReadonlyArray<OutsideAccount>: [{ site: "github", id: 583231 }]
// Revoke the key that signed it, start h1 over, or recover h1 with the sheet: the link is gone.
```

## Look first: what I read

- `AGENTS.md`, the design reference, the ticket and its one lane comment, Effect's own `AGENTS.md` (4.1.3 in
  `pnpm-lock.yaml`).
- 1766 and every comment, mainly the first ruling (ADR 0055's line, the entry point table: `/github` gives `Accounts`;
  `/memory`, `/test` give `MembershipLog` and `Accounts` in memory and the laws) and answer 8 (`project.accounts`).
- 1894's answer (a speaker is a human; an agent gets no link), 1896's answer (Delivery's author comes from the host
  account linked to the human; none is refused), decision 0055, decision 0080 (a step holds a human; the lookup that
  Identity's links fill; "a human whose link is gone"), decision 0070.
- The tickets that use this one: 2121 (`/github` over `Login.deviceFlow`; GitHub's errors become Identity's own; no
  token or device code in a span), 2185 (Chat's `Speakers`, by provider and numeric id), 2296 (Incidents' lookup from
  `project.accounts`, "a link removed after the rule was set gives none"), 1958 (`Login.deviceFlow` is a `Stream` of
  `ShowCode` then `LoggedIn`), 2118 and 1864 (entry ids).
- The plans of 2110 to 2116 (`.kalfa/quests/kalfa-identity-{keys,membership,sign-in,invite,recovery,rotate,agents}-PLAN.md`),
  mainly the agents plan's shape, its entry id table and its Finding 1.
- The code on main at a27f2fd: `kalfa/identity/src` (`Change.ts`, `Ids.ts`, `Key.ts`, `Project.ts`, `Errors.ts`,
  `Membership.ts`, `MembershipLog.ts`, `MemoryLog.ts`, `MembershipTest.ts`, `index.ts`, `Package.test.ts`,
  `Frozen.test-support.ts`, `RotateSpans.test.ts`, `Keys.test-support.ts`'s `watched`), `README.md` ("Spans", "What
  `apply` checks", "Where each key goes"), `GLOSSARY.md`.
- Ports in other kalfa packages: `kalfa/codehost/src/AccessGrant.ts` (a port with an outside secret: the core's `make`
  wraps the adapter's one function, owns the span and the rule, and dies on a broken adapter), `HostAccount.ts` (a
  host's numeric id, `AccountId`, an Int above 0), `MemoryHost.ts` (one memory file gives several ports and a control
  service), `CodeHostTest.ts` (one `/test` file holds several suites: `suite`, `accessGrants`, `hostCommits`), and
  `kalfa/git`'s `./test/History` second test entry.
- `kalfa/ledger/src/EntryId.ts` (`child(name, parent)`), read for 2118's id source only.
- `rg -il "outside account|linked account|device flow|\blinked\b"` and `"OutsideAccount"` over decisions, glossary,
  patterns, runbooks and `kalfa/`: the hits are 0055, 0058, 0063, 0067, the glossary map and Identity's glossary. Only
  0055 and the glossary speak to this; 0063 is the span rule.

## How others do it

- **OAuth 2.0 Device Authorization Grant, RFC 8628** (and GitHub's docs on the device flow for a GitHub App, from
  memory): the device asks for a device code, shows the person a user code and an address, then polls until the person
  says yes (a token), says no (`access_denied`), or the code runs out (`expired_token`), slowing down when told. 1958
  builds exactly this as a `Stream`. So the port is a stream too: show, then authorized.
- **OpenID Connect Core, section 5.7** (from memory): only `sub` (with the issuer) is a stable id for a user; an
  email or a username can change and be reused. GitHub's docs say the same of `login` against `id`. So a link holds
  `{ site, id }` and never a login name, as the glossary already says.
- **GitHub's Slack app and ADR 0055:** the person authorizes the app, the app keeps the account id beside its own user
  and keeps no more than it needs. Here Identity keeps no token at all: the adapter drops it before the port answers.
- **Erlang/OTP links** (from memory; erlang.org not read in this session): what a process made goes when it goes. Here,
  as with summoned agents (0070), a link is here while the key that made it is in.
- **Elm, derive, don't store:** whether a link is here is worked out from its key's state, never stored, as
  `#present` does for agents.
- **Ports and adapters in this repo:** `Context.Service` for the port, an adapter layer per site, the core's `make`
  wrapping the adapter so every adapter gets the same span and checks (`AccessGrant.make`), the laws in `/test`.

## The shape

### The account (`Ids.ts`, `Accounts.ts`)

```ts
// Ids.ts
/** A site's short name, as the adapter names it and as Conversation's channel text names its provider (0080): `github`. */
export const Site = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/u),
).pipe(Schema.brand("@kalfa/identity/Site"));
/** The site's own number for an account: a whole number from 1 to 2^53 - 1. Never a login name. */
export const AccountId = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
).pipe(Schema.brand("@kalfa/identity/AccountId"));

// Accounts.ts
/** An account on another site: the site and the site's number for it. Two are the same when both fields are. */
export const OutsideAccount = Schema.Struct({ site: Site, id: AccountId });
export type OutsideAccount = typeof OutsideAccount.Type;
```

`Site` is a pattern, not a closed list (75%): Identity does not know which sites exist. Chat and Codehost do, and
each adapter names its own. A closed list would put every provider's name in the core.

### The change (`Change.ts`)

```ts
/** A key of kind `human` links an outside account to its own human. It names no human: the link goes to the signer's. */
export const Linked = Schema.TaggedStruct("linked", {
  project: ProjectId,
  account: OutsideAccount,
});

export const Change = Schema.Union([
  Created,
  Granted,
  Revoked,
  Invited,
  Accepted,
  Added,
  Rotated,
  Joined,
  Left,
  Linked,
]).pipe(Schema.toTaggedUnion("_tag"));
```

No `human`, `agent`, `login` or `token` field. `read`'s one-text rule refuses any body that carries one (`NotAChange`).
So "a `linked` that names an agent" cannot be written. The only way an agent reaches it is a key of kind `agent`
signing one, and that stops at the kind check (`NotHuman`), as every change but `added`, `accepted` and `rotated` does.
A summoned agent holds no key and signs nothing.

### The link (`Key.ts`), and the reads (`Project.ts`)

```ts
/** A human's link to an outside account, and the key of kind human that signed it. Here while that key is in. */
export interface Link {
  readonly account: OutsideAccount;
  readonly human: HumanId;
  readonly linkedBy: KeyId;
}

class Project {
  /** Every link ever made, here or gone, in the order they came. */
  readonly links: ReadonlyArray<Link>;
  /** The human behind this account, if a link that is here names it. Pure. */
  behind(account: OutsideAccount): Option.Option<HumanId>;
  /** The accounts this human linked that are here, at most one per site, in the order they came. Pure; empty if none. */
  accounts(human: HumanId): ReadonlyArray<OutsideAccount>;
}
```

`#linkHere(link)` is `Option.exists(this.key(link.linkedBy), isIn)`. Accounts match by `site` and `id`, both equal.
`behind` answers a `HumanId` and nothing else, so it can never answer an agent. `links`, each link and its `account`
are frozen. `Membership` gets no new call: the app reads `view` and calls these, as it does `agent`.

### What `apply` checks for a `linked`

Down the path every signed change takes: `UnknownKey`, `KeyOut`, `BadSignature`, `NotAChange`, `OtherProject`,
`AlreadyCreated`, then the kind check (`NotHuman`). Then, as step 14 of the README's list:

1. The account is not in a link that is here, of any human, else `AccountKnown`.
2. The signer's human has no link here on the account's site, else `SiteLinked`.
3. The link goes last on `links`: `{ account, human: signer.human, linkedBy: signer.id }`. No key moves, so
   `#keysAt` is not stamped: a link never lets a key in, never puts one out, and never moves an `added`'s `seen`.

Two new reasons: `AccountKnown` (beside `KeyKnown`, `AgentKnown`, `HumanKnown`) and `SiteLinked`. Thirty-three becomes
thirty-five.

**A second `linked` for the same account is refused, not replaced (85%).** Replacing would be an unlink, which the
ticket does not ask for, and it would let one human's key take another human's account away. A second `linked` by the
same key with the same bytes is a resend: `Membership` gives it the first revision. By another key of the same human,
or by any key of another human: `AccountKnown`. Once the link's key is out, the account is free again.

**A second account on the same site for one human is refused (75%).** Delivery needs one author and Incidents one
account per chat app (2296: "answers that human's account there"). Two GitHub accounts would make both pick with a rule
nobody wrote. Refusing now and allowing more later only accepts more, so no kept change stops checking. A human who
changed accounts gets the old link out with its key, or by an unlink a later ticket adds.

### The port (`Accounts.ts`), a sketch

```ts
/** What the person is shown and then what the site answered. The code is hidden from every printed form. */
export const Authorizing = Schema.TaggedUnion({
  show: { code: Schema.Redacted(Schema.String), address: Schema.String },
  authorized: { account: OutsideAccount },
});

/** The adapter's one stream: show, then authorized. It holds the token inside and answers no token. */
export type Authorize = Stream.Stream<
  Authorizing,
  NotAuthorized | AccountsUnavailable
>;

export class Accounts extends Context.Service<
  Accounts,
  {
    readonly site: Site;
    readonly authorize: Stream.Stream<
      Authorizing,
      NotAuthorized | AccountsUnavailable
    >;
  }
>()("@kalfa/identity/Accounts") {
  /** Wraps an adapter: one `identity.authorize` span per run, the order checked, the account rebuilt from its two fields. */
  static make(adapter: {
    readonly site: Site;
    readonly authorize: Authorize;
  }): Accounts["Service"];
}

// Errors.ts
/** The person said no, or the code ran out. Final: run it again. */
export class NotAuthorized extends Schema.TaggedError<NotAuthorized>()(
  "NotAuthorized",
  {
    site: Site,
    reason: Schema.Literals(["denied", "expired"]),
  },
) {}
/** The site could not answer. Worth a retry. 2121 turns GitHub's `GitHubError` and `RateLimited` into this. */
export class AccountsUnavailable extends Schema.TaggedError<AccountsUnavailable>()(
  "AccountsUnavailable",
  {
    site: Site,
    reason: Schema.Literals(["unreachable", "rateLimited"]),
  },
) {}
```

**Where the token is dropped: inside the adapter, before the port answers (90%).** No type the port, the project, the
change, a span or an error carries has a token field. `make` decodes each `authorized` account through `OutsideAccount`
again, which keeps only `site` and `id`, so a token an adapter wrongly hangs on the value is gone too. `/github` (2121)
reads the id with `GET /user` and the flow's token, then answers. The 2117 criterion "never in the project, the ledger,
a log or a span" then holds by type for everything past the port, and AC5 checks the adapter itself.

`make`'s rules, each a defect (a bug in the adapter) when broken, as `AccessGrant.make` dies on a broken adapter:
exactly one `show`, then exactly one `authorized`, then the end; the account's site is the adapter's `site`. A stream
that fails `NotAuthorized` or `AccountsUnavailable` with another site is a defect too.

**One site per service (70%).** Today only GitHub has an adapter. An app with two sites gives two layers under its own
keys when it needs them. A `site` argument now would need a "no such site" answer that nothing asks for.

**Who runs it (70%, the first doubt above).** The command on the human's device, which also holds that device's key of
kind `human` (2113's plan, Finding 1). It prints `show`, waits for `authorized`, signs `linked` with the human key and
submits. No ticket builds that command yet (Finding 2).

### The memory adapter and the laws

- `@kalfa/identity/memory` gives `accounts(site)`: a `Layer<Accounts | MemorySite>`. `MemorySite` is a control
  service, as codehost's `MemoryHost` is: `script(answer)` queues what the fake site answers next (`authorize { id,
token }`, `deny`, `expire`, `unreachable`, `rateLimited`). Each `authorize` run takes the next answer; none left is a
  defect. On `authorize` it shows a fixed code and address, holds the token, looks the id up by the token (as a real
  site does), drops the token, and answers. It goes through `Accounts.make`.
- `@kalfa/identity/test` gives `accounts(name, subject, options)`, beside `suite`, as `CodeHostTest` gives
  `accessGrants`. A subject gives a fresh layer per run, its `site`, and `script`. 2121's `/github` runner scripts a
  faked GitHub the same way.

```ts
export interface AccountsSubject<R, E> {
  readonly site: Site;
  readonly accounts: Layer.Layer<Accounts | R, E>; // a new site per run of each law
  readonly script: (answer: Scripted) => Effect.Effect<void, never, R>;
}
export type Scripted =
  | {
      readonly _tag: "authorize";
      readonly id: AccountId;
      readonly token: string;
    }
  | { readonly _tag: "deny" }
  | { readonly _tag: "expire" }
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "rateLimited" };
```

**The entry points (70%).** `./memory` and `./test` each point at one file today (`MemoryLog.ts`,
`MembershipTest.ts`), which `Package.test.ts` P1 pins. Two small new files take their places: `src/Memory.ts`
re-exports `make` and `layer` from `MemoryLog.ts` and `accounts` and `MemorySite` from `MemoryAccounts.ts`;
`src/Test.ts` re-exports `suite`, `Subject` and `SuiteOptions` from `MembershipTest.ts`, and `accounts` and its types
from `AccountsTest.ts`. Every name a caller uses today stays the same. `MemoryLog.test.ts` imports the file itself, so
it does not change. The other way, adding to `MemoryLog.ts` and `MembershipTest.ts`, puts accounts in files named for
the log.

### Spans

| Span                                             | Attributes                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity.authorize` (new, from `Accounts.make`) | `kalfa.identity.site`; `kalfa.identity.answer`: `authorized`, `denied`, `expired`, `unreachable` or `rateLimited`; `kalfa.identity.account` (the number) when authorized. Never the code, the address or a token |
| `identity.submit` (changed)                      | for a `linked`, `kalfa.identity.site` and `kalfa.identity.account` beside the tag, project and key it carries now                                                                                                |

The account number is public on the site, so it may go in a span. No login name exists anywhere in Identity to put
there. The README's "Where each key goes" table gains: a site's token goes only inside the adapter's run, never in any
value Identity makes or keeps, a span, a log or an error; the user code goes in `show` (redacted) and the person's
screen only.

### Entry ids for 2118 (said here, built there)

| Change   | Entry id                                           | Source (1864's three)        |
| -------- | -------------------------------------------------- | ---------------------------- |
| `linked` | `child("linked", \`${signed.key}:${site}:${id}\`)` | built only from Ledger facts |

A key links one account once: while its link is here a second one is `AccountKnown`, and once its key is out it signs
nothing again. So no two `linked` ever share this id, and a relink by another key after the first goes gets a new id.
An id built from the account alone would make that relink `IdReused`. The longest one is about 110 characters. The
core never builds an entry id; `/ledger` does (0091).

## One value traced

On the invite fixture: h1 with D and L in (kind human), P out; h2 with L2 in; keyed agent A of h1.

1. D's device runs `authorize` on the memory site scripted `authorize { id: 583231, token: "gho_x" }`: `show`, then
   `authorized { account: { site: "github", id: 583231 } }`. One `identity.authorize` span, answer `authorized`,
   account 583231, no "gho_x" anywhere.
2. D signs `{"_tag":"linked","project":"p1","account":{"site":"github","id":583231}}\n`. Gates pass; no link is here
   for that account; h1 has none on `github`. `links` gains `{ account, human: h1, linkedBy: D }`, revision +1, `keys`
   is the very same array. `behind(github 583231)` is some(h1); `accounts(h1)` is that one account; `accounts(h2)` is
   empty.
3. The same signed change again through `Membership.submit`: the revision of step 2, the log one longer, not two.
4. L2 signs `linked github 583231`: `AccountKnown`. L signs it: `AccountKnown`. D signs `linked github 77`:
   `SiteLinked`. D signs `linked slack-a 77`: lands; `accounts(h1)` is `[github 583231, slack-a 77]`.
5. A's key (kind `agent`) signs `linked github 9`: `NotHuman`. A body with `"login":"octocat"` added, signed by D:
   `NotAChange`.
6. L2 revokes D. D is out, so both of D's links are gone with no code of their own: `behind(github 583231)` is none,
   `accounts(h1)` is empty. L signs `linked github 583231`: lands; its entry id differs from step 2's.

## Generators

All on the invite fixture (`inviteFixture`) unless named; recovery on `recoveryScene`, start-over on `startOverScene`.
Each class passes every earlier check and reaches its own.

- (a) Accounts: a site drawn from `github`, `slack-a` and one 32-character name; an id drawn from 1,
  `Number.MAX_SAFE_INTEGER` and the range between.
- (l1) A `linked` that lands: signed by D, by L and by L2, for drawn (a).
- (l2) A `linked` whose account is in a link that is here: made by the same key, another key of the same human, a key
  of the other human (`AccountKnown`); and one that also hits a site the signer's human linked (order check:
  `AccountKnown`).
- (l3) A `linked` on a site the signer's human has a link here: another id, by the same key and by another key
  (`SiteLinked`); another site by the same human, and the same site by the other human (both land).
- (l4) Links gone: the link's key revoked by its own human, revoked by the other human, its human started over, its
  human recovered. Then the account and the site are free: a `linked` of them by a key that is in lands.
- (g) The shared gates: signed by a key of kind `window`, `agent` (a keyed agent's), `hands`, `command` and `recovery`
  (`NotHuman`); by P, out (`KeyOut`); by Z, never had (`UnknownKey`); for the other project (`OtherProject`); a
  signature over other bytes (`BadSignature`).
- (b) Bodies that are no one text, each signed validly by D: a `login` field beside `id`, a `login` in place of `id`,
  `id` as text (`"583231"`), `id` 0, -1, 1.5 and 2^53, a site with a capital or 33 characters, an extra `human`, `agent`
  or `token` field, fields out of order, spaces. Each is `NotAChange`.
- (k) Keys untouched: for every (l1), `keys` is the very same array, `sender` answers the same for every key,
  `SignIn.check` answers the same for each key's proof, and an `added` with `seen` at the revision before the `linked`
  still lands.
- (w) A walk: 30 moves drawn from `linked` (drawn signer, site and id from small sets so they meet), revoke, a grant of
  kind human, and a start-over, judged by a small link model: links in order, here while the key is in.
- (r) A resend: one signed `linked` submitted twice.
- (s) Site scripts, for the `/test` suite: `authorize` with drawn id and drawn token text (32 to 64 characters of
  letters and digits), `deny`, `expire`, `unreachable`, `rateLimited`.
- (f) Broken adapters, for `make` only (hand-made, in a core test): `authorized` with no `show`, two `show`s, two
  `authorized`, a value after `authorized`, an account of another site, a failure naming another site, and an
  `authorized` account with a `token` field hung on it (this last one is not broken: it lands as `{ site, id }`).

## Laws

All are new files; none touches `Project.test.ts` or `MemoryLog.test.ts`. Run counts are the least that let the draw
vary signers, sites and ids: every class is reached in every run.

| Law                                                                                                                                                                                                                                                                                                                                         | Kind | Inputs               | Plant (the wrong rule in product code that turns it red)                                                                                                                                     | File                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| LK1, a link lands: each (l1) lands at revision +1; the link is last on `links` with the account, the signer's human and `linkedBy` the signer; keys, humans, invites and agents are the very values they were; `behind` answers the human; `accounts(human)` holds it last; the other human's `accounts` is unchanged. 10 runs              | test | (l1), (a)            | take the human from the project's first human: L2's line red; match `behind` by `id` alone: a same-id other-site line red                                                                    | src/Links.test.ts                                                   |
| LK2, links refused: (l2) is `AccountKnown`, (l3) is `SiteLinked` or lands as listed, the both line is `AccountKnown`; a refused project is the very value it was. 10 runs                                                                                                                                                                   | test | (l2), (l3)           | check only the signer's human for the account: the other-human line lands; check the site across every human: h2's same-site line red; check the site before the account: the both line red  | src/Links.test.ts                                                   |
| LK3, the gates: each (g) value gets its reason, and the project is unchanged. 5 runs                                                                                                                                                                                                                                                        | test | (g)                  | handle `linked` right after `read`, before the kind check: the `agent` and `command` lines land                                                                                              | src/Links.test.ts                                                   |
| LK4, the text: the pinned text in "One value traced" step 2; drawn `linked` round-trip through `text` and `read`; each (b) is `NotAChange` from `read` and from `apply`. 50 runs                                                                                                                                                            | test | (b), (a)             | write `id` before `site`: the pin red; read with `onExcessProperty: "ignore"`: the `login`, `human`, `agent` and `token` lines land; type `id` as `Schema.Number`: the 1.5 line lands        | src/LinkChange.test.ts                                              |
| LK5, links go with their key: after each (l4), `behind` is none, `accounts` drops the link, `links` still holds it, and the account and site link again; links of other keys of the same human stay. 5 runs                                                                                                                                 | test | (l4), (l1)           | store presence on the link and never derive it: every (l4) line red; free a link when its human has no key in, not when its key goes: the revoke-one-device line red                         | src/LinksLeave.test.ts                                              |
| LK6, a link never moves a key: each (k) holds. 5 runs                                                                                                                                                                                                                                                                                       | test | (k), `recoveryScene` | stamp `#keysAt` on a link: the `added` line is `KeysChanged`; give a linked human's key a sender change: red                                                                                 | src/LinksLeave.test.ts                                              |
| LK7, the walk: after each (w) move, the answer, `links`, and for every human `accounts`, and for every drawn account `behind`, equal the model's. 10 runs                                                                                                                                                                                   | test | (w)                  | let `accounts` list links whose key is out: red; answer `behind` with the first link ever, not the one here: a relink step red                                                               | src/LinksWalk.test.ts                                               |
| LK8, the resend: (r) through `Membership.submit` on the memory log gives the first revision both times; the log is one longer. 5 runs                                                                                                                                                                                                       | test | (r)                  | in `submit`, decide before the resend lookup: the second answers `AccountKnown`                                                                                                              | src/LinksSubmit.test.ts                                             |
| LK9, frozen: after LK1 and LK5, `links`, each link and each `account` are frozen. 5 runs                                                                                                                                                                                                                                                    | test | (l1)                 | freeze the link but not `account`: red                                                                                                                                                       | src/Links.test.ts (`holdings` in Frozen.test-support.ts gains them) |
| T9, submit spans: a kept `linked` makes `identity.submit` with tag, project, key, `kalfa.identity.site` and `kalfa.identity.account`; a refused one carries its reason. 5 runs                                                                                                                                                              | test | (l1), (l2)           | leave out the site for a `linked`: red                                                                                                                                                       | src/LinksSpans.test.ts                                              |
| X8, no leak at submit: a `linked`, kept and refused, puts no signature (every byte form `RotateSpans.test.ts` checks) and no body in a span or a refusal. 5 runs                                                                                                                                                                            | test | (l1), (l3)           | annotate the submit span with the body: red                                                                                                                                                  | src/LinksSpans.test.ts                                              |
| AC1, authorized: for (s) `authorize`, the stream gives one `show` then one `authorized` with the subject's site and the scripted id, then ends. 10 runs                                                                                                                                                                                     | test | (s)                  | in the memory adapter, answer the token's length as the id: red; skip `show`: `make` dies                                                                                                    | src/AccountsTest.ts, run by src/MemoryAccounts.test.ts              |
| AC2, not authorized and unavailable: `deny` and `expire` fail `NotAuthorized` with that reason, `unreachable` and `rateLimited` fail `AccountsUnavailable` with that reason, each with the subject's site and no `authorized` before. 5 runs                                                                                                | test | (s)                  | map `expire` to `AccountsUnavailable`: red                                                                                                                                                   | src/AccountsTest.ts                                                 |
| AC3, one span per run: each (s) run makes exactly one `identity.authorize` span with the site and the answer, and the account number only when authorized. 5 runs                                                                                                                                                                           | test | (s)                  | name the span per step: two spans, red; put the account on a refused run: red                                                                                                                | src/AccountsTest.ts                                                 |
| AC4, a fresh site per run: a script in one run is never seen by the next run's layer. 5 runs                                                                                                                                                                                                                                                | test | (s)                  | share one queue across layers in the memory adapter: red                                                                                                                                     | src/AccountsTest.ts                                                 |
| AC5, no token, code or address escapes: for every (s), the scripted token text is in no span's name, attribute or ending, no log line, no stream value and no failure, in every display form `RotateSpans.test.ts` uses; the code and address are in no span or log and print as `<redacted>` from `show`. 10 runs                          | test | (s)                  | in the memory adapter, put the token in the span: red; hang the token on the account and have `make` pass the value through: red; type `code` as a plain string: the `String(show)` line red | src/AccountsTest.ts                                                 |
| AC6, `make` refuses a broken adapter: each (f) dies before any value past the fault reaches the caller, with the adapter's fault in the defect; the token-hung account comes out as exactly `{ site, id }`. 5 runs                                                                                                                          | test | (f)                  | take values as given: the order lines land; forward the adapter's account object: the extra key stays                                                                                        | src/Accounts.test.ts                                                |
| Y9, types: `behind` answers `Option<HumanId>` and `accounts` `ReadonlyArray<OutsideAccount>`, neither an Effect; `Authorizing` and `OutsideAccount` have no `token` key (`"token" extends keyof ...` is false); `keyof Membership["Service"]` is exactly `view`, `changes`, `submit`; `keyof Accounts["Service"]` is `site` and `authorize` | type | none                 | add `links` to `Membership`: red; add `token` to `Authorizing.authorized`: red                                                                                                               | src/Links.types.test.ts                                             |
| Y2 (changed), reasons: thirty-five                                                                                                                                                                                                                                                                                                          | type | none                 | drop `SiteLinked`: red                                                                                                                                                                       | src/Project.types.test.ts                                           |
| P1 (changed), entry points: `./memory` to `./src/Memory.ts`, `./test` to `./src/Test.ts`; L3 (changed): `Memory.ts`, `Test.ts`, `MemoryAccounts.ts`, `AccountsTest.ts` and the files they reach import no package of this repository                                                                                                        | test | none                 | import `@kalfa/ledger` in `AccountsTest.ts`: red                                                                                                                                             | src/Package.test.ts                                                 |
| P2 (changed): the root exports the twenty-two names and `Accounts`, `AccountId`, `AccountsUnavailable`, `Authorizing`, `NotAuthorized`, `OutsideAccount` and `Site`; the type `Link`; `/memory` exports exactly `accounts`, `layer`, `make` and `MemorySite`; `/test` exactly `accounts` and `suite`                                        | test | none                 | leave `MemorySite` out: red                                                                                                                                                                  | src/Package.test.ts                                                 |

**Lint, type or test?** Each law checks behavior or a type; none is the shape of code, so none is a lint rule.

## Files

| File                                                                                                                                                                                                      | Change                                                                                                               | Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| kalfa/identity/src/Ids.ts                                                                                                                                                                                 | `Site`, `AccountId`                                                                                                  | 20                     |
| kalfa/identity/src/Accounts.ts (new)                                                                                                                                                                      | `OutsideAccount`, `Authorizing`, `Authorize`, `Accounts` and its `make` with the span and the order checks           | 90                     |
| kalfa/identity/src/Change.ts                                                                                                                                                                              | `Linked`, in `Change`                                                                                                | 10                     |
| kalfa/identity/src/Errors.ts                                                                                                                                                                              | `NotAuthorized`, `AccountsUnavailable`; two reasons; "thirty-three" to "thirty-five"                                 | 25                     |
| kalfa/identity/src/Key.ts                                                                                                                                                                                 | `Link`                                                                                                               | 10                     |
| kalfa/identity/src/Project.ts                                                                                                                                                                             | `links` in the constructor and `#with`, `#link`, `#linkHere`, `behind`, `accounts`, freezing, the switch's case      | 60                     |
| kalfa/identity/src/Membership.ts                                                                                                                                                                          | `kalfa.identity.site` and `kalfa.identity.account` on the submit span                                                | 6                      |
| kalfa/identity/src/MemoryAccounts.ts (new)                                                                                                                                                                | the memory site, `MemorySite`, `accounts(site)`                                                                      | 70                     |
| kalfa/identity/src/Memory.ts, Test.ts (new)                                                                                                                                                               | the two entry points' re-exports                                                                                     | 12                     |
| kalfa/identity/src/index.ts                                                                                                                                                                               | the new exports with their doc lines                                                                                 | 40                     |
| kalfa/identity/package.json                                                                                                                                                                               | `./memory` and `./test` targets                                                                                      | 2                      |
| kalfa/identity/src/AccountsTest.ts (new)                                                                                                                                                                  | AC1 to AC5, `AccountsSubject`, `Scripted`                                                                            | tests                  |
| kalfa/identity/src/Links.test-support.ts (new)                                                                                                                                                            | `linked` signing on the fixtures, the classes, the link model                                                        | tests                  |
| kalfa/identity/src/Links.test.ts, LinksLeave.test.ts, LinksWalk.test.ts, LinkChange.test.ts, LinksSubmit.test.ts, LinksSpans.test.ts, Links.types.test.ts, Accounts.test.ts, MemoryAccounts.test.ts (new) | the laws above                                                                                                       | tests                  |
| kalfa/identity/src/Frozen.test-support.ts, Project.types.test.ts, Package.test.ts                                                                                                                         | `holdings` gains links; thirty-five; P1, P2, L3                                                                      | tests                  |
| kalfa/identity/README.md                                                                                                                                                                                  | "Links" and "Accounts" sections; step 14 of `apply`; the two spans; the token and code rows of "Where each key goes" | docs                   |
| kalfa/identity/GLOSSARY.md                                                                                                                                                                                | Change's list gains `linked`; the words below                                                                        | docs                   |

## Size

About 345 product lines and 9 new test files; about 4 to 6 agent hours. Each slice lands whole:

1. **The link in the project.** `Site`, `AccountId`, `OutsideAccount`, `Linked`, the two reasons, `Link`, the rules and
   the reads, freezing, the submit span. Laws LK1 to LK9, T9, X8, Y2, part of Y9. Needs no port.
2. **The port.** `Accounts` and `make`, the two errors, the memory site, the `/test` suite, the two entry point files,
   the root exports. Laws AC1 to AC6, the rest of Y9, P1, P2, L3.
3. **The words.** README and GLOSSARY.

## Glossary words

- **Linked**: the change a key of kind `human` signs to link an outside account to its own human. _Avoid_: connected,
  bound, claimed.
- **Site**: the other site an outside account lives on, by its short name, such as `github`. _Avoid_: provider (Chat's,
  for a channel's app), host (Code hosting's), platform, service.
- **Account id**: a site's own number for an account, never its login name. _Avoid_: login, username, handle, user id.
- **Authorize**: the human saying yes to our app on the site, which tells us the account's id. _Avoid_: log in, sign in
  (Identity's own), connect, OAuth.
- **Accounts**: the port the core declares, which runs an authorize on one site and answers the account, and never a
  token. _Avoid_: login service, OAuth client, connector.
- **Link** (changed): add "It is here while the key that signed its `linked` is in, so it goes when that key goes out."

## Calls, each with how sure I am

- The device signs `linked` with its key of kind `human`; Identity cannot check the site (70%, the first doubt).
- A link goes with its key, by 0070's rule (85%).
- A second `linked` for an account that is here is `AccountKnown`, never a replace (85%).
- One account per site per human; a second is `SiteLinked` (75%).
- The token is dropped inside the adapter; no port type has one; `make` rebuilds the account (90%).
- The port is a `Stream` of `show` then `authorized`, as 1958's flow is (75%).
- One site per `Accounts` service (70%).
- `Site` is a pattern, not a closed list (75%).
- `./memory` and `./test` point at two new re-export files (70%).
- Entry id `child("linked", key:site:id)` (85%; 2118 builds it).
- The account number goes in spans; the code, address and token never do (85%).

## What this cannot tell us

- Nothing here was typed or run.
- No real site was asked. Whether GitHub's device flow is switched on for our app is 2121's first step.
- The command that runs `authorize` and signs `linked` is not built or ticketed, so the flow end to end is untried.
- A chat app whose account id is text, not a number (Slack's are), does not fit `AccountId`. Adding a text form later
  is a new case and loses nothing kept, but 2185 and 2296 speak of numeric ids only.
- Whether a human minds linking again after revoking a device has no real use behind it.

## Open questions

For the owner, one: may a link be the word of a human key, or must the app check it at the door? (lean: the human key's
word now, the door check later; 70%)

Unresolved, short:

1. Link = human key's word, no app check: ok? (lean yes, 70%)
2. Link goes when its key goes: ok? (lean yes, 85%)
3. One account per site per human: ok? (lean yes, 75%)
4. New `Memory.ts`/`Test.ts` behind `/memory`, `/test`: ok? (lean yes, 70%)

## Findings

1. **2296 and decision 0080 expect links to go, and no ticket says how.** 2296's criterion "A link removed after the
   rule was set gives none at the next lookup" and 0080's step 4 "A human whose link is gone" need a way out. 2117 has
   no unlink, and no open Identity ticket adds one (the Identity issue list on 2026-11-30). This plan gives one way, a
   link going with its key; a plain unlink is still unticketed. Proof:
   https://github.com/kamp-us/tea-fabrika/issues/2296, `.kalfa/decisions/0080-a-paging-rule-is-a-ledger-fact-set-from-the-app.md`.
2. **No ticket builds the command that links.** 2121 builds `/github` only; 2124 is `accept`, 2125 is `rotate`. Someone
   must run `authorize`, show the code, and sign `linked` with the device's key of kind `human`. Proof: the open
   Identity tickets, https://github.com/kamp-us/tea-fabrika/issues/2121.
3. **A summoned agent's id can take a `linked` entry id.** `AgentId` allows `:`, and a `joined`'s entry id is the
   agent's id (agents plan), so a human can summon an agent whose id is a later `linked`'s built id; that `linked` is
   then `IdReused` on the Ledger. Same root as the agents plan's Finding 1; 2118 should build every caller-handed id
   under a name of its own, such as `child("joined", agent.id)`. Proof: `kalfa/identity/src/Ids.ts` (`AGENT_ID`),
   `kalfa/ledger/src/EntryId.ts` (`child`).
4. **2185 says "Identity refuses a link that names an agent".** Under this plan no `linked` can name anyone; an
   agent's key signing one is `NotHuman`. The criterion holds, but its wording points at a field that does not exist.
   Proof: https://github.com/kamp-us/tea-fabrika/issues/2185.
