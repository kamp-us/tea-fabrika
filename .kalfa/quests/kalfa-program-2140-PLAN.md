Plancheck-Version: 3

# Plan: @kalfa/program, the journal on the ledger (ticket 2140)

This is the kalfa packages (`kalfa/`): `@kalfa/program` and `@kalfa/ledger`. It is not today's frozen version and not
`next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2140, with the lead's calls in
https://github.com/kamp-us/tea-fabrika/issues/2140#issuecomment-7418137838. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900. It builds on the merged 2129
(https://github.com/kamp-us/tea-fabrika/pull/3246, plan `.kalfa/quests/kalfa-program-2129-PLAN.md`): a process's
steps already go on tea's durable log, and `@kalfa/program/test` already ships `suite`. Base is origin/main, no stack.
It lands as one pull request.

```ts
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as JournalLedger from "@kalfa/program/ledger";

// The app swaps one line. The program does not change.
Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(JournalLedger.layer()), // was: Effect.provide(Journal.layerMemory)
  Effect.provide(MemoryLedger.layer()), // any layer that gives RemoteLedger
);
// The process "github" keeps its log on the Ledger stream `journal/github`. Rebuild the app's Layer on the same
// ledger, run `github` again, and it gets its states back and runs only the step that was cut off.
```

## Doubts, at the top

Each is a call the lead can overrule. The ones under 80% come first. None needs the owner: nothing here is seen by a
person, runs on the owner's Mac or costs money.

1. **`ProgramUnavailable` ends the stream as a defect, not as a typed error (70%).** The stream's error type today is
   the input's and the init's. A typed `ProgramUnavailable` there would need `Journal` to carry an error type in the
   core, and the core may not name the Ledger's classes (decision 0091 leaves Program out of its exception). So the
   process stops with `ProgramUnavailable` as its defect, which is what a supervisor (2135) restarts on, and what an
   exit reason names by class. The other way, a type parameter on `Journal`, is a change to the core's public type
   and every `Program.run` signature.
2. **`ProgramUnavailable`'s `reason` also holds `RevisionConflict`, for a save that ran out of tries (75%).** The
   ticket says a bounded run of conflicts "fails the save as `ProgramUnavailable`", and issue 1870 says a package adds
   no second error. So the reason is `Unreachable | StorageFailed | BadRow | RevisionConflict`, the last conflict
   when the bound is hit. The other way is a defect of its own for a lost race.
3. **`JournalLedger.layer` is a function, `layer(settings = defaults)` (75%),** as `MemoryLedger.layer(settings)` is,
   because the ticket puts the conflict bound on the layer. The swap is still one line:
   `Effect.provide(JournalLedger.layer())`.
4. **tea's checkpoint stream is never kept (75%).** tea's log store reads two streams, the log and a checkpoint, and
   writes the checkpoint only when someone calls `store.checkpoint()`, which nothing in the engine does (read in the
   installed `dist/`). The adapter answers the checkpoint read as empty without a Ledger call, and refuses a
   checkpoint write as a defect. So one process is one Ledger stream, as the ticket says, and a tea bump that starts
   checkpoints is loud at once.
5. **A step's save is several entries, each one conditional append (80%).** The ticket says "a step's save is one
   entry". On tea's log, as 2129 chose, one step is up to five writes: the message, its `applied`, the answer, the
   answer's `applied`, and the confirmation. Each write is one record, so each is one entry, appended once with the
   revision the journal just read. tea never writes two records in one batch (`decide` in the installed
   `dist/chunk-6FYKUEYW.js` gives at most one write per call), so no write needs a Ledger transaction.
6. **Entry ids are tea's own record key, written in base64url (80%).** See "Entry ids" below. The other way, joining
   tea's id parts with `:`, reads better but needs a second rule for a part with other characters.
7. **An entry's body is tea's frame as JSON, not as one text string (80%).** It is readable in the Ledger, and the
   Ledger compares a resent body as parsed JSON. tea parses the frame itself and only checks its `seq`, so text that
   is equal as JSON reads back the same.
8. **Calls, 85% or more:** the package retries a conflict and never a failure; a failure ends the life and the
   supervisor's restart is the retry (issue 1870: a caller that retries checks `BadRow` first, and here none is
   retried). `Journal.layerMemory` keeps its behavior: it takes the name and ignores it, and each open is a fresh
   place, since Program's tests run one program several times in one layer. The suite opens its places under names of
   its own.

## What changes, in one paragraph

`Journal.open` takes the process's name; until process names come (2136), `runProcess` passes the program's name. A
new entry point, `@kalfa/program/ledger`, gives `layer()`, which asks for `RemoteLedger` and opens the place of name
`n` on the Ledger stream `journal/n`. Underneath, a small adapter makes the Ledger stream into tea's text journal, in
tea's fenced form: a read is a Ledger read of the stream, and a write is one entry, appended with `expectedRevision`
set to the head the journal last read. A conflict makes the journal read the stream again and decide again, up to the
bound in the settings, and is never shown to the process's code. A Ledger failure, or the bound running out, ends the
life with `ProgramUnavailable`, which carries what happened as its `reason`. A second open of a name that is still open
in the same layer dies. The memory ledger runs every law.

## How others do it

- **EventStoreDB (decision 0090 cites it).** `AppendToStream(stream, expectedRevision, events)`: the write lands only if
  the stream's head is still at that revision, else `WrongExpectedVersion`, and the client reads again and retries. An
  event's id makes a resend idempotent. This plan is that, one event per write.
- **Erlang/OTP.** `disk_log` and Mnesia keep a process's data; a process whose storage fails crashes, and its
  supervisor restarts it (decision 0065). That is why a Ledger failure ends the life here and is not retried inside:
  the restart policy (2135) is the one place that decides how often to try again.
- **Akka Persistence (from memory, not re-read).** A journal plugin persists each event with a sequence number per
  persistence id, and a failed persist stops the actor; recovery replays from the journal. One persistence id per live
  actor is the user's job, and Akka Cluster Sharding is how they get it. Our open lock is the in-app half of that; the
  cross-app half is takeover, a later ticket.
- **Elm.** No persistence in the language; nothing to follow here.
- **tea (our base).** `eventSourcedStore(journal, { ...schemas, key, fenced: true })` from `@demlik/tea/persistence`
  over a `FencedJournal` (`dist/index-_evnHmXt.d.ts`): `appendFenced(stream, records, expected)` answers
  `appended`, a `journal_io` or `journal_corrupt` refusal, or `journal_conflict`. In `createLogStore`
  (`dist/persistence/index.js`), every write is `read`, `decide`, one `appendFenced` with the head it read; a refusal
  throws (`StoreConflictError` for a conflict) and marks the store to read again on its next call. tea does not retry.
  The engine's store session (`storeSession` in `dist/chunk-KTCPNQKB.js`) poisons itself on the first failed write, so
  a retry must happen inside one store call, before the engine sees a failure. The Effect run maps a store failure to
  `StoreFailed({ operation, cause })` (`exitOf` in `dist/chunk-7VSRZHJ5.js`, exported from `@demlik/tea/effect`).
- **In this repo.** `kalfa/secrets/src/LedgerSlots.ts` is the pattern for a `/ledger` entry beside a core: its own
  layer rule (`kalfa-secrets-ledger`, paths `kalfa/secrets/src/Ledger*.ts`), `@kalfa/ledger` as a dependency, tests on
  `@kalfa/ledger/memory`. `IdentityUnavailable` (`kalfa/identity/src/Errors.ts`) is the shape of the error.

## Searched first

- `rg -il` for "expected revision", "expectedRevision", "journal on the ledger", "JournalLedger", "Unavailable" over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Read: 0090 (read, decide, one
  conditional append, a caller bounds its retries), 0091 and 0105 (only Permissions, Identity and Secrets cores may
  import the Ledger's error classes; Program's core stays free), 0076 (`RemoteLedger` has no transaction), 0063 (spans
  go to the tracer, on their own log), 0083 and 0081 (other users of the expected revision), and the pattern
  `effect-errors-keep-their-cause.md` (`override readonly cause = this.reason`).
- Issues: 1870 (`<Package>Unavailable` wraps all three failures, never retry `BadRow`), 1864 (an id is unique per
  stream, built from the act's id plus a fixed name), 2129's ticket and plan.
- Code: `kalfa/ledger/src/Ledger.ts`, `Errors.ts`, `Entry.ts`, `EntryId.ts` (`child`), `MemoryLedger.ts`,
  `internal/provider.ts` and `internal/checks.ts` (`decide`: a resend is answered before the revision is checked;
  a stream name is any non-empty text); `kalfa/program/src/Journal.ts`, `internal/journal.ts`, `internal/process.ts`,
  `internal/machine.ts`, `laws/journal.ts`, `laws/support.ts`, `Recording.test-support.ts`, `Package.test.ts`;
  `layer-rules.json`, `boundary-rules.json`.
- Helpers: Effect's `Effect.context`, `Effect.runPromiseExitWith`, `Base64Url` (`effect/encoding`, as `EntryId.ts`
  uses it), the Ledger's `child`. Nothing new from npm.

## The shape

### The core: `Journal.open` takes a name (`kalfa/program/src/Journal.ts`)

```ts
// A sketch.
export class Journal extends Context.Service<
  Journal,
  {
    /** Opens the place of the process named `name`. What one name's place holds is the journal's to say. */
    readonly open: (name: string) => Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("@kalfa/program/Journal") {
  /** Memory: each open is a new, empty place, whatever the name, and all of it is lost when the app stops. */
  static readonly layerMemory: Layer.Layer<Journal>; // body unchanged but for `open: (_name) => ...`
}
```

- `runProcess` (`internal/process.ts`) calls `journal.open(parts.name)`. 2136 swaps that one argument for the process
  name.
- The suite (`laws/journal.ts`, `places`) opens `count` places under the names `place-0`, `place-1`, ..., so J5's two
  places are two names on a journal that keys by name. `laws/support.ts`'s `on(opened)` and
  `Recording.test-support.ts` take the argument and pass it on.

### The core: a place may bring its own guard (`kalfa/program/src/internal/journal.ts`)

```ts
// A sketch. What the core learns: a fenced text journal, and a guard around each store call.
export type Guard = <A>(call: () => Promise<A>, kind: "read" | "write") => Promise<A>;

export const fromJournal = (journal: TextJournal | FencedJournal, key: string, guard?: Guard): Opened;

// lifeOn: a FencedJournal gets eventSourcedStore(watched, { ...logged, key, fenced: true }); `watched` forwards
// `fenced` and `appendFenced` too. Each store call (load, readLog, the delivery ledger read, appendMessage,
// commitStep, confirmEffect) runs through `guard`, with "write" for the last three. No guard: the calls run as today.
```

- `storeFor` uses the same path, so the suite's `kept(opened)` reads a ledger place through the guard.
- `process.ts`: a `StoreFailed` from tea's run, at `ready` or at `dispatch`, dies with what the store threw (its
  `cause`, or the cause under tea's `StoreRefusedError` for a read) and not with tea's wrapper, so the defect is the
  journal's own value. The memory journal never fails, so nothing it does changes. About 8 lines.

### The entry point `@kalfa/program/ledger` (`kalfa/program/src/JournalLedger.ts`, new)

```ts
// A sketch. Imports: effect, @kalfa/ledger (RemoteLedger and the error classes), ./Journal.ts, ./internal/ledger.ts.
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** The ledger journal's settings: the most conflicts in a row one save takes before it fails. */
export const Settings = Schema.Struct({ conflicts: Count });
export type Settings = typeof Settings.Type;
export const defaults: Settings = { conflicts: 5 };

/** The journal could not save or read its stream: the Ledger failed, or a save met `conflicts` conflicts in a row. */
export class ProgramUnavailable extends Schema.TaggedError<ProgramUnavailable, { readonly brand: unique symbol }>()(
  "ProgramUnavailable",
  { reason: Schema.Union([Unreachable, StorageFailed, BadRow, RevisionConflict]) },
) {
  override readonly cause = this.reason;
  override get message(): string { return `the program's journal could not be kept: ${this.reason._tag}`; }
}

/**
 * A journal on the Ledger: the place of process `name` is the stream `journal/<name>`. It asks only for
 * `RemoteLedger`, so it runs no transaction and works the same over a connection as in memory. A second open of a
 * name still open in this layer dies.
 */
export const layer: (settings?: Settings) => Layer.Layer<Journal, never, RemoteLedger>;
```

- The layer holds a set of open names. `open(name)` dies with an `Error` naming the stream when the name is in it,
  else adds it and removes it in the open's finalizer, so it frees when the process's stream ends.
- `open` captures the caller's context once (`Effect.context()`, which carries the app's tracer) and the adapter runs
  each Ledger call with `Effect.runPromiseExitWith(context)`. So the Ledger's own `ledger.read` and `ledger.append`
  spans go to the app's tracer, and no span is ever an entry on a journal stream (decision 0063).
- The settings are decoded when the layer is built; a bad count dies there, naming `conflicts`, as the Ledger's
  `limits.bytes` does.

### The adapter (`kalfa/program/src/internal/ledger.ts`, new)

```ts
// A sketch. One Ledger stream as tea's fenced text journal, and the guard for it.
export const streamOf = (name: string): string => `journal/${name}`;

export const textOn = (ledger: RemoteLedger["Service"], stream: string, run: Runner): FencedJournal;
export const guardOf = (settings: Settings, failures: WeakMap<object, Failure>): Guard;
```

`textOn` knows tea's two stream names for `key = stream`: `JSON.stringify([stream, "log"])` and
`JSON.stringify([stream, "checkpoint"])`.

| tea asks                                                                                     | the adapter does                                                                                                                       | tea gets                                                                                                                                             |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read(log, after)`                                                                           | `ledger.read(stream, after)`, collected                                                                                                | `{ _tag: "read", head, entries }`: `seq` is each entry's `revision`, `record` is `JSON.stringify(body)`, `head` the last revision read, else `after` |
| `read(checkpoint, _)`                                                                        | nothing                                                                                                                                | `{ _tag: "read", head: 0, entries: [] }`                                                                                                             |
| `appendFenced(log, [bytes], expected)`                                                       | `ledger.append(stream, idOf(record), { type: record._tag, body: frame }, { expectedRevision: expected })`, `frame = JSON.parse(bytes)` | `Placed` at `expected + 1`: `appended` with `[{ seq, record: bytes }]`                                                                               |
| the same, answered `RevisionConflict`                                                        | nothing more                                                                                                                           | `journal_conflict { expected, head: actual }`                                                                                                        |
| the same, answered `Placed` at another revision (a resend whose first answer sits elsewhere) | nothing more                                                                                                                           | `journal_conflict`, so the save reads again                                                                                                          |
| a read or append answered `Unreachable`, `StorageFailed` or `BadRow`                         | keeps the failure in `failures`, keyed by the refusal object                                                                           | `journal_io` (`uncertain` for an append but `BadRow`)                                                                                                |
| an append answered `BadEntry`, `IdReused`, `TooBig` or `AdmissionRefused`                    | nothing more                                                                                                                           | the promise rejects with the refusal: the life dies with it                                                                                          |
| `appendFenced` with more than one record, or on the checkpoint stream                        | nothing                                                                                                                                | rejects with an `Error` saying so: a defect                                                                                                          |

`guardOf` runs one store call:

1. Call it. On success, answer.
2. On a failure whose `cause` is a refusal in `failures`, throw `ProgramUnavailable({ reason })`. `BadRow` is
   checked first and is never retried, and neither are the other two.
3. On a `StoreConflictError` from a "write" call: count it. Under `settings.conflicts`, call again: tea marked its
   store to read again, so the next call reads the stream and decides again. At the bound, throw
   `ProgramUnavailable({ reason: new RevisionConflict({ expected, actual }) })` from the last conflict.
4. Anything else is thrown as it is.

### Entry ids

Each tea record gets its id from its own key and a fixed name for its kind (issue 1864), never from the process name
or the stream:

| Record                                                                                            | Ledger `type` | Entry id                          |
| ------------------------------------------------------------------------------------------------- | ------------- | --------------------------------- |
| `birth` (one per stream)                                                                          | `birth`       | `birth`                           |
| `message` (tea's id: `["generated", <uuid>]`, or `["answer", <delivery>, 0]` for a step's answer) | `message`     | `child("message", b64(id))`       |
| `applied` (its `sourceId`, a message id)                                                          | `applied`     | `child("applied", b64(sourceId))` |
| `receipt` (its `sourceId`)                                                                        | `receipt`     | `child("receipt", b64(sourceId))` |
| `confirmed` (`event.id`, tea's delivery number)                                                   | `confirmed`   | `child("confirmed", String(id))`  |

`b64` is `Base64Url.encode` of the id's UTF-8 bytes; `child` hashes an id past 255 characters. A step run again after
a cut answers under tea's same id, `["answer", <delivery>, 0]`, so its entries take the same ids.

### Layer and boundary rules

- `layer-rules.json`: a new layer before `kalfa-program`, as `kalfa-secrets-ledger` sits before `kalfa-secrets`:

  ```json
  {
    "name": "kalfa-program-ledger",
    "layer": 2,
    "paths": ["kalfa/program/src/JournalLedger*.ts", "kalfa/program/src/internal/ledger*.ts"],
    "imports": ["kalfa-program", "kalfa-ledger"]
  }
  ```

  `kalfa-program` keeps `"imports": []`, so a core file that imports `@kalfa/ledger` stays red in `lint:layers`.

- `boundary-rules.json`: `kalfa-program`'s `imports` gains `kalfa-ledger`, since the package now depends on it.
- `kalfa/program/package.json`: `"@kalfa/ledger": "workspace:*"` in `dependencies`; `"./ledger":
  "./src/JournalLedger.ts"` in `exports`.

## One value traced

The `github` program with one state, `seen`, run as `github()` on `JournalLedger.layer()` over one memory ledger.

1. `runProcess` calls `open("github")`. The layer marks `github` open and gives a place on `journal/github`, with the
   adapter and the guard.
2. Life 1 builds tea's fenced store with key `journal/github`. tea reads `["journal/github","log"]`: the adapter reads
   the Ledger stream `journal/github` after 0, gets nothing, and answers head 0. tea reads the checkpoint stream: empty,
   no Ledger call.
3. Birth: tea writes frame `{ protocol: 2, seq: 1, record: { _tag: "birth", state: {}, ... } }` with expected 0. The
   adapter appends id `birth`, type `birth`, `expectedRevision: 0`. `Placed` at revision 1.
4. `lookup octocat` arrives. tea admits message `["generated","<uuid>"]`: entry `message:<b64>` at expected 1,
   revision 2. tea commits `applied` with the step owed as delivery 1: `applied:<b64>` at revision 3.
5. The step runs: `seen` reads 0, writes 1. Its answer `["answer",1,0]` goes on as `message:<b64 of the answer id>`
   with expected 3. Say the Ledger answers `RevisionConflict { expected: 3, actual: 4 }`, because the first try of
   this append landed and its answer was lost on the way. The guard counts one conflict and calls again. tea reads the
   stream, finds its own answer at revision 4, decides there is nothing to write, and answers. The step's code saw
   nothing.
6. tea commits the answer's `applied` (state `{ seen: 1 }`) at revision 5 and the confirmation `confirmed:1` at 6.
   The output emits.
7. `lookup hubot` becomes delivery 2, written at revisions 7 and 8. The app stops while its body runs: the fiber is
   interrupted, and the stream's end frees `github` in the layer.
8. The app rebuilds its Layer: a new `JournalLedger.layer()` on the same ledger. `github` runs again: `open("github")`
   gives a place on `journal/github` again. tea reads revisions 1 to 8: state `{ seen: 1 }`, delivery 2 owed. It
   runs delivery 2 before `ready` (span says recovered); the body reads 1, writes 2. Revisions 9 to 11. The ledger
   holds one stream, `journal/github`, and every id on it once.

## Generators

Each law draws from Effect's `Arbitrary` with a fixed seed, on the suite's drawn runs (`draws` in
`laws/support.ts`: messages, each a list of state operations and how its step ends). Every drawn run applies every
class its law names.

- **(a) cut inside a step:** the first life is interrupted while step k's body waits, after k-1 confirmed steps
  (the suite's own class).
- **(b) cut between steps:** every step of the first life is confirmed, and the input waits (the suite's own class).
- **(n) process names:** drawn names with and without `/`, the empty name, non-ASCII text, and pairs where one is the
  other plus `/journal` or `journal/` plus the other. Each passes `Program.make` and reaches `streamOf`.
- **(k) the k-th Ledger call:** one call, read or append, picked by its index among the life's Ledger calls, through a
  stand-in `RemoteLedger` over the memory ledger that does the class's thing to that call and passes every other
  through.
- **(c) conflicts at call k:** an append answered `RevisionConflict` `c` times in a row before it passes, with `c`
  drawn from 0 to the bound plus one, and nothing kept by those answers. Passes the adapter's id and body checks and
  reaches the guard's count.
- **(w) a conflict our own write won:** the stand-in keeps append k and then answers `RevisionConflict` with the head
  after it. Reaches the guard, and the decide again.
- **(f) a failure at call k:** `Unreachable`, `StorageFailed` or `BadRow`, on a read or an append; for an append,
  drawn as kept or not kept before the failure answers.
- **(r) a refusal:** a state written larger than a small `limits.bytes` given to the memory ledger, so its `applied`
  is `TooBig`. It passes every check before the Ledger's size check.
- **(d) a resent append:** the stand-in sends append k to the ledger twice, as a connection that lost the first
  answer does, and gives the second answer back.
- **(s) a foreign entry:** an entry another writer put on `journal/<name>`, with a body that is no tea frame, at a
  drawn revision before the life starts.
- **(o) opens:** two opens of one name in one layer, overlapping; the same, the second after the first's scope
  closed; two names; one name in two layers.

## Laws

Every law runs in memory on every pull request, on `@kalfa/ledger/memory`, through stand-ins written in the test
support. None is host-only and none is an `.integration.` test: the Ledger's Cloudflare laws already prove the far
`RemoteLedger` keeps the same promises, and this journal asks only for what those laws cover. "Expected" is the plain
fold of the suite's `after`. Ledger calls are counted by the stand-in.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Kind                         | Generator                                                   | Plant                                                                                                                                                                                                                                        | Where                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| L1, the ledger journal passes the suite: `suite("ledger journal", { journal: () => JournalLedger.layer().pipe(Layer.provide(MemoryLedger.layer())) })`, every law of `@kalfa/program/test`                                                                                                                                                                                                                                                                                                                                                                                                                                   | test                         | the suite's own, (a) and (b) among them                     | key every place `journal/` and drop the name: J5 red; give tea each entry's `position` as its `seq` in place of its `revision`: J5 red (two streams in one ledger); read the stream from `after + 1`: J1 red                                 | kalfa/program/src/JournalLedger.test.ts                                                   |
| L2, a process comes back after the Layer is rebuilt: for every drawn run, life 1 runs through `program()(input)` on one build of the layer and is cut; life 2 runs through `program()(input)` on a new build over the same ledger; it runs step k's body once more and no earlier body again (a), or no body before its first new message (b); its states and outputs equal `expected`. 100 runs                                                                                                                                                                                                                             | test                         | (a), (b)                                                    | key the stream by a count of opens, as `layerMemory` does: (a) red, life 2 starts empty; key it by a random id per build: (a) red                                                                                                            | kalfa/program/src/JournalLedger.test.ts                                                   |
| L3, one name, one stream, kind first: for every drawn set of names, each run once on one ledger, `streams("")` is exactly `journal/<name>` for each name, and `streams("journal/")` is the same list                                                                                                                                                                                                                                                                                                                                                                                                                         | test                         | (n)                                                         | name the stream `<name>/journal`: red, `streams("journal/")` misses them; drop the prefix: red; join with `:`: red on the pairs                                                                                                              | kalfa/program/src/JournalLedger.test.ts                                                   |
| L4, each entry's id is its record's key and kind: for every drawn run under a drawn name, every entry on the stream has the id the "Entry ids" table gives from its own body, holds no part of the process name, and appears once; its `type` is its record's tag                                                                                                                                                                                                                                                                                                                                                            | test                         | (n), (a)                                                    | build the id from the name and the revision: red; give every message the id `message`: red (`IdReused`, the life dies)                                                                                                                       | kalfa/program/src/JournalLedger.test.ts                                                   |
| L5, a resent append gets the first answer: for every drawn run, with append k sent twice, the stream holds each id once, the revisions run 1 to n with no gap, and states and outputs equal `expected`                                                                                                                                                                                                                                                                                                                                                                                                                       | test                         | (d), (k)                                                    | a random id for each append: red, the stream holds the record twice and the next read fails tea's order check                                                                                                                                | kalfa/program/src/JournalLedger.test.ts                                                   |
| L6, a save is one entry, appended with the revision just read: for every drawn run over two lives, each append the stand-in sees carries exactly one entry and an `expectedRevision` equal to the head of the journal's last read or last `Placed` on that stream; and every entry life 1 kept is unchanged after life 2 (the stream after is the stream before plus new entries)                                                                                                                                                                                                                                            | test                         | (a), (k)                                                    | append with no `expectedRevision`: red; send the head plus one: red (every save conflicts); batch two records in one Ledger call: no such Ledger call exists, so this is held by the type of `RemoteLedger.append`                           | kalfa/program/src/JournalLedger.test.ts                                                   |
| L7, a conflict is read again, decided again and bounded: for every drawn run with `c` conflicts at append k: when `c` is under the bound, the step's body ran as often as with none, the ErrorReporter heard nothing, the outputs and states equal `expected`, and between each conflict and the next try the journal read the stream once; when `c` reaches the bound, the life ends with the defect `ProgramUnavailable` whose `reason` is a `RevisionConflict`, nothing of that save is kept, and a life on a rebuilt layer recovers. With (w), the save ends with nothing more written and the stream holds that id once | test                         | (c), (w), (k)                                               | retry without reading again (resend the same bytes): red on the read count; no bound: red, the life never ends (the law waits a fixed time under `TestClock`); stop at the bound minus one: red; report the conflict to `ErrorReporter`: red | kalfa/program/src/JournalLedger.test.ts                                                   |
| L8, a Ledger failure ends the life as `ProgramUnavailable`: for every drawn failure at call k, the life ends with the defect `ProgramUnavailable` whose `reason` is the failure the Ledger gave, same tag and same object; the life makes no Ledger call after it; a life on a rebuilt layer then runs to `expected` when the failure was `Unreachable` or `StorageFailed` and nothing was kept, or when it was kept (the next life reads it)                                                                                                                                                                                | test                         | (f), (k)                                                    | retry a failure: red, a call after `BadRow`; leave tea's `StoreFailed` as the defect: red, the defect is not `ProgramUnavailable`; wrap only append failures: red on a read                                                                  | kalfa/program/src/JournalLedger.test.ts                                                   |
| L9, a refusal is a defect, not `ProgramUnavailable`: with (r), the life ends with the `TooBig` the Ledger gave as its defect, and nothing of that save is kept                                                                                                                                                                                                                                                                                                                                                                                                                                                               | test                         | (r)                                                         | retry a refusal: red on the call count; swallow it and go on: red                                                                                                                                                                            | kalfa/program/src/JournalLedger.test.ts                                                   |
| L10, a foreign entry is found at boot: with (s), the life ends with a defect before its first step, and the journal appends nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | test                         | (s)                                                         | skip an entry tea cannot read: red, a step runs                                                                                                                                                                                              | kalfa/program/src/JournalLedger.test.ts                                                   |
| L11, one name open once per layer: with (o), the overlapping second open dies with an `Error` that names `journal/<name>`; after the first's scope closes, the open succeeds; two names open side by side; two layers each open the name (this law does not cover two apps, see "What this cannot tell us")                                                                                                                                                                                                                                                                                                                  | test                         | (o)                                                         | no lock: red; never free the name: red on the second case; lock across layers (a module-level set): red on the last case                                                                                                                     | kalfa/program/src/JournalLedger.test.ts                                                   |
| L12, spans go to the app's tracer: for every drawn run under a test tracer, the tracer holds `ledger.read` and `ledger.append` spans for the journal's calls, and the ledger holds no stream but `journal/<name>`                                                                                                                                                                                                                                                                                                                                                                                                            | test                         | (a)                                                         | run each Ledger call with `Effect.runPromise` and no captured context: red, the tracer holds no `ledger.*` span                                                                                                                              | kalfa/program/src/JournalLedger.test.ts                                                   |
| L13, the layer asks only for `RemoteLedger`: `Layer.Services<ReturnType<typeof JournalLedger.layer>>` is `RemoteLedger`; `Layer.Success` is `Journal`; providing `MemoryLedger.layer()` (which gives `Ledger` and `RemoteLedger`) leaves no requirement                                                                                                                                                                                                                                                                                                                                                                      | type                         | type                                                        | ask for `Ledger`: red                                                                                                                                                                                                                        | kalfa/program/src/JournalLedger.types.test.ts                                             |
| L14, the swap is one line: the hacker's `github` program, run once on `Journal.layerMemory` and once on `JournalLedger.layer()` over a memory ledger, with only that `Effect.provide` changed, logs the same lines; its stream's type is the same under both                                                                                                                                                                                                                                                                                                                                                                 | test and type                | none: one fixed program, the point is the swap              | make `layer` give a service of its own in place of `Journal`: red                                                                                                                                                                            | kalfa/program/src/JournalLedger.test.ts and kalfa/program/src/JournalLedger.types.test.ts |
| L15, the entry point names no Ledger layer: `JournalLedger.ts` imports only `effect`, `@kalfa/ledger` (the root) and files of this package; no `@kalfa/ledger/*` subpath                                                                                                                                                                                                                                                                                                                                                                                                                                                     | scenario: the source at head | scenario                                                    | import `@kalfa/ledger/memory` in it: red                                                                                                                                                                                                     | kalfa/program/src/Package.test.ts                                                         |
| L16, the core stays free of the Ledger: `pnpm lint:layers` passes, and a core file importing `@kalfa/ledger` fails it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | lint                         | lint                                                        | add `@kalfa/ledger` to `kalfa-program`'s imports in `layer-rules.json`: the plant import goes green, so the rule is what holds it                                                                                                            | layer-rules.json                                                                          |
| L17, settings: `layer({ conflicts: 0 })` dies when built, naming `conflicts`; `defaults` decodes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                         | none: one bad value and the default; the schema is Effect's | drop the decode: red                                                                                                                                                                                                                         | kalfa/program/src/JournalLedger.test.ts                                                   |
| P1, changed: the dependencies are `@demlik/tea` (catalog) and `@kalfa/ledger` (`workspace:*`), no other package of this repository; the exports are `.`, `./test`, `./ledger` and `./package.json`, each to a file that exists                                                                                                                                                                                                                                                                                                                                                                                               | scenario                     | scenario                                                    | drop `./ledger`: red; add `@kalfa/identity`: red                                                                                                                                                                                             | kalfa/program/src/Package.test.ts                                                         |
| P2, changed: the root still exports exactly `Program`, `State` and `Journal`; `JournalLedger.ts` joins the public files that hold none of the engine's words                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | scenario                     | scenario                                                    | name `StoreConflictError` in `JournalLedger.ts`: red                                                                                                                                                                                         | kalfa/program/src/Package.test.ts                                                         |
| Every law of 2126 to 2130 on `Journal.layerMemory`, unchanged in meaning: `open` now takes the name and ignores it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | test                         | as before                                                   | as before                                                                                                                                                                                                                                    | kalfa/program/src/*.test.ts                                                               |

## Acceptance criteria and their laws

| Criterion                                                                                                                                                                   | Laws         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `JournalLedger.layer` passes the laws of `@kalfa/program/test`                                                                                                              | L1           |
| A process's journal is the stream `journal/<process name>`, kind first (here, the program's name until 2136)                                                                | L3, L2       |
| Each entry's id is the step's key plus a fixed name for its kind, never the process name; a step that runs again appends under the same ids and gets the first answer       | L4, L5       |
| A save is one entry, appended once with the `expectedRevision` just read; entries before it never rewritten                                                                 | L6           |
| A conflict reads again and decides again; a bounded run of conflicts fails as `ProgramUnavailable`; the bound is a setting; a conflict is never shown to the process's code | L7, L17      |
| `JournalLedger.layer` asks for `RemoteLedger`; a full `Ledger` layer satisfies it                                                                                           | L13          |
| A process started again after the Layer is rebuilt on the same ledger gets back its states and runs only unfinished steps                                                   | L2, L8       |
| The swap is one line; the program does not change                                                                                                                           | L14          |
| A failed Ledger is `ProgramUnavailable` with the failure as `reason`; code that retries checks `BadRow` first and never retries it                                          | L8, L9       |
| Spans go to the app's tracer, never as journal entries                                                                                                                      | L12          |
| The entry point imports only `@kalfa/program` and `@kalfa/ledger`'s service and types                                                                                       | L15, L16, P1 |

## What later tickets need from this

- **2136 (process names):** change the one argument in `runProcess`, `open(parts.name)`, to the process name. The open
  lock then means one process per name, which is the glossary's rule.
- **Takeover (Taken over, in the glossary):** two apps on one ledger running the same name both write `journal/<name>`.
  The expected revision turns the second writer's appends into conflicts, but tea's log needs one writer, so the
  conflict retry alone cannot make that safe (see "What this cannot tell us"). Takeover adds the open count that makes
  the older writer stop.
- **2135 (supervise):** a `ProgramUnavailable` defect stops the life, and the restart policy decides when to try again.
- **2133 (quick tool), and its `laws/tools.ts`:** if it opens places, it passes a name too.
- **2143 (the inbox on the ledger):** tea's message id is a random `["generated", <uuid>]` today. Handing tea the
  delivery id as its message id would make a resent delivery one step; that is the inbox's call, not this ticket's.

## Files

| File                                            | Owner      | Product lines expected | What                                                                                                                                                                                                 |
| ----------------------------------------------- | ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/JournalLedger.ts              | build, new | 70                     | the entry: `layer`, `Settings`, `defaults`, `ProgramUnavailable`, the open lock                                                                                                                      |
| kalfa/program/src/internal/ledger.ts            | build, new | 130                    | `streamOf`, `textOn` (the adapter), `idOf`, `guardOf`                                                                                                                                                |
| kalfa/program/src/internal/journal.ts           | build      | 25                     | a fenced journal, the guard around each store call, `watched` forwards `appendFenced`                                                                                                                |
| kalfa/program/src/internal/process.ts           | build      | 10                     | `open(parts.name)`; a `StoreFailed` dies with what the store threw                                                                                                                                   |
| kalfa/program/src/Journal.ts                    | build      | 8                      | `open(name)`; doc comments                                                                                                                                                                           |
| kalfa/program/src/laws/journal.ts               | laws       | 6                      | `places` opens under names                                                                                                                                                                           |
| kalfa/program/src/laws/support.ts               | laws       | 15                     | `on(opened)` takes the name; `live` and `cut` also take a `Layer<Journal>`, for L2                                                                                                                   |
| kalfa/program/src/Recording.test-support.ts     | laws       | 2                      | passes the name on                                                                                                                                                                                   |
| kalfa/program/src/JournalLedger.test.ts         | laws, new  | 420                    | L1 to L12, L14, L17                                                                                                                                                                                  |
| kalfa/program/src/JournalLedger.test-support.ts | laws, new  | 220                    | the stand-in `RemoteLedger` (count, conflict, fail, keep then fail, resend), a foreign entry, the rebuilt-layer helpers, the hacker's program on both journals                                       |
| kalfa/program/src/JournalLedger.types.test.ts   | laws, new  | 40                     | L13, L14's type line                                                                                                                                                                                 |
| kalfa/program/src/Package.test.ts               | laws       | 25                     | P1, P2, L15                                                                                                                                                                                          |
| kalfa/program/package.json                      | build      | 3                      | `@kalfa/ledger` dependency, `./ledger` export                                                                                                                                                        |
| pnpm-lock.yaml                                  | build      | generated              | the new workspace dependency                                                                                                                                                                         |
| layer-rules.json                                | build      | 6                      | `kalfa-program-ledger`                                                                                                                                                                               |
| boundary-rules.json                             | build      | 1                      | `kalfa-program` imports `kalfa-ledger`                                                                                                                                                               |
| kalfa/program/README.md                         | build      | 35                     | "The journal on the ledger": the swap, the stream name, conflicts and the setting, `ProgramUnavailable`, one process per name until 2136; the "imports no other package" line now says the core does |
| kalfa/program/GLOSSARY.md                       | build      | 4                      | Journal stream                                                                                                                                                                                       |

**Files other lanes touch too:** `internal/process.ts`, `internal/journal.ts`, `laws/journal.ts`, `laws/support.ts`,
`Recording.test-support.ts` (2133); `Package.test.ts`, `package.json`, `README.md`, `GLOSSARY.md` (2135, 2133). The
edits here to shared files are small and listed above; the lane that lands second merges main in and adapts. Everything
else is a new file.

## Existing tools

- tea 0.31.0: `eventSourcedStore` with `fenced: true`, `FencedJournal`, `StoreConflictError` (`@demlik/tea`),
  `StoreFailed` (`@demlik/tea/effect`). No tea patch.
- `@kalfa/ledger`: `RemoteLedger`, `child`, `EntryId`, `Revision`, the error classes; `@kalfa/ledger/memory` in tests.
- Effect 4.1.3: `Effect.context`, `Effect.runPromiseExitWith`, `Base64Url`, `Schema.TaggedError`, `Arbitrary`,
  `TestClock`.

## New names

For `kalfa/program/GLOSSARY.md`:

- **Journal stream**: the Ledger stream that holds one process's journal, `journal/<process name>`. The kind comes
  first, so every process's journal is found under `journal/`, and a name with `/` in it lands on no other process's
  stream. _Avoid_: log, history, event stream.

Code names, not domain words: `JournalLedger` (the entry point, as `MemoryLedger` is), `ProgramUnavailable` (issue
1870's `<Package>Unavailable`), `Settings.conflicts`, `streamOf`, `textOn`, `guardOf`, `Guard`.

## Settings

`JournalLedger.Settings`: `{ conflicts: Int >= 1 }`, default 5. The app reads it through its own settings and hands it
to `layer`, as it does the Ledger's `limits.bytes`. Five because a conflict on a single-writer stream comes from the
journal's own write that landed with its answer lost, which one read settles; more than a few in a row means a second
writer, which more tries do not fix.

## Size

About 250 product lines, 700 lines of tests and test support, and small edits to rule files. One agent, about six
hours. The slices, in commit order, each green on its own:

1. The core takes a name: `Journal.open(name)`, `runProcess`, the suite's `places` and `on`, `Recording.test-support.ts`.
   Every existing law stays green.
2. The core's seam: `fromJournal` with a fenced journal and a guard, `lifeOn` and `storeFor`, the `StoreFailed` unwrap
   in `process.ts`. Still green: no journal uses it yet.
3. The package wiring: `package.json`, the lockfile, `layer-rules.json`, `boundary-rules.json`, P1, P2, L15, L16.
4. The adapter and the layer: `internal/ledger.ts`, `JournalLedger.ts`, L1, L2, L3, L4, L6, L11, L13, L14, L17.
5. Conflicts, failures and the rest: the guard's rules, the stand-ins, L5, L7, L8, L9, L10, L12.
6. README and glossary.

## What this cannot tell us

- Nothing was built or run. tea's paths were read in the installed 0.31.0 `dist/`, not exercised: that each store write
  is one record (`decide`), that a failed write marks the store to read again, that the engine's store session takes
  the store as given while the `fencing` extension wraps it only for the plain (not logged) path. If a fenced logged
  store breaks the engine, the fallback is a plain `Journal` whose adapter keeps the head it last saw and sends it as
  `expectedRevision`, answering a conflict with the same `journal_conflict`, which tea's `edge` reads by its tag.
- Two apps on one ledger running the same name are not made safe here. The expected revision makes the second writer's
  saves conflict, and the guard reads again and decides again, but tea's log assumes one writer: the second app's
  engine still holds state the log no longer matches, and its next save fails as a defect (or, worse, admits a message
  the first app never folds). Takeover is the ticket that closes this.
- Each life reads the whole stream from revision 0, as tea's log store does. A long-lived process on a far Ledger pays
  that read at every start until tea's checkpoints are kept, which this plan leaves out.
- The Ledger calls run with the context captured at `open`, so a `ledger.append` span's parent is whatever span was
  current at open, not the step's span. Linking them to `program.step` needs tea to hand the store its caller's
  context, which it does not.
- An append still running when its life is cut may land after the next life read the stream; the next life's save then
  conflicts, and the guard settles it. L7 covers the conflict; no law forces that exact timing.
- Akka is cited from memory, not re-read.

## Open questions

Each has a lean; the lead can settle them. None needs the owner.

1. `ProgramUnavailable` as the stream's defect, not a typed error? Lean yes, 70%.
2. `reason` includes `RevisionConflict` when the bound runs out? Lean yes, 75%.
3. `layer(settings?)` a function, as `MemoryLedger.layer`? Lean yes, 75%.
4. tea's checkpoint stream answered empty, never kept? Lean yes, 75%.
5. "A step's save is one entry" read as "each of a step's writes is one entry"? Lean yes, 80%.
6. Entry ids: tea's key in base64url under `child(kind, ...)`? Lean yes, 80%.
7. Entry body: tea's frame as JSON, not as a text string? Lean yes, 80%.

## Findings

1. **The ticket's "a step's save is one entry" does not fit the log 2129 chose.** tea's durable log writes up to five
   records per step (message, `applied`, answer, `applied`, `confirmed`; `decide` in tea 0.31.0's
   `dist/chunk-6FYKUEYW.js`). This plan keeps each record one entry. Folding a step into one entry would mean a log of
   Program's own in place of tea's, against 2129's call.
2. **`Journal`'s doc comment says "Two opens never share what they hold"** (`kalfa/program/src/Journal.ts`). With
   names, two opens of one name on a ledger journal share one stream by design, one after the other. Slice 1 rewords
   it.
3. **`Package.test.ts`'s P1 names "add `@kalfa/ledger` to the dependencies" as a plant**, written when the core stood
   alone. This ticket makes that dependency right, so P1's plant list changes with it, and P1 must still refuse every
   other package of this repository.
