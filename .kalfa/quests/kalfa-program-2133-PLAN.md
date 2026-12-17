Plancheck-Version: 3

# Plan: @kalfa/program, a quick Tool, whose answer is saved (ticket 2133)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2133, step 2 of the program chain
(https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848). Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 0052 (outside work is a Tool). The branch is stacked on
2129 (https://github.com/kamp-us/tea-fabrika/pull/3246), not merged yet: this plan starts from 2129's code (the durable
log, `runLife`, the laws suite, `step` alone) and from 2127 (Init) and 2130 (delivery id and metadata), both merged.
It lands as one pull request, after 2129.

```ts
import { Journal, Program, Tool } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Context, Effect, Schema, Stream } from "effect";

class Conversation extends Context.Service<
  Conversation,
  {
    readonly post: (
      thread: string,
      text: string,
      key: Tool.Key,
    ) => Effect.Effect<Comment, ThreadLocked>;
  }
>()("app/Conversation") {}

// Declared once. `execute` gets the key as its second argument.
const PostReply = Tool.make("PostReply", {
  parameters: Schema.Struct({ thread: Schema.String, text: Schema.String }),
  success: Comment, // a Schema
  error: ThreadLocked, // a Schema.TaggedError
  execute: ({ thread, text }, key) =>
    Effect.flatMap(Conversation, (c) => c.post(thread, text, key)),
});
// PostReply({ thread, text }) : Effect.Effect<Comment, ThreadLocked, Conversation>

const Ask = Schema.TaggedStruct("ask", { thread: Schema.String, text: Schema.String });

const helper = Program.make("helper").pipe(
  Program.inputs(Ask, function* (ask) {
    const comment = yield* PostReply({ thread: ask.thread, text: `on it: ${ask.text}` }); // use 1, key "tool-1:<delivery id>"
    yield* Replied.update((n) => n + 1);
  }),
);
// helper() needs Journal and Conversation. A step cut after PostReply answered, and run again, gets the saved
// Comment back and `post` is not called again.
```

## Doubts, at the top

None needs the owner: nothing here is seen by a person, runs on the owner's Mac or costs money. Each is a call this plan
takes and builds on; the lead can overrule any. The three under 80% come first.

1. **A tool's type is exactly `Effect<Success, Error, Requirements>`, and a tool used outside a step is a defect at run
   time (70%).** The protocol spells the type as `Effect<Comment, ThreadLocked, Conversation>`, and 2137 spells
   `Process.send` as `Effect<void, NoProcess, Process>`: no step service in either. So a tool reads the step's context
   without naming it, as a state reads its buffer, and a tool in an init or an output dies with
   `tool <name> was used outside a step`. The other way follows 2130's own `Program.Step` precedent: put `Program.Step`
   in the tool's requirements, so a tool in an init or an output does not compile and the run takes it out for a step.
   It catches the mistake at compile time but shows a type the two rulings did not write. The rulings win here; the
   lead can flip it, and only `Tool.ts`'s signature and law U9 change.
2. **The key is unique within one process, as the delivery id is (75%).** The key is built from the step's delivery
   id and the tool use's place in the step. A delivery id is unique among one process's messages, not across
   processes (glossary). So two processes whose tools write to one shared stream could make one key, once 2143 hands in
   inbox entry ids. The fix needs a process name, which arrives in 2136 (step 3 of the chain, after this one). This
   plan keeps the key readable and per process, and hands 2136 and 2137 the job of putting the process name in (see
   "What later tickets need"). The other way, hashing the journal place's key in now, makes every key opaque and still
   is not unique for the memory journal, whose places are counted per app.
3. **A delivery's saved answers are dropped when a later step's answer folds (80%).** tea's idempotent piece says to
   drop a marker once its effect can no longer run again, at its confirmation. The machine never sees a confirmation
   (it is a store write, not a message), so this plan drops a delivery's answers at the next step's answer instead:
   the Model holds the answers of at most the last answered step and the one in flight. That also covers the window
   2129's J7 names (a step's answer kept and its confirmation lost): the rerun still finds its tool answers, so
   `execute` runs once. It rests on tea writing a delivery's confirmation before the next message's admission; law U14
   pins it on the stand-in journal.
4. **tea gets one `pnpm patch`: an Effect cell can put an answer on the log mid-run and wait until it is kept (85%).**
   See "tea's idempotent piece, read". No tea version has an Effect version of the piece, and the piece itself cannot
   give a saved answer back. The patch is the one gap that stops us: tea's Effect engine drops the in-cell `dispatch`
   its Promise engine hands every logged handler. One upstream issue, patch attached, the same day (decision 0046).
   Law P3, which said tea runs unpatched, changes to say every tea patch names its upstream issue.
5. **Calls, not questions (85% or more):** the key is the Ledger's child id of the entry name `tool-<use>` and the
   delivery id, hashed as the Ledger hashes it past 255 characters; answers ride in the Model, as tea's piece says
   ("carry the set as a field of the Model"); each saved answer also records the tool's name and its encoded
   parameters; a rerun whose tool use names another tool, or whose saved answer no longer fits the tool's schema, is a
   defect at that use; a defect or an interrupt in `execute` saves nothing; the tool's span is named with the tool's
   name, as Effect's `Activity` does.

## What changes, in one paragraph

A new `Tool` module: `Tool.make(name, { parameters, success, error, execute })` gives a function from parameters to an
`Effect` typed by the tool's schemas and `execute`'s requirements. Inside a step, each tool use is numbered from 1. The
first time a use runs, the tool builds its key from the step's delivery id and the use's number, runs `execute(params,
key)`, and puts its answer (success, or a typed error the tool lists) on the journal before it returns. A step run again
after a cut finds those answers in the saved Model and gives them back in order, without running `execute`. A defect
saves nothing, so the step runs again whole. Underneath, tea's Effect engine is patched so a step's cell can put an
answer on the log and wait for it. The machine's Model grows from a record of states to `{ states, answers }`.

## How others do it

- **Effect's workflow `Activity`** (installed `effect/src/workflow/Activity.ts`, 4.1.3, read). `Activity.make({ name,
  success, error, execute })`; the engine keys a result by `<executionId>/<name>/<attempt>`
  (`WorkflowEngine.ts`, `activityExecute`), so two uses of one activity name in one workflow share one result: the name
  must be unique per workflow. `idempotencyKey(name)` is the first 32 hex characters of SHA-256 over
  `<executionId>-<name>`. The span is named with the activity's name (`Effect.withSpan(effect, activity.name)`). A
  saved result is encoded with `Schema.toCodecJson` of its success and error schemas. We take the option names, the
  span name and the JSON codec, and number uses instead of naming them, so one tool used twice in a step is two
  answers.
- **Temporal and Restate (from memory, not re-read).** Both replay the body and match each side effect to its history
  or journal entry by its order in the run (Temporal's command sequence, Restate's journal index), and both fail a run
  whose replayed command differs from the history (Temporal's nondeterminism error). Our use number and the name check
  (law U11) are that rule, scoped to one step.
- **Effect's ai `Tool`** (installed `effect/src/ai/Tool.ts`, read). `Tool.make(name, { parameters, success, failure })`
  with `parameters` a Schema, and the handler given apart through a toolkit layer. Decision 0052 keeps the names, says
  `error` for `failure`, and puts `execute` inline; no `toLayer`.
- **tea, our base** (installed 0.31.0, read, and 0.39.0, the newest on npm, unpacked and read). The idempotent piece is
  `idempotentEffect(key, fn)` and `appliedEffects()` in `@demlik/tea/do` (`dist/idempotent-effect-*.d.ts`). See the next
  section. The logged engine loop (`runDeliveries` in `dist/chunk-KTCPNQKB.js`) hands every logged handler a `send`
  that admits a message to the log at once under the id `["answer", <delivery>, <n>]`, folds it after the handler, and
  waits for every such admission before it confirms the delivery. An append under an id the log holds writes nothing
  and answers the kept entry (`append_message` in `dist/chunk-6FYKUEYW.js`).
- **The Ledger in this repo.** `kalfa/ledger/src/EntryId.ts`: an entry id is 1 to 255 of `[A-Za-z0-9_.:-]`; a child id
  is `<name>:<parent>`, or `<name>.h:<base64url SHA-256 of the parent>` when that is longer than 255. The Ledger's
  glossary: the same id with the same body again "keeps nothing new and gets the same answer as the first time". The
  key is built so a tool can be that writer.

## tea's idempotent piece, read

The brief asks whether tea already has an Effect version of it. It does not, in 0.31.0 or in 0.39.0:

- `idempotentEffect(key, fn)` takes `fn: () => Promise<A> | A`; `appliedEffects().run` gives `{ ran: true, result,
  event }` or `{ ran: false, key }`. The second carries no result: a step run again cannot get the saved answer back,
  which this ticket requires. The piece keeps keys, not answers, and leaves where the marker is kept to the host ("carry
  the `AppliedEffects` set as a field of the Model").
- `@demlik/tea/effect` exports nothing idempotent. Its `run` hands a cell `(cmd, ctx)` only: `handlerFor` in
  `dist/chunk-7VSRZHJ5.js` is `(cmd, ctx) => settle(cell, cmd, ctx)`, so the loop's in-cell `send`, which the Promise
  engine's handlers get as their third argument, never reaches an Effect cell. So an Effect cell cannot put anything on
  the log until it returns. Same code in 0.39.0.
- The loop's `send` returns nothing, so even a Promise handler cannot wait until its message is kept, and it numbers
  messages by the order they are sent, so two answers that arrive out of order swap places.

So an Effect version of `idempotentEffect` would not meet the ticket: it would still have no answer to give back and no
way to write mid-cell. What is missing is one engine gap, proved by reading. The patch fills that gap and nothing more;
the rest (numbering uses, saving the answer in the Model, giving it back) is ours, in the shape tea's piece describes.

### The patch (a sketch of its hunks)

`patches/@demlik__tea@0.31.0.patch`, made with `pnpm patch @demlik/tea@0.31.0`:

```ts
// dist/chunk-KTCPNQKB.js, runDeliveries: send takes an optional answer number and returns the admission.
const send = (msg, single = false, part) => {
  // ... unchanged checks ...
  const inputId = messageId("answer", id, part ?? (single ? 0 : ++own.ordinal));
  const turn = admitLogged(msg, "loop", inputId);
  own.admissions.push(turn.admitted);
  turn.folded.catch(reportUndelivered);
  return turn.admitted;
};
// the dispatch handed to interpret passes it through: (msg, part) => send(msg, false, part)

// dist/chunk-7VSRZHJ5.js, start(): the Effect cell's ctx carries the loop's dispatch.
function handlerFor(type) {
  const cell = interpret[type];
  if (cell === void 0) return void 0;
  return (cmd, ctx, dispatch) =>
    settle(cell, cmd, dispatch === void 0 ? ctx : { ...ctx, [answerKey]: dispatch });
}

// exported from @demlik/tea/effect, with its type in dist/effect/index.d.ts:
/**
 * In a cell of a logged run: put `msg` on the log now as this delivery's answer number `part` (1 or more), and succeed
 * once it is kept. A part the log already holds writes nothing. Undefined outside a logged run.
 */
export declare function answerOf<M extends { _tag: string }>(
  ctx: unknown,
): ((msg: M, part: number) => Effect.Effect<void>) | undefined;
```

- A part below 1 is refused (part 0 is the loop's own single answer). A refused or failed admission dies.
- It is additive: a Promise handler that ignores `send`'s return, and an Effect cell that never calls `answerOf`, run as
  before. `next/` uses tea 0.31.0 from the same catalog, so it gets the patch too; nothing there changes behavior.
- The upstream issue, filed in `kamp-us/demlik` by the build the same day with the patch attached: "The Effect engine
  drops a logged cell's in-cell dispatch, so an Effect cell cannot put an answer on the log before it returns", with a
  repro (an Effect cell that needs a mid-run answer, next to the same Promise handler that can). One issue, one gap, as
  the design reference asks. The `pnpm-workspace.yaml` comment above the entry links it.

## Searched first

- `rg -il "tool|idempot|activity|toLayer|key"` and `rg -il "outside work|saved answer"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/*/GLOSSARY.md`. Read: 0052 (the Tool's shape, key,
  no `toLayer`, a defect leaves the step unconfirmed), 0046 (patch tea, file upstream the same day), 1811, 1825, 0090.
  Program's glossary (Tool, Deferred tool, Delivery id, whose _Avoid_ already reserves "key (a tool's)"). The Ledger's
  glossary (Entry id, Child id).
- The protocol's comments on 1765 (Tool ruled, typed `Effect<Comment, ThreadLocked, Conversation>`, on "tea 0.30's
  idempotent-effect piece (`@demlik/tea/do`)"), 1900's answers (`Process.send` is a tool whose key is the entry id),
  the map 3179 and its chain comment (2133 sits beside 2140 in step 2; 2136 is step 3), and tickets 2134, 2136, 2137,
  2140 for what they need from the key.
- Helpers: Effect's `Schema.toCodecJson`, `Digest.layerWebCrypto` with `Digest.sha256` (on the `WebCrypto` reference,
  which `process.ts` already uses to mint ids), `Base64Url` from `effect/encoding`, as the Ledger uses it. tea's own
  `send`. Nothing new from npm, and no `fast-sha256`: the core adds no dependency.

## The shape

### `Tool` (`kalfa/program/src/Tool.ts`, new, exported from the root)

```ts
// A sketch.
/** The key a tool's outside work gets: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, a Ledger entry id as it is. */
export const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/ToolKey"),
);
export type Key = typeof Key.Type;

/** A schema a tool saves with: it needs no service, so any journal can keep it, as a state's schema. */
type Saving = Schema.Codec<any, any, never, never>;

export interface Tool<Name extends string, P extends Saving, S extends Saving, E extends Saving, R> {
  (params: P["Type"]): Effect.Effect<S["Type"], E["Type"], R>;
  readonly name: Name;
  readonly parameters: P;
  readonly success: S;
  readonly error: E;
}

export const make: <const Name extends string, P extends Saving, S extends Saving = typeof Schema.Void,
  E extends Saving = typeof Schema.Never, R = never>(
  name: Name,
  options: {
    readonly parameters: P;
    readonly success?: S;
    readonly error?: E;
    readonly execute: (params: P["Type"], key: Key) => Effect.Effect<S["Type"], E["Type"], R>;
  },
) => Tool<Name, P, S, E, R>;
```

- No `toLayer`, no `handler`: a test fakes the service `execute` requires (decision 0052).
- Parameters are not checked at the call (the types do that); they are encoded for the saved answer, and a value the
  schema cannot encode is a defect of the step.
- The root entry exports `Tool` beside `Program`, `State` and `Journal`, as the protocol's entry list says.

### One tool use (`kalfa/program/src/internal/tool.ts`, new)

```ts
// A sketch. What a step's context holds for its tools, under an internal key, beside the state buffer.
class Uses {
  constructor(
    readonly program: string,
    readonly delivery: DeliveryId,
    readonly saved: ReadonlyArray<Answered>,       // from the Model, for a step run again; [] for a new one
    readonly keep: (answered: Answered) => Effect.Effect<void>, // tea's answerOf(ctx) under the run; a no-op alone
  ) {}
  next = 0;                                         // the last use number given out
}

/** What a tool's Effect does. */
const use = (tool, params, context) => {
  const uses = usesIn(context); // missing: die `tool <name> was used outside a step`
  const n = ++uses.next;        // taken when the use starts, so a use's number never depends on when it answers
  return Effect.gen(function* () {
    const key = yield* keyFor(n, uses.delivery);
    const saved = uses.saved.find((a) => a.use === n);
    if (saved !== undefined) {
      if (saved.tool !== tool.name) return yield* Effect.die(new Error(
        `program ${uses.program}: step ${uses.delivery} used tool ${tool.name} where its first run used ${saved.tool}`));
      yield* uses.keep(saved);                       // the same id again: tea writes nothing, and keeps tea's ids in step
      return yield* fromSaved(tool, saved);          // decode; a saved answer that no longer fits is a defect here
    }
    const exit = yield* Effect.exit(tool.execute(params, key));
    const answered = yield* toAnswered(tool, n, uses.delivery, params, exit); // only success or a listed error
    if (answered !== undefined) yield* uses.keep(answered);                     // wait until it is on the log
    return yield* exit;                              // a defect or an interrupt goes on, nothing saved
  }).pipe(Effect.withSpan(tool.name, { attributes: { ... } }));
};

/** `tool-<n>:<delivery id>`, or `tool-<n>.h:<base64url SHA-256 of the delivery id>` past 255: the Ledger's child id. */
const keyFor = (n: number, delivery: DeliveryId): Effect.Effect<Key>;
```

- A tool's answer is kept only when `execute` ended with a success or with a failure its `error` schema lists. A failure
  that does not encode with `error` dies, as a state value its schema cannot encode does.
- "Before it returns" is strict: the tool's Effect succeeds or fails only after tea says the answer is on the log.
- The hashed key uses `Digest.layerWebCrypto` (Effect's own, on the `WebCrypto` reference), so it adds no requirement.
  A delivery id is at most 255 characters, so only an id of 249 or more characters with use 1 (fewer with a longer
  use number) takes the hashed form.

### The Model and the machine (`kalfa/program/src/internal/machine.ts`)

```ts
// A sketch of what changes.
const Answer = Schema.Union([
  Schema.TaggedStruct("success", { value: Schema.Json }),
  Schema.TaggedStruct("failure", { error: Schema.Json }),
]);
/** One tool use's answer, as the log keeps it. */
const Answered = Schema.TaggedStruct("answered", {
  id: Id,
  use: Schema.Int /* >= 1 */,
  tool: Schema.String,
  params: Schema.Json,
  answer: Answer,
});
const Model = Schema.Struct({
  states: Schema.Record(Schema.String, Schema.Json),
  answers: Schema.Record(Schema.String, Schema.Array(Answered)), // by delivery id
});
// update:
//   answered: add it under answers[id], replacing one with the same use (a resend folds to the same value)
//   step_ok:  fold writes into states; answers = { [id]: answers[id] } when present, else {}   (doubt 3)
//   step_err: answers as step_ok
//   init_ok:  fold writes into states
// the step Cmd's input takes model.states; the log's message reader takes Answered too
```

### The run (`kalfa/program/src/internal/process.ts`) and the step (`internal/step.ts`)

- The `step` cell takes tea's `ctx` and builds its `Uses`: `keep` is `answerOf(ctx)` (missing: a defect, since every
  run is logged), and `saved` is the Model's `answers[id]` when the step is a recovered one (`booting`), else `[]`. A
  new step has nothing saved, so the fast path reads nothing.
- The Model is read through the handle `run` gave, held in a `Deferred` the life completes right after `run` returns,
  so a cell that runs at boot never reads it before it exists.
- `runStep` provides the `Uses` in the step's context next to the buffer and `Program.Step`. An init gets none, so a
  tool there dies (doubt 1).
- Outputs read `getState().states`.

### One step alone (`kalfa/program/src/internal/alone.ts`)

`step(program, message)` gives the step a `Uses` with nothing saved and a `keep` that does nothing (there is no
journal). So a tool runs its `execute` once per use with the key of the step's new delivery id, and a test fakes it by
providing the service it requires.

## One value traced

The `helper` program above, one process, two lives on one `Journal.layerMemory` place. The message is
`deliver(Ask.make({ thread: "t1", text: "hi" }), { id: "press-7f3a" })`.

1. Life 1 admits the message, folds it into one `step` Cmd, owed as tea delivery 1, with input
   `{ states: {}, id: "press-7f3a", ... }`.
2. The cell runs. Its `Uses` has nothing saved. The body yields `PostReply({ thread: "t1", text: "on it: hi" })`: use 1,
   key `tool-1:press-7f3a`. `execute` calls the fake `Conversation.post`, which returns `Comment { id: 42 }`.
3. The tool encodes it and calls `keep`: tea admits `{ _tag: "answered", id: "press-7f3a", use: 1, tool: "PostReply",
   params: { thread: "t1", text: "on it: hi" }, answer: { _tag: "success", value: { id: 42 } } }` under the log id
   `["answer", 1, 1]`. Once the append lands, the tool returns the `Comment` to the body.
4. The body waits on a `Deferred`; the test interrupts the fiber. Delivery 1 has no step answer and no confirmation.
5. Life 2 reads the log: the `answered` message is admitted but not folded, so boot folds it: Model
   `{ states: {}, answers: { "press-7f3a": [use 1] } }`. Delivery 1 is still owed, so it runs again before `ready`.
6. The cell is a recovered one: `saved` is `[use 1]`. Use 1 is `PostReply`, the same name; `keep` sends the same message
   again under `["answer", 1, 1]`, which writes nothing; the answer decodes to `Comment { id: 42 }`. `post` is not
   called. The span `PostReply` says `kalfa.program.saved: true`.
7. The body writes `Replied` to 1 and ends. Its answer goes under `["answer", 1, 0]`, folds `states: { replied: 1 }`,
   and keeps `answers["press-7f3a"]`. The delivery is confirmed. The output shows once.
8. The next message's step answer drops `answers["press-7f3a"]`. Counts: `post` ran once; the body ran twice.

## Generators

Each law draws from Effect's `Arbitrary` with a fixed seed, as 2129's laws do. A drawn run is a list of messages, each a
list of tool uses and state operations and how the step ends, plus where each life is cut. Two test tools: `Count`
(success `Schema.Finite`, error `Busy`) and `Stamp` (success `Schema.Date`, whose encoded form is not JSON). A fake
outside service counts each `execute` by key and keeps what it was sent under the key with the Ledger's resend rule.

- **(t) cut after j answers:** life 1 is cut inside step k after j of its m tool uses answered (0 ≤ j ≤ m, m from 1
  to 4), while the body waits on a `Deferred`.
- **(u) typed errors among the answers:** some answered uses ended with `Busy`, and the body caught it and went on.
- **(w) two cuts in one step:** life 1 is cut after j answers, life 2 after j' > j, and life 3 ends the step. It passes
  the save and the reread, and reaches tea's answer ids: a fresh use after saved ones must not take a saved one's id.
- **(c) out of order:** two uses of one tool run side by side (`Effect.all` with concurrency 2) and the second
  answers first; then the cut. It reaches the use numbering.
- **(x) a defect after the outside write:** `execute` writes to the fake service, then dies, on its first run only.
- **(y) delivery ids:** drawn on the allowed letters, 1 to 255 long, one in five 249 or longer, so the hashed form is
  reached.
- **(z) a shared prefix:** pairs of delivery ids that share their first 250 characters and differ after. It passes the
  pattern and the length check and reaches the hash.
- **(m) another tool at a saved use:** life 2's program uses `Stamp` where life 1's used `Count` at the same use.
- **(s) a saved answer that no longer fits:** life 2's `Count` declares success `Schema.String` over a saved number.
- **(l) a lost confirmation:** 2129's stand-in text journal that refuses the append carrying step k's confirmation,
  and step k used tools.
- **(o) outside a step:** a tool yielded in an init, and one yielded in an output (with no requirements, so it
  compiles), and one run as plain code.

## Laws

Every law runs in memory on every pull request. None is host-only: the journal is memory, every stop is plain Effect,
and the outside side is a fake service. "Expected" is a plain fold with no tea, as in 2129. Counts are kept outside the
journal, keyed by the tool key.

| Law                                                                                                                                                                                                                                                                                                                                                                                                           | Kind           | Generator                                                 | Plant                                                                                                                                                                                                                                                                                               | Where                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| U1, a saved answer is given back, not done again: for every drawn run, across all lives, `execute` runs exactly once per key; each saved use gives the same success value or typed error its first run gave; the states after the step equal `expected`. In the suite, so every journal passes it. 100 runs                                                                                                   | test           | Effect Arbitrary: (t), (u), (w), (c)                      | never call `keep` (do not save): (t) red, `execute` runs twice; number tea's ids by send order, not by use: (w) red, the third life runs a use again; take the use number when the answer comes: (c) red, two uses swap answers; save the plain encoded form, not `toCodecJson`: (t) red on `Stamp` | kalfa/program/src/laws/journal.ts                                 |
| U2, a typed error is saved and given back: within U1's runs, a use that failed `Busy` fails `Busy` again on every rerun, and `execute` does not run                                                                                                                                                                                                                                                           | test           | through U1: (u)                                           | save only successes: (u) red                                                                                                                                                                                                                                                                        | kalfa/program/src/laws/journal.ts                                 |
| U3, a defect saves nothing: for every drawn run, a use whose `execute` died runs `execute` again on the step's rerun with the same key, and the fake service holds one entry for that key (a resend)                                                                                                                                                                                                          | test           | Effect Arbitrary: (x)                                     | save the defect as an answer: (x) red, the rerun gets no second run; mint a new key per run: (x) red, two entries                                                                                                                                                                                   | kalfa/program/src/Tool.test.ts                                    |
| U4, the key is the same for the same use and differs for another: for every drawn run, the key at use n of delivery d is the same in every life and every rerun; keys differ across (d, n) pairs in one process; it equals `tool-<n>:<d>` when that is 255 or fewer characters, else `tool-<n>.h:` and 43 base64url characters. 200 runs                                                                      | test           | Effect Arbitrary: (y), (z), (t)                           | key from a new UUID: (t) red; cut a long key at 255 instead of hashing: (z) red, two ids give one key; key from tea's number for the delivery: red, it is not the delivery id                                                                                                                       | kalfa/program/src/Tool.test.ts                                    |
| U5, the key is a Ledger entry id as it is: for every drawn key, it matches `^[A-Za-z0-9_.:-]{1,255}$` and decodes with `Tool.Key`; the core names no Ledger package                                                                                                                                                                                                                                           | test, scenario | Effect Arbitrary: (y), (z)                                | hash to hex with `+`/`/` base64: (z) red; import the Ledger: P1 red                                                                                                                                                                                                                                 | kalfa/program/src/Tool.test.ts, kalfa/program/src/Package.test.ts |
| U6, a tool that appends under the key gets a resend: on the fake service with the Ledger's rule (same id, same body: same answer, nothing new), every drawn run with cuts and defects leaves one entry per tool use                                                                                                                                                                                           | test           | Effect Arbitrary: (t), (x)                                | key includes the run count: red, two entries                                                                                                                                                                                                                                                        | kalfa/program/src/Tool.test.ts                                    |
| U7, a test fakes a tool with its service: `step(helper, ask).pipe(Effect.provideService(Conversation, fake))` runs `post` once with key `tool-1:<the step's id>`; a full run takes the same fake; `Tool` exports no `toLayer`                                                                                                                                                                                 | test, scenario | none: one fixed program, the point is the requirement     | require a handler layer: red; export `toLayer`: P2 red                                                                                                                                                                                                                                              | kalfa/program/src/Tool.test.ts, kalfa/program/src/Package.test.ts |
| U8, each tool use makes a span named for the tool, under the step's: for every drawn run, each use's span is named with the tool's name, is a child of that run's `program.step` span, and carries `kalfa.program.name`, `kalfa.program.tool`, `kalfa.program.delivery`, `kalfa.program.key`; a saved use's span carries `kalfa.program.saved: true` and no other does; no span holds parameters or an answer | test           | Effect Arbitrary: (t)                                     | name the span `program.tool`: red; start the span outside the step's context: red, wrong parent; set `saved` on every use: red                                                                                                                                                                      | kalfa/program/src/Tool.test.ts                                    |
| U9, types: `PostReply({ thread, text })` is `Effect<Comment, ThreadLocked, Conversation>`; wrong parameters do not compile; `execute`'s key is `Tool.Key`; a schema that needs a service does not compile; a step that yields it adds `Conversation` to the run's requirements and `ThreadLocked` to the step's errors                                                                                        | type           | type                                                      | type `execute`'s key as `string`: red; let `R` carry an internal service: the first line red                                                                                                                                                                                                        | kalfa/program/src/Tool.types.test.ts                              |
| U10, a tool outside a step dies: in an init the start ends with the defect `tool <name> was used outside a step`; in an output and in plain code the same                                                                                                                                                                                                                                                     | test           | (o)                                                       | give init a `Uses`: (o) red                                                                                                                                                                                                                                                                         | kalfa/program/src/Tool.test.ts                                    |
| U11, a rerun that uses another tool is a defect: for every drawn run, life 2's step ends the process with `program <program>: step <id> used tool Stamp where its first run used Count`, and neither tool's `execute` runs at that use                                                                                                                                                                        | test           | Effect Arbitrary: (m)                                     | skip the name check: (m) red, `Stamp` decodes `Count`'s answer or dies on the wrong message                                                                                                                                                                                                         | kalfa/program/src/Tool.test.ts                                    |
| U12, a saved answer that no longer fits is a defect at its use: for every drawn run, life 2 starts, uses before it give their saved answers, and that use ends the process with a defect whose cause is the schema issue                                                                                                                                                                                      | test           | Effect Arbitrary: (s)                                     | decode every saved answer at boot: (s) red, the start fails; return the raw JSON: (s) red                                                                                                                                                                                                           | kalfa/program/src/Tool.test.ts                                    |
| U13, answers are dropped once a later step answers: for every drawn run of several steps with tools, the Model after each step's answer holds answers for that step only; a step with no tools leaves none                                                                                                                                                                                                    | test           | Effect Arbitrary: (t) without cuts                        | never drop: red; drop every answer at each step answer: U14 red                                                                                                                                                                                                                                     | kalfa/program/src/internal/answers.test.ts                        |
| U14, a step answered but not confirmed keeps its tool answers: on the stand-in journal, life 1's step k answered and lost its confirmation; life 2 runs step k's body again, every use gets its saved answer, and `execute` ran once per key                                                                                                                                                                  | test           | Effect Arbitrary: (l)                                     | drop a delivery's answers when its own answer folds: (l) red, `execute` runs twice                                                                                                                                                                                                                  | kalfa/program/src/internal/recovery.test.ts                       |
| U15, the patched engine keeps an answer before the tool returns: a cell's `answerOf(ctx)(msg, n)` succeeds only after the stand-in text journal holds the line with id `["answer", <delivery>, n]`; the same part again writes nothing; part 0 is refused                                                                                                                                                     | test           | Effect Arbitrary: n from 1 to 5, a resend drawn on or off | drop the patch's wait (return before the append): red, the line is missing when the tool returns; let part default to send order: red                                                                                                                                                               | kalfa/program/src/internal/answers.test.ts                        |
| J1 to J10, A1, A2, T1, R and S laws of 2126 to 2130, unchanged in meaning: the Model's states move under `states`, and the recording journal reads them there                                                                                                                                                                                                                                                 | test           | as before                                                 | as before                                                                                                                                                                                                                                                                                           | as before                                                         |
| P2, changed: the root exports exactly `Program`, `State`, `Journal` and `Tool`; `Tool` exports exactly `make`, `Key` and its types; `Tool.ts` holds none of the engine's words                                                                                                                                                                                                                                | scenario       | scenario                                                  | export `toLayer`: red; name `Cmd` in `Tool.ts`: red                                                                                                                                                                                                                                                 | kalfa/program/src/Package.test.ts                                 |
| P3, changed: each entry for the engine in the workspace's patched dependencies has a comment above it that links a `kamp-us/demlik` issue                                                                                                                                                                                                                                                                     | scenario       | scenario                                                  | drop the link from the comment: red                                                                                                                                                                                                                                                                 | kalfa/program/src/Package.test.ts                                 |

## Acceptance criteria and their laws

| Criterion                                                                                       | Laws                                            |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| A yielded tool is typed `Effect<Success, Error, Requirements>`                                  | U9                                              |
| A step cut after the tool answered and run again gets the saved answer, and `execute` runs once | U1, U14, U15                                    |
| A saved typed error is given back the same way                                                  | U2                                              |
| The key is the same across runs of one step, so a tool appending under it gets a resend         | U4, U6, U3                                      |
| The key is a valid Ledger `EntryId` as it is, checked without importing the Ledger              | U5                                              |
| A test fakes a tool by providing its service; no `toLayer`                                      | U7, P2                                          |
| No Effect version in tea: a `pnpm patch` with an upstream issue, patch attached, the same day   | U15, P3, and the issue link in the pull request |
| Each tool use makes a span named for the tool, under the step's span                            | U8                                              |

## What later tickets need from this

- **2134 (deferred tool):** reuse the use numbering, the key and the `answered` message. A deferred tool's hand-off is
  a use; its later answer arrives as an input, with tea's `owed()` and `answerTo`, which the patch does not touch.
- **2136 (process names) and 2137 (`Process.send`):** put the process name into the key (doubt 2), for example as the
  Ledger child of a hashed process name, before `Process.send` uses the key as an inbox entry id. Changing the key then
  changes the key of a step that is cut across that deploy; nothing keeps a ledger journal until 2140, so no saved key
  changes if 2136 lands before a ledger journal is used for real.
- **2140 (the journal on the ledger):** tool answers are messages on the process's own log, so they need nothing new;
  U1 is in the suite it calls. Its own entry ids come from "the step's key plus a fixed name": the delivery id is that
  key at the step level, and a tool's key is a child of it.
- **The bump off tea 0.31.0** (3189's note, for effect 4.2): carry the patch to that version, or drop it if the
  upstream issue has landed.

## Files

| File                                        | Owner      | Product lines expected  | What                                                                                        |
| ------------------------------------------- | ---------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| patches/@demlik__tea@0.31.0.patch           | build, new | 40 (patch)              | `send`'s answer number and returned admission; the Effect cell's `answerOf`; its type       |
| pnpm-workspace.yaml                         | build      | 4                       | the patch entry, with a comment linking the upstream issue                                  |
| pnpm-lock.yaml                              | build      | generated               | the patch hash                                                                              |
| kalfa/program/src/Tool.ts                   | build, new | 70                      | `make`, `Key`, `Tool`, doc comments                                                         |
| kalfa/program/src/internal/tool.ts          | build, new | 110                     | `Uses`, one tool use, the key, the saved answer's codec, the span                           |
| kalfa/program/src/internal/machine.ts       | build      | 35                      | `Answered`, `{ states, answers }`, the drop rule, the reader                                |
| kalfa/program/src/internal/process.ts       | build      | 25                      | the cell's `Uses` from `answerOf` and the Model, the handle `Deferred`, outputs on `states` |
| kalfa/program/src/internal/step.ts          | build      | 12                      | `Uses` in the step's context                                                                |
| kalfa/program/src/internal/alone.ts         | build      | 8                       | a `Uses` with nothing saved and no journal                                                  |
| kalfa/program/src/index.ts                  | build      | 6                       | export `Tool`                                                                               |
| kalfa/program/src/laws/journal.ts           | laws       | 110 (shipped test code) | U1 and U2 in the suite                                                                      |
| kalfa/program/src/laws/support.ts           | laws       | 140 (shipped test code) | the tools `Count` and `Stamp`, the fake outside service, (t), (u), (w), (c)                 |
| kalfa/program/src/Tool.test.ts              | laws, new  | 300                     | U3 to U8, U10 to U12                                                                        |
| kalfa/program/src/Tool.types.test.ts        | laws, new  | 70                      | U9                                                                                          |
| kalfa/program/src/internal/answers.test.ts  | laws, new  | 130                     | U13, U15                                                                                    |
| kalfa/program/src/internal/recovery.test.ts | laws       | 60                      | U14                                                                                         |
| kalfa/program/src/Program.test-support.ts   | laws       | 10                      | the recording journal reads `states`                                                        |
| kalfa/program/src/Package.test.ts           | laws       | 25                      | P2, P3                                                                                      |
| kalfa/program/README.md                     | build      | 60                      | a Tool section: declare, yield, key, saved answers, spans, testing                          |
| kalfa/program/GLOSSARY.md                   | build      | 12                      | Tool use, Answer, Key; the Tool line                                                        |

## Existing tools

- tea 0.31.0: the logged loop's `send`, `admitLogged`, the log's resend rule; `deliveryIdOf` stays unused. Patched once.
- Effect 4.1.3: `Schema.toCodecJson`, `Schema.Json`, `Digest.layerWebCrypto` and `Digest.sha256`, `Base64Url`,
  `Effect.withSpan`, `Deferred`, `Arbitrary`. Read `node_modules/effect/AGENTS.md` before writing code.
- `@effect/vitest`: `it.effect.prop`, as 2129's laws use it.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Tool use**: one time a step yields a tool. A step's uses are numbered from 1 in the order they start, and a step
  that runs again numbers them the same way. _Avoid_: call, invocation, activity.
- **Answer**: what one tool use ended with, its success or a typed error the tool lists, saved in the journal so a
  step that runs again gets it back. A defect is no answer. _Avoid_: result, response, reply, outcome.
- **Key** (a tool's): the id a tool use hands its outside work, built from the step's delivery id and the use's
  number, so it is the same each time that use runs, and a Ledger entry id as it is. _Avoid_: idempotency key, request
  id, token (a deferred tool's), delivery id.
- **Tool** (changed line): add "A tool used outside a step is a defect."

Code names, not domain words: `Uses` (a step's tool uses), `keep` (put an answer on the journal), `answered` (the log's
message for an answer), `answerOf` (tea's, in the patch). Span attributes `kalfa.program.tool`, `kalfa.program.key` and
`kalfa.program.saved` follow `kalfa.program.name`.

## Settings

None new. The 255-character limit and the key's letters are the Ledger's entry id contract, not a limit to tune. How
many answers the Model holds follows from the drop rule, not from a number.

## What fact is lost if not recorded now

A tool use's parameters and the tool's name exist only when the use runs. Both go in the saved answer now, though only
the name is read (U11): a later reader of a process's journal can see what each step asked of the outside, and the
entries written before a field is added would never get it. The parameters never go on a span.

## Size

About 280 product lines and a 40-line patch, 250 lines of shipped test code in `src/laws/`, and 600 lines of tests. One
agent, about seven hours. The slices, in commit order, each green on its own:

1. The tea patch, P3's change and U15; the upstream issue filed with the patch attached.
2. The Model `{ states, answers }`, `answered`, the drop rule and the reader; every 2126 to 2130 law stays green; U13.
3. `Tool.make`, the key, a tool use on a new step, the span, the root export, and `step` alone: U3 to U10, P2.
4. Saved answers on a rerun: U1 and U2 in the suite, U11, U12, U14.
5. README and glossary.

## What this cannot tell us

- Nothing was built or run. tea's paths were read in the installed 0.31.0 `dist` (`runDeliveries`, `admitLogged`,
  `handlerFor`, `append_message`), not run. If the line folds an in-cell admission before the cell ends after all, U1
  still holds; if tea refuses a second admission under a held id, U1's (w) is red and the patch must answer the kept
  entry instead.
- The drop rule rests on tea confirming a delivery before it admits the next message. That was argued from the code's
  order of writes, not proved; U14 pins the case where a confirmation is lost, not a slow one.
- Whether two uses that start side by side always start in the same order on a rerun depends on Effect's scheduler; (c)
  checks one shape of it.
- Temporal and Restate are cited from memory. No Ledger is used: the resend rule is a fake with the Ledger's documented
  rule.

## Open questions

Each is a call with an answer; the lead can confirm or flip it. None needs the owner.

1. Tool's type without a step service; outside a step is a defect at run time? Yes, 70%: two rulings spell the type.
   Flip: `Program.Step` in R.
2. Key unique per process only; process name added by 2136 or 2137? Yes, 75%.
3. Drop a delivery's answers when a later step answers? Yes, 80%: closes 2129's J7 window for tools.
4. One tea patch (in-cell answer that waits, numbered by use), one upstream issue? Yes, 85%: the read shows no Effect
   version, and the piece cannot give an answer back.
5. Key in the Ledger's child-id form, `tool-<n>:<delivery id>`, hashed past 255? Yes, 85%.
6. Answers in the Model, with the tool's name and encoded parameters? Yes, 85%: tea's piece says the Model.
7. Span named with the tool's bare name, as `Activity`? Yes, 80%: the criterion says "named for the tool".
8. Another tool at a saved use, or a saved answer that no longer fits: a defect at that use? Yes, 90%.
9. P3 rewritten from "tea unpatched" to "each tea patch links its upstream issue"? Yes, 90%: the ticket allows the
   patch.

## Findings

1. **The protocol points at a tea piece that cannot do the job.** 1765's ruling says Tool "sits on tea 0.30's
   idempotent-effect piece (`@demlik/tea/do`)". That piece (`idempotentEffect`, `appliedEffects`) is Promise-only and
   its `ran: false` arm carries no result, in 0.31.0 and 0.39.0 alike (`dist/idempotent-effect-*.d.ts`), so no Effect
   version of it gives a saved answer back. This plan follows the piece's shape (a marker folded into the Model, dropped
   once its effect cannot run again) and patches only the engine gap. The ruling's text may want a note.
2. **2126's law P3 forbids any tea patch,** which this ticket's own criteria allow (`Package.test.ts`, P3, from
   `.kalfa/quests/kalfa-program-2126-PLAN.md`). This plan rewrites it; it is listed here because it blocked a decided
   path, not because it was wrong for 2126.
3. **A patch on `@demlik/tea@0.31.0` reaches `next/` too,** since the catalog pins one tea for both. The patch is
   additive, but every `next/` package that depends on tea is in `turbo --affected` for this pull request, which costs
   CI time on that run.
4. **tea still confirms a cell's answer in a second write** (2129's Finding 1, `runDeliveries`). This plan's drop rule
   works around it for tool answers; the window stays open for a step's own writes (2129's J7). It is a question for
   tea, not filed here.
