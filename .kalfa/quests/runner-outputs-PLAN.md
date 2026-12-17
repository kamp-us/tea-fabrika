Plancheck-Version: 3

# Plan: @kalfa/program, the runner appends outputs as `shown` entries and a typed failure as `refused` (ticket 3226)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/3226, items 3 and 4 of the settled answer
https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032, with the two-objects answer
https://github.com/kamp-us/tea-fabrika/issues/3188#issuecomment-7403805267, cut on the map
https://github.com/kamp-us/tea-fabrika/issues/3179. Blockers landed: the runner (2146) as
https://github.com/kamp-us/tea-fabrika/pull/3347 and the view protocol (3225) as
https://github.com/kamp-us/tea-fabrika/pull/3333. Base: `origin/main` at `1511e7923`. One pull request.

The ticket body's "an `ErrorReporter` appends a `refused` entry" is out of date since
https://github.com/kamp-us/tea-fabrika/pull/3243 (the note on the ticket, and the view plan's "What later tickets
need"): refusals come from the package's internal `Labelled` stream, and the entries are `@kalfa/program/view`'s
`Shown` and `Refused`, read back with `decodeEntry`.

```ts
// The whole idea, as a sketch. Read against effect 4.2.0 (the catalog's) and the package at 1511e7923; nothing was run.
// Inside the runner's one life of a row (src/cloudflare/internal/runner.ts, `lifeOnce`):
const life = yield* bootLife(parts, ..., opened, ...);
yield* outputs.write(yield* life.recovered);          // a step a cut wake left: its end, once
yield* outputs.catchUp(row, life);                    // steps kept on the journal whose end never reached the stream
yield* outputs.write(yield* life.fireDue);
for (const entry of entries) {
  yield* outputs.write(yield* life.handle(deliveryOf(entry, { inbox: true })));
  yield* outputs.write(yield* life.fireDue);
}
// `write` appends, per Labelled, to `outputs/<process name>`:
//   shown    id `shown:<delivery id>`    body { _tag: "shown", answers: [<delivery id>], value: <output's JSON form> }
//   refused  id `refused:<delivery id>`  body { _tag: "refused", answers: <delivery id>, error: <the error's _tag> }
```

## Doubts, at the top (under 80%)

1. **No `shown` after a start's init (65%).** A page opened on a fresh pane draws "nothing yet" until the first step
   ends. That matches `Program`'s run call ("one output after each step that ended well", `docs/reference/Program.md`)
   and the view plan's "the frame draws nothing yet until the first `shown`". Elm's answer differs: `view` draws the
   init Model at once. Writing one `shown { answers: [] }` after `started` is kept is about 15 lines in `finish`, but a
   cut between `started` and that append loses it with no gap to catch up from, so it needs its own mark. **This is
   what a person sees, so it waits for the owner.** Lean: leave it out here; the app presses `refresh` when it opens a
   pane; a follow-up adds it if the owner wants Elm's way.
2. **An output append the Ledger refuses (an admission, `TooBig`, `BadEntry`) ends the process as a defect (70%).**
   It never heals, like `BadRow`, which the runner already treats as a defect (`faultOf` in `runner.ts`). Retrying
   would loop every `retry` (the bug 3353 names for starts). Reporting and skipping would leave every page waiting
   with no trace on the stream. The cost: an app whose admission policy (3334's hook) forgets `outputs/` kills each
   pane on its first output, loudly, with an `exited` fact naming `AdmissionRefused`. `IdReused` is not in this set:
   it means "written already" (call C3).
3. **A program with no outputs writes no entries, not even `refused` (75%).** No view can be defined for it (`define`
   refuses it, V4 of the view plan), so nobody reads the stream, and each typed failure would cost a write. A later
   reader of refusals for headless programs would want them; it can read `ErrorReporter` today.
4. **`outputStream(name)` is the exported name for `outputs/<process name>` (70%).** A page must name the stream to
   read it. The house rule bans new `<thing>Of` names, so not `outputsOf`; `InboxLedger.streamOf` keeps its name as
   today's code. Exported from `@kalfa/program/view`, since a page imports that entry and never `/ledger`.

## Calls at 80% or more

- **C1. The stream is `outputs/<process name>` (90%).** The prototype's name, the view plan's handoff ("put it in
  `internal/streams.ts` beside `INBOX`"), and the kind-first rule every stream follows (`docs/reference/streams.md`).
  One stream per process name, across lives, as `inbox/<name>` is.
- **C2. One entry per step, timers included (85%).** The ticket's first criterion: "each output is one `shown` entry".
  A timer step's entry answers `timer:<ref>`, which no page waits on, so it only moves `data`. No coalescing inside a
  wake; a busy pane writing fewer entries is a later ticket if storage numbers ask (the map's "how long pane outputs are
  kept" fog).
- **C3. Entry ids are `child("shown" | "refused", deliveryId)`, appended with no expected revision (85%).** As
  `appendFact` does: one place writes one pid's entries, and the id makes a resend safe (decision 0078 step 1: a resend
  gets the first answer, a reused id with another body is `IdReused`). `child` hashes an id past 255 characters, so a
  255-character delivery id still makes a valid entry id. `IdReused` on an output append counts as written: appends are
  in order and a failed one ends the life, so an entry under that id means every earlier end was written too.
- **C4. A step kept on the journal whose end never reached the stream is caught up by the next life (80%).** This is
  the ticket's third criterion, "while the runner sleeps or restarts". The gap opens when the output append fails
  (`Unreachable`, `StorageFailed`) or the wake is cut between the journal save and the append. A confirmed step never
  runs again (glossary, **Confirmed step**), so its `Labelled` is gone. The mark already exists: the row's `cursor`
  is put only after `lifeOnce` returns, and with this change `lifeOnce` returns only after every end it computed is on
  the stream. So at boot, inbox entries in `(max(row.cursor, row.floor), life.cursor()]` that the `recovered` step did
  not answer are the gap, and the life appends one `shown` of the current Model listing them all, under
  `shown:<last gap id>`. No new row field and no new write in the common path; one extra inbox read only when a gap
  exists. A `refused` lost in a gap is answered by that `shown`, so the page shows "done", not "refused": the step was
  kept, its writes dropped, and the board's last good output is what it draws. This is a projection with a checkpoint
  (EventStoreDB catch-up subscriptions), with the row's cursor as the checkpoint.
- **C5. `error` is the first typed failure's `_tag` when it is a string, else an `Error`'s `name`, else `typeof` (85%).**
  The view plan left "an error with no `_tag`" to this ticket. `Cause.findError` (effect 4.2.0, `Cause.d.ts:940`)
  gives the first `Fail` reason. Programs' typed errors are `Schema.TaggedError` in every doc example, so the first
  branch is the common one; the other two keep a plain `Error` or a string readable, and match `classOf`'s rule for
  defects (`internal/schemas.ts:105`). The function is `readTag`, a verb, per the naming rule.
- **C6. `value` is encoded with `showCodec(parts)` (`internal/view.ts`), the same codec `define` puts in `data` (95%).**
  The view plan's handoff says so; a second codec could drift.
- **C7. A typed failure is still reported to the app's `ErrorReporter` once (90%).** `bootLife` reports it before it
  answers `dropped` (`internal/process.ts`, `step`); the runner adds the entry beside the report, never instead of it.
- **C8. No metadata on output entries (80%).** The writer's pid is derivable from the journal and the facts stream,
  so nothing is lost by leaving it out; the app's Ledger middleware, where it stamps `trace`, still applies. The body is
  3225's settled `Shown` / `Refused`, unchanged.
- **C9. kalfa ships no admission for `outputs/` (90%).** 3334's direction: kalfa is a library; who may append where is
  the app's policy through the general hook 3334 designs. The how-to says only the runner should write there.

## Look first: what was read

- `AGENTS.md`, the plan skill, `.agents/skills/plan/references/design.md`.
- Ticket 3226 and its note; 2146's comments and follow-ups 3343, 3344, 3345, 3346, 3353 (none touches outputs; 3353's
  retry-forever loop is why doubt 2 picks a defect); 3334's direction and its second comment; the map 3179 and both
  parent answers.
- `.kalfa/quests/view-protocol-PLAN.md` ("What later tickets need from this one", Findings 3 and 4) and
  `.kalfa/quests/cloudflare-runner-PLAN.md` ("3226's outputs stay out: the wake computes each step's `Labelled` ... and
  drops it. 3226 adds the writer at that one spot").
- Code at `1511e7923`: `kalfa/program/src/cloudflare/internal/runner.ts` (`lifeOnce` drops each `Labelled`),
  `hosted.ts` (the row's `cursor` hint), `internal/process.ts` (`Labelled`, `bootLife`, `Life`, `outputs`, `settle`),
  `internal/view.ts` (`showCodec`), `ViewEntry.ts`, `ViewPage.ts`, `view.ts`, `internal/streams.ts`,
  `internal/ledgerFacts.ts` (`appendFact`, `unavailable`), `internal/ledgerInbox.ts` (`deliveryOf`), `Step.ts`
  (`DeliveryId`), `InboxLedger.ts` and `ViewAdmission.ts` (both pass any stream not under `inbox/`),
  `Runner.test-support.ts` (the world, its `Trouble`, its `hold`), `Runner.test.ts` (R1's script generator),
  `Runner.integration.test.ts` (C0 to C8).
- `@kalfa/ledger` at `1511e7923`: `Ledger.ts` (`RemoteLedger.append` fails `Refusal | Failure`), `Errors.ts`
  (`Refusal = BadEntry | IdReused | TooBig | AdmissionRefused | RevisionConflict`), `EntryId.ts` (`child` hashes past
  the limit).
- `effect` 4.2.0 from `pnpm-workspace.yaml`'s catalog: `Cause.findError`, `Cause.isFailReason`, `Schema.toCodecJson`.
- Decisions 0009, 0076, 0078, 0090, 0098, 0110. Settled search: `rg -il` over `.kalfa/decisions .kalfa/glossary
  .kalfa/patterns .kalfa/runbooks` for "shown entr|refused entr|output stream|outputs/" (no hits) and
  "idempot|resend|same id" (0052, 0073, 0076, 0078; 0078 is the one that rules here).
- Docs: `kalfa/program/docs/` reference `streams.md`, `view.md`, `cloudflare.md`; explanation `about-views.md`,
  `about-the-cloudflare-runner.md`; how-to `run-a-page-loop.md`, `run-programs-on-cloudflare.md`,
  `handle-step-errors.md`. `kalfa/program/GLOSSARY.md`. `.changeset/README.md` and
  `.changeset/kalfa-program-first-release.md`.

## How others do it

- **Elm.** `view : Model -> Html msg` is a pure read of the Model after each `update`; an `update` that fails is the
  program's own `Result` in the Model, not a side channel. A `shown` is that read, kept as data. Elm draws the init
  Model at once (doubt 1). (Elm guide, "The Elm Architecture", recalled.)
- **Erlang/OTP.** A `gen_server` answers each call with `{reply, Reply, State}` or `{reply, {error, Reason}, State}`;
  the caller matches the reply to its own request by the ref it made (`gen_server:call` monitors and tags the request).
  A page minting the press id and an output naming it is that ref. A crash between state change and reply loses the
  reply; OTP leaves it to the caller's timeout. We have the journal, so we can do better (C4). (OTP design principles,
  gen_server, recalled.)
- **Phoenix LiveView.** Each client event carries a `ref`; the server's diff acknowledges it, and the client keeps the
  element "loading" until then (`phx-ref`, `phx-click-loading`). That is "waiting until a `shown` lists my press".
  (LiveView JS interop docs, recalled.)
- **Event sourcing.** A read model is a projection of the event log with a checkpoint; a catch-up subscription resumes
  from the checkpoint, at least once, so the projection writes must be idempotent (EventStoreDB docs, "Catch-up
  subscriptions" and "Checkpointing", recalled). The transactional outbox (microservices.io, "Transactional outbox")
  is the other known way, and it needs the state change and the outgoing message in one transaction. Ours cannot: the
  journal save and the output append are two calls to the Ledger object (decision 0090). So C4 is the projection's
  way, with entry ids as the idempotency key.
- **Effect.** `ErrorReporter` hears one error object once (the package's own docs, `handle-step-errors.md`), which is
  why 3243 put refusals on the `Labelled` stream instead; this plan writes from that stream.
- Helpers looked for: `appendFact` (`internal/ledgerFacts.ts`) is the shape to copy; `child` (`@kalfa/ledger`) makes
  the ids; `unavailable` maps Ledger failures; `showCodec` encodes; `classOf` covers the non-tagged case. Nothing on
  npm is needed.

## The shape

### Streams (`src/internal/streams.ts`)

```ts
/** Where a process's output entries are kept: `outputs/<process name>`, the kind first, then the process name whole. */
export const OUTPUTS = "outputs/";

/** A process's output stream. The view entry exports it; it imports nothing, so a page may import it. */
export const outputStream = (name: string): string => `${OUTPUTS}${name}`;
```

`view.ts` re-exports `outputStream` under a new `@category streams`. The parameter is `string`, not `Name`, because a
page holds the pane id as text and `Name` lives in `internal/schemas.ts`, which the view rule may import, but the page
would then need `Process.Name.make` first; the inbox how-to writes `inbox/board` as text too. (Sketch; the builder may
take `Name` if the view's lint rule and V13 stay green.)

### `Life` gains the current output (`src/internal/process.ts`)

```ts
interface Life {
  // ... as today
  /** The output of the Model as it stands, encoded nowhere: none for a program with no outputs. */
  readonly present: Effect.Effect<Option.Option<unknown>, unknown, unknown>;
}
```

`outputs(answers)` inside `bootLife` is split: `present` reads the value (the same `StepBuffer` over
`live.getState().states`, the same `program.outputs` span), and `outputs` maps it to the `Labelled` it gives today.
`runLife` and the public run call do not change.

### The writer (`src/cloudflare/internal/outputs.ts`, new)

```ts
// Sketch.
import { child, EntryId, EntryName, IdReused, type RemoteLedger, Revision } from "@kalfa/ledger";
import { Cause, Effect, Option, Schema, Stream } from "effect";

/** The tag a `refused` entry names: the first typed failure's string `_tag`, else an `Error`'s `name`, else its `typeof`. Pure. */
export const readTag = (cause: Cause.Cause<unknown>): string;

/** What one process's life writes to its output stream. None of it runs for a program with no outputs (doubt 3). */
export interface Outputs {
  /** Appends each end in order: `shown` under `shown:<id>`, `refused` under `refused:<id>`. */
  readonly write: (ends: ReadonlyArray<Labelled>) => Effect.Effect<void, ProgramUnavailable>;
  /**
   * At boot: the inbox entries past `from` up to the Model's cursor that `recovered` did not answer get one `shown` of the
   * current Model, under `shown:<last of them>`. None when the gap is empty.
   */
  readonly catchUp: (from: number, life: Life, answered: ReadonlySet<DeliveryId>) => Effect.Effect<void, ProgramUnavailable>;
}

export const outputsOn = (ledger: RemoteLedger["Service"], process: Name, parts: Parts): Outputs;
```

How one append ends:

| Ledger answers                                               | The writer                                                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `Placed`                                                     | goes on                                                                                                                         |
| `IdReused`                                                   | goes on: the entry under that id is there (C3)                                                                                  |
| `Unreachable`, `StorageFailed`                               | fails `ProgramUnavailable`: `faultOf` reads it as `unavailable`, the row keeps its cursor, a wake `retry` later catches up (C4) |
| `BadRow`                                                     | fails `ProgramUnavailable` with it: `faultOf` reads it as a defect, as today                                                    |
| `AdmissionRefused`, `TooBig`, `BadEntry`, `RevisionConflict` | dies with the refusal: a defect, one `exited` fact naming its class (doubt 2)                                                   |

A shown value that its own schema refuses on encode dies too: the program showed a value its own `outputs` refuses.

### The runner (`src/cloudflare/internal/runner.ts`, `lifeOnce`)

Before, each `Labelled` is dropped:

```ts
yield * life.recovered;
yield * life.fireDue;
// ...
yield * life.handle(deliveryOf(entry, { inbox: true }));
yield * life.fireDue;
```

After:

```ts
const outputs = outputsOn(ledger, row.process, parts);
const recovered = yield * life.recovered;

yield * outputs.write(recovered);
yield *
  outputs.catchUp(Math.max(row.cursor, floor), life, new Set(recovered.map((end) => end.answers)));
yield * outputs.write(yield * life.fireDue);
// ...
yield * outputs.write(yield * life.handle(deliveryOf(entry, { inbox: true })));
yield * outputs.write(yield * life.fireDue);
```

`lifeOnce` takes `row: Live`'s cursor through its caller; `serveLive` already passes the row it last put. `finish`
(a start) runs no step, so it writes nothing (doubt 1). `hosted.ts`'s comment on `cursor` adds what it now promises:
"every end of a step up to it is on the output stream".

### Entries, from 3225 (unchanged)

```ts
export const Shown = Schema.TaggedStruct("shown", {
  answers: Schema.Array(DeliveryId),
  value: Schema.Json,
});
export const Refused = Schema.TaggedStruct("refused", {
  answers: DeliveryId,
  error: Schema.String,
});
```

The writer encodes the body with `Schema.encodeSync(Schema.toCodecJson(OutputEntry))` and sets the entry's Ledger
`type` to the `_tag`, as `ViewEntry.ts` says.

## One value, traced

Pane `board-1` on the runner, row `{ cursor: 3, floor: 0 }`. A page mints `7f3a`, appends `refresh` to `inbox/board-1`
under it (revision 4).

1. The Ledger wakes the runner; `serveLive` asks `wait(place, "inbox/board-1", 3)` and gets `Ready`.
2. `lifeOnce` boots the life; `recovered` is `[]`; `life.cursor()` is 3, equal to the row's, so `catchUp` reads
   nothing.
3. It reads entry 4, `handle` runs the step, which ends well: `[{ _tag: "shown", answers: "7f3a", value: <Columns> }]`.
4. `write` appends to `outputs/board-1` under `shown:7f3a`, type `shown`, body
   `{ _tag: "shown", answers: ["7f3a"], value: <Columns' JSON form> }`.
5. `fireDue` gives `[]`. The row is put with `cursor: 4`.
6. The page hears the entry, `decodeEntry(boardView)` gives the columns, `heard` drops `7f3a` from `waiting`.

The same press with the append in step 4 failing `Unreachable`:

4'. `write` fails `ProgramUnavailable`; the life ends `unavailable`; the row keeps `cursor: 3`; the alarm is now plus
`retry`. The page shows `7f3a` waiting.
5'. The next wake boots the life: the journal holds step 4, so `life.cursor()` is 4 and `recovered` is `[]` (the step
was confirmed). `catchUp(3, ...)` reads `inbox/board-1` after 3 up to 4: `[7f3a]`. It appends `shown:7f3a` with
`answers: ["7f3a"]` and the current columns. If the first append had been kept and only its answer lost, the body is
the same, so the Ledger gives the first answer; with another body it answers `IdReused`, which counts as written.
6'. The page hears it; `7f3a` is answered.

Had the step failed with `HostUnavailable`, step 4 appends `refused:7f3a` with
`{ _tag: "refused", answers: "7f3a", error: "HostUnavailable" }`, the app's `ErrorReporter` heard the failure once, and
`heard` sets the page's refusal; the board's `data` stays the last good columns.

## Generators

- **(a) scripts:** R1's script generator (`Runner.test.ts`, `scripts`) over the new `shower` program (the counter's
  body plus outputs), with a third message, `fail`, beside `add` and `arm`: appends to up to three names, lost wakes,
  wakes of every cause, clock moves, resets and cuts inside a step. Press ids from (d).
- **(b) faults on the output stream:** with (a), one of: the k-th append to `outputs/` fails `Unreachable` or
  `StorageFailed`; the k-th is kept and then answered `Unreachable` (the lost answer); the k-th is held, then the place
  is reset (a wake cut between the journal save and the append); plus the world's existing `Fails` at any call.
- **(c) typed errors:** a `Schema.TaggedError`; a plain object with a string `_tag`; an object whose `_tag` is a
  number; an `Error` subclass with its own `name`; a bare string; a number; `undefined`; and a `Cause` with two `Fail`
  reasons (the first one names it).
- **(d) delivery ids:** 1 to 255 characters of `[A-Za-z0-9_.:-]`, with lengths at 1, 249, 250 and 255 drawn often,
  and `timer:<ref>` ids from the timers (a). Every id passes `DeliveryId`, so it reaches `child`.
- **(e) refusals of an output append:** an app admission that refuses `outputs/` (`AdmissionRefused`), and a shown
  value past the Ledger's `TooBig` limit. Each passes every earlier check (the step ended well, the value encodes).
- **(f) programs:** `shower` (outputs, with a `DateTimeUtc` field set from the total, so the JSON form differs from the
  value), and `counter` (no outputs).

## Laws

Unit laws run in Node on the runner's stand-in world (`Runner.test-support.ts`: one memory Ledger, TestClock, no
workerd, no port). Run each by path from `kalfa/program`, never a bare `vitest run` or a folder:
`nice -n 15 pnpm exec vitest run src/cloudflare/Runner.outputs.test.ts`. C9 needs workerd: it runs only in CI, through
`gh workflow run scheduled.yaml --ref umut/t3226-runner-outputs`.

| Law | Kind           | Statement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Inputs                                                                                                                                             | Plant (the wrong rule that turns it red)                                                                                                                                                                                             |
| --- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| O1  | test, property | With no Ledger trouble: after a final drain, `outputs/<name>` of each `shower` holds exactly one entry per step, in step order: for each inbox entry, a `shown` listing only its id when its step ended well, a `refused` with its id and `"Refused"` when it failed typed; for each timer, one entry answering `timer:<ref>`. Each `shown`'s `decodeEntry(view)` value equals the output of the plain fold of the messages up to that step. Each entry's Ledger `type` is its `_tag` and its id is `child(tag, deliveryId)`. A cut step's entry is written once. | (a)(d)(f)                                                                                                                                          | write only inbox steps' ends (drop `fireDue`'s); write the batch's last end alone listing every id; write `value` without `showCodec` (red on the `DateTimeUtc` field); build the id as `` `shown:${id}` `` (red at 250+ characters) |
| O2  | test, property | With any fault of (b) and the world's `Fails`: after a final drain, a page that `sent` every press and `heard` every entry of the stream in order has no waiting press; its `data` is the output of the final Model; no `add` press is named by a `refused`; every entry decodes with `decodeEntry(view)`; the process stays live (no `exited` fact) unless a `boom` killed it.                                                                                                                                                                                   | (a)(b)(d)(f)                                                                                                                                       | no `catchUp`; `catchUp` from the Model's cursor instead of the row's (the gap is always empty); put the row's cursor before the writes                                                                                               |
| O3  | test, scenario | The lost answer: an output append kept and answered `Unreachable`; the next wake's catch-up gets `IdReused` or the first answer, the process stays live, and the stream holds no second entry under that id.                                                                                                                                                                                                                                                                                                                                                      | (b), one fixed run per case, since the id rule has two cases                                                                                       | treat `IdReused` as a defect (red: an `exited` fact)                                                                                                                                                                                 |
| O4  | test, property | A refusal of (e) on an output append: one `exited` fact with the pid and the refusal's class, the row deleted, no retry (no alarm `retry` ahead is set for it), and no entry under that step's id.                                                                                                                                                                                                                                                                                                                                                                | (e)(f)                                                                                                                                             | map every refusal to `ProgramUnavailable` (red: the row stays, retried every `retry`)                                                                                                                                                |
| O5  | test, property | `readTag` of (c) gives the first typed failure's `_tag` when it is a string, else an `Error`'s `name`, else `typeof`. Pure.                                                                                                                                                                                                                                                                                                                                                                                                                                       | (c)                                                                                                                                                | `String(error)`; read `_tag` without the string check (red on the numeric `_tag`); take the last `Fail` reason                                                                                                                       |
| O6  | test, property | A `counter` (no outputs) run through any script of (a), `fail` included, leaves `outputs/<name>` empty, and its typed failures still reach `ErrorReporter` once each.                                                                                                                                                                                                                                                                                                                                                                                             | (a)(f)                                                                                                                                             | write `refused` for every program; skip the report when an entry is written                                                                                                                                                          |
| O7  | test, property | Each typed failure on a `shower` reaches the app's `ErrorReporter` exactly once and is on the stream as one `refused`, in a run with no output faults.                                                                                                                                                                                                                                                                                                                                                                                                            | (a)(f)                                                                                                                                             | write the entry from a reporter instead of the `Labelled` stream (red on a second failure with the same error object)                                                                                                                |
| O8  | test, scenario | `outputStream(name)` is `outputs/` and the name whole, for a name with `/` and `:` in it; `@kalfa/program/view` exports it, and V13's exact export list (`ViewPackage.test.ts`) gains it.                                                                                                                                                                                                                                                                                                                                                                         | no: one string rule and one list, read as they are                                                                                                 | drop the slash (`outputs` + name); export it from `/ledger` only                                                                                                                                                                     |
| O9  | type           | `Life.present` is `Option` of the program's erased output; `Outputs.write` takes `Labelled` only, so a raw output value does not compile in its place.                                                                                                                                                                                                                                                                                                                                                                                                            | no: types                                                                                                                                          | type `write`'s input as `unknown`                                                                                                                                                                                                    |
| C9  | integration    | In workerd, a `RunnerObject` hosting `shower` over the real stub: three presses (`add`, `fail`, `add`) appended through the Ledger, a reset with `ctx.abort` after the first, then the two others: `outputs/<name>` holds `shown`, `refused`, `shown`, in order, each decoding with `decodeEntry`, each answering its press.                                                                                                                                                                                                                                      | no: one platform run; the logic is O1 to O7's, so this only proves the stub carries the bodies and the real Ledger object keeps `outputs/` appends | drop the write in `lifeOnce` (red: the stream is empty)                                                                                                                                                                              |

The stand-in is the proof for every rule; C9 runs because only workerd shows the entry bodies crossing a real object
call and a real `LedgerObject` with the test Worker's admissions letting `outputs/` through.

## Files

| File                                                                                       | What changes                                                                                                                                                       | Product lines expected |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/program/src/internal/streams.ts`                                                    | `OUTPUTS`, `outputStream`                                                                                                                                          | 6                      |
| `kalfa/program/src/internal/process.ts`                                                    | `Life.present`; `outputs` split over it                                                                                                                            | 15                     |
| `kalfa/program/src/cloudflare/internal/outputs.ts`                                         | new: `readTag`, `outputsOn` (`write`, `catchUp`), the refusal table                                                                                                | 110                    |
| `kalfa/program/src/cloudflare/internal/runner.ts`                                          | `lifeOnce` writes each end and catches up; header comment                                                                                                          | 20                     |
| `kalfa/program/src/cloudflare/internal/hosted.ts`                                          | the `cursor` comment says what it now promises                                                                                                                     | 3                      |
| `kalfa/program/src/view.ts`                                                                | export `outputStream`                                                                                                                                              | 6                      |
| `kalfa/program/src/cloudflare/Runner.test-support.ts`                                      | `shower` program, `fail` message; troubles on `outputs/` (fail the k-th, keep then lose the answer, hold then reset); an admission that refuses `outputs/`         | test only, ~120        |
| `kalfa/program/src/cloudflare/Runner.outputs.test.ts`                                      | new: O1 to O4, O6, O7                                                                                                                                              | test only              |
| `kalfa/program/src/cloudflare/outputs.test.ts`                                             | new: O5                                                                                                                                                            | test only              |
| `kalfa/program/src/cloudflare/Outputs.types.test.ts`                                       | new: O9                                                                                                                                                            | test only              |
| `kalfa/program/src/ViewPackage.test.ts`                                                    | O8: the export list gains `outputStream`; the string rule                                                                                                          | test only              |
| `kalfa/program/src/cloudflare/runner-worker.test-support.ts`, `Runner.integration.test.ts` | `shower` in the test Worker; C9                                                                                                                                    | test only              |
| `kalfa/program/docs/reference/streams.md`                                                  | a row for `outputs/<process name>`: written by the Cloudflare runner, `shown` and `refused` under `shown:<id>` / `refused:<id>`; drop "comes with the runner"      | docs                   |
| `kalfa/program/docs/reference/view.md`                                                     | Output entries: who writes them, the ids, the `error` rule (C5), `outputStream`; drop "Nothing on main writes these entries yet"                                   | docs                   |
| `kalfa/program/docs/reference/cloudflare.md`                                               | "A wake" step 3: each step's end is appended to the output stream, and a gap is caught up; failures: a refused output append ends the process                      | docs                   |
| `kalfa/program/docs/explanation/about-the-cloudflare-runner.md`                            | new section "Why an output is caught up, not resent": the two calls, the row's cursor as checkpoint, a lost `refused` read as done                                 | docs                   |
| `kalfa/program/docs/explanation/about-views.md`                                            | replace "not on main yet" lines (two spots) with the runner's part                                                                                                 | docs                   |
| `kalfa/program/docs/how-to/run-a-page-loop.md`                                             | drop the "written by hand" note; read `outputStream(name)`                                                                                                         | docs                   |
| `kalfa/program/docs/how-to/run-programs-on-cloudflare.md`                                  | a short section "Read a pane's outputs", pointing at the page loop, and that only the runner should write `outputs/` (C9)                                          | docs                   |
| `kalfa/program/docs/how-to/handle-step-errors.md`                                          | one line: on the runner, a typed failure is also a `refused` entry                                                                                                 | docs                   |
| `kalfa/program/GLOSSARY.md`                                                                | **Output stream**                                                                                                                                                  | docs                   |
| `.changeset/kalfa-program-first-release.md`                                                | the runner's line gains "and appends each step's output or refusal to the process's output stream" (the 2146 precedent: the private package's one note is amended) | note                   |

## Size

About 160 product lines, 350 test lines, 60 doc lines. Four to six agent hours.

1. Streams, `outputStream` export, `Life.present`, `outputs.ts` with `write` and `readTag`, `lifeOnce` writes each end;
   O1, O5, O6, O7, O8, O9. Lands whole: a runner with outputs and no catch-up.
2. `catchUp`, the `IdReused` rule and the refusal table; the new troubles; O2, O3, O4.
3. C9 in the integration file and test Worker; docs, glossary, the note. Proof run in CI on the branch.

## New words, for `kalfa/program/GLOSSARY.md`

- **Output stream**: the Ledger stream `outputs/<process name>`, where the runner appends a process's `shown` and
  `refused` entries, one per step. _Avoid_: Outbox, feed, render stream, channel.

No other new word: the catch-up entry is a `shown` entry, and the docs say what it answers rather than naming it.

## What later tickets need from this one

- **3334 (who may append where):** fold `outputs/<name>` into the hook; fabrika's policy lets only the runner write it.
  Until then a page can append a forged `shown` (Findings, 1).
- **3184 (push to open pages):** push from `outputStream(name)`; a page that reconnects resumes from the last revision
  it heard (the view plan's Finding 3).
- **3346 (read from a checkpoint):** `catchUp` reads the inbox only when a gap exists, so it adds no read in the common
  path.

## Findings

1. **A page can forge a `shown` today.** Neither admission looks at `outputs/`: `InboxLedger.LiveNameAdmission` and
   `InboxAdmission` both pass any stream not under `inbox/` (`src/InboxLedger.ts:54`, `src/ViewAdmission.ts:60`). So
   any writer that reaches the Ledger object can append a `shown` that answers another person's press. 3334's hook is
   the place; this plan adds no admission (C9).
2. **A press to a process that died waits forever.** A defect writes an `exited` fact and deletes the row; nothing
   writes to the output stream, so the page's press stays waiting. The view protocol has no "this pane ended" entry.
   A follow-up could have the page read `processes/<name>`, or the runner append an `ended` output entry; that is a
   design call for the owner.
3. **Processes hosted by `ProcessLedger.layer` write no output entries.** Only the Cloudflare runner does after this
   plan. The first outside user runs on Cloudflare, so nothing waits on it; a Node host that serves pages would need
   the same writer.
4. **3353's retry-forever start applies to output refusals if they were mapped to `ProgramUnavailable`.** Doubt 2
   avoids it; the start path's own loop stays 3353's.

## What this plan cannot tell us

Nothing was compiled or run. The makers' references (Elm, OTP, LiveView, EventStoreDB, the outbox pattern) are
recalled, not fetched. Whether the memory Ledger's `TooBig` limit is reachable by a test value without a slow run was
not checked; if not, (e) keeps the admission case only and says why. Whether the app's Ledger middleware stamps
`trace` on appends made through the stub (C8) was not traced. A timer step whose output is lost in a gap is not caught
up (the gap is counted in inbox revisions); the next step's output fixes `data`, and no page waits on a timer id.

## Unresolved questions

1. Write a `shown` right after a start's init, Elm's way? Lean no for now, 65%. Owner's: a person sees it.
2. Refused output append ends the process as a defect? Lean yes, 70%.
3. No-outputs program writes no `refused`? Lean yes, 75%.
4. Name `outputStream(name)`, exported from `/view`? Lean yes, 70%.
5. A press to a dead process waits forever (Findings, 2): ticket it? Lean yes, owner picks the shape.
