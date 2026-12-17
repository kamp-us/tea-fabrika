Plancheck-Version: 3

# Plan: @kalfa/program, a process's inbox on the ledger, and Program's metadata slot (ticket 2143)

This is the kalfa packages (`kalfa/`): `@kalfa/program`, its core and its ledger entry point. It is not today's frozen
version and not `next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2143. Its parent is the settled
protocol, https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, decisions 0009, 0020, 1811, 1881 and 0090, and the map's decided
comments on https://github.com/kamp-us/tea-fabrika/issues/3179 (3189: the program chain to a pane; 3190: a press is an
inbox append checked at the Ledger's object). The branch `umut/t2143-inbox-on-ledger` stacks on 2137's
`umut/t2137-process-send` (https://github.com/kamp-us/tea-fabrika/pull/3290). It lands as one pull request, after 3290.

```ts
// The whole idea, as a sketch. Read against Effect 4.1.3, tea 0.31.0 and the code named below; nothing was run.
import * as MemoryLedger from "@kalfa/ledger/memory";
import { InboxLedger, JournalLedger, ProcessLedger } from "@kalfa/program/ledger";

// The Ledger runs Program's inbox admission on every append, as it runs Identity's and Permissions' (decision 1881).
const ledger = MemoryLedger.layer(MemoryLedger.defaults, [InboxLedger.Admission]).pipe(
  Layer.provide(InboxLedger.admission),
);

const place = Layer.mergeAll(
  ProcessLedger.layer({ place: Process.Place.make("tab-1"), recheck: "10 seconds" }), // each child reads inbox/<name>
  JournalLedger.layer(),
);

// In a step of `boss`: reads processes/tracker:1, finds it live, appends once to inbox/tracker:1.
yield * Process.send(Process.Name.make("tracker:1"), Ping.make({ n: 1 }));
//     ^? Effect<void, NoProcess, Process>; entry id send:<base64url("boss")>:tool-2:<delivery id>
// If tracker:1 ends between the read and the append, the admission refuses the append inside the Ledger's own
// transaction, and the send fails NoProcess with nothing kept.

// In tracker:1's step: the entry's id and metadata, whole.
const { id, metadata } = yield * Program.Step;
//      ^? id is the inbox entry id; metadata.sender is Identity's; metadata.program is { reply, at }
```

## Doubts, at the top

The owner is away, so each line is a lane call the lead can take or flip in the build brief. Under 80% first.

1. **The send's "expectedRevision of the registry stream's head" becomes Program's inbox admission (75%).** What the
   Ledger allows, read in the code: `AppendOptions.expectedRevision` is "the revision of the stream's head the writer
   read" for the stream being appended to (`kalfa/ledger/src/Ledger.ts`), and `decide` compares it with that one
   stream's head (`kalfa/ledger/src/internal/checks.ts`). A `RemoteLedger` has no transaction (decision 1878), and
   decision 0090 names this exact gap: "one expected revision guards one stream ... a two-stream read there reopens
   this." So the ticket's literal shape cannot be written over a `RemoteLedger`. What the Ledger does allow is an
   admission: a synchronous rule that runs inside the append's own transaction with a handle that reads any stream
   (decision 1881, `LedgerAdmission.ts`), on every provider, the Ledger object on Cloudflare included (`LedgerObject`
   takes `admissions`). Program ships `InboxLedger.Admission`: for an entry on `inbox/<name>`, it folds the facts on
   `processes/<name>` and refuses unless the name is live or owed a restart. The check and the append are then one
   atomic act, so a process that ends during a send makes the append fail, and the send fails `NoProcess` with
   nothing kept (issue 1900's rule). The sender still reads the facts first (the ticket's "reads the registry's facts
   ... decides"), so a dead name fails without a write and a `down` name waits. The other ways, each rejected:
   - _Carry the read head in Program's metadata slot and have a small admission compare heads:_ the literal ticket,
     but it guards only Program's own sends. A press from a page is a plain inbox append (3190) with no head to carry,
     so it would pass unchecked; and every unrelated fact (a restart's `started`) would refuse a good send.
   - _Put open and closed marks on the inbox stream itself and append with the inbox's own expected revision:_ fits
     0090 as written, but every pair of senders then conflicts with each other, the marks copy the facts stream, and
     finding the last mark means reading the whole inbox on every send.
   - _A cross-stream `expectedRevisions` on `append`:_ a change to the Ledger's protocol, the owner's to decide.
     The cost: the app must list `InboxLedger.Admission` among its Ledger's admissions. Without it every send still
     decides right except in the race, and a press is not checked. A law in this package runs every inbox law with it
     listed, and the README says so, as decision 1881 says each app keeps a law for Identity's and Permissions'.
2. **On the ledger, a supervised death makes the name `down`, written as `exited { ..., down: true }`, then `owed` or
   `ended` (70%).** A send on the ledger must tell live, down, owed and gone apart from the facts alone, since the
   target may run at another place. 2144 wrote `started` and `exited` only, and its plan said "if 2137's plan wants
   one more field instead, it is an optional key on `Exited`, written in the `restarting` hook". 2137 then split that
   hook into `down` (the death) and `decided` (the policy's answer). So: the `down` hook's `exited` fact carries
   `down: true`; `decided(pid, true)` appends `owed { pid }`; `decided(pid, false)`, and a kill or a stop while down
   or owed, append `ended { pid }`. The glossary's **Down** says a send to a down name waits for the answer, so a send
   that folds `down` waits on the facts stream (a `wait`, raced with the recheck) up to the `answer` setting, then
   folds again. If no answer came in that time (the place died mid-restart, or the `owed` append failed), the send
   fails `NoProcess`, having appended nothing. The other way, writing `exited` only once the policy answered, leaves a
   window where a dead name looks live and a send is accepted, then lost when the policy says no: the exact case 2137
   fixed in memory.
3. **A new start reads only inbox entries placed after its first `started` fact, compared by the log's position, not
   by the inbox head read at launch (75%).** The admission admits an entry for a start only once that start's
   `started` fact is kept, so every entry meant for it has a larger position than that fact (Ledger glossary,
   **Position**: "Positions only go up"). Every entry for the old start was admitted before its end, so it sits
   earlier. This holds even when the old start's `exited` append failed (2144's known gap): entries admitted to the
   dead pid land before the new `started`, and the new reader skips them. The cost: a `RemoteLedger` has no head call
   and no read from a position, so a new start's first read scans its inbox from revision 0 once. Restarts do not
   scan: the reader lives across lives (2141's pump). A finding asks for a head read on `RemoteLedger`.
4. **The entry id of an in-step send is `child("send", <base64url of the sender's name>:<key>)`, not the key alone
   (85%).** The ticket says "the step's key as the entry id", and 2137's lead call says "build the inbox entry id from
   the sender and the key, since a key is unique within one process only". The second is the later ruling and the
   reason is checked: two processes whose inboxes each hold an entry `press-1` make the same key, and the Ledger would
   take the second send as a resend and drop it. The sender's name is enough: a delivery id is an inbox entry id
   (unique in that stream forever) or a minted UUID, so a reused name never repeats one. Outside a program with no
   caller, the entry id is the caller's id exactly (issue 1864), checked as an `EntryId`; a bad one is a defect naming
   it.
5. **The inbox reader hands the entry body to the process as its JSON form, checked against the inputs before it is
   saved (75%).** The sender holds no schema of the target (2137, doubt 5), so the body is the message's JSON form and
   the sender's message must be a JSON value; any other value is a defect at the send, with nothing appended. On the
   reader's side, the core gets an internal encoded delivery: the run decodes it once with the program's own codec,
   dies the life on a misfit before the journal saves it (2137's law D7 in memory, kept), and saves the JSON as it
   came. Decoding in the reader instead would fail the input stream, which by 2141's rule ends the process with no
   restart.
6. **A failed read of the inbox is reported as `ProgramUnavailable` and tried again after the recheck; only `BadRow`
   ends the process (70%).** A failed wake is already a hint the reader recovers from (issue 1876), and an outage must
   not end a process for good, which a failed input does (2141: "what feeds a process is not the process"). `BadRow`
   never heals (`JournalLedger`: "a caller that retries checks `BadRow` first and never retries it"), so it fails the
   input with `ProgramUnavailable { reason: BadRow }`. A failed send dies with `ProgramUnavailable`, as 2144's
   `whereis` does, so a step that sends restarts and sends again under the same id.
7. **The step's span links to the writer's span from the `trace` slot, read by the shape Telemetry's glossary gives
   (70%).** The ticket says a step links to the writer's span by default (1774); Telemetry's glossary says a reader of an
   entry does, and that the trace slot holds the trace id, the span id and the sampled flag. No Trace stamp is built
   yet (only `kalfa/ledger/src/Ledger.test-support.ts`'s `Trace`), and the layer rules let the ledger entry point
   import only `kalfa-program` and `kalfa-ledger`. So the reader decodes `metadata.trace` as `{ traceId, spanId }`
   leniently: missing or malformed means no link, never a failure. The link travels as 2141's `link` on the step, so
   a step run again links too.
8. **New module `InboxLedger` beside `JournalLedger`, `ProcessLedger` and `SupervisorLedger` (65%).** It holds the
   inbox's stream name, the admission and Program's stamp. Issue 1765 lists "the inbox stream per process" as its own
   part of `@kalfa/program/ledger`. The reader and the send stay inside `ProcessLedger.layer`, since it runs the
   children; no public reader yet (a raw run has no facts, so the admission would refuse its inbox anyway). 2146 gets
   a public reader when it needs to resume a start after the app restarts.
9. **Calls at 80% or more:** a sender reads the facts on every send and the admission reads them on every inbox
   append, both through one pure fold `fateOf` in `internal/facts.ts` (85%); inbox entries carry the entry type
   `message` (80%); an inbox append takes no expected revision, so senders never conflict with each other (85%);
   Exit and Down messages stay in the place's memory queue, merged into the process's input by a pull-only merge
   (80%); an `IdReused` on a send (same id, another message) is a defect naming the id, not a quiet first answer
   (80%); the settings `recheck` and `answer` default to `"10 seconds"` each, declared with
   `Schema.DurationFromString` (present in Effect 4.1.3, `Schema.ts` line 14034) and decoded when the layer is built
   (85%).

## Before the build

- **2137's branch must have origin/main merged first.** PR 3290 shows `CONFLICTING` against main, which now holds
  2144 (https://github.com/kamp-us/tea-fabrika/pull/3300) and 2138. `git merge-tree` of this branch and origin/main
  conflicts in `kalfa/program/src/internal/registry.ts` (2137's `down` and `decided` hooks against 2144's
  `restarting`, `tellEnd` and `entry.sent`), `kalfa/program/src/Process.ts` (2137's `send` in `serviceOver` against
  2144's `whereis` parameter) and `kalfa/program/src/Process.test.ts`. The merged registry calls 2144's `tellEnd` from
  2137's `down` hook. If 3290 has not taken main when the build starts, slice 0 below does that merge on this branch.
  This plan is written against that merged shape: 2144's `internal/facts.ts`, `ProcessLedger.ts` and `ledger.ts`,
  and 2137's `Life`, `down`, `decided` and `send`.
- **2141 (https://github.com/kamp-us/tea-fabrika/pull/3301) lands in parallel.** See "Merging with 2141".

## What changes, in one paragraph

On `ProcessLedger.layer`, each child reads its inbox stream `inbox/<process name>` as its input, merged with the
place's memory queue for Exit and Down messages. The reader waits on the Ledger for the stream to grow and also reads
again every `recheck`, so an entry whose wake never came is still handled. Each entry reaches the step through
`Program.Step` with the entry id as its delivery id and the entry's metadata whole. `Process.send` on this layer
folds the facts of `processes/<name>`, fails `NoProcess` for a dead name, waits for a down one, and appends once to the
inbox under an id built from the sender and the key. Program's inbox admission folds the same facts inside the
append, so an append to a dead name is refused even when the end came between the read and the append, and even
from a writer that is not Program. Supervised deaths write one more key and two more facts so the fold sees `down`,
owed and ended. Program's stamp fills its own slot, `program`, on each entry a step writes: the reply link and the
writer's clock. Nothing in Program reads that slot back. A failed Ledger is `ProgramUnavailable`.

## How others do it

- **Erlang/OTP** (decision 1811). `Name ! Msg` to a registered name looks the name up and sends in one VM step; a
  name nobody holds raises `badarg`, and a message to a pid that has just died is dropped silently. A supervisor
  restart registers the name again. (https://www.erlang.org/doc/system/ref_man_processes.html, from memory, not
  re-read for this plan.) 1900's rule is stricter: a failed send keeps nothing, which needs the lookup and the
  append to be one act. Here the admission is that one act.
- **EventStoreDB / KurrentDB** (decision 0090 cites its expected-revision append). An expected revision guards one
  stream; an invariant that must hold at once lives inside one stream, the aggregate's consistency boundary, or is
  checked by the server. (From memory.) Doubt 1's rejected "marks on the inbox" is the first; the admission is the
  second.
- **DynamoDB `TransactWriteItems`** carries a `ConditionCheck` on another item, checked by the server in the same
  transaction as the write (from memory). That is the admission's shape: the condition runs where the data is.
- **Our base.** Decision 0009: an inbox is a ledger stream with many writers, deduped by id, and "who may write what is
  a `LedgerAdmission` ... not code spread across callers". Decision 1881: admissions run on every entry, inside the
  append, with a handle that reads. 3190's decided answer already puts a press's check at the Ledger's object, through
  `admissions`, before the inbox append. Issue 1876: a wake is a hint; a runner must find entries it was not woken
  for. The Ledger's glossary names that timer **Recheck**, and the Cloudflare stub already rechecks every 20 seconds
  (`kalfa/ledger/src/cloudflare/Stub.ts`, `RECHECK`).
- **Kafka consumers and Akka Persistence** keep a read offset per consumer and resume from it (from memory). Inside one
  place the reader's offset is its revision cursor in memory, kept across a process's lives by 2141's pump; across an
  app restart, the journal already holds each handled entry id, so 2146 can find the offset again.
- **OpenTelemetry messaging** (research in https://github.com/kamp-us/tea-fabrika/issues/1774, PR 1777): a consumer
  links to the producer's span by default; a parent is opt-in. Effect 4.1.3 has `Tracer.externalSpan` and span
  `links`, which 2141's timer link already uses (`internal/step.ts` on its branch).
- **Effect 4.1.3** (installed). `Schema.DurationFromString` decodes `"10 seconds"` with `Duration.fromInput`'s format.
  `Effect.timeoutOption` bounds a `wait`, as `RemoteLedger.wait`'s doc tells a caller to. Nothing new from npm.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for `inbox`, `admission`,
  `expected revision|expectedRevision`, `recheck|re-read`, `reply link|writer's clock`. Read: 0009, 0020, 1811, 1878,
  1881, 1885, 0090.
- Glossaries: `kalfa/program/GLOSSARY.md` (whole), `kalfa/ledger/GLOSSARY.md` (whole), `kalfa/telemetry/GLOSSARY.md`
  (Link, Trace stamp).
- Issues: 2143, 2137 (the lead's calls), 2141 (the calls on pull-on-ask), 1765, 1900, 1764 ("the reply link and the
  writer's clock to Program"), 1876, 1774, 1864; the map 3179 and its decided comments 3189 and 3190.
- Plans: 2130, 2137 (on this branch), 2140, 2144 (on main), 2141 (on its branch).
- Code: this branch's `internal/registry.ts`, `internal/process.ts`, `internal/self.ts`, `internal/supervise.ts`,
  `internal/delivery.ts`, `internal/tool.ts`, `internal/step.ts`, `internal/parts.ts`, `internal/machine.ts`,
  `internal/ledger.ts`, `JournalLedger.ts`, `Process.ts`, `Step.ts`, `Journal.ts`; main's `internal/facts.ts`,
  `ProcessLedger.ts`, `ledger.ts`, `internal/registry.ts`, `layer-rules.json`; 2141's diff
  (`git diff origin/main...origin/umut/t2141-timers -- kalfa/program`); `kalfa/ledger/src/Ledger.ts`,
  `LedgerAdmission.ts`, `LedgerMiddleware.ts`, `Entry.ts`, `EntryId.ts`, `Errors.ts`, `MemoryLedger.ts`,
  `internal/checks.ts`, `internal/provider.ts` (`wait`), `cloudflare/Reader.ts`, `cloudflare/Stub.ts`;
  `kalfa/telemetry/src/Ledger.ts`.
- Versions: `pnpm-lock.yaml` has effect 4.1.3 and @demlik/tea 0.31.0; `Schema.DurationFromString` read in the installed
  `effect/src/Schema.ts`.

## The shape

### The facts (`internal/facts.ts`, core, no Ledger import)

```ts
// Sketch. Added to 2144's union; `started` is unchanged.
export const Exited = Schema.TaggedStruct("exited", {
  pid: Pid,
  reason: Ended,
  /** The pid died of a defect and its name waits for its restart policy's answer. Only with `reason` `defect`. */
  down: Schema.optionalKey(Schema.Literal(true)),
}).check(/* `down` only beside reason._tag === "defect" */);

/** The restart policy answered yes after `pid`: a restart is owed, and the name keeps its messages. */
export const Owed = Schema.TaggedStruct("owed", { pid: Pid });

/** The name ended with no live pid after `pid`: its policy said no, or it was stopped while down or owed. */
export const Ended_ = Schema.TaggedStruct("ended", { pid: Pid }); // exported as `Ended` from ProcessLedger; the
// internal name avoids the existing `Ended` exit-reason schema

export const Fact = Schema.Union([Started, Exited, Owed, Ended_]);

/** What a send may do with a name, folded from its facts in stream order. */
export type Fate =
  | { readonly _tag: "live"; readonly pid: Pid; readonly place: Place; readonly program: string }
  | { readonly _tag: "down"; readonly last: Pid }
  | { readonly _tag: "owed"; readonly last: Pid }
  | { readonly _tag: "gone" };

/** The newest `started` wins (2144's doubt 5); then its pid's `exited`, `owed` and `ended` move it on. */
export const fateOf: (facts: Iterable<Fact>) => Fate;
export const whereisFrom = (facts: Iterable<Fact>) => /* `live` as `Where`, else none: unchanged meaning */;

/** What the registry tells about each life. */
export interface Facts {
  readonly started: (fact: Started) => Effect.Effect<Position | undefined>; // the kept fact's position; memory: none
  readonly exited: (process: Name, fact: Exited) => Effect.Effect<void, unknown>;
  /** The policy's answer, or a stop while down or owed. A failure is reported and changes nothing, as `exited`. */
  readonly decided: (process: Name, fact: Owed | Ended_) => Effect.Effect<void, unknown>;
}
```

`Position` here is a plain branded number in the core (the core imports no Ledger); the ledger port maps
`Placed.position` to it. The fold, by the last fact about the newest start's current pid:

| Newest fact                     | Fate                 |
| ------------------------------- | -------------------- |
| `started { pid }`               | `live`               |
| `exited { pid, down: true }`    | `down { last: pid }` |
| `exited { pid }` without `down` | `gone`               |
| `owed { pid }`                  | `owed { last: pid }` |
| `ended { pid }`                 | `gone`               |
| no fact                         | `gone`               |

Where the registry writes them (on the merged 2137 + 2144 registry): the `down` hook's `tellEnd` passes `down: true`
when the name had been ready; `decided(pid, true)` writes `owed`; `decided(pid, false)` writes `ended`; `settle`, when
no pid is current and the life was `down` or `restarting` (a kill or a stop in the wait), writes `ended { pid: last }`.
`started` returns the kept position, and the registry keeps the first one of each start for the reader.

### Program's inbox admission and stamp (`InboxLedger.ts`, new, ledger entry point)

```ts
// Sketch.
/** The inbox stream of a process: the kind first, then the process name whole. */
export const streamOf = (name: Name): string => `inbox/${name}`;

/**
 * Program's admission: an entry on `inbox/<name>` is let in only while the name is live or owed a restart, folded from
 * `processes/<name>` inside the append. Any other stream passes untouched. It never reads the entry's metadata.
 */
export class Admission extends Context.Service<Admission, LedgerAdmission>()("@kalfa/program/ledger/InboxLedger.Admission") {}
export const admission: Layer.Layer<Admission>;
// admit(entry, tx):
//   not under "inbox/"                       -> Result.void
//   suffix is no Name                        -> Result.fail("no process")
//   facts do not decode                      -> Result.fail("the facts of <name> do not read")
//   fateOf(facts) live | owed                -> Result.void
//   down                                     -> Result.fail("down")
//   gone                                     -> Result.fail("no process")

/** Program's slot on an entry a step writes: the reply link and the writer's clock. Program never reads it back. */
export const Slot = Schema.Struct({
  reply: Schema.Struct({ process: Schema.String, delivery: DeliveryId }),
  at: Schema.Int, // the writer's `Clock`, in milliseconds
});

/** Program's stamp: fills `program` inside a step, from `Program.Step` and the step's own process; leaves it out elsewhere. */
export class Stamp extends LedgerMiddleware.Service<Stamp>()("@kalfa/program/ledger/InboxLedger.Stamp", { slot: "program" }) {}
export const stamp: Layer.Layer<Stamp>;
```

The app adds `InboxLedger.Admission` to its Ledger's admission list (memory, SQLite or `LedgerObject`), and wraps its
Ledger with `InboxLedger.Stamp` beside Identity's and Telemetry's stamps.

### The send and the reader (`ProcessLedger.ts` and `internal/ledgerInbox.ts`)

```ts
// Sketch. ProcessLedger.layer grows two settings, both duration text.
export const Settings = Schema.Struct({
  /** How long the inbox reader goes with no wake before it reads again (Ledger glossary, Recheck). */
  recheck: Schema.DurationFromString,
  /** How long a send to a down name waits for its restart policy's answer before it fails NoProcess. */
  answer: Schema.DurationFromString,
});
export const defaults: Settings["Encoded"] = { recheck: "10 seconds", answer: "10 seconds" };

export const layer: (
  options: { readonly place: Place } & Partial<Settings["Encoded"]>,
) => Layer.Layer<Process, never, RemoteLedger>;
// Settings that do not decode die when the layer is built, naming the setting.

// send(name, message, { id, caller? }) on this layer:
//   message is no Schema.Json                          -> die: "a message sent on the ledger must be JSON"
//   entry id: caller ? child("send", `${b64url(caller.name)}:${id}`) : EntryId(id) (bad -> die naming it)
//   loop:
//     fateOf(read processes/<name>)  gone            -> fail NoProcess { process: name }, nothing appended
//                                    down            -> wait(processes/<name>, head) raced with recheck, up to
//                                                       `answer` in all; then loop, or fail NoProcess when it ran out
//                                    live | owed     -> append(inbox/<name>, id, { type: "message", body: message })
//     append answered Placed (kept, or a resend)     -> succeed
//     AdmissionRefused from InboxLedger.Admission    -> "no process": fail NoProcess; "down": loop
//     IdReused                                       -> die naming the id and the stream
//     any other refusal                              -> die with it (2144's rule)
//     Unreachable | StorageFailed | BadRow           -> die ProgramUnavailable { reason }
// One `program.send` span, as 2137.

// The input of a child on this layer: one pull-only stream, so 2141's pump pulls nothing ahead.
//   pull: a message already in the memory queue (Exit, Down) -> it
//         else race: the queue's next  |  the inbox's next entry after the cursor
//   the inbox's next: an entry read earlier and not handed out yet; else read(inbox/<name>, cursor), keeping only
//     entries whose position is past this start's first `started` (doubt 3); else wait(inbox/<name>, cursor) raced with
//     `recheck`, then read again. The cursor moves only when an entry is handed out, so a lost race reads it again.
//   each entry -> an encoded delivery: { json: entry.body, id: entry.id, metadata: entry.metadata, link? }
//     link: metadata.trace decoded leniently as { traceId, spanId }
//   the memory queue ended (terminateChild) -> the input ends, unread inbox entries stay unread
//   read or wait failed Unreachable | StorageFailed -> ErrorReporter gets ProgramUnavailable { reason }; try after recheck
//   read failed BadRow -> the input fails with ProgramUnavailable { reason: BadRow }
```

`Process.layerMemory` is untouched: its children read their memory queue, and `send` offers to it, as 2137 built.

### The core (small)

```ts
// internal/delivery.ts: an internal delivery whose message is already in its JSON form. Not exported from the package.
export const deliverEncoded: (json: Schema.Json, options: { id: DeliveryId; metadata: Metadata; link?: Link }) => Encoded;

// internal/process.ts, where a message arrives (2141's `handle`, today's `taken`):
//   an encoded delivery: messages.read(json) first, so a misfit dies the life before the journal holds it; then
//   the journal saves `json` as it came, not a re-encoding.
// internal/machine.ts: `Input` gains `link: optionalKey(Link)`, and the `input` fold passes it into the `step` Cmd,
// using 2141's `StepFields.link`, so a step run again links too.
// internal/registry.ts: makeRegistry(place, facts, inputs?): `inputs` builds a child's input from its name, its memory
// queue and the position of its start's first `started`; the memory default is `Stream.fromQueue(queue)`.
// Process.ts: `serviceOver` takes a `send` as it takes `whereis` from 2144.
```

## One value traced

1. Place `tab-1` runs `ProcessLedger.layer({ place: "tab-1", recheck: "50 millis" })` over a memory Ledger with
   `InboxLedger.Admission` listed. The app starts supervised `tracker:1`. The child's run begins; its pid `T1`'s life
   is ready; the registry appends `started { pid: T1, ... }` to `processes/tracker:1`, kept at position 40. The
   registry keeps 40 as this start's first position.
2. `boss` (pid `B1`), handling delivery `d1`, calls `Process.send("tracker:1", { _tag: "ping", n: 1 })` as use 2; its
   key is `tool-2:d1`. The send reads `processes/tracker:1`: `fateOf` is `live { pid: T1 }`.
3. It appends to `inbox/tracker:1` under `send:Ym9zcw:tool-2:d1` (`Ym9zcw` is base64url of `boss`), type `message`,
   body `{ "_tag": "ping", "n": 1 }`. Program's stamp fills `program: { reply: { process: "boss", delivery: "d1" },
   at: 1700000000000 }`; the app's trace stamp fills `trace`. Inside the append, the admission folds the facts again:
   live, so it passes. Kept at revision 1, position 41.
4. The Ledger's wake to `tracker:1`'s reader is dropped. `tracker:1`'s life asks for its next message; the reader read
   nothing new and waits; after 50 ms of no wake it reads `inbox/tracker:1` after revision 0, finds revision 1 at
   position 41 (past 40), and hands an encoded delivery: id `send:Ym9zcw:tool-2:d1`, the entry's metadata whole, and
   a link from `metadata.trace`.
5. The run decodes the JSON with `tracker`'s inputs (it fits), saves it as it came, and runs the step. The step reads
   `Program.Step` with that id and that metadata; its span has one link, to `boss`'s span.
6. `tracker:1`'s step dies on a defect. The `down` hook writes `exited { pid: T1, reason: defect, down: true }`. A send
   from place `tab-2` now folds `down`, waits on `processes/tracker:1`; the policy says yes, `owed { pid: T1 }` is
   appended, the wait answers, the send folds `owed` and appends; the admission sees `owed` and passes. Life `T2` runs
   the step that died, then reads that entry: the reader kept its cursor across the lives.
7. The app terminates `tracker:1` (`shutdown`): `exited { pid: T2, reason: shutdown }` is appended. A send that read
   the facts just before that append now appends: the admission folds `gone` and refuses "no process"; the send fails
   `NoProcess`, and `inbox/tracker:1` holds nothing new.
8. A new `tracker:1` starts later; its first `started` is kept at position 90. Its reader scans `inbox/tracker:1` from
   revision 0 once and skips every entry at a position before 90, read or unread.

## Generators

- **(a) inbox runs:** 1 to 20 entries for one live process, from up to four writers in any interleaving: in-step sends
  from two sender processes, plain-service sends with caller ids, and direct `RemoteLedger.append`s that stand for a
  page's press. Each entry's metadata is drawn from: none; `sender` (any JSON); `program` (any JSON, garbage
  included); `trace` (a well-formed `{ traceId, spanId, sampled }`, a malformed one, or none). Each passes the
  admission (the name is live) and reaches the reader.
- **(b) target fates on the ledger:** never started; starting (init blocked on a latch); live; down then yes; down then
  no; owed (in the restart wait); ended `normal`, `shutdown`, `killed`; an unsupervised defect; a policy that ran out;
  killed while owed; a name ended and started again. Each is a valid `Process.Name`, so it passes the type and reaches
  the fold and the admission.
- **(c) an end during the send:** a stand-in `RemoteLedger` over the memory Ledger runs a hook after the sender's read
  of `processes/<name>` and before its append to `inbox/<name>`: one of `exited { normal | shutdown | killed }`,
  `exited { defect }` with no `down`, `ended` while owed, a real `terminateChild`; and the ones that must still let it
  in: a restart in between (`owed` then a new `started`), `owed` while down. The sender's read saw `live` or `owed`, so
  each passes the sender's own check and reaches the admission.
- **(d) cut points around an in-step send:** before the append; after the append was kept and before the tool kept its
  answer (the life dies); after the answer was kept.
- **(e) ids:** two sender processes whose steps handle deliveries with the same id, so their keys are equal; two
  outside callers with one id; an outside id that is no `EntryId` (`""`, `"a b"`, 256 characters, a `/`); a resend
  with the same id and another message. The first two pass every check before the entry id and reach the Ledger's
  resend rule.
- **(f) wake faults:** `wait` never answers (every wake dropped); `wait` answers only after twice the recheck; `wait`
  fails `Unreachable` once; with `recheck` `"50 millis"` under `TestClock`.
- **(g) Ledger faults:** `Unreachable`, `StorageFailed`, `BadRow` on the send's read, on its append, on the reader's
  read and on its wait; another admission's `AdmissionRefused` on the append.
- **(h) name reuse:** an old start with 0 to 3 entries read and 0 to 3 unread, ended by each ending of (b); then a new
  start and 1 to 3 new sends; plus the case where the old `exited` append failed, so the facts still say the old pid
  is live, and a direct append lands before the new `started`.
- **(i) misfit messages:** at the send, values with no JSON form (`new Date()`, a class instance, `undefined` in a
  field, a `bigint`), which pass the call's `unknown` type and reach the JSON check; on the stream, JSON bodies that
  fail the target's inputs (a wrong tag, a wrong field type), which pass the admission (it never reads bodies) and
  reach the run's decode.
- **(k) id strings:** arbitrary strings, plus the boundaries: 255 and 256 characters, each allowed character, and
  each of `/`, space, `#` and a lone surrogate.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind              | Inputs                                                            | Plant (product code made wrong, and what turns red)                                                                                                                                       | File                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| I1, inbox entries arrive in order, once: for every (a) run, the process's steps read exactly the entries of `inbox/<name>`, in revision order, each once, each step's delivery id the entry id. 100 runs                                                                                                                                                                                                                   | test              | (a)                                                               | read from revision 0 after every wait: red, entries twice; move the cursor when an entry is read, not when it is handed out, and lose the race to the memory queue: red, an entry missing | kalfa/program/src/InboxLedger.test.ts                                                |
| I2, metadata reaches the step whole, and Program never reads its own slot: for every (a) entry, `Program.Step.metadata` deep-equals the entry's metadata, a garbage `program` slot included, and the admission lets it in                                                                                                                                                                                                  | test              | (a)                                                               | strip slots the reader does not know: red; decode `program` with `Slot` in the reader or the admission: red at a garbage slot                                                             | kalfa/program/src/InboxLedger.test.ts                                                |
| I3, an in-step send is one entry, under the sender and the key: for every (d) cut, `inbox/<target>` holds that send once, under `child("send", <b64url sender>:<key>)`; for (e)'s equal keys from two senders, two entries                                                                                                                                                                                                 | test, 50 runs     | (d), (e)                                                          | the key alone as the entry id: red at (e), one entry; a fresh id on the step run again: red at the cut after the append                                                                   | kalfa/program/src/InboxLedger.test.ts                                                |
| I4, outside a program the entry id is the caller's: a plain send with no caller appends under exactly `options.id`; an id that is no `EntryId` dies naming it, with nothing appended; the same id and another message dies naming the id                                                                                                                                                                                   | test              | (e)                                                               | prefix the caller's id: red; answer `IdReused` as success: red                                                                                                                            | kalfa/program/src/InboxLedger.test.ts                                                |
| I5, a process that ends during a send keeps nothing (issue 1900): for each (c) end, the send fails `NoProcess { process }` and `inbox/<name>` holds no new entry; for each (c) case that must still let it in, the send succeeds and the next life reads it                                                                                                                                                                | test              | (c)                                                               | `admit` answers `Result.void` for inbox entries: red, the entry is kept; map the admission's "no process" to success: red; skip the admission's fold and trust the sender: red            | kalfa/program/src/InboxLedger.test.ts                                                |
| I6, a send follows the name's fate: for each (b) fate, live and owed are accepted and read by the right life; down then yes is accepted after the answer; down then no fails `NoProcess`; down with no answer in `answer` fails `NoProcess`; every other fate fails `NoProcess`; no failed send appends anything                                                                                                           | test, `TestClock` | (b)                                                               | fold `exited { down }` as gone: red at down then yes; fold `owed` as gone: red; no wait on down: red; wait with no bound: red, the send never ends                                        | kalfa/program/src/InboxLedger.test.ts                                                |
| I7, any writer passes the admission: for each (b) fate, a direct `RemoteLedger.append` to `inbox/<name>` is kept for live and owed, and refused with `AdmissionRefused { admission: InboxLedger.Admission's key, reason }` for the rest, with `"down"` for down; any stream not under `inbox/` is untouched                                                                                                                | test              | (b)                                                               | let entries with no `program` slot pass unchecked: red; check `inbox` streams by `includes` and not by prefix: red on a stream named `x/inbox/a`                                          | kalfa/program/src/InboxLedger.test.ts                                                |
| I8, a new start reads none of the old one's messages: for every (h) case, the new process reads exactly the entries sent after its start, the failed-`exited` case included                                                                                                                                                                                                                                                | test, 50 runs     | (h)                                                               | start the reader at revision 0 with no position filter: red; filter by the inbox head read at launch: red at the failed-`exited` case                                                     | kalfa/program/src/InboxLedger.test.ts                                                |
| I9, a restart reads what is unread: a supervised target that dies with k unread entries runs the step that died again, then reads the k entries in order                                                                                                                                                                                                                                                                   | test              | (h)                                                               | a new reader per life at the inbox head: red                                                                                                                                              | kalfa/program/src/InboxLedger.test.ts                                                |
| I10, a dropped wake is caught by the recheck: for each (f) fault, an appended entry is handled once the clock has moved `recheck`, and not read again later                                                                                                                                                                                                                                                                | test, `TestClock` | (f)                                                               | no recheck, only `wait`: red at "never answers"; read the recheck from a fixed constant, not the setting: red, the law sets `"50 millis"`                                                 | kalfa/program/src/InboxLedger.test.ts                                                |
| I11, the settings are duration text decoded at build: `recheck` and `answer` take text; `"soon"` dies when the layer is built, naming the setting; the defaults decode                                                                                                                                                                                                                                                     | test and type     | none: three fixed values                                          | decode on first read, not at build: red, the layer builds; type the option as `Duration`: red in the type file                                                                            | kalfa/program/src/InboxLedger.test.ts, kalfa/program/src/ProcessLedger.types.test.ts |
| I12, the reader pulls only when asked: while a step blocks and k entries wait, at most the one entry the life asked for is read past the cursor, and no `inbox/` read starts while a step runs (2141's pull-on-ask)                                                                                                                                                                                                        | test              | (a)                                                               | merge the memory queue and the reader with `Stream.merge`: red, entries pulled ahead                                                                                                      | kalfa/program/src/InboxLedger.test.ts                                                |
| I13, Exit, Down and the gentle stop still work on the ledger: a trapping child reads an Exit message, a watcher reads a Down message, and `terminateChild` ends the input after the step in flight with inbox entries unread                                                                                                                                                                                               | test              | none: three fixed programs                                        | the input is the inbox reader only: red; end the input only when the inbox ends: red, the child never stops                                                                               | kalfa/program/src/InboxLedger.test.ts                                                |
| I14, misfits: for (i)'s non-JSON values the send dies with "a message sent on the ledger must be JSON" and appends nothing; for (i)'s misfit bodies the life dies before the journal saves the message, and a supervised target's next life reads the next entry                                                                                                                                                           | test              | (i)                                                               | `JSON.stringify` the message at the send: red at `undefined` and `bigint`; save the JSON without decoding it first: red, the next life runs the misfit again                              | kalfa/program/src/InboxLedger.test.ts                                                |
| I15, Program's stamp: every entry a step writes, through a send or a tool's own append, carries `program: { reply: { process, delivery }, at }` with the step's process, its delivery id and the `TestClock` time; entries written outside a step (facts, journal saves, plain sends) carry no `program` slot                                                                                                              | test              | (a)                                                               | fill the slot outside steps: red; take `at` from `Date.now()`: red under `TestClock`                                                                                                      | kalfa/program/src/InboxLedger.test.ts                                                |
| I16, a step links to the writer's span: for an (a) entry with a well-formed `trace` slot, the step's span has exactly one link, to that trace and span id, and that span is not its parent; a missing or malformed slot gives no link and the entry is still handled; a step run again links too                                                                                                                           | test              | (a)                                                               | make the writer's span the parent: red; decode `trace` strictly and die: red at the malformed slot; keep the link only in memory, not in `Input`: red at the run-again case               | kalfa/program/src/InboxLedger.test.ts                                                |
| I17, a failed Ledger is `ProgramUnavailable`: for each (g) fault on the send, it dies with `ProgramUnavailable` whose `reason` is the failure; on the reader, `Unreachable` and `StorageFailed` reach `ErrorReporter` as `ProgramUnavailable` and the entry is handled after the next recheck; `BadRow` ends the process with `ProgramUnavailable { reason: BadRow }`; another admission's refusal is a defect with itself | test, `TestClock` | (g)                                                               | retry `BadRow`: red; drop the failure without reporting it: red; fail the input on `Unreachable`: red, the process ends                                                                   | kalfa/program/src/InboxLedger.test.ts                                                |
| I18, no field is a bare `by`: every key in `Fact`, `InboxLedger.Slot`, `ProcessLedger.Settings` and an inbox entry's body form is not `by`                                                                                                                                                                                                                                                                                 | test              | none: the schemas' keys                                           | add a key `by` to `Slot`: red                                                                                                                                                             | kalfa/program/src/InboxLedger.test.ts                                                |
| I19, a delivery id and an entry id agree: for every (k) string, `Schema.is(DeliveryId)` equals `Schema.is(EntryId)` (2130's hand-off)                                                                                                                                                                                                                                                                                      | test, 500 runs    | (k)                                                               | narrow `DeliveryId`'s pattern to 254 characters: red                                                                                                                                      | kalfa/program/src/InboxLedger.test.ts                                                |
| F15, the facts of a supervised life: a death after the first ready writes `exited { down: true }`, then `owed` on a yes or `ended` on a no; a kill while down or owed writes `ended`; an unsupervised defect writes `exited` with no `down`; and `fateOf` over every generated sequence of these facts equals the table's model                                                                                            | test, 200 runs    | (b), and fact sequences drawn from the four facts over three pids | write `exited` with no `down` in the `down` hook: red; skip `ended` on a kill in the wait: red, the name stays owed                                                                       | kalfa/program/src/Facts.test.ts                                                      |
| F1, amended: the facts' keys gain `down`, and the union gains `owed` and `ended`; `readRegistry` reads them and lists the same live processes                                                                                                                                                                                                                                                                              | test              | as 2144                                                           | leave `owed` out of the read's `types`: red, `readRegistry` dies on it                                                                                                                    | kalfa/program/src/Facts.test.ts, kalfa/program/src/ProcessLedger.test.ts             |
| T5, types: `InboxLedger.Admission` is a `LedgerAdmission` tag; `InboxLedger.Stamp` is a `LedgerMiddleware` tag of slot `program`; `ProcessLedger.layer` still needs only `RemoteLedger`                                                                                                                                                                                                                                    | type              | none: types                                                       | make the layer need `Ledger`: red                                                                                                                                                         | kalfa/program/src/ProcessLedger.types.test.ts                                        |
| P5, amended: `@kalfa/program/ledger` exports `InboxLedger` beside the other three, and the core still imports nothing from `@kalfa/ledger`                                                                                                                                                                                                                                                                                 | test              | none: the package's own files                                     | import `@kalfa/ledger` from `internal/facts.ts`: red                                                                                                                                      | kalfa/program/src/Package.test.ts                                                    |
| Every law of 2126 to 2144 and 2137, unchanged in meaning; 2137's D1 to D10 still run on `Process.layerMemory`                                                                                                                                                                                                                                                                                                              | test              | as before                                                         | as before                                                                                                                                                                                 | kalfa/program/src/*.test.ts                                                          |

Every law runs on `@kalfa/ledger/memory`'s real provider, with `InboxLedger.Admission` in its list and, where a law
needs a fault, a hook or a count, a thin stand-in `RemoteLedger` that forwards to it (the shape of 2140's `standIn` in
`JournalLedger.test-support.ts`). No law needs a host, so there is no `*.integration.test.ts`: the memory Ledger runs
the same admission code as the Ledger object (`internal/provider.ts` is shared), and running the admission inside a
real Durable Object is 2146's law.

## Acceptance criteria and their laws

| Criterion                                                                                                                                              | Laws                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| An entry appended to a process's inbox stream arrives as a message of that process, in order                                                           | I1, I9, I12, I13                                              |
| `Process.send` appends to `inbox/<name>` with the step's key in the entry id, so a resend adds nothing; outside a program the entry id is the caller's | I3, I4 (doubt 4: the sender joins the key)                    |
| The send reads the facts, decides live or owed, appends once, and a send that fails `NoProcess` appends nothing when the process ends during the send  | I5, I6, I7, F15 (doubt 1: the condition runs as an admission) |
| A new process under a reused name reads none of the old one's messages, read or unread                                                                 | I8                                                            |
| An entry whose wake was dropped is still handled within the re-read length, a `Schema.DurationFromString` setting set short in a test                  | I10, I11                                                      |
| A step reads the entry's metadata through `Program.Step`, with the sender slot as Identity's stamp left it                                             | I2                                                            |
| Program's stamp fills the reply link and the writer's clock on each entry a step writes, and the ledger never reads them                               | I15, I2, I7                                                   |
| No field is a bare `by`                                                                                                                                | I18                                                           |
| A step for an entry links to the writer's span by default                                                                                              | I16                                                           |
| A failed Ledger is `ProgramUnavailable` with the failure as its `reason`                                                                               | I17                                                           |

## Merging with 2141

2141 (https://github.com/kamp-us/tea-fabrika/pull/3301) feeds each process through `internal/inbox.ts`: one pump per
process, across its lives, that pulls one message from the input stream only when the life asks for one. Its input is
still a `Stream<Message>` made by the registry, so this plan's ledger input plugs in as it is, and I12 checks it adds
no read-ahead of its own. Expected conflicts, and how each resolves:

- **`internal/process.ts`.** 2141 replaces the inline `taken` stream with `handle(value)`. This plan's change is two
  lines where a message arrives (decode an encoded delivery, save its JSON). If 2141 lands first, they go into its
  `handle`; if this lands first, 2141 carries them into `handle`.
- **`internal/machine.ts`.** 2141 adds `Link`, `StepFields.link`, `Fired` and timers to the Model. This plan adds
  `link` to `Input` and passes it in the `input` fold. Build on 2141's `Link` (`internal/timers.ts`) if it has landed;
  if not, add `Link` with the same shape (`{ traceId, spanId }`) and the field name `link` in `internal/step.ts`, so
  the merge keeps one of two identical definitions.
- **`internal/step.ts`.** 2141 adds `Run.link` and the span's `links`. This plan needs exactly that; if 2141 has not
  landed, the same three lines, with the same names.
- **`Process.ts`, `index.ts`, `README.md`, `GLOSSARY.md`, `Package.test.ts`.** Additions in the same places (2141's
  `Timeout`, `startTimer` and `cancelTimer` statics next to 2137's `send`; doc lines; glossary entries): keep both.
- **No conflict expected** in `internal/registry.ts`, `internal/supervise.ts` (2141 swaps `share` for `inboxOf`; this
  plan does not touch it) or the new files.

Lean: build slices 1 to 3 at once; start slice 4 after 2141 lands if it lands within the build, else follow the
same-names rule above.

## What later tickets need from this

- **2146 (the Cloudflare runner):** everything here asks only for `RemoteLedger`. The runner lists
  `InboxLedger.Admission` in `LedgerObject(settings, { admissions })` and wraps its stub with `InboxLedger.Stamp`.
  After the app restarts, a process resumes its reader from the last entry its journal holds: the journal keeps each
  delivery id, which is the inbox entry id, so no fact is lost now. A public reader with an `after` revision, and a
  faster start than doubt 3's scan, are its to add.
- **2142 (takeover):** a takeover keeps the pid, so the fold needs its `moved` fact before a send can follow a process
  to its new place; the inbox does not move.
- **Agents' `tell` (1904):** the reply link is on every entry a step writes, so a reply can be matched to its ask.

## Files

| File                                                                                                 | Change     | Product lines expected | What                                                                                                                   |
| ---------------------------------------------------------------------------------------------------- | ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/facts.ts                                                                  | build      | 45                     | `down` on `Exited`, `Owed`, `Ended`, `Fate`, `fateOf`, `whereisFrom` over it, the `decided` port, `started`'s position |
| kalfa/program/src/internal/registry.ts                                                               | build      | 35                     | write `down`, `owed`, `ended`; keep a start's first position; the `inputs` port with the memory default                |
| kalfa/program/src/internal/delivery.ts                                                               | build      | 12                     | the internal encoded delivery                                                                                          |
| kalfa/program/src/internal/process.ts                                                                | build      | 10                     | decode then save an encoded delivery's JSON                                                                            |
| kalfa/program/src/internal/machine.ts, internal/step.ts                                              | build      | 8                      | `link` on `Input`, passed to the step (on 2141's names)                                                                |
| kalfa/program/src/Process.ts                                                                         | build      | 5                      | `serviceOver` takes a `send`                                                                                           |
| kalfa/program/src/InboxLedger.ts                                                                     | build, new | 85                     | `streamOf`, `Admission` and `admission`, `Slot`, `Stamp` and `stamp`                                                   |
| kalfa/program/src/internal/ledgerInbox.ts                                                            | build, new | 150                    | the pull-only input, the cursor, recheck and position filter, the send's fold, wait, ids and answers                   |
| kalfa/program/src/ProcessLedger.ts                                                                   | build      | 40                     | `Settings`, `defaults`, decoding at build, the facts port's `decided` and position, wiring the input and the send      |
| kalfa/program/src/ledger.ts                                                                          | build      | 2                      | export `InboxLedger`                                                                                                   |
| layer-rules.json                                                                                     | build      | 1                      | `kalfa-program-ledger` gains `kalfa/program/src/InboxLedger*.ts`                                                       |
| kalfa/program/src/InboxLedger.test.ts                                                                | laws, new  | none                   | I1 to I19                                                                                                              |
| kalfa/program/src/InboxLedger.test-support.ts                                                        | laws, new  | none                   | the stand-in `RemoteLedger` (hook, faults, counts, dropped wakes), the trace stamp stand-in, generators (a) to (k)     |
| kalfa/program/src/Facts.test.ts, ProcessLedger.test.ts, ProcessLedger.types.test.ts, Package.test.ts | laws       | none                   | F15, F1, T5, P5                                                                                                        |
| kalfa/program/README.md                                                                              | docs       | none                   | "The inbox on the ledger": the admission and the stamp an app lists, the settings                                      |
| kalfa/program/GLOSSARY.md                                                                            | docs       | none                   | the words below                                                                                                        |
| .changeset/kalfa-program-inbox-on-ledger.md                                                          | docs       | none                   | one paragraph                                                                                                          |

About 393 product lines.

## Existing tools

The Ledger's `LedgerAdmission`, `LedgerMiddleware.Service` and `layer`, `child`, `EntryName`, `EntryId`, `wait` and
`read`; `@kalfa/ledger/memory` for every law. 2144's `ProgramUnavailable`, facts port and `unavailable` helper; 2137's
`send` and `NoProcess`; 2141's pump and `Link`; 2130's `deliver` and `Program.Step`; JournalLedger's base64url id part
(`effect/encoding`'s `Base64Url`). Effect's `Schema.DurationFromString`, `Effect.timeoutOption`, `Effect.race`,
`Stream.fromPull`, `ErrorReporter.report`, `Tracer.externalSpan`, `TestClock`. Nothing new from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Inbox stream**: The Ledger stream that holds the messages sent to one process name, `inbox/<process name>`. Anyone
  may append; an entry is kept only while the name has a live process or is owed a restart. A process reads it in
  order as its input, and a new process under the name starts after the entries sent before it.
  _Avoid_: Mailbox, queue, topic, inbox (alone, for 2141's one-message queue inside a process)
- **Inbox admission**: Program's rule in the Ledger that keeps an inbox entry only while its name is live or owed a
  restart, checked inside the append, so a send to a process that ended keeps nothing.
  _Avoid_: Inbox guard, send check, validator
- **Recheck**: How long a process's inbox reader goes with no wake before it reads its inbox again. A setting on
  `ProcessLedger.layer`, `"10 seconds"` unless the app says. The Ledger's word, used the same way.
  _Avoid_: Poll interval, heartbeat, timeout, re-read length
- **Reply link**: On an entry a step writes, the process that wrote it and the delivery id of the step, in Program's
  slot, so a reply can be matched to what it answers.
  _Avoid_: Parent, reply-to, in-reply-to, correlation id
- **Writer's clock**: On an entry a step writes, the time on the writer's own clock when it wrote it, in Program's slot,
  beside the Ledger's own time.
  _Avoid_: SentAt, timestamp, created at
- **Down**, amended: add "On the ledger, its `exited` fact says so, and an `owed` or `ended` fact gives the answer."
- **Metadata**, amended: add "On the ledger, it is the entry's metadata, whole."

## Settings

| Setting   | Where                 | Default        | Why this default                                                                                                                                                                                             |
| --------- | --------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `recheck` | `ProcessLedger.layer` | `"10 seconds"` | The ticket's example; a wake is the fast path, so this only bounds how late a lost wake makes a message. Shorter than the Cloudflare stub's own 20 seconds, so Program's bound holds on every `RemoteLedger` |
| `answer`  | `ProcessLedger.layer` | `"10 seconds"` | A policy answers at once unless its `Schedule` waits on an effect; this only bounds a send when a place died mid-restart. No data yet; a setting so the app can change it                                    |

## What fact is lost if not recorded now

- **Who wrote an entry, and when on their clock:** Program's slot from the first entry, as the reply link and the
  writer's clock exist only at the write. Identity's `sender` is its own stamp's.
- **That a supervised name went down, and the policy's answer:** the `down` key and the `owed` and `ended` facts. A
  ledger without them cannot tell a restart owed from an end afterwards.
- Nothing about read positions: the journal keeps each delivery id, which is the inbox entry id.

## Size

About 393 product lines. The slices, each landing whole on the branch as one commit:

0. **Only if 3290 has not merged main yet:** merge origin/main into this branch, resolving the three files named in
   "Before the build". Every law of 2126 to 2144 passes.
1. **Facts.** `down`, `owed`, `ended`, `fateOf`, the registry's writes, the started position (F15, F1).
2. **The admission and the send.** `InboxLedger.streamOf`, `Admission`, the send on `ProcessLedger.layer`, its ids,
   wait and answers, the `answer` setting, the layer rule (I3 to I7, I11's `answer` half, I17's send half, I18, T5).
3. **The reader.** The pull-only input, cursor, position filter, recheck, encoded delivery and its decode, the
   `recheck` setting (I1, I2, I8 to I14, I17's reader half, I19, P5).
4. **The stamp and the link.** `InboxLedger.Stamp`, `Slot`, the trace link through `Input` and the step (I15, I16).
   Best after 2141 lands (see "Merging with 2141").
5. **Docs.** README, glossary, changeset.

## What this cannot tell us

- Nothing was run or type-checked. The Ledger's code was read in this repo; OTP, EventStoreDB, DynamoDB, Kafka and
  Akka are from memory.
- The admission folds a name's whole facts stream on every inbox append, inside the Ledger's synchronous transaction.
  A name restarted thousands of times makes that slow, and no number was measured. A name's last few facts decide its
  fate, so reading from the head back is the fix if it shows.
- A new start scans its inbox from revision 0 once (doubt 3). A name reused many times, such as an agent's, pays for
  every old message at each new start. No number was measured.
- An app that forgets to list `InboxLedger.Admission` gets right answers except in the race, and no check on presses.
  Nothing over a `RemoteLedger` can see which admissions the Ledger runs.
- A message kept while a restart is owed is lost if the name is then killed in its wait, as in 2137.
- A dead place writes no facts: its names stay live on the ledger (2144's doubt 2), so the admission keeps letting
  entries in that nobody reads until the name starts again.
- The trace slot's shape comes from Telemetry's glossary, not from a built stamp; if the built one differs, I16's
  decode changes with it.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. The doubts at the top
are lane calls for the lead's build brief.

1. Condition as Program's inbox admission, not cross-stream expectedRevision? Lean yes, 75%.
2. `exited { down: true }` plus `owed`/`ended` facts; down sends wait up to `answer`? Lean yes, 70%.
3. New start skips entries before its first `started` by position? Lean yes, 75%.
4. Entry id from sender name plus key? Lean yes, 85%.
5. Body is message JSON; non-JSON send dies; run decodes before saving? Lean yes, 75%.
6. Reader retries Unreachable/StorageFailed, ends on BadRow? Lean yes, 70%.
7. Link from `trace` slot, read leniently? Lean yes, 70%.
8. New `InboxLedger` module, no public reader yet? Lean yes, 65%.

## Findings

1. **A cross-stream condition cannot be written over a `RemoteLedger`, and the ticket asks for one.** Its third
   criterion appends with the expected revision of another stream; `AppendOptions.expectedRevision` names the appended
   stream's own head (`kalfa/ledger/src/Ledger.ts`, `AppendOptions`; `kalfa/ledger/src/internal/checks.ts`, `decide`),
   and decision 0090 lists the two-stream case as its open doubt. This plan answers it with an admission (doubt 1);
   0090's doubt could name admissions as the way a two-stream check is written, so the next ticket does not ask
   again.
2. **A `RemoteLedger` has no head read and no read from a position.** The `Transaction` has `head` (`Ledger.ts`), but a
   far reader that wants to start at a stream's end must read the whole stream. `wait(stream, 0)` answers the head in
   the memory provider (`internal/provider.ts`, `wait`), but its contract promises only "a revision past `after`".
   A `head(stream)` on `RemoteLedger`, or a read that starts after a position, would remove doubt 3's scan.
3. **No Trace stamp exists in code.** Telemetry's glossary defines it, and 1764 placed the trace slot with Telemetry,
   but `kalfa/telemetry/src/Ledger.ts` has only the build stamp, and the only `trace` stamp is the Ledger's test stand-in
   (`kalfa/ledger/src/Ledger.test-support.ts`, `Trace`). Until one ships, no entry carries a writer's span, so I16's
   default link has nothing to link to outside tests.
4. **Two "inbox" words now meet in Program's code.** 2141's `internal/inbox.ts` names the one-message queue inside a
   process `Inbox`, while 0009, 0020 and 1900 use inbox for the Ledger stream `inbox/<name>`. Both are internal or
   new, but a reader of `internal/process.ts` will meet the word for two things. The glossary entry above marks it.
5. **The glossary's Key line still invites using a key as an inbox entry id as it is** ("a Ledger entry id as it is"),
   which 2137's finding 3 reported and this plan's doubt 4 rules out. Proof: `kalfa/program/GLOSSARY.md`, **Key**.
