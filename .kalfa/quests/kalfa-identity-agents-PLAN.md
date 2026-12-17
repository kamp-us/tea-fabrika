# Plan: a summoned agent joins and leaves (2116)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2116. Package: `kalfa/identity` (a kalfa package, neither `next/`
nor today's app). Branch `fabrikalfa/kalfa-identity-agents`, off main at 2f01934.

## The doubt first

- **The list call is `project.agentsFor(human)`, not the ticket's `project.agents(human)` (65%).** 2112 already made
  `project.agents` a field: every agent ever, in or out (`Project.ts`, read by `Project.test.ts` lines 740 to 746). A
  class cannot hold a field and a method of one name, and the brief bars any change to `Project.test.ts` while 2812's
  lane works in it. `agentsFor` reads "the agents that act for this human", the glossary's `actsFor`. The other way is
  to rename the field (to `everyAgent`, say) and give the ticket's name to the method; that needs four lines of
  `Project.test.ts` changed, so it waits for 2812. If the lead wants the ticket's name, that rename is a small later
  pull request. This is a name only: no law below changes with it.

## The whole idea

```ts
// A human's key summons an agent: one signed change, no invite, no accept, no grant.
{"_tag":"joined","project":"p1","agent":{"id":"a7","name":"scout"}}\n   // signed by D, a key of kind human of h1
// The agent is here while D is in and no `left` named it. Its sender holds no key.
project.agent(h1, "scout")  // Some(Sender.agent { id: "a7", name: "scout", actsFor: h1 })
project.agentsFor(h1)       // [ ...h1's keyed agents whose key is in, { _tag: "summoned", id: "a7", ... } ]
// Only a key of kind human of h1 makes it leave. The name is free again; the id never is.
{"_tag":"left","project":"p1","agent":"a7"}\n                          // signed by D or any other in key of kind human of h1
// Revoke D, start h1 over, or recover h1 with the sheet: a7 has left too, with no code of its own.
```

## Look first: what I read

- `AGENTS.md`, the design reference, the ticket (one lane comment), 1818 and its ruling comment (the owner's answers
  this ticket builds), 2132 (subagents, blocked by this one), 2118 (entry ids), 2113's and 2115's plans.
- The plans of 2110 to 2115 in `.kalfa/quests/kalfa-identity-{keys,membership,sign-in,invite,recovery,rotate}-PLAN.md`,
  mainly sign-in's agent grant (`AgentKnown`, `NameTaken`, `Agent.key` an `Option` "so 2116 adds agents with none"),
  invite's "How 2116 slots in" and its Finding 4, and rotate's "Which kinds may rotate".
- Decisions 1786 (humans and agents join the same way), 1787 (a summoned agent holds no key), 1827 (a subagent's join
  and leave carry the brain's stamp: 2132, not here), 1830 (a revoke takes out the agents its key summoned), 0091 (the
  core imports from the Ledger only its three failures). `rg -il "summon"`, `"joined|leave|left"` and
  `"agent.*leave"` over decisions, glossary, patterns and runbooks; every hit read. Identity's `GLOSSARY.md` whole.
- The code on main at 2f01934: all of `kalfa/identity/src`, mainly `Project.ts`, `Change.ts`, `Key.ts`, `Ids.ts`,
  `Sender.ts`, `Errors.ts`, `Membership.ts`, `internal/held.ts`, `History.test-support.ts`, `Invite.test-support.ts`,
  `Recovery.test-support.ts`, `Frozen.test-support.ts`, `Join.test.ts`, `Project.test.ts` (G2, A5),
  `Project.types.test.ts`, `Package.test.ts`, `Rotate.test.ts`, `RotateSpans.test.ts`.
- `kalfa/ledger/src/EntryId.ts` (`EntryId`, `EntryName`, `child`) and `Errors.ts` (`IdReused`: "the same id in the
  same stream, sent with another body"), read for 2118's id sources only; this pull request imports neither.
- Effect 4.1.3 (lockfile): `Option.none()` is one shared object made by `Object.create(NoneProto)`, not frozen
  (`node_modules/effect/src/internal/option.ts:91`); `Hash` caches in a `WeakMap` (`Hash.ts:591`), so freezing an
  Option is safe, but freezing Effect's shared `none` is not ours to do. `Option.some` answers `Option<A>`, not `Some<A>`.

**Already there, and reused:** `AgentId`, `AgentName`, `AgentKnown`, `NameTaken`, the `agents` list, `Sender`'s
`agent` case with an optional `key`, `#present`. **NameTaken's same-human law exists:** `Join.test.ts` N1 ("a name is
unique per human", plant "drop the human from the name check"), on the invite fixture's two humans. This plan adds N2
for summoned agents and for a keyed and a summoned agent meeting on one name. **A keyed agent's name is free once its
key is out:** `Project.test.ts` G2 (n3) and the revoke line, kept as they are.

## How others do it

- **Erlang/OTP, `register/2` and links** (erts reference manual, from memory; erlang.org was not reachable from this
  session). A registered name belongs to one live process and is unregistered when the process ends; the name can be
  taken again, a pid is never handed out twice in practice. A linked process gets the exit signal when its link ends.
  Here: an agent's name is unique among its human's agents that are here and free once it leaves; its id is never
  used again; the key that summoned it is its link, so the key going out makes it leave.
- **Elm, "make impossible states impossible"** (Richard Feldman, elm-conf 2016, from memory) and Elm's habit of
  deriving a view from the model rather than storing it. Here: an agent is one of two cases, `keyed` or `summoned`,
  each with only its own fields; whether it is here is worked out from key states and its own `leftBy`, never stored.
- **Event sourcing, a tombstone event.** A leave is a fact appended (`left`), never a row deleted; the agent stays on
  the list forever, as a key that is out does.
- **Idempotency keys** (Stripe's API docs on idempotent requests, from memory): the same key with the same request
  gives the first answer; the same key with another body is an error. The Ledger does the same (`IdReused`). So a
  `left` whose entry id is built from the agent's id makes a second dismiss a resend.

## The shape

### Changes (`Change.ts`)

```ts
// A key of kind human of a human brings in one agent that acts for that human. The id is the summoner's own, and is the joined entry's id (2118).
export const Joined = Schema.TaggedStruct("joined", {
  project: ProjectId,
  agent: Schema.Struct({ id: AgentId, name: AgentName }), // the same struct a keyed agent's grant carries
});

// A key of kind human of the agent's own human makes a summoned agent leave.
export const Left = Schema.TaggedStruct("left", {
  project: ProjectId,
  agent: AgentId,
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
]).pipe(Schema.toTaggedUnion("_tag"));
```

No `human` field: a `joined` acts for its signer's human, as a grant gives its key the signer's human. No `parent`:
2132 adds it as an optional key, so today's texts keep their bytes. `read`'s one-text rule covers both with no code of
their own. The names come from 1818's ruling (`joined`, `left { project, agent }`).

### The agent (`Key.ts`), a sketch

```ts
/** An agent that dials in with its own key of kind agent, let in by a grant. Here while its key is in. */
export interface Keyed {
  readonly _tag: "keyed";
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  readonly key: Option.Option<KeyId>; // always some; a rotate moves it to the next key (2115)
}

/** An agent a key of kind human summoned with a `joined`. It holds no key. Here while `summonedBy` is in and `leftBy` is none. */
export interface Summoned {
  readonly _tag: "summoned";
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  readonly key: Option.Option<never>; // only none fits: a summoned agent holds no key (0054)
  readonly summonedBy: KeyId;
  readonly leftBy: Option.Option<KeyId>; // the key that signed its `left`
}

export type Agent = Keyed | Summoned;
```

Why both keep `key`: `Project.test.ts` (A5) reads `agents[0]?.key`, and TypeScript refuses a field that is not on
every case of a union. `Option<never>` holds only none, so a summoned agent with a key does not compile. The calls
(80%): a union over two optional fields (`summonedBy`, `leftBy` beside `key`) because a keyed agent with a summoner
would then compile.

`leftBy` is the only stored part of presence: the `left` change is a fact. "The summoning key went out" is never
stored on the agent; it is read from the key's state.

### Presence, one rule (`Project.ts`)

```ts
#present(agent: Agent): boolean {
  switch (agent._tag) {
    case "keyed":
      return Option.exists(agent.key, (id) => Option.exists(this.key(id), isIn));
    case "summoned":
      return Option.isNone(agent.leftBy) && Option.exists(this.key(agent.summonedBy), isIn);
  }
}
```

So every path that puts a key of kind `human` out makes its summoned agents leave with no code of its own: a revoke
(`out`), a start-over (`startedOver`), a recovery (`recovered`). A key that is out never comes back in, so a leave is
for good.

**A rotated summoning key.** It cannot happen: a summoning key is of kind `human`, and only `window`, `agent`, `hands`
and `command` rotate (the rotate path answers `OtherSender` for any key with no sender; rotate plan, class (o2)). So
there is nothing to follow. If a key of kind `human` ever rotates, that change must carry `summonedBy` to the next key,
as it must carry the revoke cascade's `grantedBy` (rotate plan, "What this cannot tell us"). 2113's line "a key that is
rotated keeps its agents" holds for the keyed agent, whose key is the one that rotates; R1 already checks that. (95%.)

### `apply`

Both changes go down the path every signed change takes: signer known (`UnknownKey`), in (`KeyOut`), signature
(`BadSignature`), one text (`NotAChange`), project (`OtherProject`), not a `created`, kind `human` (`NotHuman`). Then:

```ts
case "joined": return this.#join(signer, change.agent);
case "left":   return this.#leave(signer, change.agent);
```

`#join(signer, { id, name })`, in order:

1. `id` is the id of an agent the project ever had, keyed or summoned, here or gone, else `AgentKnown`.
2. `name` is the name of an agent of the signer's human that is here (`#present`), else `NameTaken`.
3. The agent goes last on `agents`: `{ _tag: "summoned", id, name, human: signer.human, key: none, summonedBy:
   signer.id, leftBy: none }`. No key moves, so `#keysAt` is not stamped and an `added`'s `seen` is not touched.

The same two checks, in the same order, as `#grant` (2112's A3 pins the order there). `#grant`'s checks already scan
every agent and call `#present`, so a grant meets a summoned agent's id and name with no change.

`#leave(signer, id)`, in order:

1. An agent with this id, else `UnknownAgent`.
2. It is summoned, else `NotSummoned`. A keyed agent goes out when its key is revoked; a `left` never touches a key.
3. Its human is the signer's, else `OtherHuman` (the reason 2113 made for another human's own key; 1830: an owner or
   admin never dismisses my agent).
4. It is here, else `AgentLeft`: it left already, or the key that summoned it is out.
5. `leftBy` becomes `some(signer.id)`. Any in key of kind `human` of the agent's own human may sign it, not only the
   summoning key (ticket: "only a key of kind human of the agent's own human").

Three new reasons: `UnknownAgent` (beside `UnknownInvite`, `UnknownHuman`), `NotSummoned`, `AgentLeft` (beside
`KeyOut`). Thirty becomes thirty-three.

### The reads

```ts
/** Every agent of this human that is here, keyed and summoned, in the order they came. Pure: no new service call. */
agentsFor(human: HumanId): ReadonlyArray<Agent>

/** The sender of this human's agent of this name that is here, or none. A keyed agent's holds its key; a summoned agent's holds none. */
agent(human: HumanId, name: AgentName): Option.Option<Sender>
```

`agent` gives a keyed agent exactly what `sender(key)` gives (the law checks they are equal), and a summoned one
`Sender.cases.agent.make({ id, name, actsFor: human })`. `Membership` gets no new call: the app reads
`Membership.view` and calls these.

### Frozen

`frozenAgent` freezes the agent, and `key` and `leftBy` when each is some. A none is Effect's shared value and is not
frozen. `Frozen.test-support.ts`'s `holdings` lists an agent's `key` and `leftBy` only when some, for the same reason.

### Entry ids for 2118 (said here, built there)

| Change   | Entry id                                           | Source (1864's three)                                   |
| -------- | -------------------------------------------------- | ------------------------------------------------------- |
| `joined` | `change.agent.id`                                  | handed in by its caller: the summoner makes it          |
| `left`   | `child("left", change.agent)` from `@kalfa/ledger` | built only from Ledger facts: one `left` per agent ever |

So a second `left` of one agent, signed again by the same key, is the same id and the same body: the Ledger's resend,
same answer, no new error. Ed25519 signing is deterministic, so "signed again" is byte for byte. A second `left` by
another key of that human has a new signature, so another body: on the Ledger that is `IdReused`, and `apply` answers
`AgentLeft` before it is ever appended. In memory today `Membership`'s resend index gives the first case its first
revision (law M14). The core never builds an entry id; `/ledger` does (0091).

### Spans

`identity.submit` carries `kalfa.identity.agent` (the agent's id) for a `joined` and a `left`, beside the change's tag
and project it already carries, the way a `rotated` carries `kalfa.identity.replaces`. `Signed.make`'s `identity.sign`
needs nothing new. No span or refusal holds a signature or a body (X7).

## One value traced

On the invite fixture: h1 with D and L in (kind human), P out, h1's keyed agent A in; h2 with L2 in and keyed agent A2.

1. D signs `joined { agent: { id: "a7", name: "scout" } }`. Gates pass; "a7" is no agent's id; no agent of h1 that is
   here is named "scout". `agents` gains `summoned { a7, scout, h1, key: none, summonedBy: D, leftBy: none }`, revision
   +1. `agent(h1, "scout")` is `Sender.agent { id: "a7", name: "scout", actsFor: h1 }`, no `key`.
2. L2 signs `joined { a8, "scout" }`: lands, the name is h2's own (N2).
3. L signs `joined { a9, "scout" }`: `NameTaken`. L signs a grant of kind agent named "scout": `NameTaken`.
4. L2 signs `left { a7 }`: `OtherHuman`. L signs `left { a7 }`: lands, `leftBy: L`; `agentsFor(h1)` no longer holds
   a7; `agent(h1, "scout")` is none.
5. The same signed `left` again through `Membership.submit`: the revision of step 4, log one longer than before step 4,
   not two. D signs a fresh `left { a7 }`: `AgentLeft`.
6. L signs `joined { a7, "x" }`: `AgentKnown`. D signs `joined { a10, "scout" }`: lands, the name is free.
7. L2 revokes D (R3 across humans). D is `out`; a10 has left with no code of its own: `agent(h1, "scout")` is none,
   `agentsFor(h1)` drops it, and a `left { a10 }` by L is `AgentLeft`.

## Generators

All on the invite fixture (`inviteFixture`) unless named; recovery on `recoveryScene`. Each class passes every
earlier check and reaches its own.

- (j1) A `joined` that lands: a fresh id and name, signed by D, by L and by L2; the scene's drawn ids and names.
- (j2) A `joined` whose id was an agent's: A (keyed, in), R2 (keyed, out), a summoned agent here, one that left by a
  `left`, one whose summoning key is out; and one that also hits a name in use (order check).
- (j3) A `joined` whose name meets another agent: a keyed agent of the same human that is here (A under h1), a
  summoned one here, the other human's agent here (A2 under h1: lands), a keyed agent whose key is out (R2: lands), a
  summoned agent that left (lands), one whose summoning key is out (lands).
- (j4) A grant of kind agent meeting a summoned agent: its id (here and gone) and its name (here, gone).
- (g) The shared gates, for each of `joined` and `left`: signed by a key of kind `window`, `agent`, `hands`,
  `command` and `recovery` (`NotHuman`), by P, out (`KeyOut`), by Z, never had (`UnknownKey`), for the other project
  (`OtherProject`), a signature over other bytes (`BadSignature`).
- (b) Bodies that are no one text, each signed validly by D: a `joined` with no `name`, with an extra `key` field,
  with `parent` (2132's, not yet a field), with spaces; a `left` whose `agent` is a struct; fields out of order.
- (l1) A `left` that lands: signed by the summoning key, and by another in key of kind human of the same human.
- (l2) A `left` of an id never joined (`UnknownAgent`), of keyed agent A in and R2 out (`NotSummoned`).
- (l3) A `left` signed by an in human key of the other human (`OtherHuman`), for an agent here and one gone.
- (l4) A `left` of an agent gone (`AgentLeft`): left already by a `left`; summoning key revoked by its own human;
  summoning key revoked by the other human; human started over (`startOverScene`); human recovered (`recoveryScene`).
- (k) Keys going out and agents that stay: D revokes L, where L summoned s1 and L granted a key G of kind human that
  summoned s2 (s1 leaves, s2 stays); a rotate of h1's window key and of keyed agent A's key (every summoned agent
  stays); every key of kind human of h2 revoked by h1's keys (h2 has no agents left, keyed or summoned).
- (w) A walk: 30 moves drawn from `joined` (drawn id and name from the scene's three each, so they meet), `left`
  (drawn agent, drawn signer), a grant of kind human, and a revoke, on the invite fixture, judged by a small agent
  model beside 2113's `judgeAny` for the grants and revokes.
- (r) A resend: one signed `left` submitted twice; one signed `joined` submitted twice.

## Laws

All are new files; none touches `Project.test.ts` or `MemoryLog.test.ts`. Run counts are the least that let the draw
vary ids, names and keys: every class is reached in every run.

| Law                                                                                                                                                                                                                                                                                                                                                                                         | Kind | Inputs                | Plant (the wrong rule in product code that turns it red)                                                                                                                                                                                                                                             | File                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| AG1, a summon lands: (j1)'s change lands at revision +1; the agent is last on `agents` as `summoned` with the id, name, signer's human, no key, `summonedBy` the signer, `leftBy` none; keys, humans, invites and every other agent are the very values they were; `agent(human, name)` is the no-key sender; `agentsFor(human)` holds it last. 10 runs                                     | test | (j1)                  | give the agent a key: the no-key line red; take `human` from the change's project's first human, not the signer's: L2's line red; stamp `#keysAt` on a join: AG8 red                                                                                                                                 | src/Agents.test.ts                       |
| AG2, joins refused: each of (j2), (j3) and (j4) gets `AgentKnown`, `NameTaken` or lands as listed; the one that hits both is `AgentKnown`; a refused project is the very value it was. 10 runs                                                                                                                                                                                              | test | (j2), (j3), (j4)      | check only agents that are here for the id: the gone lines land; count a gone agent's name: (j3)'s gone lines red; drop the human from the name check: A2's line red; check the name before the id: the both line red; leave summoned agents out of `#grant`'s checks: (j4) red                      | src/Agents.test.ts                       |
| AG3, the gates: each (g) value, for both tags, gets its reason, and the project is unchanged. 5 runs                                                                                                                                                                                                                                                                                        | test | (g)                   | handle `joined` and `left` right after `read`, before the kind check: the `NotHuman` lines land; let a `recovery` signer through as for `added`: its line lands                                                                                                                                      | src/Agents.test.ts                       |
| AG4, a leave lands: each (l1) sets `leftBy` to its signer and changes nothing else; after it `agent(h, name)` is none, `agentsFor(h)` drops it, the name lands on a new `joined` and a grant, and the id is `AgentKnown`. 10 runs                                                                                                                                                           | test | (l1)                  | free the id on a leave: the id line red; accept a `left` only from `summonedBy`: L's line red; remove the agent from `agents`: the `AgentKnown` line red                                                                                                                                             | src/Agents.test.ts                       |
| AG5, leaves refused: (l2), (l3), (l4) each get their reason in the order `UnknownAgent`, `NotSummoned`, `OtherHuman`, `AgentLeft`, and the project is unchanged. 10 runs                                                                                                                                                                                                                    | test | (l2), (l3), (l4)      | let a `left` of a keyed agent revoke its key: `NotSummoned` lines red; let any human's key sign: (l3) lands; store presence on a leave and not derive it from `summonedBy`: the revoke, start-over and recovery lines of (l4) land; check presence before the human: (l3)'s gone line is `AgentLeft` | src/Agents.test.ts                       |
| AG6, leaving with a key: each (k) and (l4) way out makes every summoned agent of that key leave, and nothing else: `agent` is none, the name is free, the id is `AgentKnown`; agents of another summoning key, of a key the revoked key granted, and of the other human stay; after a rotate every summoned agent stays; a human whose every human key is out has `agentsFor` empty. 5 runs | test | (k), (l4)             | make a revoke take out the agents of every key it let in: s2 leaves, red; key presence on the human not the key: s1's sibling of another key leaves; make a rotate put the human's agents out: red                                                                                                   | src/AgentsLeave.test.ts                  |
| AG7, the walk: after each move of (w), the answer, `agents`, and for every human and every drawn name `agentsFor` and `agent` equal the model's. 10 runs                                                                                                                                                                                                                                    | test | (w)                   | read presence from `leftBy` alone: a revoke step red; let `agentsFor` list gone agents: red; give a keyed agent's `agent` answer no `key`: red                                                                                                                                                       | src/AgentsWalk.test.ts                   |
| AG8, joins leave `seen` alone: an `added` signed with `seen` at the revision before a `joined` of that human still lands. 5 runs                                                                                                                                                                                                                                                            | test | `recoveryScene`, (j1) | stamp `#keysAt` on a join: `KeysChanged`, red                                                                                                                                                                                                                                                        | src/AgentsLeave.test.ts                  |
| AG9, `agent` matches `sender`: for every keyed agent here, `agent(human, name)` equals `sender(key)`; for every human and a name never used and another human's name, none. 5 runs                                                                                                                                                                                                          | test | invite fixture, (j1)  | answer the first agent of that name, ignoring human: the other-human line red                                                                                                                                                                                                                        | src/Agents.test.ts                       |
| N2, names per human with summons: a `joined` of one name under h1 and under h2 both land; a second under either is `NameTaken`; a grant of kind agent of that name under h1 is `NameTaken`; after the summoned one leaves, the grant lands. 5 runs                                                                                                                                          | test | (j3)                  | drop the human from the name check: h2's line red; leave summoned agents out of `#grant`'s name check: the grant line lands                                                                                                                                                                          | src/AgentsLeave.test.ts                  |
| C3, the bytes: the two pinned texts, `{"_tag":"joined","project":"p1","agent":{"id":"a1","name":"lead"}}\n` and `{"_tag":"left","project":"p1","agent":"a1"}\n`; drawn `joined` and `left` round-trip; each (b) body is `NotAChange` from `read` and from `apply`. 50 runs                                                                                                                  | test | (b), drawn changes    | write `name` before `id`: the pin red; read with `onExcessProperty: "ignore"`: the extra-key line lands; make `parent` an optional key now: its line lands                                                                                                                                           | src/AgentChange.test.ts                  |
| M14, the resend: (r) through `Membership.submit` on the memory log gives the first revision both times, and the log is one longer. 5 runs                                                                                                                                                                                                                                                   | test | (r)                   | in `submit`, decide before the resend lookup: the second `left` answers `AgentLeft`                                                                                                                                                                                                                  | src/AgentsSubmit.test.ts                 |
| T8, spans: a kept `joined` and a kept `left` make `identity.submit` with the change's tag, project and `kalfa.identity.agent`; a refused one carries its reason. 5 runs                                                                                                                                                                                                                     | test | (j1), (l1), (l2)      | leave out `agent` for a `left`: red                                                                                                                                                                                                                                                                  | src/AgentsSpans.test.ts                  |
| X7, no leak: a `joined` and a `left`, kept and refused, put no signature (every byte form `RotateSpans.test.ts` checks) and no body in a span or a refusal. 5 runs                                                                                                                                                                                                                          | test | (j1), (l1), (l3)      | annotate the submit span with the body: red                                                                                                                                                                                                                                                          | src/AgentsSpans.test.ts                  |
| A9, frozen: after AG1, AG4 and AG6, every value `holdings` lists is frozen, a summoned agent's `leftBy` once some included. 5 runs                                                                                                                                                                                                                                                          | test | (j1), (l1)            | freeze the agent but not `leftBy`: red                                                                                                                                                                                                                                                               | src/Agents.test.ts                       |
| Y8, types: `agentsFor` answers `ReadonlyArray<Agent>`, `agent` answers `Option<Sender>`, neither an Effect; `Agent["_tag"]` is `"keyed" \| "summoned"`; a summoned agent with `key: Option<KeyId>` does not compile; `summonedBy` is not on `Keyed`; `keyof Membership["Service"]` is exactly `view`, `changes`, `submit`                                                                   | type | none                  | add `agents` to `Membership`: red; type `Summoned.key` as `Option<KeyId>`: the no-key line compiles                                                                                                                                                                                                  | src/Agents.types.test.ts                 |
| Y2 (changed), reasons: thirty-three                                                                                                                                                                                                                                                                                                                                                         | type | none                  | drop `AgentLeft`: red                                                                                                                                                                                                                                                                                | src/Project.types.test.ts                |
| P2 stays: the root exports the same twenty-two names; `Change.Joined` and `Change.Left` come with the `Change` namespace                                                                                                                                                                                                                                                                    | test | none                  | (unchanged law)                                                                                                                                                                                                                                                                                      | src/Package.test.ts (no change expected) |

**Lint, type or test?** Each law above checks behavior or a type; none is the shape of code, so none is a lint rule.

## Files

| File                                                                                                                                                                   | Change                                                                                                                                                    | Product lines expected |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| kalfa/identity/src/Change.ts                                                                                                                                           | `Joined`, `Left`, both in `Change`                                                                                                                        | 20                     |
| kalfa/identity/src/Key.ts                                                                                                                                              | `Keyed`, `Summoned`, `Agent` as their union                                                                                                               | 25                     |
| kalfa/identity/src/Errors.ts                                                                                                                                           | three reasons; "thirty" to "thirty-three"                                                                                                                 | 5                      |
| kalfa/identity/src/Project.ts                                                                                                                                          | `#join`, `#leave`, `#present` by case, `agentsFor`, `agent`, `#grant` builds `keyed`, `#rotate` narrows to `keyed`, `frozenAgent`, the switch's two cases | 95                     |
| kalfa/identity/src/Membership.ts                                                                                                                                       | `kalfa.identity.agent` on the submit span                                                                                                                 | 6                      |
| kalfa/identity/src/index.ts                                                                                                                                            | doc lines for `Agent`                                                                                                                                     | 2                      |
| kalfa/identity/src/History.test-support.ts                                                                                                                             | `agentsFor` writes `_tag: "keyed"`; `agentsHeld` keeps its four fields, typed as a `Pick`                                                                 | tests                  |
| kalfa/identity/src/Frozen.test-support.ts                                                                                                                              | `key` and `leftBy` only when some                                                                                                                         | tests                  |
| kalfa/identity/src/Project.types.test.ts                                                                                                                               | thirty-three reasons                                                                                                                                      | tests                  |
| kalfa/identity/src/Agents.test-support.ts (new)                                                                                                                        | `joined`/`left` signing on the fixtures, the classes, the agent model                                                                                     | tests                  |
| kalfa/identity/src/Agents.test.ts, AgentsLeave.test.ts, AgentsWalk.test.ts, AgentChange.test.ts, AgentsSubmit.test.ts, AgentsSpans.test.ts, Agents.types.test.ts (new) | the laws above                                                                                                                                            | tests                  |
| kalfa/identity/README.md                                                                                                                                               | "Summoned agents" section; `apply`'s order; the revoke and start-over lines name summoned agents; the three reasons                                       | docs                   |
| kalfa/identity/GLOSSARY.md                                                                                                                                             | Change's list gains `joined` and `left`; the words below                                                                                                  | docs                   |

## Size

1. **Join, leave and presence.** `Change.ts`, `Key.ts`, `Errors.ts`, `Project.ts`'s `#join`, `#leave`, `#present`,
   the test-support changes, AG1 to AG6, AG8, N2, C3, A9, Y2, Y8. About 140 product lines. Lands whole: nothing
   outside the package reads `Agent`.
2. **The reads, the walk and the spans.** `agentsFor`, `agent`, `Membership`'s attribute, AG7, AG9, M14, T8, X7, README
   and glossary. About 15 product lines. Needs slice 1.

One pull request. Laws-and-build about 3 agent hours, most of it the support file and the walk's model; review about
1 hour; one likely fix round. At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm lint`.
The seven new files keep each one well under 2812's 30 s bar; the walk is the slowest, at 10 runs of 30 moves.

## Glossary words

- **Summoned agent**: an agent a key of kind `human` brings in with a `joined`, holding no key. It is here while the
  key that summoned it is in and no `left` named it. In code, `Agent` case `summoned`, with `summonedBy` and `leftBy`.
  _Avoid_: spawned agent, child, subagent (an agent's own summon, 2132), session.
- **Keyed agent**: an agent that dials in on its own with a key of kind `agent`, let in by a grant. It is here while
  its key is in, and leaves when the key goes out. In code, `Agent` case `keyed`.
  _Avoid_: bridged agent, dial-in agent, external agent.
- **Joined**: the change that summons an agent, signed by a key of kind `human`. _Avoid_: summoned (the agent's case),
  spawned, added (a sheet's).
- **Left**: the change that makes a summoned agent leave, signed by a key of kind `human` of its own human.
  _Avoid_: dismissed (Agents'), removed, revoked (a key's).

The Leave entry already names every way out; it gains nothing. The Change entry's list gains `joined` and `left`.

## Calls, each with how sure I am

- The list is `agentsFor(human)` (65%). At the top.
- `Agent` becomes a `keyed`/`summoned` union, both keeping `key` (80%).
- A `left` of a keyed agent is `NotSummoned`, not a revoke of its key (75%). The glossary's Leave is "a summoned agent
  going out"; a keyed agent's way out is its key's revoke, which already frees its name.
- Any in key of kind human of the agent's own human may sign the `left`, not only the summoning key (90%; ticket text).
- Three reasons, `UnknownAgent`, `NotSummoned`, `AgentLeft` (75% on the names).
- `joined` reuses the grant's `agent: { id, name }` struct (85%): one shape for one fact.
- A summoning key never rotates, so nothing follows it (95%).
- Entry ids: `joined` is `agent.id`, `left` is `child("left", agent)` (85%; 2118 builds it).

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- Whether a `left` by another key of the same human, after the first, should be quiet rather than `AgentLeft`. The
  ticket asks only that a resend be one, and the Ledger would call it `IdReused` anyway.
- How 2132's stamped subagent join meets `Summoned`: a subagent has a parent and no summoning key. The union takes a
  third case or a `parent` beside `summonedBy`; this plan leaves room and decides nothing for it.
- The Erlang, Elm and Stripe sources are from memory: erlang.org was not reachable from this session.

## Open questions

None for the owner: each call picks how the code does what 1818's ruling and 1786, 1787 and 1830 already say.

Unresolved, short:

1. `agentsFor(h)` not `agents(h)` till 2812 frees Project.test.ts: ok? (lean yes, 65%)
2. `left` of keyed agent = `NotSummoned`: ok? (lean yes, 75%)
3. Reason names `UnknownAgent`/`NotSummoned`/`AgentLeft`: ok? (lean yes, 75%)

## Findings

1. **An agent id can take the entry id a later `left` needs.** `AgentId` allows `:` (`Ids.ts`, `AGENT_ID`), so a
   human may summon an agent with id `left:a7`. If 2118 builds a `left`'s entry id as `child("left", "a7")`, that is
   `left:a7` (`kalfa/ledger/src/EntryId.ts`, `child`), the very id the first agent's `joined` took, so the leave of
   a7 is `IdReused` and a7 can never leave by a `left`. Only a key of that human can do this, so it is mostly harm to
   oneself, but a stolen device could do it before it is revoked. 2118 should pick ids so that a caller's id and a
   built id never meet: for example a `joined`'s entry id built as `child("joined", agent.id)` as well, or `AgentId`
   narrowed to exclude `:`. Proof: the two files named.
2. **2132's text names `project.agents(human)` too.** If the lead keeps `agentsFor`, 2132's criterion ("`project.agents(human)`
   includes subagents") should say `agentsFor`. Proof: https://github.com/kamp-us/tea-fabrika/issues/2132.
