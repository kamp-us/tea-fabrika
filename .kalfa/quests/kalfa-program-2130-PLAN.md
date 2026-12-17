# Plan: @kalfa/program, a step's delivery id and metadata (ticket 2130)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2130, step 1 of the program chain
(https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848). Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900. It builds on 2126, 2128, 2724 and 2127 (Init,
https://github.com/kamp-us/tea-fabrika/pull/3230), all merged; their plans are `.kalfa/quests/kalfa-program-212*-PLAN.md`
and `kalfa-program-2724-PLAN.md`. It lands as one pull request. The view protocol ticket,
https://github.com/kamp-us/tea-fabrika/issues/3225, waits on it: per
https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032 point 3, a `shown` output entry lists the
inbox entry ids it answers, using the step's delivery id. A lane for 2129 (journal laws) works in the same package now;
this plan stays out of the journal laws and does not touch `Journal.ts` (`## Working beside 2129`).

```ts
import { Journal, Program } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, Schema, Stream } from "effect";

const Refresh = Schema.TaggedStruct("refresh", {});

const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    const step = yield* Program.Step; // only Tool and other packages' /program entry points do this, in real code
    step.id; // "press-7f3a": the inbox entry id the runner handed in
    step.metadata; // { identity: {...} }: carried, never read by the core
  }),
);
// board() : <E2, R2>(input: Stream<Refresh | Program.Delivery<Refresh>, E2, R2>) => Stream<never, E2, R2 | Journal>
//                                                                                         ^ no Program.Step: the run provides it

// A runner (2143, 2146) hands each inbox entry in with its own id and metadata:
Stream.make(
  Program.deliver(Refresh.make({}), {
    id: Program.DeliveryId.make("press-7f3a"),
    metadata: { identity: {} },
  }),
);
// A plain stream needs nothing: each message gets a fresh id, minted when it arrives, and metadata {}.
Stream.make(Refresh.make({}));
```

## Doubts, at the top

None needs the owner. Each is a call this plan takes and builds on. Three are under 80%, so they come first.

- **C9. The core ties each output to its step's delivery id, inside the package only (70%).** The view protocol's
  runner writes `shown` entries that list the presses they answer, and the prototype's runner joins several steps into
  one `shown`. The runner reads the program's output stream, and a plain `Stream<Out>` cannot say which delivery an
  output follows: a failed step shows nothing, and a recovered step (2129) shows at the next life's start. So
  `internal/process.ts` emits `{ answers, value }` and the public call maps it to `value`. The runner
  (`@kalfa/program/cloudflare`, 2146) is in this package, so it reads the internal form and no public name is added.
  What it costs: about 8 lines and one law, in a file the 2129 lane also edits. The other way is to leave it to 2146;
  I took this one because only the core knows the tie, and a law now keeps 2129's recovered output honest about it.
- **C8. A typed error is reported with the failed step's `Program.Step` in context (75%).** The protocol's runner
  writes a `refused` entry naming the press, from an `ErrorReporter`
  (https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032, "What it costs"). Effect 4.1.3 hands
  each reporter the reporting fiber (`ErrorReporter.ts` line 82), and `Effect.provideContext` sets
  `fiber.context` for its span (`internal/effect.ts`, `updateContext`, lines 2283 to 2289). So the run reports inside
  `Effect.provideService(Program.Step, step)`, and a reporter reads
  `Context.getOption(fiber.context, Program.Step)`. No new API. The other way is a field on a wrapped error, which
  would change the error value the app sees.
- **C11. The public names are `Program.Step`, `Program.DeliveryId`, `Program.Metadata`, `Program.deliver` and the type
  `Program.Delivery` (75%).** `Program.Step` and "delivery id" are the ticket's and the ruling's words. `Delivery` is
  also the name of a kalfa context (`kalfa/delivery/`, landing changes); inside `Program.` it reads plainly, and the
  glossary line says so in its `_Avoid_`. If the lead wants another word, it is a rename in one file.

The rest, at 80% or more:

- **C1. The delivery id is the runner's id when it has one (85%).** A runner hands a message in with
  `Program.deliver(message, { id, metadata })`, so a step fed from an inbox has the inbox entry id as its delivery id,
  exactly, with no prefix. That is how 3225's `shown` entry can list inbox entry ids. A plain value in the stream gets
  a minted id and `{}` metadata, as the ticket says.
- **C2. A minted id is a random UUID from Effect's `WebCrypto` reference (80%).** `(yield* WebCrypto).randomUUID()`,
  with `WebCrypto` from `effect/crypto`: a `Context.Reference` with the global `crypto` as its default, so it adds no
  requirement and a test can swap it. Not tea's `DeliveryId` (a number tea keeps per journal, engine bookkeeping that
  must not show) and not a per-process counter: a counter starts again in a new process under the same name, and
  2133's tool key and 2137's send key are built from the delivery id, so a repeated id is a repeated Ledger entry id,
  which the Ledger takes as a resend and drops (Ledger glossary, **Entry id**). A UUID never repeats in practice and
  leaks no clock.
- **C3. A delivery id has the Ledger entry id's shape (85%).** 1 to 255 of `A-Z a-z 0-9 _ . : -`, branded
  `@kalfa/program/DeliveryId`. An inbox entry id always fits, a UUID fits, and 2133 needs its key to be a valid
  `EntryId` "without importing the Ledger". The core imports no kalfa package, so the pattern is copied, and 2143 (the
  first place that imports both) gets a law that the two agree (`## What later tickets need`). The run checks the id
  when a delivery arrives, since a caller from JavaScript can pass anything; a bad one is a defect of the process.
- **C4. Metadata is `Record<string, Json>`, the Ledger's shape (90%).** Named slots, each owned by one package (Ledger
  glossary, **Slot**). The runner passes `entry.metadata` with no mapping. The core never reads a slot: it carries the
  object to the step. Plain messages get `{}`.
- **C5. `Program.Step` leaves the requirements at `inputs`, not at the run call (85%).** So a step that reads it needs
  nothing more, an init that reads it leaves `Program.Step` in the stream's requirements (the run does not compile
  unless someone provides it), and outputs cannot read it at all (their body is typed to read states only). This is
  Effect's own way: `effect/cluster`'s `Entity` provides `CurrentAddress` to each handler and takes it out of the
  handler's requirements (`cluster/Entity.ts` lines 171 and 729).
- **C6. The id and metadata travel in the machine's `input` message and the `step` Cmd (85%).** So on 2129's durable
  log, a step cut by a crash and run again reads the same delivery id and metadata as its first run. A minted id is
  minted once, when the message arrives, never when the step runs.
- **C7. The core does not drop a message whose id it has seen (80%).** Two deliveries with one id run two steps. Telling
  a resend apart is the inbox reader's job (the 2129 plan says so), and the core would have to remember every id
  forever to do it.
- **C10. The step's span carries `kalfa.program.delivery` (80%).** Record wide: an id is no secret and no message, and
  it lets a trace find a press. The metadata never goes on a span: it holds who sent it.
- **C12. `Journal.ts` is not touched (95%).** Nothing here changes what a journal opens or saves.

## What changes, in one paragraph

A new file, `src/Step.ts`, holds `DeliveryId`, `Metadata`, the `Step` service (`{ id, metadata }`), the `Delivery`
value and `deliver`. `Program.ts` re-exports them, takes `In | Delivery<In>` in the run call, and takes `Program.Step`
out of a step's requirements in `inputs`. When a message arrives, `internal/process.ts` unwraps a delivery (and checks
its id) or mints an id for a plain value, and sends the machine one `input` with the message, id and metadata. The
machine passes them on in the `step` Cmd. `runStep` provides `Program.Step` beside the step's buffer and puts the id on
the `program.step` span. A typed error is reported with the step's `Program.Step` provided. Each output carries, inside
the package, the id of the step it follows.

## How others do it

- **Erlang/OTP.** A plain `!` message has no id and no headers. Where an answer must be tied to its ask,
  `gen_server:call` makes a fresh `make_ref()` on the caller's side and the reply carries it back: the id is minted by
  whoever sends, once, and the receiver matches on it. A runner handing in an inbox entry id is that, and minting for a
  plain stream is the `make_ref()` for a caller that brought none.
- **Elm.** A `Msg` is a plain value; nothing carries an id. Nothing to borrow beyond "the update function reads only
  the message", which is why the id is a service a step asks for, not a second argument every step gets.
- **Effect 4.1.3 (installed).** `effect/cluster`'s `Envelope.Request` carries `requestId`, `headers` and the trace
  beside the payload (`cluster/Envelope.ts` lines 115 to 126), and `Entity` provides `CurrentAddress` per request and
  removes it from the handler's requirements (`cluster/Entity.ts` lines 171, 540, 729). `rpc` does the same with
  `requestId` and `headers`. Program's `Delivery` is the envelope; `Program.Step` is `CurrentAddress`'s pattern.
  `effect/crypto`'s `WebCrypto` reference (`crypto/WebCrypto.ts` line 37) gives a UUID with no new requirement.
- **Kafka and CloudEvents (from memory, not re-read).** A Kafka record carries headers the broker never reads; a
  CloudEvent has a required `id` its producer picks and extension attributes beside the data. Both match "the writer
  picks the id, the carrier never reads the metadata".
- **tea 0.31.0 (installed).** `deliveryIdOf(ctx)` gives a handler its durable delivery number
  (`dist/core-BjsASiJs.d.ts` line 222), and `@demlik/tea/do` says plainly that this number is the sender's bookkeeping,
  and that a dedup key must be "chosen by the domain so the SAME external write resolves to the SAME key"
  (`dist/idempotent-effect-CIft3IKG.d.ts` lines 28 to 33 and 76 to 80). So Program's delivery id is its own, not tea's.
- **In this repo.** The Ledger's `Entry` (`kalfa/ledger/src/Entry.ts`: `metadata` is `Record<string, Json>`) and
  `EntryId` (`kalfa/ledger/src/EntryId.ts`: the pattern C3 copies).

## Searched first

- `rg -il "delivery id|deliveryid"`, `rg -il "metadata slot|sender slot|Identity.sender"` and
  `rg -il "idempoten.*key|message id|envelope"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and
  `.kalfa/runbooks`: no hit. `rg -il "sender|metadata"` over `.kalfa/decisions` found 0026, 0052, 0065, 0069, 0072,
  0075, 0076, 0077, 0081. Read 0052 (a Tool's key, so the outside side can tell a repeat), 0075 (the sender is
  Identity's slot, a `stamped` or `direct` shape) and 0065 (OTP's words); none rules the delivery id's form.
- The rulings: 1765's resolution ("The step's delivery id and metadata are an internal service that only `Tool` and
  `Identity.sender` read"), 1764's ("Metadata: named slots, one per package"; "the reply link and the writer's clock
  to Program"), and 3190's point 3.
- Glossaries: `kalfa/program/GLOSSARY.md` (Step, Message, Input), `kalfa/ledger/GLOSSARY.md` (Entry id, Metadata,
  Slot, Stamp, Child id), `kalfa/delivery/GLOSSARY.md` (the context named Delivery), `kalfa/GLOSSARY.md`.
- The 2129 plan on `origin/umut/t2129-journal-laws`, which says 2130 "can read one of [tea's ids] rather than minting
  its own; that is its call" (C2 answers it) and "telling a resend apart is the inbox's job" (C7).
- Helpers: Effect's `WebCrypto` and `SecureRandom` (`effect/crypto`), `Context.Service`, `Schema.brand`,
  `Schema.isPattern`, `Schema.Json`. Nothing new from npm.

## The shape

### `src/Step.ts` (new; a sketch)

```ts
import { Context, Predicate, Schema } from "effect";

/** The id of the message a step handles: the inbox entry id a runner hands in, or one minted when it arrives. */
export const DeliveryId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/DeliveryId"),
);
export type DeliveryId = typeof DeliveryId.Type;

/** What came with a message beside its body, in slots other packages own. The core carries it and reads none. */
export const Metadata = Schema.Record(Schema.String, Schema.Json);
export type Metadata = typeof Metadata.Type;

/** Inside a step: its delivery id and metadata. Missing everywhere else, so reading it there does not compile. */
export class Step extends Context.Service<
  Step,
  { readonly id: DeliveryId; readonly metadata: Metadata }
>()("@kalfa/program/Step") {}

const DeliveryTypeId = Symbol.for("@kalfa/program/Delivery");

/** A message with its delivery id and metadata, as a runner hands it in. */
export interface Delivery<M> {
  readonly [DeliveryTypeId]: typeof DeliveryTypeId;
  readonly message: M;
  readonly id: DeliveryId | undefined;   // undefined: minted when it arrives
  readonly metadata: Metadata;           // {} when left out
}

export const deliver = <M>(
  message: M,
  options: { readonly id?: DeliveryId; readonly metadata?: Metadata },
): Delivery<M>;

/** Internal: whether a stream value is a delivery. Not exported from the root. */
export const isDelivery = (u: unknown): u is Delivery<unknown> => Predicate.hasProperty(u, DeliveryTypeId);
```

- `Symbol.for`, so two copies of the package still know each other's deliveries.
- `deliver` copies nothing and reads no slot: it keeps the `metadata` object it is given.
- `isDelivery` lives here but is kept out of `Program`'s keys by exporting it from an internal path; the build picks
  the exact spot (for example `internal/delivery.ts` owns the symbol and `isDelivery`, and `Step.ts` imports it).

### `src/Program.ts` (what changes; a sketch)

```ts
export { DeliveryId, Metadata, Step, deliver, type Delivery } from "./Step.ts";

// The run call takes deliveries beside plain messages:
<E2, R2>(input: Stream.Stream<In | Delivery<In>, E2, R2>) =>
  Stream.Stream<Out, E2 | InitError<I>, Exclude<R, State.Any | State.Write> | R2 | Journal>;

// inputs: Program.Step leaves the step's requirements here, so init's and outputs' never lose it.
) => ClashOr<R | Exclude<ServicesIn<Eff>, Step>, Program<Name, Args, M["Type"], Out, E | ErrorsIn<Eff>, R | Exclude<ServicesIn<Eff>, Step>, I>>;
// and the same for the Effect overload, with Exclude<R1, Step>.
```

`outputs` does not change: its body is already typed `Effect<any, never, State.Any>`, so `yield* Program.Step` there
does not compile. `init` does not change: a `Program.Step` it reads stays in `R` and reaches the stream.

### Underneath (`src/internal/`)

```ts
// machine.ts: the input message and the step Cmd carry the delivery.
const Input = Schema.TaggedStruct("input", {
  message: Schema.Unknown,
  id: Schema.String,
  metadata: Schema.Unknown,
});
const Step = Cmd.make("step", {
  input: Schema.Struct({
    message: Schema.Unknown,
    id: Schema.String,
    metadata: Schema.Unknown,
    states: Model,
  }),
  ok: Schema.Struct({ writes: Model }),
  err: [],
});
// update.input: (model, m) => [model, [Step({ message: m.message, id: m.id, metadata: m.metadata, states: model })]]
export const arrival = (message: Message, id: DeliveryId, metadata: Metadata) =>
  Input.make({ message, id, metadata });
```

```ts
// process.ts: one arrival, then the step, then the outputs labelled with the step's id.
const arrive = (
  program: string,
  value: unknown,
): Effect.Effect<{ message; id: DeliveryId; metadata: Metadata }> =>
  isDelivery(value)
    ? value.id === undefined
      ? mint.pipe(Effect.map((id) => ({ message: value.message, id, metadata: value.metadata })))
      : Schema.is(DeliveryId)(value.id)
        ? Effect.succeed({ message: value.message, id: value.id, metadata: value.metadata })
        : Effect.die(
            new Error(
              `program ${program}: a delivery id must be 1 to 255 letters, digits, -, _, . or :`,
            ),
          )
    : mint.pipe(Effect.map((id) => ({ message: value, id, metadata: {} })));

const mint = Effect.map(WebCrypto.asEffect(), (crypto) => crypto.randomUUID() as DeliveryId);

/** Inside the package only: an output and the delivery id of the step it follows. */
export interface Shown {
  readonly answers: DeliveryId;
  readonly value: unknown;
}
// runProcess emits Shown; Program.ts's build maps it to `value` for the public stream.
// classify reports a typed error inside Effect.provideService(Step, { id, metadata }).
```

```ts
// step.ts: the step's context holds its buffer and its Step; the span holds the id.
interface StepInput { readonly message: Message; readonly states: ...; readonly delivery: Step["Service"] | undefined }
// runStep: Effect.provideContext(stepContext(buffer, input.delivery)), and on "program.step" the attribute
// "kalfa.program.delivery": input.delivery.id. Init passes `delivery: undefined`: no Step, no attribute.
```

The ids in the machine are plain `Schema.String` and the metadata `Schema.Unknown`: the machine never reads them, and
the run checked the id before it got there. When 2129 moves messages to their JSON form, the metadata is JSON already
(its type says so); a value passed past the types that is not JSON fails there as a defect, as a message would.

## One value traced

The board above, one process on `Journal.layerMemory`, fed by a runner and then by a plain value.

1. The runner reads inbox entry `press-7f3a` (body `{"_tag":"refresh"}`, metadata `{ identity: { _tag: "stamped",
   ... } }`) and puts `Program.deliver(Refresh.make({}), { id: DeliveryId.make("press-7f3a"), metadata })` on the
   stream.
2. `arrive` sees a delivery, checks `press-7f3a` against the pattern (it fits) and returns it with the same metadata
   object.
3. The loop dispatches `input { message: {_tag:"refresh"}, id: "press-7f3a", metadata }`. The machine answers with
   `step { message, id, metadata, states: {} }`.
4. The step cell runs `runStep` with `delivery: { id: "press-7f3a", metadata }`. Its context holds the buffer and
   `Program.Step`. The `program.step` span gets `kalfa.program.delivery: "press-7f3a"`.
5. The body's `yield* Program.Step` gives `{ id: "press-7f3a", metadata }`. Later, `Identity.sender` reads
   `metadata.identity` here; the core never did.
6. The step ends well. Its writes fold. The outputs run, and the loop emits `Shown { answers: "press-7f3a", value }`.
   The public stream gives `value`; the runner (2146) reads the `Shown` and appends `shown { answers: ["press-7f3a"],
   data }`.
7. Had the step failed with `HostUnavailable`, the loop would report it inside `provideService(Step, { id:
   "press-7f3a", metadata })`. The runner's reporter reads `press-7f3a` from `fiber.context` and appends `refused {
   press: "press-7f3a", reason: "HostUnavailable" }`. Nothing is emitted.
8. Next, a plain `Refresh.make({})` arrives. `arrive` mints `3b241101-e2bb-4255-8caf-4136c566a962`, metadata `{}`.
   Steps 3 to 6 run the same way with that id. Nothing of `press-7f3a` is seen.

## Generators

All are drawn with Effect's `Arbitrary` (the package's `SEED`), in a new `Step.test-support.ts`. The program's test
package may not import `@kalfa/ledger` (law P1), so the id alphabet is drawn locally, the way
`kalfa/ledger/src/Ledger.test-support.ts` draws it.

- (a) **Plain messages:** 1 to 20 plain values in one process.
- (b) **Two processes:** two processes of one program side by side under one `Journal.layerMemory`, each fed (a).
- (c) **Runner ids:** ids drawn from the allowed alphabet, with the edges always included: 1 character, 255
  characters, one holding `:` and `.` (a child id such as `answer.h:abc`), and a UUID.
- (d) **Metadata:** drawn JSON records (nested objects, arrays, `null`, numbers, empty strings), with slot names that
  always include `identity`, `program`, `telemetry`, `__proto__` (an own key, as `JSON.parse` makes it) and
  `constructor`, and the empty record `{}`.
- (e) **Mixed streams:** deliveries from (c) and (d) and plain values interleaved; a delivery with no id (`deliver`
  with metadata only); one id handed twice in a row (a runner's resend); one metadata object reused by two
  deliveries.
- (f) **Failing steps:** in a mixed stream, steps that fail with a typed error, and one step that dies.
- (g) **Bad ids past the types:** each is a real `Delivery` (it passes `isDelivery`) and reaches the id check: `""`,
  256 characters, `a/b` (a process name's shape), a space, `é`, the number `7`.

## Laws

Every law runs in memory on every pull request. None is host-only. Type laws sit in `Step.types.test.ts` in the form
of `Program.types.test.ts` (each refusal one line, its `@ts-expect-error` above it, inside a thunk never called).

| Law                                                                                                                                                                                                                                                                                                                                                                 | Kind                       | Generator                    | Plant                                                                                                                                                                                      | Where                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| DT1, a step's read is the run's: a step that reads `Program.Step` (with a state and `HttpClient`) gives a run whose requirements are exactly `R2 \| HttpClient \| Journal`; it runs with those provided                                                                                                                                                             | type                       | type                         | take `Step` out at the run call (`Exclude<R, State.Any \| State.Write \| Step>`) and not at `inputs`: DT2 compiles, red; leave it in at `inputs`: this line red                            | kalfa/program/src/Step.types.test.ts |
| DT2, init has no step: an init that reads `Program.Step` gives a run whose requirements hold `Program.Step`; providing only `Journal` does not compile                                                                                                                                                                                                              | type                       | type                         | exclude `Step` at the run call: red                                                                                                                                                        | kalfa/program/src/Step.types.test.ts |
| DT3, outputs have no step: `yield* Program.Step` inside `outputs` does not compile                                                                                                                                                                                                                                                                                  | type                       | type                         | widen `outputs`' body to `State.Any \| Step`: red                                                                                                                                          | kalfa/program/src/Step.types.test.ts |
| DT4, outside a program it is missing: `Effect.runPromise(Program.Step.asEffect())` does not compile; with `Effect.provideService(Program.Step, ...)` it does                                                                                                                                                                                                        | type                       | type                         | make `Step` a `Context.Reference` with a default: red                                                                                                                                      | kalfa/program/src/Step.types.test.ts |
| DT5, deliveries are typed: `deliver(m, { id: "x" })` with a plain string does not compile; a metadata slot holding a function or a `Date` does not compile; a `Stream<Delivery<Other>>` into the program does not compile; `Stream<In \| Delivery<In>>` compiles and the stream's error and requirements are as for `Stream<In>`                                    | type                       | type                         | type `id` as `string`: red; type `metadata` as `Record<string, unknown>`: red; take `Stream<unknown>`: the `Other` line red                                                                | kalfa/program/src/Step.types.test.ts |
| D1, a plain message gets a fresh id and no metadata: for every drawn run, each step reads `Program.Step` once; its id passes `Schema.is(DeliveryId)`, its metadata has no own key, and every id in the run differs from every other; across two processes too. 100 runs                                                                                             | test                       | (a), (b)                     | mint a fixed id: (a) red; mint a counter per process (`"1"`, `"2"`): (b) red; mint `String(Date.now())`: (a) red within one run; give `metadata: undefined`: red                           | kalfa/program/src/Step.test.ts       |
| D2, a runner's delivery is carried untouched: for every drawn delivery, the step reads the exact id handed in (`===`) and metadata that is the same object, every drawn slot kept, `__proto__` included as an own key. 100 runs                                                                                                                                     | test                       | (c), (d)                     | mint even when an id is given: (c) red; copy the metadata with `Object.assign({}, m)` (the `__proto__` slot is lost): (d) red; drop the `program` slot ("the core takes its own"): (d) red | kalfa/program/src/Step.test.ts       |
| D3, each step sees its own delivery: in every drawn mixed stream, the k-th step reads the k-th value's id and metadata; a plain value after a delivery gets a fresh id and `{}`; a delivery with no id gets a fresh id and its own metadata; an id handed twice runs two steps, each reading it; the outputs equal the plain fold of the same messages. 100 runs    | test                       | (e)                          | keep the last delivery in a process variable and give it to the next plain value: red; drop a message whose id was seen: the twice line red; provide the delivery one step late: red       | kalfa/program/src/Step.test.ts       |
| D4, a typed error is reported with its own step: for every drawn mixed stream with failing steps, each typed error reaches the reporter once, and `Context.getOption(fiber.context, Program.Step)` there is the failed step's own id and metadata; the next step reads its own; a dying step ends the stream and nothing is reported. 100 runs                      | test                       | (f)                          | report outside the provided `Step`: the reporter reads none, red; provide the step before it: red                                                                                          | kalfa/program/src/Step.test.ts       |
| D5, each output says which step it follows: for every drawn mixed stream with failing steps, the internal `runProcess` stream gives one `Shown` per step that ended well, in order, each with that step's id, and no `Shown` for a failed step; the public stream gives the same values with no label. 100 runs                                                     | test                       | (e), (f)                     | label each output with the last arrived id instead of the step's: red when a step fails before it (f); emit a `Shown` for a failed step: red                                               | kalfa/program/src/Step.test.ts       |
| D6, a bad id ends the process: for every drawn bad id, a stream of good messages, then the bad delivery, then more, runs the good steps and their outputs, then ends with the defect `program <program>: a delivery id must be 1 to 255 letters, digits, -, _, . or :`; no step body runs for the bad one or after it. 6 cases, each with drawn neighbors, 100 runs | test                       | (g)                          | skip the check: the step runs, red; copy the pattern with `/` allowed: `a/b` red; with `{0,255}`: `""` red                                                                                 | kalfa/program/src/Step.test.ts       |
| D7, the id's shape: `DeliveryId` takes every drawn good id and refuses every drawn bad one. 100 runs                                                                                                                                                                                                                                                                | test                       | (c), (g)                     | `{1,256}`: the 256 case red; drop `:` from the alphabet: the child-id case red                                                                                                             | kalfa/program/src/Step.test.ts       |
| D8, the span: each `program.step` span carries `kalfa.program.delivery` equal to its step's id, plain or delivered; `program.init`, `program.outputs` and the state calls carry none; no attribute of any span holds a drawn metadata value. Read from the in-memory tracer (`tracing`). 100 runs                                                                   | test                       | (d), (e)                     | put the id on `program.run` instead: red; add the metadata as an attribute: red; set the id on init's span: red                                                                            | kalfa/program/src/Step.test.ts       |
| P2, changed: `Program`'s keys are exactly `DeliveryId`, `Metadata`, `Step`, `deliver`, `init`, `inputs`, `make` and `outputs`                                                                                                                                                                                                                                       | scenario: the root at head | scenario: the source at head | drop the `Step` export: red; export `isDelivery`: red                                                                                                                                      | kalfa/program/src/Package.test.ts    |

The 2126, 2128 and 2127 laws stay as they are: every existing test feeds plain values, so each still holds with the id
minted and unused. The hacker's program (`Hacker.test.ts`) still needs only `effect` and `@kalfa/program`.

**If 2129 is on main when the build starts,** one more law lands here; if not, it goes in the 2129 lane's PR when that
one merges this in:

| Law                                                                                                                                                                                                                            | Kind | Generator     | Plant                                                                                                             | Where                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| DR, a recovered step reads its first run's delivery: for every drawn run cut inside step k, the second life's step k reads the same id and metadata as the cut one, for a plain value (the minted id) and a delivery. 100 runs | test | (a), (c), (d) | mint in the step cell instead of at arrival: the plain case red; leave id and metadata out of the `step` Cmd: red | kalfa/program/src/Step.test.ts |

## Acceptance criteria and their laws

| Criterion                                                                                                            | Laws                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `Program.Step` is in a step's requirements only when the step reads it, and the program provides it for each message | DT1, D1, D2, D3                                                            |
| Code outside a step that reads `Program.Step` does not compile without providing it                                  | DT2, DT3, DT4                                                              |
| A message from a plain stream gets a delivery id; its metadata is empty. A test can hand a step metadata             | D1, D2, D3, DT5                                                            |
| The core reads no field of the metadata; it only carries it                                                          | D2 (the same object, every slot, `program` and `__proto__` among them), D8 |
| (Brief) the id ties to an inbox entry id, for 3225                                                                   | D2, D4, D5                                                                 |

## Working beside 2129

The 2129 lane works in `kalfa/program` now (`origin/umut/t2129-journal-laws` holds its plan, no code yet). Its plan
names `internal/process.ts`, `internal/machine.ts` and `internal/step.ts` as shared, and says whichever lands second
merges main in. To keep that small:

- New laws go in new files: `Step.test.ts`, `Step.types.test.ts`, `Step.test-support.ts`.
- `Journal.ts`, `internal/journal.ts` and the journal laws are not touched.
- The overlaps, each a few lines: `machine.ts` (two fields on `Input` and the `step` Cmd; 2129 changes `message` to its
  JSON form in the same lines), `process.ts` (`arrive`, `Shown`, the report's context), `step.ts` (`StepInput.delivery`,
  the span attribute; 2129 adds `recovered` to the same span), `Program.ts` (the run call and `inputs`),
  `Package.test.ts` (P2's list), README and GLOSSARY.
- For 2129's one-step-alone helper (`step(program, message, { states })`): it can take `{ id, metadata }` too, so a
  test hands one step metadata with no stream. That is the 2129 lane's call; this plan does not add it.

## What later tickets need from this

- **2133 (Tool):** build the key from `Program.Step`'s id, which is stable across a step's runs (C6) and already in
  the Ledger id shape (C3). An init has no `Program.Step` (DT2), and the 2127 plan says init may use tools: the Tool
  ticket must give init's tools a key of their own (see Findings 2).
- **2137 (`Process.send`):** the same key reaches another process's inbox. See Findings 1.
- **2143 (inbox on the ledger):** read each entry, then `Program.deliver(body, { id: entry.id, metadata:
  entry.metadata })`. Add the law that `Program.DeliveryId` and `EntryId` take and refuse the same texts, since that
  entry point is the first to import both.
- **2146 (the Cloudflare runner) and 3225:** read `runProcess`'s `Shown` for `shown { answers }`, and an
  `ErrorReporter` that reads `Program.Step` from `fiber.context` for `refused { press }`.
- **Identity (`@kalfa/identity/program`):** `Identity.sender` is `Program.Step` then its own slot, decoded with its
  own schema.

## Files

| File                                   | Owner | Product lines expected | What                                                                                                                                             |
| -------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/program/src/Step.ts              | build | 55                     | `DeliveryId`, `Metadata`, `Step`, `Delivery`, `deliver`, module doc                                                                              |
| kalfa/program/src/internal/delivery.ts | build | 10                     | the `Delivery` symbol and `isDelivery`, kept off the root                                                                                        |
| kalfa/program/src/Program.ts           | build | 15                     | re-exports; `In \| Delivery<In>` in the run call; `Exclude<…, Step>` in both `inputs` overloads; the build maps `Shown` to its value; module doc |
| kalfa/program/src/internal/process.ts  | build | 30                     | `arrive` (unwrap, check, mint), `Shown`, labelled outputs, the report inside `provideService(Step, …)`                                           |
| kalfa/program/src/internal/machine.ts  | build | 6                      | `id` and `metadata` on `Input` and the `step` Cmd; `arrival` takes them                                                                          |
| kalfa/program/src/internal/step.ts     | build | 12                     | `StepInput.delivery`; the step's context holds `Step`; the span attribute                                                                        |
| kalfa/program/src/index.ts             | build | 2                      | the module doc names the delivery id                                                                                                             |
| kalfa/program/README.md                | build | docs                   | a section: a step's delivery id and metadata, `Program.deliver`, what a plain stream gets, the span attribute                                    |
| kalfa/program/GLOSSARY.md              | build | docs                   | Delivery id, Delivery, Metadata (`## New words`)                                                                                                 |
| kalfa/program/src/Step.types.test.ts   | tests | tests                  | DT1 to DT5                                                                                                                                       |
| kalfa/program/src/Step.test.ts         | tests | tests                  | D1 to D8 (and DR if 2129 landed)                                                                                                                 |
| kalfa/program/src/Step.test-support.ts | tests | tests                  | generators (a) to (g), a program whose step records its `Program.Step`, a recording reporter that reads `fiber.context`                          |
| kalfa/program/src/Package.test.ts      | tests | tests                  | P2's key list                                                                                                                                    |

## Existing tools

- The service: Effect's `Context.Service`, as `Journal` is. Effect's `cluster` pattern for a per-request service.
- The id: `Schema.brand` and `Schema.isPattern`; the minted id from `effect/crypto`'s `WebCrypto` reference. Searched
  for a UUID helper in the repo's kalfa packages: none; Effect's is the one.
- The check: `Schema.is(DeliveryId)`. The tag check: `Predicate.hasProperty`.
- Tests: `tracing`, `recording`, `hearing`, `SEED` and the fold helpers in `Program.test-support.ts`.

## New words

For `kalfa/program/GLOSSARY.md`:

**Delivery id**:
The id of the message a step handles. A runner hands in the inbox entry's id; a plain stream's message gets a new one
when it arrives. A step that runs again reads the same id. It is unique among one process's messages, not across
processes.
_Avoid_: Message id, event id, request id, key (a tool's), delivery number (tea's)

**Delivery**:
A message handed to a process with its delivery id and metadata, as a runner reads it from an inbox.
_Avoid_: Envelope, letter, record, Delivery (the context that lands changes)

**Metadata**:
What came with a message beside its body, in slots that other packages own, such as who sent it. The program carries it
to the step and reads none of it. A plain stream's message has none.
_Avoid_: Headers, envelope, context, notes

## Settings

No new setting. The id's 255-character, fixed-alphabet shape is the Ledger entry id's protocol shape, which a delivery
id must match, not a limit a person would tune. Minting has no knob.

## What fact is lost if not recorded now

Nothing on the memory journal, which keeps nothing past the process. On a saving journal (2129, 2140), the id and
metadata are saved with the message because they ride in the machine's `input` (C6). If they rode beside it, a
recovered step would lose them, and a minted id would change between runs, which would break 2133's keys. That is why
C6 is in this ticket and not later.

## Size

1. `Step.ts`, the delivery value and the type laws (DT1 to DT5): about 65 product lines.
2. The run: `arrive`, the machine fields, the step's context, the span, the report's context and `Shown` (D1 to D8):
   about 50 product lines.
3. README, GLOSSARY and P2.

About 130 product lines in all, beside the README and tests. I am 75% sure of the number: the `inputs` overloads and
the run call's union are the parts most likely to need a second try. Steps: laws and build, review, one likely fix
round, about 2 to 3 agent hours.

## Records

- `kalfa/program/README.md` and `GLOSSARY.md`, as above.
- No decision: the calls apply 1765's, 1764's and 3190's rulings, OTP's `make_ref()` and Effect's `cluster` pattern.
  The calls go in the pull request body, so a no undoes one.

## What this cannot tell us

- Nothing was run or type-checked. `Exclude<ServicesIn<Eff>, Step>` inside `ClashOr` and the `In | Delivery<In>` run
  call are read, not probed.
- Whether 3225's runner wants one `Shown` per step (this plan) or batches; the prototype batches in the runner, which
  `Shown` allows.
- C8 rests on reading Effect's `updateContext` and `reportCauseUnsafe`; D4 proves it.
- How a minted UUID reads to a person in `kalfa program ps` or a trace. It is long; nobody asked for short.

## Open questions / calls made

None for the owner. Every call above, for the lead to post:

- C1, the delivery id is the runner's inbox entry id when it hands one in, through `Program.deliver(message, { id,
  metadata })`; a plain value gets a minted one: 85%.
- C2, a minted id is a random UUID from Effect's `WebCrypto` reference, not tea's number and not a counter, because a
  counter repeats across processes and a repeated id is a silent Ledger resend: 80%.
- C3, a delivery id has the Ledger entry id's shape, branded, checked when it arrives; a bad one is a defect: 85%.
- C4, metadata is `Record<string, Json>`, carried as the same object, `{}` for a plain value: 90%.
- C5, `Program.Step` leaves the requirements at `inputs`; init and outputs cannot have it: 85%.
- C6, the id and metadata ride in the machine's `input` and `step` Cmd, so a recovered step reads its first run's: 85%.
- C7, the core runs a repeated id again; resends are the inbox reader's job: 80%.
- C8, a typed error is reported inside the failed step's `Program.Step`, for 3225's `refused`: 75%.
- C9, each output carries its step's id inside the package (`Shown`), for 3225's `shown`; no public name: 70%.
- C10, `program.step` carries `kalfa.program.delivery`; metadata goes on no span: 80%.
- C11, the names `Program.Step`, `DeliveryId`, `Metadata`, `deliver`, `Delivery`: 75%.
- C12, `Journal.ts` is not touched: 95%.

## Findings

1. **A delivery id is unique only within one process's inbox, so a key built from it alone can collide on another
   stream.** The Ledger glossary says an entry id is "unique in its stream", and 2137 says `Process.send`'s key is "the
   message's id". Two processes whose inboxes each hold an entry `press-1` and that each send to process C would append
   two entries with the same id to `inbox/C`; the Ledger takes the second as a resend (same body) or refuses it
   (`IdReused`). Minted ids (C2) do not have this problem; runner ids do. 2133 or 2137 should build the key from more
   than the delivery id (for example a child id over the sender's own journal entry), and say so.
2. **Init has no delivery id, but may use tools.** The 2127 plan says "whatever a `Tool` reads from the step (its key)
   must be provided to the init cell too", and 2127's ticket says init "can use tools". This ticket's text says
   `Program.Step` is missing outside a step, and init is not a step (DT2). 2133 must give init's tools a key that does
   not come from `Program.Step`, such as a fixed one, since init runs once per process.
