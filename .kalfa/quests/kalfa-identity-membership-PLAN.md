# Plan: @kalfa/identity, Membership answers view, changes and submit, in memory (ticket 2111)

This is the kalfa packages (`kalfa/`), today's tooling. It is not the frozen `packages/` version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2111. Its one blocker, 2110, merged in
https://github.com/kamp-us/tea-fabrika/pull/2721, and its plan is `.kalfa/quests/kalfa-identity-keys-PLAN.md`. The
parent is the settled protocol, https://github.com/kamp-us/tea-fabrika/issues/1766, with the owner's answers
(https://github.com/kamp-us/tea-fabrika/issues/1766#issuecomment-7084425950) and the ruling on the error's name
(https://github.com/kamp-us/tea-fabrika/issues/1870). Decisions 0063, 0078, 0090, 0091 and 0098 apply. Words:
`kalfa/identity/GLOSSARY.md`. One pull request, `Closes #2111`.

```ts
// The whole idea, a sketch. Nothing was type-checked or run.
import { Membership, MembershipLog } from "@kalfa/identity";
import * as MemoryLog from "@kalfa/identity/memory";

const program = Effect.gen(function* () {
  const membership = yield* Membership;

  yield* membership.view; // Option.none(): the log is empty
  const one = yield* membership.submit(created); // Revision 1
  const again = yield* membership.submit(created); // Revision 1 again: a resend lands once
  yield* membership.submit(forged); // fails ChangeRefused { reason: "BadSignature" }, writes nothing
  const now = yield* membership.view; // Option.some(project), project.revision === 1
});

program.pipe(Effect.provide(Membership.layer), Effect.provide(MemoryLog.layer));
// membership.changes: Stream<Project, IdentityUnavailable>, the project now, then one per change that lands
```

## Doubts, at the top

Each is a call under 80% that this plan builds on. None blocks the build; each is one rule and one law to flip.

- **A submit that keeps losing the race dies after 8 tries (65%).** Decision 0090 says a caller bounds its retries. A
  lost race here means another change landed, so the loop always makes progress somewhere, but the ticket's three
  answers (`Revision`, `ChangeRefused`, `IdentityUnavailable`) have no slot for "I lost 8 times". A defect is honest:
  no Ledger failed, and no rule refused. The other way is to retry with no bound. Law U4.
- **A kept change the project refuses is `IdentityUnavailable` with reason `BadRow` (75%).** The Ledger's glossary
  says `BadRow` is a stored row that cannot be read back, and 2118 says Identity adds no second error for a broken
  row. A change in the log that `apply` refuses is such a row: a retry never helps. Law U3.
- **`changes` makes one `identity.changes` span per catch-up it runs, not one span for its whole life (70%).** A
  gateway holds `changes` open for days, and a span is written only when it ends, so one long span would be lost
  when the process dies. Law S5.

## How others do it

- **EventStoreDB and decision 0090** (0090 read whole; EventStoreDB from memory): read the stream, decide, append
  once with the revision you read; on a conflict read again and decide again. This is `submit`'s loop, and the port's
  `append(signed, expected)`.
- **Elm** (from memory): the model is a value, `update` is pure, and a subscription delivers each new model. Here
  `Project.apply` stays the pure update, the service only holds the newest project, and `changes` is the
  subscription.
- **Erlang/OTP `gen_server`** (from memory): one process owns the state and serves calls one at a time, so two calls
  never see half a change. Here one semaphore makes every catch-up and submit run one at a time.
- **Effect's `SubscriptionRef`**, read in the installed 4.1.3 (`src/SubscriptionRef.ts`): `make` builds an unbounded
  `PubSub` with `replay: 1` and publishes the first value; `changes` is `Stream.fromPubSub`, so a new subscriber gets
  the current value and then every later `set`, none skipped. That is the shape `changes` needs, if each applied
  change is its own `set`.
- **The Ledger's own shape on main** (`kalfa/ledger/src/Ledger.ts`, `MemoryLedger.ts`, `LedgerTest.ts`): `read` after
  a revision, oldest first; `append` with `expectedRevision`, a `RevisionConflict` with `expected` and `actual`;
  `wait` answers once the stream grows past a revision. Its memory ledger keeps JSON text, so a caller that changes
  what it sent changes nothing kept. Its `/test` exports suites that take a `Subject` (a layer per run) and
  `SuiteOptions` (`runs`, `timeout`). The port here takes those three verbs, and `/test` takes that suite shape.
- **Permissions on main** (`kalfa/permissions/src/Store.ts`, `MemoryStore.ts`, `Errors.ts`, `Package.test.ts`): a
  port (`RelationshipStore`) whose one call fails with the package's own `PermissionsUnavailable`; a wrapper whose
  `reason` is the Ledger's failure and `override readonly cause = this.reason`; a `/memory` entry point; an import law
  that lets the core take the Ledger's error classes by name and nothing else. It has no `/test`. This plan copies the
  port, the wrapper and the import law.

## Searched first

- Ticket 2111 (no comments), 2110 and its three comments (the timing note: a cold apply of 100 signed entries takes
  310 to 351 ms on a cloud box, about 1.4 ms per check), 2118, 2112, 2113 and 2114 (the tickets built on this one),
  1766 and all eleven of its comments, 1864 and its two comments (entry ids).
- Decisions 0063, 0069, 0078, 0081, 0090, 0091 and 0098, read whole. `rg -il` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and every `kalfa/*/GLOSSARY.md` for
  "membership|MembershipLog", "subscriptionref|changes stream|cache", "expected revision|expectedRevision|conflict"
  and "same change|resend|first answer|idempot". Every hit was read. None designs a membership service or a cache;
  `durable-objects-sleep.md`'s "membership" is next/'s watcher list, another thing.
- The code on main: all of `kalfa/identity/src`, `kalfa/permissions/src` (`Store.ts`, `MemoryStore.ts`, `Errors.ts`,
  `Permission.ts`, `Package.test.ts`, `Errors.test.ts`), `kalfa/ledger/src` (`Errors.ts`, `Ledger.ts`,
  `LedgerAdmission.ts`, the heads of `MemoryLedger.ts` and `LedgerTest.ts`, `MemoryLedger.test.ts`, `package.json`),
  `kalfa/diagnostics/src/Hidden.ts`, `boundary-rules.json`, `layer-rules.json`, `kalfa/AGENTS.md`.
- Versions in `pnpm-lock.yaml` and the catalog: `effect` 4.1.3 with the repo's patch, `@effect/vitest` 4.1.3. In the
  installed `effect` I read `node_modules/effect/AGENTS.md` (services as `Context.Service` with a `static layer`) and
  confirmed `SubscriptionRef.make`, `changes`, `get`, `modifyEffect`, `Semaphore.make`, `withPermit`,
  `Stream.merge`, `Stream.drain`, `Stream.filterMap`, `Stream.withSpan`, `Stream.unwrap` and `Effect.catchReason`.
- The other lane, https://github.com/kamp-us/tea-fabrika/pull/2740, touches only `kalfa/ledger`; this plan changes
  nothing there.

## The shape

### What changes in the core from 2110

```ts
// Ids.ts, a sketch: Identity's own revision. The Ledger's glossary word, with its meaning:
// a change's place in the membership log, counting up from 1 with no gaps. 0 is the empty log's head.
export const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("@kalfa/identity/Revision"),
);

// Project.ts: one new field. created gives 1; each accepted apply gives this.revision + 1.
class Project {
  readonly revision: Revision; // how many changes built it: the revision of its newest change
}

// Signed.ts: the one text a Signed is kept as, by the memory log and by the service's resend index.
export const Json = Schema.fromJsonString(Signed); // {"key":"ed25519:…","body":"…\n","signature":"<base64url>"}
```

Why the revision rides on `Project` (75%): `view` must say which revision the project is at, because 2114's `added`
carries "the revision of the membership stream the device read", and `view` answers the project. The log holds only
accepted changes, so the count of changes a project was built from is its log revision, and a project can never
disagree with itself. 2114 will also need to know when each key last changed, so this field is its first step. The
service checks the two agree (law U3, class (b2)).

### The error

```ts
// Errors.ts, a sketch. The one import from the Ledger: three classes, by name (decision 0091).
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";

export class IdentityUnavailable extends Schema.TaggedError<
  IdentityUnavailable,
  { readonly brand: unique symbol }
>()("IdentityUnavailable", { reason: Schema.Union([Unreachable, StorageFailed, BadRow]) }) {
  override readonly cause = this.reason;

  override get message(): string {
    return `identity could not be read: ${this.reason._tag}`;
  }
}
```

A caller tells a retry that can help from one that cannot with
`Effect.catchReason("IdentityUnavailable", "BadRow", ...)`, as Permissions does. The brief names the three classes, so
the core builds the union itself and does not import the Ledger's `Failure`.

### The port

```ts
// MembershipLog.ts, a sketch. The words are the Ledger's: read, append with an expected revision, wait.
export class RevisionConflict extends Schema.TaggedError<
  RevisionConflict,
  { readonly brand: unique symbol }
>()("RevisionConflict", { expected: Revision, actual: Revision }) {}

export class MembershipLog extends Context.Service<
  MembershipLog,
  {
    /** Every change kept after `after`, oldest first: the one at after + 1 first. Past the head: none. */
    readonly read: (after: Revision) => Effect.Effect<ReadonlyArray<Signed>, IdentityUnavailable>;
    /** Keeps `signed` at expected + 1 while the head is still `expected`, and answers that revision. Otherwise
     *  RevisionConflict with the head as `actual`, and nothing kept. It checks nothing else: the service does. */
    readonly append: (
      signed: Signed,
      expected: Revision,
    ) => Effect.Effect<Revision, RevisionConflict | IdentityUnavailable>;
    /** Answers a revision past `after` once the log has grown past it, at once if it already has. */
    readonly wait: (after: Revision) => Effect.Effect<Revision, IdentityUnavailable>;
  }
>()("@kalfa/identity/MembershipLog") {}
```

- The port fails with Identity's own `IdentityUnavailable`, as Permissions' `RelationshipStore` fails with
  `PermissionsUnavailable`. The memory log never fails; 2118's ledger log wraps the Ledger's failure.
- `RevisionConflict` is Identity's own class with the Ledger's name and fields, not an import: decision 0091 lets the
  core take only the failure classes. No caller of `Membership` ever meets it; only adapters make it.
- The port takes no entry id. The service finds a resend itself (below), and 2118 builds the ledger entry id inside
  its adapter, which is where 2118's ticket puts that choice.
- Why a plain log and not "append if `apply` says yes" (80%): the protocol's table gives `/ledger` three parts, the
  log, the stamp and the admission. The admission (decision 0078) is what checks a change inside the Ledger's
  synchronous transaction in 2118. So the log stays plain, and decision 0090's read, decide and append once is the
  service's loop, the same on every log.

### The service

```ts
// Membership.ts, a sketch
export class Membership extends Context.Service<
  Membership,
  {
    /** The project now, or none before a `created` lands. */
    readonly view: Effect.Effect<Option.Option<Project>, IdentityUnavailable>;
    /** The project now, if any, then the new project each time a change lands, none skipped. */
    readonly changes: Stream.Stream<Project, IdentityUnavailable>;
    /** Applies a signed change and keeps it: its revision, or why it is refused. */
    readonly submit: (
      signed: Signed,
    ) => Effect.Effect<Revision, ChangeRefused | IdentityUnavailable>;
  }
>()("@kalfa/identity/Membership") {
  static readonly make: Effect.Effect<Membership["Service"], never, MembershipLog>;
  static readonly layer: Layer.Layer<Membership, never, MembershipLog>; // Layer.effect(Membership, make)
}
```

`view` answers an `Option` (75%): before the first `created` there is no project, and an empty log is no failure.
The protocol's sketch, `Effect<Project, ...>`, was marked not type-checked and has no answer for that case. `make`
is exported so a test can build two services over one log.

What the service holds is one pure value, in `internal/held.ts`, so the rule stays out of the Effect code:

```ts
// internal/held.ts, a sketch
export class Held {
  static readonly empty: Held; // no project, revision 0, nothing kept
  readonly project: Option.Option<Project>;
  get revision(): Revision; // project's revision, or 0
  /** The revision a Signed, byte for byte, was kept at. */
  find(signed: Signed): Option.Option<Revision>;
  /** One more change: Project.created on an empty Held, project.apply otherwise. */
  take(signed: Signed): Result.Result<Held, ChangeRefused>;
}
```

`Held` keeps an index from each kept change's `Signed.Json` text to its revision. A resend is the same key, the same
body and the same signature bytes (80%). Ed25519 signing is deterministic (RFC 8032), so a client that lost its answer
and signs again sends the same bytes. A Signed with the same key and body but other signature bytes is not a resend:
it goes to `apply`, which refuses it (`BadSignature` if it does not check, `KeyKnown` or `NotIn` if it does). So no
unchecked signature ever gets a revision back.

The service's state: a `Semaphore` of one permit and a `SubscriptionRef<Held>`. Every call runs under the permit.

**Catch up** (the one step every call starts with): `log.read(held.revision)`; for each change read, `held.take` it
and `set` the new `Held`, one `set` per change, so `changes` sees every revision. A change `take` refuses is a broken
log: fail `IdentityUnavailable` with `new BadRow({ cause: Redacted.make(refusal) })`, keeping the good part before it.
Only changes past the held revision are read and checked, so a warm service checks one signature per new change,
never the whole log (the timing note on 2110).

**`submit(signed)`**, under the permit, at most 8 tries:

1. Catch up.
2. `held.find(signed)`: kept already, so answer that revision. Nothing is checked or written.
3. `held.take(signed)`: refused, so fail with that `ChangeRefused`. Nothing is written.
4. `log.append(signed, held.revision)`:
   - answers `r`: if `r` is not `next.revision`, the log broke its contract: die, naming both numbers. Else `set`
     the new `Held` and answer `r`.
   - `RevisionConflict`: another writer landed first. Go to 1.
   - `IdentityUnavailable`: fail with it.
5. After 8 conflicts in a row: die, saying the log moved 8 times (doubt 1).

**`view`**, under the permit: catch up, then answer `held.project`.

**`changes`**: `SubscriptionRef.changes(ref)`, filtered to the held projects, merged with a drained driver. The driver
loops: catch up under the permit, then `log.wait(held.revision)`. So a change written by another service on the same
log reaches this subscriber, and a failure fails the stream. Each subscriber runs its own driver; a catch-up that finds
nothing new costs one read.

### The memory log, `@kalfa/identity/memory`

```ts
// MemoryLog.ts, a sketch
export const make: Effect.Effect<MembershipLog["Service"]>;
export const layer: Layer.Layer<MembershipLog>; // a new, empty log per build
```

It keeps each change as its `Signed.Json` text in a `SubscriptionRef<ReadonlyArray<string>>`, and decodes on the way
out, as the memory ledger keeps JSON text. So a caller that changes a `Signed`'s signature bytes after `append`, or
the list `read` gave, changes nothing kept. `append` compares `expected` with the length and sets in one `modify`.
`wait` reads the ref's `changes` until the length passes `after`. Its calls never fail. It imports `effect` and
Identity's own files, and no kalfa package.

### The laws every log passes, `@kalfa/identity/test`

```ts
// MembershipTest.ts, a sketch, in the Ledger's /test shape
export interface Subject<E> {
  /** A new, empty membership log: one per run of each law. */
  readonly log: Layer.Layer<MembershipLog, E>;
}
export interface SuiteOptions { readonly runs: number; readonly timeout: number }

export const suite: <E>(name: string, subject: Subject<E>, options: SuiteOptions) => void; // G1 to G5, M1 to M5
```

`MemoryLog.test.ts` calls `MembershipTest.suite("memory", { log: MemoryLog.layer }, ...)`. 2118 calls it on the
ledger log, and 2113's laws ("invite, accept and grant through `Membership`") join this file. `/test` imports
`@effect/vitest`, `effect`, Identity's own files and `Keys.test-support.ts` and `History.test-support.ts`, which
import no kalfa package either (law L3). Like the Ledger, it lists `@effect/vitest` and `vitest` as optional peers.

### Spans

| Span               | Made by                                | Attributes                                                                                                                                                                                                                                              |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identity.submit`  | `Effect.fn` on `submit`                | `kalfa.identity.change` and `kalfa.identity.project` when the body reads as a change; `kalfa.identity.key`; `kalfa.identity.answer`: `kept`, `resent` or `refused`; `kalfa.identity.revision` when kept or resent; `kalfa.identity.reason` when refused |
| `identity.view`    | `Effect.withSpan` on `view`            | `kalfa.identity.project` and `kalfa.identity.revision` when a project is held                                                                                                                                                                           |
| `identity.changes` | each catch-up the stream's driver runs | `kalfa.identity.project` and `kalfa.identity.revision` after it                                                                                                                                                                                         |

The names follow `identity.sign`. A key id is public. No signature, no body and no private key goes in a span or an
error (law X2). `IdentityUnavailable`'s cause is the Ledger's failure, whose own cause is a hidden `Redacted`.

## One value traced: two services on one memory log

1. Services A and B are built over one memory log. `A.view` reads after 0, finds nothing: `Option.none()`.
2. `A.submit(created)`, signed by device D: catch up (nothing), not kept, `Project.created` takes it (revision 1),
   `append(created, 0)` answers 1. A sets its `Held`; a subscriber of A's `changes` gets the project at revision 1.
   The answer is `1`.
3. `A.submit(created)` again: catch up reads after 1, finds nothing; `find` gives 1. The answer is `1`, the log still
   holds one change, and the subscriber gets nothing new.
4. `B.submit(grant L by D)`: B catches up from 0 (one check, the created), applies the grant (revision 2),
   `append(grant, 1)` answers 2.
5. A's subscriber: its driver's `wait(1)` answers 2; it catches up, reads the grant, and the subscriber gets the
   project at revision 2. One `identity.changes` span.
6. At once, `A.submit(grant W by D)` and `B.submit(revoke D by L)`. Both hold revision 2. A's append at 2 lands at 3.
   B's append at 2 fails `RevisionConflict { expected: 2, actual: 3 }`; B catches up (the grant of W), applies the
   revoke on revision 3 (D and W go out), and its append at 3 lands at 4.
7. `A.submit(grant X by D)`: A catches up (the revoke, revision 4); `apply` refuses: D is out, `KeyOut`. The log stays
   at 4 and no subscriber gets anything.
8. A new service C over the same log: its first `view` reads and checks all four from 0, once. `C.submit` of step
   4's grant, the same bytes, gives `2`: C's index was rebuilt from the log.

## Generators

Every generator is an Effect `Arbitrary` in the package's test support. Histories come from 2110's
`History.test-support.ts` (`historyFor`, the model `judge`), so every law here is checked against the same model as
`Project`. New test support: `Log.test-support.ts` (stand-in logs for the core's own laws, which may import the
Ledger's error classes) and the failure classes below. Each law that names a class makes one value of that class in
every run. Each class aimed at a check passes every check before it.

- Histories: (h) a drawn history of a `created` and 1 to 40 moves, valid and refused, from `historyFor`.
- Resends: (r1) a kept change sent again at once; (r2) sent again after later changes; (r3) sent to a new service
  over the same log; (r4) the same key and body with one signature byte changed; (r5) the `created` sent again.
- Two services on one log: (c1) the same `Signed` sent through both at once; (c2) two valid changes, one through each,
  at once; (c3) two changes at once where the second to land is refused on the project the first made (D grants X
  while L revokes D).
- Subscribers: (s0) a subscriber started on an empty log; (sk) one started after k changes; (w) a change landed by
  another service; (w3) three changes landed by another service before the subscriber's driver wakes.
- Failures: (u) each of `Unreachable`, `StorageFailed` and `BadRow`, with a drawn cause text, on each of `read`,
  `append` and `wait`; (t) a log that fails 1 to 3 times with `Unreachable` or `StorageFailed`, then answers.
- Broken logs: (b1) a log that holds k good changes, then one `apply` refuses (a forged signature, a second
  `created`); (b2) a log whose `append` answers a revision other than expected + 1; (b8) a log whose `append` answers
  `RevisionConflict` every time.
- The port: (e) an `append` whose expected revision is the head, below it, or above it; (m) a `Signed` whose
  signature bytes are changed after `append`, and a list from `read` changed after it came back.
- Leaks: (l) submit flows: kept, resent, refused, and unavailable, each with spans recorded.

## Laws

Every law runs in memory on every pull request. None is host-only, and none is an `.integration.` test. Run counts are
fixed numbers in each law, as 2110's laws and Permissions do. The `/test` suite takes `runs` from its caller.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Kind                                                                  | Generator                                                                                          | Plant                                                                                                                                                                                                                                         | Where                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| G1, read: after any revision, `read` gives exactly what was kept after it, oldest first; past the head, none. 100 runs                                                                                                                                                                                                                                                                                                                                                 | test                                                                  | (h)                                                                                                | answer newest first: red; answer from `after` itself, not after it: red                                                                                                                                                                       | src/MembershipTest.ts        |
| G2, append: at the head, `append` keeps the change at head + 1 and answers it; below or above the head it fails `RevisionConflict { expected, actual: head }` and keeps nothing. 100 runs                                                                                                                                                                                                                                                                              | test                                                                  | (h), (e)                                                                                           | ignore `expected`: (e) red; check only `expected < head`: the above-head class red; report `actual` as `expected`: red                                                                                                                        | src/MembershipTest.ts        |
| G3, wait: answers a revision past `after` at once when the log is past it, else only once an append lands; it never answers while the log is still at `after`. 50 runs                                                                                                                                                                                                                                                                                                 | test                                                                  | (h)                                                                                                | answer at once always: red; answer `after` itself: red                                                                                                                                                                                        | src/MembershipTest.ts        |
| G4, what is kept stays: changing a `Signed`'s signature bytes after `append`, or the list `read` gave, changes nothing a later `read` gives. 100 runs                                                                                                                                                                                                                                                                                                                  | test                                                                  | (m)                                                                                                | keep the `Signed` object itself: red; give back the kept list itself: red                                                                                                                                                                     | src/MembershipTest.ts        |
| G5, a new build is an empty log: head 0, `read(0)` gives none                                                                                                                                                                                                                                                                                                                                                                                                          | test                                                                  | scenario: two builds of one subject; no drawn input says what a build starts with                  | keep the list in a module variable: red                                                                                                                                                                                                       | src/MembershipTest.ts        |
| M1, the model: through `Membership`, each step of a history answers what the model says: an accepted one the next revision, a refused one `ChangeRefused` with the model's reason; after it, `read(0)` holds exactly the accepted `Signed`s in order, and `view` is a project with the model's keys and `revision` equal to their count. 100 runs                                                                                                                      | test                                                                  | (h)                                                                                                | answer the revision before the append: red; append before `take`: a refused step lands, red                                                                                                                                                   | src/MembershipTest.ts        |
| M2, a refusal writes nothing: after each refused step, the head, `read(0)`, `view`'s project (the same value) and what a subscriber got are as they were. 100 runs                                                                                                                                                                                                                                                                                                     | test                                                                  | (h)                                                                                                | append, then roll back the `Held` only: red                                                                                                                                                                                                   | src/MembershipTest.ts        |
| M3, a resend lands once: (r1), (r2), (r3) and (r5) answer the first revision and the log does not grow; (r4) is refused (`BadSignature`) and the log does not grow. 100 runs                                                                                                                                                                                                                                                                                           | test                                                                  | (h), (r1) to (r5)                                                                                  | drop the index: (r1) and (r5) answer `KeyKnown` or `AlreadyCreated`, red; look only at the newest kept change: (r2) red; build the index only from submits, not catch-ups: (r3) red; index by key and body only: (r4) answers a revision, red | src/MembershipTest.ts        |
| M4, two services on one log: for drawn pairs sent at once, each answer is what the model gives in the order the log kept them; (c1) lands once and both answer the same revision; (c2) both land; (c3)'s second is refused; at the end both `view`s are equal. 50 runs                                                                                                                                                                                                 | test                                                                  | (h), (c1), (c2), (c3)                                                                              | treat `RevisionConflict` as a failure: (c2) red; on a conflict, append again at the new head without `take`: (c3) lands, red; skip the resend check after a conflict: (c1) answers `KeyKnown`, red                                            | src/MembershipTest.ts        |
| M5, changes: a subscriber gets the project now, if any, then one project per landed change, revisions rising by exactly 1, none for a refusal, including changes another service landed. 50 runs                                                                                                                                                                                                                                                                       | test                                                                  | (h), (s0), (sk), (w), (w3)                                                                         | start after the current project: (sk) red; `set` once per catch-up, not per change: (w3) skips revisions, red; no driver `wait`: (w) never arrives, red                                                                                       | src/MembershipTest.ts        |
| M6, the memory log passes the suite: `MembershipTest.suite("memory", ...)`                                                                                                                                                                                                                                                                                                                                                                                             | test                                                                  | scenario: one call; the suite carries the generated laws                                           | make the memory `append` ignore `expected`: G2 and M4 red through this call                                                                                                                                                                   | src/MemoryLog.test.ts        |
| H1, `Held` is pure: `take` never changes the `Held` it is called on, `find` finds every change `take` accepted and no other, and `revision` is the count taken. 200 runs                                                                                                                                                                                                                                                                                               | test                                                                  | (h), (r4)                                                                                          | push into the index in place: red; key the index by body only: (r4) red                                                                                                                                                                       | src/Held.test.ts             |
| A7, a project's revision: `created` gives 1, each accepted `apply` one more, and the field is frozen. 200 runs                                                                                                                                                                                                                                                                                                                                                         | test                                                                  | (h)                                                                                                | start at 0: red; skip the count in the revoke path: red                                                                                                                                                                                       | src/Project.test.ts          |
| K1, only new changes are read: on a counting log over the memory log, after the first catch-up no call reads from 0 again, and every read's `after` is the revision the service held, across 30 drawn calls of `view` and `submit`. 50 runs                                                                                                                                                                                                                            | test                                                                  | (h)                                                                                                | catch up from 0 each call: red                                                                                                                                                                                                                | src/Membership.test.ts       |
| T3, the time: a cold `view` over 100 kept changes, then 100 submits, under 3,000 ms on the CI runner, and the two numbers written with `annotate`. Alone in its file                                                                                                                                                                                                                                                                                                   | test                                                                  | scenario: one history of 200 entries from fixed seeds; no drawn input says what a cold start costs | rebuild the project from 0 on each submit: about 20 s, red                                                                                                                                                                                    | src/MembershipTiming.test.ts |
| U1, unavailable: for each class of (u), `view`, `submit` and `changes` fail `IdentityUnavailable` whose `reason` and `cause` are that same value and whose message names its tag, and a failed `submit` keeps nothing. 30 runs                                                                                                                                                                                                                                         | test                                                                  | (u)                                                                                                | drop `cause = this.reason`: red; map `BadRow` to `StorageFailed`: red; die on `wait`'s failure: red                                                                                                                                           | src/Errors.test.ts           |
| U2, a caller can tell them apart: a caller that retries on `Unreachable` and `StorageFailed` and stops on `BadRow` (`Effect.catchReason`) lands (t) on a later try and never retries `BadRow`. 30 runs                                                                                                                                                                                                                                                                 | test                                                                  | (t), (u)                                                                                           | make the reason plain tag text: `BadRow` is retried, red                                                                                                                                                                                      | src/Errors.test.ts           |
| U3, a broken log: (b1) makes `view` and `submit` fail `IdentityUnavailable` with reason `BadRow`, again on every retry, and `changes` gives the k good projects before it fails; (b2) dies naming both revisions. 50 runs                                                                                                                                                                                                                                              | test                                                                  | (b1), (b2)                                                                                         | skip a change `take` refuses: (b1) red; trust `append`'s answer: (b2) red                                                                                                                                                                     | src/Membership.test.ts       |
| U4, the bound: (b8) makes `submit` die after 8 appends, keeping nothing, and a conflict that clears on the 8th try lands                                                                                                                                                                                                                                                                                                                                               | scenario: two stand-in logs; the count is the rule, not a drawn input | retry with no bound: the law times out, red; retry 7 times: the clears-on-8th line red             | src/Membership.test.ts                                                                                                                                                                                                                        |
| E1, the error on a wire: `IdentityUnavailable` encodes with its reason's tag and the hidden cause as `<redacted>`, and decodes back to the same tag. 50 runs                                                                                                                                                                                                                                                                                                           | test                                                                  | (u)                                                                                                | type the reason as `Schema.Unknown`: red                                                                                                                                                                                                      | src/Errors.test.ts           |
| Y3, the types: `submit` fails exactly `ChangeRefused \| IdentityUnavailable`; `view` answers `Option<Project>`; `changes` is `Stream<Project, IdentityUnavailable>`; `layer` needs exactly `MembershipLog`; `MemoryLog.layer` is `Layer<MembershipLog>`; `IdentityUnavailable["reason"]` is exactly the three classes; `catchReason("IdentityUnavailable", "BadRow", ...)` compiles and `"Nothing"` does not; `RevisionConflict` never appears in `Membership`'s types | type                                                                  | type: the compiler is the generator                                                                | let `RevisionConflict` out of `submit`: red; type `view` as `Project`: red; widen the reason to `unknown`: the `catchReason` line red                                                                                                         | src/Membership.types.test.ts |
| S5, the spans: `submit`, `view` and each driver catch-up of `changes` make one span each, `identity.submit`, `identity.view` and `identity.changes`, with the attributes in the table; a refused submit's span ends with the `ChangeRefused`. 50 runs                                                                                                                                                                                                                  | test                                                                  | (h), (r1)                                                                                          | name it `identity.apply`: red; leave out `kalfa.identity.answer`: red; one span for the whole stream: red                                                                                                                                     | src/Spans.test.ts            |
| X2, no leak: for every flow of (l), no span name, attribute, event or end, no `IdentityUnavailable` or `ChangeRefused` as `String`, `JSON.stringify`, `Cause.pretty` and inspect, holds the private key bytes, the signature or the body, as is, base64, base64url and hex. 100 runs                                                                                                                                                                                   | test                                                                  | (l)                                                                                                | annotate the span with the body: red; put the signature in the `BadRow`'s message: red                                                                                                                                                        | src/Leak.test.ts             |
| P1, the manifest (changed): dependencies are exactly `@noble/curves` 2.4.0 and `@kalfa/ledger` `workspace:*`; peers `effect`, and `@effect/vitest` and `vitest` marked optional; exports the root, `./memory` to `src/MemoryLog.ts`, `./test` to `src/MembershipTest.ts` and the manifest, each to a file that exists; no other package of this repository in any list but `@kalfa/quality` as a dev dependency                                                        | test                                                                  | scenario: the manifest at head                                                                     | add `@kalfa/diagnostics`: red; point `./test` at another file: red; make `vitest` a required peer: red                                                                                                                                        | src/Package.test.ts          |
| P2, the root (changed): exactly `Change`, `ChangeRefused`, `HumanId`, `IdentityUnavailable`, `KeyId`, `Kind`, `Membership`, `MembershipLog`, `Project`, `ProjectId`, `Revision`, `RevisionConflict` and `Signed`, each the very value its file makes, the types beside them, nothing from `internal/`                                                                                                                                                                  | test                                                                  | scenario: the root entry point                                                                     | export `internal/held.ts`'s `Held`: red                                                                                                                                                                                                       | src/Package.test.ts          |
| L1, the core's imports (changed): product files import no package of this repository but `@kalfa/ledger`'s root, only in `Errors.ts`, and from it only `Unreachable`, `StorageFailed` and `BadRow` by name; the rest of 2110's L1 stands                                                                                                                                                                                                                               | test                                                                  | scenario: each product file's imports, read by `oxc-parser`, as Permissions' L1                    | import `Failure` in `Errors.ts`: red; `import * as Ledger from "@kalfa/ledger"`: red; import `BadRow` in `Membership.ts`: red                                                                                                                 | src/Package.test.ts          |
| L3, `/memory` and `/test` stand alone: `MemoryLog.ts`, `MembershipTest.ts` and every test-support file they import, followed through local imports, import no package of this repository                                                                                                                                                                                                                                                                               | test                                                                  | scenario: as L1                                                                                    | import `BadRow` from `@kalfa/ledger` in `MembershipTest.ts`: red; import `Log.test-support.ts` from `MembershipTest.ts`: red                                                                                                                  | src/Package.test.ts          |

L1 and L3 are tests, not lint, for the reason 2110's plan gives (its `## Findings`, item 4): the repo has no lint home
for a package's import rule today. The plants are the laws-and-build step's, made in a scratch copy and undone, each
recorded as a `Plant:` line in the laws commit.

## Calls taken

- **The service keeps the project and checks only new changes (90%).** The timing note on 2110 asks for it, and the
  log is append-only, so the newest project plus its revision is all a catch-up needs. Cold start still checks every
  change once: about 1.4 ms each.
- **One semaphore serializes every call (85%).** OTP's one-process-owns-the-state. A submit that waits for a view is
  cheap; two half-applied changes are not.
- **A resend is the same bytes, found in the service, not the log (80%).** It survives a restart because a cold
  catch-up rebuilds the index from the log (class (r3)).
- **The revision rides on `Project` (75%).** See `### What changes in the core from 2110`.
- **`view` answers an `Option` (75%).** See `### The service`.
- **`changes` starts with the project now (80%).** `SubscriptionRef.changes` does, and a reader that starts with
  `view` then `changes` could miss a change landing between the two.
- **Ids and the ledger's entry id are 2118's (85%).** 2118's ticket says Identity makes each entry's id and its pull
  request lists the source per kind. Nothing here needs one.
- **`/test` reuses 2110's history support (80%).** One model for `Project` and for every log keeps the two from
  drifting. It means `History.test-support.ts` is now reached by a shipped entry point, so L3 holds it to no kalfa
  import.

## Is this a setting?

- The retry bound of 8: no. It guards against a broken loop, and no app has a reason to tune it.
- The span names and attributes: no (decision 0063).
- T3's 3,000 ms line: no, a test bound no product code reads.

## What fact is lost if it is not recorded now

- **Which key signed each change, and its exact signature.** The log keeps the whole `Signed`, never the parsed
  change, so a cold catch-up can check every signature again and rebuild `grantedBy`.
- Nothing else: a project, its revision and the resend index all rebuild from the log.

## Files

| File                                        | Product lines expected | What                                                                                                         |
| ------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| kalfa/identity/package.json                 | config                 | `@kalfa/ledger` `workspace:*`; optional peers `@effect/vitest` and `vitest`; `./memory` and `./test` exports |
| kalfa/identity/README.md                    | docs                   | the service, the port, resend, the cache and catch-up, the two entry points, the ledger import, T3's numbers |
| kalfa/identity/GLOSSARY.md                  | docs                   | Membership, Membership log, Revision, Resend                                                                 |
| kalfa/identity/src/index.ts                 | 25                     | the five new names                                                                                           |
| kalfa/identity/src/Ids.ts                   | 8                      | `Revision`                                                                                                   |
| kalfa/identity/src/Errors.ts                | 25                     | `IdentityUnavailable`, the one Ledger import                                                                 |
| kalfa/identity/src/Project.ts               | 10                     | `revision`, set in `created` and in both apply paths                                                         |
| kalfa/identity/src/Signed.ts                | 5                      | `Json`                                                                                                       |
| kalfa/identity/src/MembershipLog.ts         | 40                     | `MembershipLog`, `RevisionConflict`                                                                          |
| kalfa/identity/src/internal/held.ts         | 50                     | `Held`: `empty`, `project`, `revision`, `find`, `take`                                                       |
| kalfa/identity/src/Membership.ts            | 140                    | `Membership`, `make`, `layer`, catch-up, the submit loop, the driver, the spans                              |
| kalfa/identity/src/MemoryLog.ts             | 50                     | `make`, `layer`                                                                                              |
| kalfa/identity/src/MembershipTest.ts        | tests, shipped         | `Subject`, `SuiteOptions`, `suite`: G1 to G5, M1 to M5                                                       |
| kalfa/identity/src/Log.test-support.ts      | tests                  | failing, counting, broken and always-conflicting stand-in logs; classes (u), (t), (b1), (b2), (b8)           |
| kalfa/identity/src/History.test-support.ts  | tests                  | classes (r1) to (r5), (c1) to (c3), (w3), (m) beside `historyFor`                                            |
| kalfa/identity/src/MemoryLog.test.ts        | tests                  | M6                                                                                                           |
| kalfa/identity/src/Held.test.ts             | tests                  | H1                                                                                                           |
| kalfa/identity/src/Membership.test.ts       | tests                  | K1, U3, U4                                                                                                   |
| kalfa/identity/src/Membership.types.test.ts | tests                  | Y3                                                                                                           |
| kalfa/identity/src/MembershipTiming.test.ts | tests                  | T3, alone in its file                                                                                        |
| kalfa/identity/src/Errors.test.ts           | tests                  | U1, U2, E1                                                                                                   |
| kalfa/identity/src/Project.test.ts          | tests                  | A7 added                                                                                                     |
| kalfa/identity/src/Spans.test.ts            | tests                  | S5 added                                                                                                     |
| kalfa/identity/src/Leak.test.ts             | tests                  | X2 added                                                                                                     |
| kalfa/identity/src/Package.test.ts          | tests                  | P1, P2, L1 changed; L3 added                                                                                 |
| pnpm-lock.yaml                              | generated              | the importer gains `@kalfa/ledger` (`pnpm install --offline`; no new outside package)                        |

### Root files this needs, outside `kalfa/identity`

The brief says to stay inside `kalfa/identity`; each of these is one or two lines that the new import makes needed,
and PR 2721 edited the same files for this package. Lead question 1.

- `boundary-rules.json`: `"kalfa-identity": { "imports": ["kalfa-ledger"], ... }`. Without it `pnpm lint`'s
  `lint:boundaries` fails on the new import (85% sure).
- `layer-rules.json`: a `kalfa-identity` layer, `"layer": 2`, `"paths": ["kalfa/identity/src"]`,
  `"imports": ["kalfa-ledger"]`, beside `kalfa-permissions`, and `kalfa/identity/src` in `roots`. 2110's plan said
  2111 adds it.
- `kalfa/AGENTS.md`: Identity's rank line becomes Permissions' ("imports the Ledger's error classes and nothing else
  of it, so it ranks above the Ledger; its `/memory` and `/test` entry points import no kalfa package").

## Size

1. Membership over a log, in memory: about 350 product lines in 9 files, plus the `/test` suite (about 600 lines)
   and about 10 test files. It lands whole: the service, the port, the memory log and the laws every log passes are
   one contract, and no part has a user alone.

I am 70% sure of the line count; `Membership.ts` and `MembershipTest.ts` are the parts most likely to grow. Steps:
laws-and-build (about 4 agent hours, most of it the `/test` suite and its plants), review (about 1 hour), and one
likely fix round.

## Validation

- The laws-and-build step runs its test files by path, then
  `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/identity`, `pnpm format` and `pnpm lint`.
- It reads T3's two numbers from the test report's `annotate` lines for the pull request.
- At the end, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`, as `AGENTS.md` says.

## Records

- `kalfa/identity/GLOSSARY.md`: the four words below.
- `kalfa/identity/README.md`: its first line "imports no other package of this repository" becomes the Ledger
  exception; new sections for `Membership`, the port, resend, catch-up and the two entry points.
- No decision record: each call picks how the code does what 1766, 1870, 0090 and 0091 say.

## New names

- **Membership** (domain word): the one service an app reads a project from and submits signed changes to.
  _Avoid_: registry, directory, roster, members.
- **Membership log** (domain word): where a project's accepted changes are kept, in order, one per revision. It
  checks nothing itself: what is in it was accepted. _Avoid_: history, journal, event store, stream (the Ledger's).
- **Revision** (domain word, the Ledger's word with the Ledger's meaning): a change's place in the membership log,
  counting up from 1 with no gaps. A project's revision is its newest change's. _Avoid_: version, seq, count, height.
- **Resend** (domain word): the same signed change, byte for byte, sent again. It gets its first answer and is kept
  once. _Avoid_: retry, duplicate, replay.
- `IdentityUnavailable`: the protocol's, by 1870. `RevisionConflict`: the Ledger's word, Identity's own class.
- `Held`, `find`, `take`, `make`, `layer`, `suite`, `Subject`, `SuiteOptions`, `Json`: code names, no glossary
  entry.

## What this cannot tell us

- Nothing was built, type-checked or run for this plan.
- How long a cold start takes on a real log. At about 1.4 ms a change, 1,000 changes is about 1.4 s per process
  start. T3 measures 100; 2118 measures on the ledger. A saved project with its revision would cut it, and nothing
  plans one yet.
- Whether 8 retries is ever too few. In memory, with one service per log, there are none; two app processes on one
  ledger stream are 2118's.
- Whether `Stream.merge` of the ref's changes and the driver ends cleanly when the consumer stops. It should
  (interruption reaches both), but no law in the table times a stop.
- Whether a gateway wants one span per wake. S5 holds the shape; real use may want fewer.

## Open questions

For the lead (not the owner):

1. Root config: `boundary-rules.json`, `layer-rules.json` and `kalfa/AGENTS.md`, one or two lines each, in this PR?
   Lean: yes, as PR 2721 and Permissions' PRs did, or `pnpm lint` fails (85%).

For the owner: none. Each doubt at the top picks how the code does what a note already says, and is one rule and one
law to flip.

## Findings

1. **2118 has no answer for the Ledger's refusals.** The port's `append` fails only `RevisionConflict` or
   `IdentityUnavailable`. On a ledger, an append can also fail `TooBig`, `BadEntry`, `IdReused` or
   `AdmissionRefused` (`kalfa/ledger/src/Errors.ts`, `Refusal`). None is a `ChangeRefused` reason today and none is a
   failure, so 2118's plan must say where each goes (a defect, or a new reason such as a size limit on a change).
   Proof: `kalfa/ledger/src/Ledger.ts`, `RemoteLedger.append`'s error type `Refusal | Failure`.
2. **2118's entry id and this plan's resend must agree.** The service treats the same `Signed` bytes as a resend. If
   2118 builds the entry id from the body alone (`granted:<key>`), two different signers' grants of one key share an
   id, and the Ledger answers `IdReused`. That is reached only after `apply` accepted, which cannot happen for a key
   already known, but 2118's plan should say so, with a law.
3. **2114 builds on `project.revision`.** Its `added` carries the revision the device read; `apply` must then know
   the revision at which each human's keys last changed. The field added here is the project's newest revision only.
4. **The protocol's own sketch still says `IdentityUnreachable`.** 1766's first comment still shows the old name, and 1870
   renamed it. Anyone reading that comment alone gets the wrong name. Proof: 1766's first comment, `Membership`'s
   sketch, and the 1870 note on the same ticket.
