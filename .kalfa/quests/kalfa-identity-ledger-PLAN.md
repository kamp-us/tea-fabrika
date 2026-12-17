# Plan: membership kept on a ledger stream (2118)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2118. Package: `kalfa/identity` (a kalfa package, neither `next/`
nor today's app). Branch `fabrikalfa/kalfa-identity-ledger`, off main at 17ce878.

## The doubt first

- **The check inside the transaction is an admission, not a step the log runs (75%).** The ticket says a change is
  checked and appended inside one synchronous ledger transaction. On Cloudflare, `Membership` runs in the app's object
  and reaches the Ledger only as a `RemoteLedger`, which has no `transaction` (decisions 0076 and 0090). The one place
  Identity's code runs inside the Ledger's own synchronous transaction on every provider is an admission (decision
  0078, step 11 of an append). So this pull request ships two parts of `/ledger`: the log, which reads, decides and
  appends once with an expected revision (decision 0090, as `Membership` already does), and Identity's admission, which
  checks every entry on the membership stream against the project at the stream's head, inside the append. 1766's
  table already lists both parts under `/ledger`, and 2111's plan said "the admission is what checks a change inside
  the Ledger's synchronous transaction in 2118". The doubt: 2120 is titled "Identity's admission", for the other half
  (an entry from a sender no longer in). Here 2118 builds the one `Admission` tag and its membership half; 2120 adds the
  sender rule to the same tag, on other streams. The other way, a log that runs `apply` in `Ledger.transaction`, works
  only where the Ledger is in the same process, and leaves a raw append to the stream unchecked.
- **Every entry id is `child(<the change's tag>, <parent>)`, the caller's agent id included (75%).** `AgentId` allows
  `:`, so a bare caller id such as `left:a7` can equal a built id (`child("left", "a7")`). Naming every id with its
  change's tag makes ids of two kinds never equal: the Ledger's `child` promises a plain id's text before its first `:`
  is its name, no name holds `.` or `:`, and the hashed form is `<name>.h:`. So a `joined` of `left:a7` is
  `joined:left:a7`, never `left:a7`. The doubt: 1864 says a caller's id "is used as the entry id with no mapping", and
  the glossary says an agent's id "is the id of the entry that joined it". This plan reads 1864's "no mapping" as about
  the type (an `AgentId` is an `EntryId`, no format of its own), and rewords the glossary line. The other fix, narrowing
  `AgentId` to exclude `:`, keeps the glossary line but gives `AgentId` a format of its own, changes the stored shape,
  and must be repeated for every future caller-made id. Both prior plans that found the clash (2116's, 2117's) named
  `child("joined", agent.id)` first.

## The whole idea

```ts
import { Membership } from "@kalfa/identity";
import * as MembershipLedger from "@kalfa/identity/ledger";
import { defaults } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

// The app puts it together: the log over the RemoteLedger, and Identity's admission in the Ledger's list.
const ledger = MemoryLedger.layer(defaults, [MembershipLedger.Admission]).pipe(
  Layer.provide(MembershipLedger.admission),
);
const membership = Membership.layer.pipe(
  Layer.provide(MembershipLedger.layer),
  Layer.provide(ledger),
);

// A submit: Membership decides at revision r (the door), then the log appends with expectedRevision r. Inside the
// append's synchronous transaction, the admission checks the same change again on the stream's head (the ledger).
yield * (yield * Membership).submit(joined); // 8, kept as entry "joined:a7" on stream "identity/membership"
```

Kept on the stream, one entry per change, its revision the change's revision:

```text
stream  identity/membership
id      joined:a7                       // child("joined", agent.id)
type    joined                          // the change's tag
body    {"signed":{"key":"ed25519:…","body":"{\"_tag\":\"joined\",…}\n","signature":"…"},"keptAt":1764500000000}
        // the Kept: the signed change, keptAt, and sentBy when a gateway stamped one. Never in metadata.
```

## Look first: what I read

- Ticket 2118 and its one comment; 1766's body and every comment (the protocol, the `/ledger` row "MembershipLog on one
  ledger stream, the stamp, the admission", and "signatures are checked inside the synchronous transaction, so the door,
  the ledger's admission and the state page run one rule"); 1864 and its answer (entry ids, the three sources, `child`);
  2119 (the stamp), 2120 (the sender admission), 2132 (subagents); 2812 (slow identity test files).
- The "Done" comment on 2111 to 2117, and the 2118 findings in every identity plan:
  `.kalfa/quests/kalfa-identity-{keys,membership,sign-in,invite,recovery,rotate,agents,accounts}-PLAN.md`.
- Decisions 0011 (a step is a plain function), 0069 (a subagent's join is stamped), 0075 (a direct entry's sender),
  0076, 0078 (admissions), 0081, 0090 (read, decide, append once), 0091 (the core takes only the three failure
  classes), 0105 (Secrets' core). `rg -il "entry id|EntryId|idempoten"`, `rg -il transaction` and
  `rg -il "admission"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and both
  glossaries; every hit read.
- `kalfa/ledger` on main: `src/Ledger.ts` (`RemoteLedger`, `Ledger`, `Transaction`, `Step`), `Entry.ts`, `EntryId.ts`
  (`child`), `Errors.ts` (five refusals, three failures), `LedgerAdmission.ts`, `LedgerMiddleware.ts`,
  `internal/admissions.ts` (step 11), `MemoryLedger.ts`, and the README whole: "One append, step by step" puts the id
  check (step 9) before the revision check (step 10) and both before the admissions (step 11). Only public exports are
  used here.
- `kalfa/secrets/src/LedgerSlots.ts`, the one `/ledger` entry point on main: entry type is the fact's tag, body the
  fact's own encoding, ids built with `child`, a bad entry and a moved head die.
- `kalfa/identity` on main: `Membership.ts`, `MembershipLog.ts`, `MemoryLog.ts`, `Kept.ts`, `Errors.ts`, `Ids.ts`,
  `Change.ts`, `internal/held.ts`, `MembershipTest.ts` (G1 to G5, M1 to M9), `History.test-support.ts`,
  `Log.test-support.ts`, `MembershipTiming.test.ts` (T3), `Package.test.ts` (P1, L1, L3), the README and the glossary.
  `boundary-rules.json`, `layer-rules.json` (Identity already imports `kalfa-ledger`) and `kalfa/AGENTS.md`.
- Effect is 4.1.3 in `pnpm-workspace.yaml`'s catalog and in `kalfa/identity/node_modules/effect`; `Schema.toCodecJson`
  exists there and Secrets uses it for ledger bodies.

## How others do it

- **EventStoreDB** (recalled, not looked up this session): an append names an expected revision, and each event carries
  a writer-made id so a retried append is idempotent. Decision 0090 already follows it, and `Membership` already
  reads, decides and appends once. This pull request adds nothing to that loop.
- **Datomic's transaction functions** (recalled): a pure function of the database value runs inside the transactor and
  may abort the transaction, so a rule holds for every writer, not only well-behaved ones. Identity's admission is that
  shape on our Ledger: `admit(entry, tx)` is synchronous, sees the log as it is without the entry, and refusing undoes
  the append. A SQL `CHECK` constraint or a `BEFORE INSERT` trigger is the same idea in a database.
- **A projection with a checkpoint** (EventStoreDB's projections, recalled): a reader keeps its state and the position
  it got to, and reads only what is new. The admission keeps the project and the entry at its revision, and rebuilds
  only when the stream no longer holds that entry there.
- **Erlang/OTP**: one process owns a state and serializes its callers. `Membership`'s one permit is that; the Ledger runs
  one append or transaction at a time, so the admission's cache needs no lock of its own.
- **Deterministic ids**: ids built from the fact itself (UUIDv5, Kafka's idempotent producer keys) make a resend the
  same id. 1864 names the three sources; `child` is the repo's own tool, so no helper is written.

## The shape

### The entry point (`src/MembershipLedger.ts`, exported as `@kalfa/identity/ledger`), a sketch

```ts
import { child, EntryName, type EntryId, LedgerAdmission, RemoteLedger, Revision as LedgerRevision } from "@kalfa/ledger";

/** The one Ledger stream a project's membership log is kept on. Never changed: a new name starts an empty project. */
export const STREAM = "identity/membership";

/** The entry id of a signed change: child(<its tag>, <the parent its kind takes>). Pure; a body that is no change is a defect. */
export const entryId: (signed: Signed) => EntryId;

/** The membership log on STREAM, over the RemoteLedger, so it runs in the app, in a command and in an object alike. */
export const layer: Layer.Layer<MembershipLog, never, RemoteLedger>;

/** Identity's admission: one entry in the app's list (decision 0078). 2120 adds its sender rule to this same tag. */
export class Admission extends Context.Service<Admission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/identity/MembershipLedger.Admission",
) {}

/** Its layer: one cache per build. */
export const admission: Layer.Layer<Admission>;
```

- **Is the stream name a setting?** No. It must never change once a project is kept (a new name reads an empty
  project), and no app has a reason to pick another. One project per ledger is what every app needs today (one project
  per fabrikalfa). A second project per ledger is later, and then the name gains the project's id.
- `/ledger` imports `@kalfa/ledger`'s root, `effect` and Identity's core files (`internal/held.ts` included), nothing
  else (law L1, changed). The core still never builds an entry id (0091).

### Entry ids, per change kind

Every id is `child(EntryName.make(<tag>), <parent>)`. `child` gives `<tag>:<parent>`, or `<tag>.h:<SHA-256 of the
parent>` past 255 characters, and never fails for a name and a parent of their types.

| Change     | Parent                                     | Source (1864's three)               | Why no two kept changes share it                                  |
| ---------- | ------------------------------------------ | ----------------------------------- | ----------------------------------------------------------------- |
| `created`  | `project`                                  | built from the change               | a project has one `created` (`AlreadyCreated`)                    |
| `granted`  | `key` (every kind, with or without invite) | built from the change               | a key comes in once, ever (`KeyKnown`)                            |
| `revoked`  | `key`                                      | built from the change               | a key goes out once and never comes back (`NotIn`)                |
| `invited`  | `invite`                                   | handed in: the key the inviter drew | one public key has one use                                        |
| `accepted` | `invite`                                   | built from the change               | an invite takes one accept (`InviteTaken`)                        |
| `added`    | `sheet` (recovery and new sheet)           | built from the change               | the new sheet's key is used once                                  |
| `rotated`  | `next`                                     | built from the change               | the new key is used once (the rotate plan's pick)                 |
| `joined`   | `agent.id`                                 | handed in: the summoner made it     | an agent id is never used again (`AgentKnown`)                    |
| `left`     | `agent`                                    | built from the change               | an agent leaves once (`AgentLeft`)                                |
| `linked`   | `` `${signed.key}:${site}:${id}` ``        | built from the change and signer    | a key links one account once; a relink by another key is a new id |

- The id is a function of the signed change alone, never of `keptAt` or `sentBy`, so a resend is the same id.
- No random source is used: every kind has a one-use part.
- Ids of two kinds never meet, whatever text a caller's id holds (the doubt at the top).

### The entry

```ts
const Body = Schema.toCodecJson(Kept); // the same fields Kept.Json writes, as a JSON value
{ type: change._tag, body: encode(kept) } // no metadata from Identity: the stamps (2119) fill their own slots
```

- `keptAt` and `sentBy` live in the body (2113's and 2115's findings). Not in metadata: a slot belongs to its stamp,
  which replaces what a writer sent there, and 2119's Identity slot holds a `direct` case whose sender is the command's
  claim. So nothing here reads a sender from metadata, and a direct entry's claim never becomes `sentBy` (law LG11).
- The body is compared as parsed JSON by the Ledger's resend rule, so key order is no issue.

### The log over the `RemoteLedger`

```ts
read:   (after) => remote.read(STREAM, after) collected, each body decoded with Body
        // a body that is no Kept: IdentityUnavailable.badRow (no second error for a broken row)
append: (kept, expected) => remote.append(STREAM, entryId(kept.signed), entry(kept), { expectedRevision: expected })
wait:   (after) => remote.wait(STREAM, after)
```

What each Ledger answer becomes:

| Ledger answer                               | Identity's answer                                                                                                                        | Why                                                                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Placed` at `expected + 1`                  | that revision                                                                                                                            | the change is kept                                                                                                                                                                          |
| `RevisionConflict`                          | Identity's `RevisionConflict`, same fields                                                                                               | `Membership` reads again (0090)                                                                                                                                                             |
| `IdReused`, or `Placed` at another revision | read after `expected`: entries there, `RevisionConflict { expected, actual: the head }`; none, a defect naming the id and both revisions | the id is the Ledger's step 9, before step 10: two services keeping one change with two times meet here. If the head did not move, two changes the project took share an id: Identity's bug |
| `AdmissionRefused`                          | `ChangeRefused { reason: "NotAdmitted" }`                                                                                                | an admission in the app's list said no. 0091 keeps the Ledger's refusal classes out of the core, so the admission's key and text stay on the Ledger's own `ledger.append` span              |
| `TooBig`                                    | a defect naming the bytes and the limit                                                                                                  | a change the project takes is well under 2 KB; a limit below that is the app's wrong setting, and a retry never helps                                                                       |
| `BadEntry`                                  | a defect naming the part                                                                                                                 | Identity built the entry: its own bug (Secrets does the same)                                                                                                                               |
| `Unreachable`, `StorageFailed`, `BadRow`    | `IdentityUnavailable { reason: <that very failure> }`, whose `cause` is the reason (already in `Errors.ts`)                              | the ticket's criterion                                                                                                                                                                      |
| `EmptyTypes` on read                        | a defect                                                                                                                                 | the log never passes `types`                                                                                                                                                                |

### What changes in the core

- **`MembershipLog.append` may also fail `ChangeRefused`.** A log on the Ledger can be refused by an admission. The
  port's doc changes from "checks nothing but the revision" to "checks the revision, and a log with admissions may
  refuse a change with `NotAdmitted`". The memory log never does.
- **`Membership.submit` answers that refusal as refused**: annotates `kalfa.identity.answer` `refused` and
  `kalfa.identity.reason` `NotAdmitted`, keeps the held project, publishes nothing. No retry: it is final for this try.
- **`Errors.ts`: `Reason` gains `NotAdmitted`**, the thirty-sixth reason.
- **`Ids.ts`: `AgentId`'s doc** says the entry that joined an agent is named from its id (`joined:<id>`), not that it is
  its id. The schema does not change.
- `Kept`, `Held`, `Project` and `apply` do not change.

### The admission

```ts
// a sketch: inside the layer's Effect, one cache per build
let memo: { held: Held; last: Option<{ id: EntryId; text: string }> } = {
  held: Held.empty,
  last: none,
};

const admit: LedgerAdmission.Admit = (entry, tx) => {
  if (entry.stream !== STREAM) return Result.void; // 2120 adds the sender rule for other streams
  const base = trusted(memo, tx) ? memo : fresh; // the stream still holds memo.last at memo.held.revision
  const caught = catchUp(base, tx.read(STREAM, from(base))); // each kept entry through Held.take, oldest first
  if (failure) return Result.fail("StreamBroken"); // a kept row that is no Kept, or that the project refuses
  const kept = decode(entry.body); // else "NotKept"
  const next = caught.held.take(kept); // the signature is checked here, inside the append
  if (refused) return Result.fail(next.failure.reason); // the project's own word: "BadSignature", "KeyOut", ...
  if (entry.type !== tag) return Result.fail("WrongType");
  if (entry.id !== entryId(kept.signed)) return Result.fail("WrongId");
  memo = { held: next, last: some({ id: entry.id, text: textOf(kept) }) };
  return Result.void;
};
```

- **Trusted cache.** The Ledger runs one append at a time and runs every admission on every entry, plain or inside a
  step. But an entry the admission let in can still be undone: a later admission refuses it, or a step throws. So the
  cache is trusted only while the stream's head is at or past its revision and the entry at that revision has its id
  and the same body text; otherwise it starts again from nothing. A warm admit reads one entry and checks one
  signature.
- **Reasons** are short words a person reads: the project's own `Reason`, or `NotKept`, `WrongType`, `WrongId`,
  `StreamBroken`. A `Schema.Literals` in this file names them.
- It reads `keptAt` and `sentBy` from the body, as the catch-up does, never a clock and never a metadata slot.
- It makes no span (the Ledger's rule for admissions) and throws nothing; a refusal is its answer.
- With no `Admission` in the app's list, the log still works, and a raw writer can put a row the project refuses on the
  stream; `Membership` then fails `BadRow`. Decision 0078 makes each app keep a law that its list holds Identity's
  admission.

### Spans

No new span. `identity.submit`, `identity.view` and `identity.changes` keep their attributes; `kalfa.identity.reason`
may now be `NotAdmitted`. The Ledger's own `ledger.read`, `ledger.append` and `ledger.wait` become their children, and a
refused append's `ledger.append` carries `kalfa.ledger.admission`. A change `apply` refuses makes no `ledger.append` span.
No body, signature or reason text goes in any span.

### The laws in `/test` on the Ledger (`MembershipTest.ts`, changed inputs only)

G1 to G5 append values through the port with no `Membership`. Today they append every value of a history, refused ones
too, and G3 appends the history's `created` a second time at the head. The port says what is in a log was accepted, and
on the Ledger a refused grant of a key already in shares that grant's entry id, so the Ledger answers `IdReused`. So G1
to G5 draw only the values the model keeps (`bookStep` says `kept`), with valid grants after them when a history keeps
only its `created`, so each run keeps at least three. G3 holds back the last kept value for the append it waits on.
Each plant still turns its law red, and every M law is unchanged. The memory log runs fewer appends per run, so
`MemoryLog.test.ts` gets faster, not slower. `MemoryLog.test.ts` and `Project.test.ts` themselves do not change.

## One value traced

h1's device key D (kind `human`) summons agent `left:a7` (a caller's id that holds `:`), then a7 is summoned and later
leaves. The stream holds 7 entries.

1. `membership.submit(joinedSigned)` takes the permit and catches up: `log.read(7)` asks `remote.read("identity/membership",
   7)`, which gives nothing new.
2. `held.find` finds no resend. `Clock` reads `keptAt = 1764500000000`. `held.take(kept)` runs `apply`: D is in and of kind
   `human`, the id is new, the name free. The door says yes.
3. `log.append(kept, 7)`: `entryId` reads the body as `joined` and gives `child("joined", "left:a7")` = `joined:left:a7`.
   The entry is `{ type: "joined", body: <Kept> }`, appended with `expectedRevision: 7`.
4. The Ledger checks steps 1 to 8, finds no entry `joined:left:a7` (step 9), sees the head at 7 (step 10), then runs the
   admissions (step 11). Identity's admission: the head is 7 and the entry at 7 is its `memo.last`, so it trusts its
   project; it decodes the Kept, `take` checks D's signature and the rules again, the type is `joined`, the id is
   `joined:left:a7`. `Result.void`.
5. The Ledger keeps the entry at revision 8 and answers `Placed { revision: 8 }`. The log answers 8; `Membership` sets its
   held project and publishes it; the span says `kept`, revision 8.
6. Later D signs `left` for agent `a7`: its id is `child("left", "a7")` = `left:a7`. It is not `joined:left:a7`, so the
   Ledger finds no entry under it and the leave lands at 9. Under the old rule the joined entry would have been
   `left:a7` itself, and this leave would be `IdReused` for good.
7. A restart: a new `Membership` over a new log on the same ledger reads 9 entries, decodes each Kept with its `keptAt`
   and any `sentBy`, applies them, and holds the same project at revision 9.

## Generators

Each id is used in some law's plant.

- **(k1) to (k10)**, one valid change of each kind: `created`; `granted` of each kind, with and without an invite;
  `revoked`; `invited`; `accepted`; `added` (a recovery and a new sheet); `rotated` (with its gateway stamp); `joined`;
  `left`; `linked`. Drawn from the walkers already in the package: `submittedFor` (History), `inviteHistoryFor`,
  `recoveryHistoryFor`, `rotateHistoryFor`, the agents `walkFor` and the links `walkFor`.
- **(c)** a caller's agent id equal to a bare built id: `left:<another agent's id>`, `linked:<key>:<site>:<n>`,
  `granted:<a key>`.
- **(l)** an agent id of 250 to 255 characters, so `child` takes its hashed form.
- **(r)** a relink: an account linked by key K, K revoked, the same account linked by another key of that human.
- **(s)** a resend: the same signed change with another `keptAt` and another or no `sentBy`.
- **(f)** a failing Ledger: each of `Unreachable`, `StorageFailed` and `BadRow`, on `read`, `append` and `wait`.
- **(x)** a raw append to the stream through `RemoteLedger.append`, past `Membership`: a body that is no Kept; a valid
  Kept under another type; under another id; a forged signature; a change the project refuses; a `rotated` with no body
  `sentBy` and a metadata slot `identity` that claims the right sender (the direct case); and a valid one.
- **(b)** a broken stream, written on a ledger with no admission: a row that is no Kept, and a Kept the project refuses.
- **(u1)** an undone admit: a later test admission in the list refuses chosen membership appends after Identity's
  admitted them.
- **(u2)** a step that appends one or two membership entries through its handle, then throws.
- **(u3)** an undone entry X at revision r, then a different entry Y kept at r, then a change Z whose answer differs on
  a project holding X and one holding Y (X grants K1, Y grants K2, Z revokes K2).
- **(race)** two services, one change: at the same millisecond (the Ledger's resend, a `Placed` at another revision) and
  at two (`IdReused`). M3's existing c1 race reaches both on the Ledger subject.
- **(o)** an entry on another stream, with any body.
- **(big)** a ledger whose size limit is 200 bytes.
- **(stub)** a `RemoteLedger` stub that answers `BadEntry`, or `IdReused` while the head has not moved.

## Laws

| Law                                                                                                                                                                                                                                                                                                                   | Kind | Inputs                                                                                                               | Plant (turns it red)                                                                                                                                                          | File                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| LG1 entry ids: each kind's id is `child(<tag>, <parent>)` as the table says; the ids of every kept change of a walk are pairwise distinct; the id is the same for any `keptAt` and `sentBy`                                                                                                                           | test | generated: (k1)-(k10), (c), (l), (r), (s)                                                                            | `joined` uses the bare `agent.id` (c); `linked` built from the account alone (r); ids joined by hand as `` `${tag}:${parent}` `` (l: no `EntryId`); the id takes `keptAt` (s) | `src/LedgerIds.test.ts`              |
| LG2 the suite: G1 to G5 and M1 to M9 pass on the log over the memory ledger with Identity's admission in its list, 30 runs                                                                                                                                                                                            | test | generated (the suite's own)                                                                                          | the body drops `sentBy` (G1); `keptAt` read from `arrivedAt` (G1); `expectedRevision` left out (G2); `IdReused` always dies (M3's c1 race)                                    | `src/LedgerLog.test.ts`              |
| LG3 restart: a new `Membership` over a new log on the same ledger holds the same project as the first: keys, humans, invites, agents, links and revision                                                                                                                                                              | test | generated: every walker, (k1)-(k10)                                                                                  | the log reads after `after + 1`; the log answers from a list of its own, not the Ledger; the body drops `sentBy` (a `rotated` replays as `BadRow`)                            | `src/LedgerRestart.test.ts`          |
| LG4 a failed Ledger: on each call, through the port and through `Membership`, the error is `IdentityUnavailable` whose `reason` is the very failure the Ledger gave and whose `cause` is that reason; a row that is no Kept, or that the project refuses, is `BadRow`                                                 | test | generated: (f), (b)                                                                                                  | every failure wrapped as `BadRow`; a new failure made in place of the Ledger's own; a broken row skipped                                                                      | `src/LedgerFailures.test.ts`         |
| LG5 the Ledger's refusals: `AdmissionRefused` answers `ChangeRefused` `NotAdmitted`, keeps nothing, leaves `view` the very value and publishes nothing; `TooBig` and `BadEntry` die naming their part; `IdReused` with the head moved reads again and answers the model's revision; with it still, dies naming the id | test | generated: (u1), (big), (stub), (race)                                                                               | `AdmissionRefused` dies; `TooBig` answered as `IdentityUnavailable`; `IdReused` always `RevisionConflict` (the stub loops 8 times, not the defect)                            | `src/LedgerRefusals.test.ts`         |
| LG6 the door and the ledger agree: for each value of every walk, a raw append to the stream is kept exactly when `apply` takes it, and else fails `AdmissionRefused` with Identity's tag key and the project's reason, keeping nothing                                                                                | test | generated: (k1)-(k10) and each walker's refused values, (x)                                                          | the admission skips the signature check; reads `sentBy` from metadata; skips the id check (x: other id admitted); skips the type check                                        | `src/LedgerAdmission.test.ts`        |
| LG7 the admission's cache: after any mix of kept, undone and refused appends, each answer equals the answer of a cold project built from the entries the Ledger kept                                                                                                                                                  | test | generated: (u1), (u2), (u3), mixed with (k*)                                                                         | the cache moves on without the head check (u1, u2: a granted key undone, then granted again, is `KeyKnown`); the cache checks the head's revision only, not its entry (u3)    | `src/LedgerAdmission.test.ts`        |
| LG8 a broken stream: a new admission over a stream that holds a broken row refuses every new membership entry `StreamBroken`; `Membership` over it fails `BadRow`                                                                                                                                                     | test | generated: (b)                                                                                                       | the admission skips a broken row; it trusts an empty cache past the head                                                                                                      | `src/LedgerAdmission.test.ts`        |
| LG9 other streams: the admission lets every entry on another stream in and reads nothing of the membership stream for it                                                                                                                                                                                              | test | generated: (o)                                                                                                       | the admission decodes every entry as a Kept; it refuses an entry on a stream whose name starts with `identity/membership`                                                     | `src/LedgerAdmission.test.ts`        |
| LG10 spans: a kept submit's `identity.submit` is the parent of its `ledger.read` and `ledger.append`; a refused one has no `ledger.append`; a `NotAdmitted` one says `refused` and `NotAdmitted`; no span holds a body, a signature or a reason text                                                                  | test | generated: (k*), (u1), each walker's refused values                                                                  | append before `apply`; the reason text copied into Identity's span; the log runs its calls outside the caller's span                                                          | `src/LedgerSpans.test.ts`            |
| LG11 a direct sender is no stamp: a raw `rotated` whose metadata claims the right sender and whose body has no `sentBy` is refused `NoSender`; a read gives a Kept with no `sentBy`                                                                                                                                   | test | generated: (x, the direct case)                                                                                      | `sentBy` read from the `identity` slot of metadata, by the log or by the admission                                                                                            | `src/LedgerAdmission.test.ts`        |
| LG12 `Membership` on a log that refuses: answers `ChangeRefused`, keeps nothing, `view` the very value, no project published, no retry                                                                                                                                                                                | test | generated: History values on a memory log wrapped to refuse chosen appends                                           | set the held project before the append answers; retry a refusal                                                                                                               | `src/MembershipRefused.test.ts`      |
| LG13 types: `layer` needs exactly `RemoteLedger`; `admission` needs nothing; `Admission`'s service is a `LedgerAdmission` whose `admit` answers a `Result`                                                                                                                                                            | type | scenario: the types                                                                                                  | `layer` asks for `Ledger` (no stub could give it); `admit` answers an `Effect`                                                                                                | `src/MembershipLedger.types.test.ts` |
| P1 (changed) the manifest exports `./ledger` to `./src/MembershipLedger.ts`, a file that exists; the dependencies stay exactly as they are                                                                                                                                                                            | test | scenario: the manifest at head                                                                                       | drop `./ledger`; point it at another file                                                                                                                                     | `src/Package.test.ts`                |
| L1 (changed) product files import no package of this repository but the Ledger's root: in `Errors.ts` only the three failure classes, and in `MembershipLedger.ts` the root by name; `MembershipLedger.ts` imports no `/memory`, `/test`, test support, other Ledger entry point or Node module                       | test | scenario: each file's imports, read by `oxc-parser`                                                                  | import `Ledger` in `Membership.ts`; import `@kalfa/ledger/memory` or `MemoryLog.ts` in `MembershipLedger.ts`                                                                  | `src/Package.test.ts`                |
| R1 (changed) `Reason` holds thirty-six words, `NotAdmitted` among them                                                                                                                                                                                                                                                | test | scenario                                                                                                             | drop `NotAdmitted`                                                                                                                                                            | `src/Errors.test.ts`                 |
| T4 the time: over a memory ledger holding 100 kept changes, (a) a cold `view` and (b) a new admission's first admit, inside `ledger.transaction`, each under 1,000 ms, both recorded with `annotate`                                                                                                                  | test | scenario: one fixed history, keys from Node's crypto as T3 does, alone in its file so noble's setup is in the number | rebuild from 0 on every admit, with the line lowered to five times the measured number                                                                                        | `src/LedgerTiming.test.ts`           |

Notes on the table:

- Every law is a test because each is behavior over data; LG13 is a type test; L1 stays a test because the package's
  import rules already live in `Package.test.ts` and oxlint's `no-restricted-imports` cannot say "these three names
  only, in this file only".
- LG2 runs 30, not the memory log's 100: the adapter is thin and the suite reaches every class each run, so more runs
  add only more history shapes, which the memory run already covers. LG1, LG3 to LG12: 50 runs each. The brief keeps
  new laws in new files; none of them touches `Project.test.ts` or `MemoryLog.test.ts`.
- LG7 passes the admission's cache test by building the cold answer with `Held.take` over `ledger.read`, not with
  the model, so it tests the cache and not the rules again.
- T4 (b) calls the admission's `admit` itself inside `ledger.transaction`, with a second build of `admission`, since
  a memory ledger cannot be reopened with a cold admission. That is the one cold case the ledger meets in an app: the
  first append after the process starts.

## Files

| File                                                                                                                                                                                                                                                                              | What                                                                                                                                                             | Product lines expected     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `kalfa/identity/src/MembershipLedger.ts`                                                                                                                                                                                                                                          | new: `STREAM`, `entryId`, the log `layer`, `Admission`, `admission`                                                                                              | 230                        |
| `kalfa/identity/src/MembershipLog.ts`                                                                                                                                                                                                                                             | `append` may fail `ChangeRefused`; the doc                                                                                                                       | 6                          |
| `kalfa/identity/src/Membership.ts`                                                                                                                                                                                                                                                | a refused append answers refused                                                                                                                                 | 12                         |
| `kalfa/identity/src/Errors.ts`                                                                                                                                                                                                                                                    | `NotAdmitted`; "thirty-six"                                                                                                                                      | 3                          |
| `kalfa/identity/src/Ids.ts`                                                                                                                                                                                                                                                       | `AgentId`'s doc only                                                                                                                                             | 2                          |
| `kalfa/identity/package.json`                                                                                                                                                                                                                                                     | `"./ledger": "./src/MembershipLedger.ts"`                                                                                                                        | 1                          |
| `kalfa/identity/README.md`                                                                                                                                                                                                                                                        | a "On the Ledger" section: the stream, the entry, the id table, the answers table, the admission, how an app puts it together, T4's numbers beside T1's and T3's | 0 (docs, about 70)         |
| `kalfa/identity/GLOSSARY.md`                                                                                                                                                                                                                                                      | the agent line reworded; **Membership stream**; **NotAdmitted** is a reason, no entry                                                                            | 0 (docs, about 6)          |
| `kalfa/AGENTS.md`                                                                                                                                                                                                                                                                 | Identity's line: its `/ledger` entry point imports the Ledger's root and ranks above it                                                                          | 0 (docs, 1)                |
| `kalfa/identity/src/MembershipTest.ts`                                                                                                                                                                                                                                            | G1 to G5 draw kept values only; G3 holds back the last                                                                                                           | test, about 25 changed     |
| `kalfa/identity/src/Ledger.test-support.ts`                                                                                                                                                                                                                                       | new: a ledger subject with the admission, a failing `RemoteLedger`, the stubs, the refusing test admission, a raw append                                         | test, about 200            |
| `kalfa/identity/src/LedgerIds.test.ts`, `LedgerLog.test.ts`, `LedgerRestart.test.ts`, `LedgerFailures.test.ts`, `LedgerRefusals.test.ts`, `LedgerAdmission.test.ts`, `LedgerSpans.test.ts`, `LedgerTiming.test.ts`, `MembershipRefused.test.ts`, `MembershipLedger.types.test.ts` | new: the laws above                                                                                                                                              | test, about 1,100 together |
| `kalfa/identity/src/Package.test.ts`, `Errors.test.ts`                                                                                                                                                                                                                            | P1, L1, R1 changed                                                                                                                                               | test, about 30             |

No change to `boundary-rules.json` or `layer-rules.json`: `kalfa-identity` already imports `kalfa-ledger`. No new outside
package and no lockfile change.

## Size

About 260 product lines, 1,350 test lines, 6 to 8 agent hours. The slices, each landing whole in this one pull request:

1. **The log.** `entryId`, the log `layer`, the port's `ChangeRefused` and `Membership`'s answer, `NotAdmitted`, the G
   input change, the export and the L1, P1, R1 changes. Laws LG1, LG2 (without the admission in the subject yet), LG3,
   LG4, LG5, LG12, LG13 (log half).
2. **The admission.** `Admission`, `admission`, its cache; LG2's subject gains it. Laws LG6 to LG9, LG11, LG13.
3. **Spans, time and words.** LG10, T4, the README, the glossary, `kalfa/AGENTS.md`.

## Glossary words

For `kalfa/identity/GLOSSARY.md`:

- **Membership stream**: the one Ledger stream, `identity/membership`, that a membership log on the Ledger keeps a
  project's changes on, one entry per change, its revision the change's. _Avoid_: identity stream, log stream, the log
  (the log is the port).
- **Agent** (reworded clause): "An agent's id names the entry that joined it and is never used again; its name can be."
- `NotAdmitted` is a refusal reason, like the other thirty-five, with no entry of its own. `STREAM`, `entryId`,
  `Admission`, `admission`, `layer`: code names, no entry.

## Calls, each with how sure I am

- The check inside the transaction is Identity's admission, built here, extended by 2120 (75%). See the doubt.
- Every id is `child(<tag>, <parent>)`, `joined` too (75%). See the doubt.
- `keptAt` and `sentBy` live in the body, never in metadata (90%). A stamp replaces its slot, and 0075's direct slot is
  a claim.
- `AdmissionRefused` becomes `ChangeRefused { reason: "NotAdmitted" }` (70%). Not a failure, since a retry does not
  help, and 0091 keeps the refusal classes out of the core. The cost: the admission's key and text are only on the
  Ledger's span.
- `TooBig` and `BadEntry` die (80%). Neither can happen for a change the project took under the default limit.
- `IdReused` and a `Placed` at another revision read once to tell a moved head from a clash (80%). A moved head is the
  0090 retry; a still head is Identity's own bug, and dying names it at once instead of after 8 tries.
- The stream name is fixed, `identity/membership` (75%). One project per ledger is today's need.
- The log uses the `RemoteLedger`, not the `Ledger` (90%): 0076 and 0090, so it runs on a stub.
- G1 to G5 draw only kept values (80%): the port's own precondition; on the Ledger refused values share ids.
- Entry type is the change's tag (85%), as Secrets types an entry by its fact's tag.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- How long a cold admission takes on a big stream. It applies the whole stream inside one synchronous transaction, so
  1,000 changes block the Ledger for about 1.4 s at 1.4 ms a check. T4 measures 100. A saved project and revision would
  cut it; no ticket plans one.
- How often an undone admit forces a full rebuild in an app. Only a later admission refusing a membership entry, or a
  step that throws after one, does it. Keeping the project from one append back would make one undo cheap; this plan
  does not, and LG7 would pin either.
- A transaction step's `tx.read` gives the whole rest of the stream as one array, so a cold admission holds the stream
  in memory once.
- Whether the SQLite and Cloudflare ledgers meet LG2 too. Only the memory ledger is in this pull request's laws, as the
  ticket asks.
- Whether an app ever wants two projects on one ledger.

## Open questions

For the lead:

1. 2120 extends this `Admission` tag rather than adding a second one? Lean yes (80%): one Identity admission, one name
   in `AdmissionRefused`, one cached project.
2. Change `MembershipTest.ts`'s G inputs here, beside 2812's lane? Lean yes (80%): no other way passes `/test` on the
   Ledger, and it makes `MemoryLog.test.ts` faster.

For the owner: none. Each call picks how the code does what 1766, 1864, 0078, 0090 and 0091 say; the two doubts are
at the top.

## Findings

1. **A raw entry's `keptAt` and `sentBy` are its writer's word.** The admission checks a raw append as `apply` does, but
   it cannot tie a body's `sentBy` to the gateway's stamp, and it cannot see the Ledger's time: an `Incoming` has no
   `arrivedAt` yet. A writer who can append to the membership stream can claim a stamp for a `rotated`, or a `keptAt` that
   keeps an invite in its day. 2120, with 2119's slot, should compare the body's `sentBy` with the stamped slot and
   refuse a `direct` one. Proof: `kalfa/ledger/src/LedgerAdmission.ts` (`Incoming` is the stream, id, type, body and
   metadata only), `kalfa/identity/src/Kept.ts`.
2. **The Ledger's README tells a package to wrap refusals as `<Package>Refused { reason: Refusal }`, and decision 0091
   forbids that to Identity's core.** So Identity loses the admission's key and text in `NotAdmitted`. If a caller ever
   needs which admission said no, 0091 needs a new decision, as 0105 gave Secrets. Proof: `kalfa/ledger/README.md`
   section "Errors", decision 0091 "The import is of the error classes only", `kalfa/secrets/src/Errors.ts`
   (`SecretsRefused`).
3. **2120's text says "the admission reads the project from the same stream as Membership".** After this pull request
   that reader exists inside `Admission`; 2120's plan should extend it, not build a second cache. Proof: 2120's
   criteria.
4. **Until 2119 lands, a membership entry carries no stamp slot,** so which connection sent a change other than a
   `rotated` is not kept. No app writes to the stream yet, so nothing is lost today. Proof: `Membership.submit` keeps
   `sentBy` only when handed one.
