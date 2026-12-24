# Report: service, the control group

**Verdict: the plain baseline holds all twelve questions**, with 792 owned kernel lines and no upstream durable module.
It breaks its own thesis in two places: "a state is its own requirement" does almost no work, and three things
today's design leaves open (a library's view of a step, evolution, two runners) each needed a new owned rule.
31 tests pass, the type check is clean. Run: `cd lab && npx vitest run contenders/service && npx tsc --noEmit -p
contenders/service`.

Everything below is a finding with a test unless it is marked **guess**.

## The twelve questions

| | Verdict | Test (file under `test/`) |
| --- | --- | --- |
| T1 | **holds** | `crash.test.ts`: "T1 all or nothing", "T1 a step that dies saves nothing" |
| T2 | **holds** | `crash.test.ts`: "T2 crash at every storage call". `file.test.ts`: "T2 on real bytes". `undo.test.ts`: "undo is one atomic step" |
| T3 | **holds** | `crash.test.ts`: "T3 interruption before, between and after", "T3 interrupting the caller" |
| T4 | **holds** | `concurrency.test.ts`: "100 saves at once", "a library's own fiber writes", "two runners of one process" |
| T5 | **holds, with one window** | `world.test.ts`: "T5 restart during a host call". `laws.test.ts`: "Law 2" |
| T6 | **holds** | `crash.test.ts`: "T6 the same message twice" |
| T7 | **holds** (a to f) | `evolution.test.ts`, three tests |
| T8 | **holds, one case breaks** | `concurrency.test.ts`: "T8 one library twice...", "T8 two declarations ... different shapes", and the counterexample "one name and one shape share the value, silently" |
| T9 | **holds, one case surprises** | `undo.test.ts`: four tests, and the counterexample "a background step ... is what undo takes back first" |
| T10 | **holds** | `types.test.ts`: eight `@ts-expect-error` mistakes, checked by `tsc` |
| T11 | **holds as "serial"** | `concurrency.test.ts`: "T11 a slow step" |
| T12 | **holds** | `world.test.ts`: "T12 time" |

The two Kalfa laws: **both kept**, `laws.test.ts`. Law 1 compares the whole log of a straight run with a run that
stops at each step and restarts from the disk's JSON text. Law 2 holds only for a call the author wrapped in
`Step.once`. Nothing makes the author wrap it.

### What each answer is

- **T1.** Writes and events live in the step's buffer. A typed failure appends one record that consumes the input and
  carries the encoded error, so `call` gets the typed error back, also after a restart, and the step never runs
  twice. A defect appends nothing, the process goes `Down`, and the input runs again after a restart. **A step that
  always dies blocks its process for good.** The test shows it. The baseline has no policy for it.
- **T2.** A `save` makes 6 storage calls (2 reads at open, the input append, a read, the step append, a read). Killed
  before or after each of them, keeping the bytes: the step is whole or absent. It is applied exactly when the input
  record reached the disk. A resend under the same id always ends applied once. The event is said once. No caller
  that got an answer is wrong. On a real file, a step record cut at any byte reads as never written.
- **T3.** Interrupting the process at any point of the handler saves nothing. The append is uninterruptible.
  Interrupting the caller of `call` does not touch the step.
- **T4.** One fiber per process takes one step at a time, so 100 concurrent sends are 100 serial steps. A library's
  fiber writes through `Process.Self.run`, which is one more step in the same queue. **Two runners of one process
  id** (a frozen machine and its replacement) are safe: a step record carries `base`, the log length when the step
  began, and the fold drops a step if another step landed since. No compare-and-set is asked of the store. The loser
  did the work for nothing, and its host calls happened.
- **T5.** A step that dies during a host call is not saved, so it runs again and asks again. `Step.once(key, schema,
  effect)` appends the answer at once. In the test the host is asked again only when no answer was recorded. The
  window: the host answered and the machine died before the answer's append. The host is then asked twice. Closing it
  needs the host to take the stable key `input id/key` as its own idempotency key. Not built.
- **T6.** The fold keeps the set of input ids it has seen. A second input record under a seen id is skipped.
- **T7.** (a) A new field is `Schema.withDecodingDefaultKey`, pure Schema, no kernel. (b) `formerly: ["notes"]`: the
  old name is read, and the first write stores the new name and takes the old one out in the same record. (c)
  `version: 2, older: { 1: codec }`, where the older codec decodes the old list to today's map. (d) `retired:
  ["name"]` on the program takes the stored value out when a process opens. A state that is just no longer used stays
  in the log, unseen. (e) Old code that meets version 2 stops with `State.Newer`, saves nothing, and the input waits
  for code that knows it. Old code under the old program name gets the typed `Process.WrongProgram`. (f) The new
  program opens the same process id with `formerly: ["notes"]`. No copy step, no second process. Ids go on from 3.
- **T8.** Storage identity is (process id, state name). One library twice is two names. A state in a branch or made
  in a loop works, since nothing is registered up front. Reordered and re-created declarations read the same values.
  Two declarations with one name and **different** shapes stop the step with `State.Duplicate`. **Breaks:** two
  libraries with one name and the **same** shape share one value silently. The guard is that a library takes its
  name from its caller.
- **T9.** Undo takes back every write of the last step across all libraries, and redo puts them back, also after a
  restart. A step that changed nothing is not on the stack. The undone step's **events stay said**: others may have
  heard them. Undo says `undone` with the step's input id so a listener can react. The **sequence is left out on
  purpose** in Notes (`except: [ids.state]`), so an id never comes back. The second test leaves nothing out and the
  counter goes back too. **Surprise:** undo sees background steps as well, so a timer's tick after the person's step
  is what `undo` takes back first. Undo could keep only steps with an input id. That is a choice inside the library.
- **T10.** The eight errors a newcomer sees are quoted below.
- **T11.** While a step waits a minute at the host, later inputs are accepted (they are in the log) and not run.
  Should it? For one process, yes: a step that could interleave is no longer all or nothing against its own reads.
  The way out is to do the slow work outside a step, in a background fiber, and save the result with `Self.run`.
  **Guess:** that pattern is not built or tested here. `lib/Every.ts` calls the host inside its step.
- **T12.** `lib/Every.ts` keeps "last fired" in a state and writes it in the same step as the tick. A restart 10
  seconds into a 30 second wait fires 20 seconds later. Ten minutes down is one tick, not twenty.

### The compile errors (T10)

```text
1 missing requirement   Type 'Scope | Store | Worktree' is not assignable to type 'Scope | Store'.
2 read-only code writes Type 'State<"notes", ...> | Write' is not assignable to type 'Any'.
                        Type 'Write' is missing the following properties from type 'State<any, any>': name, set, update, ...
3 state outside a step  Type 'State<"notes", readonly {...}[]>' is not assignable to type 'never'.
4 unknown input         Argument of type '"sav"' is not assignable to parameter of type '"archive" | "find" | "redo" | "save" | "undo"'.
  wrong payload         Type 'number' is not assignable to type 'string'.
5 unknown event         Argument of type '"save"' is not assignable to parameter of type '"archived" | "found" | ... | "undone"'.
6 undeclared failure    Type 'Effect<never, string, never>' is not assignable to type 'Effect<void, never, any>'. Type 'string' is not assignable to type 'never'.
7 connection mismatch   Type 'string' is not assignable to type 'never'.
8 wrong state value     Argument of type 'number' is not assignable to parameter of type 'readonly { readonly id: number; ... }[]'.
```

1, 3, 4, 5 and 8 read well. 2 is right but talks about `Any`. 6 and 7 say only "not assignable to never". With
`exactOptionalPropertyTypes` every one of them also carries a misleading "Consider adding 'undefined'" line.

## Owned lines and concepts

Lines without blanks and comments, at up to 120 columns:

| | Lines |
| --- | --- |
| `kernel/Process.ts` (loop, step, handle, post) | 232 |
| `kernel/internal/buffer.ts` (step buffer, codecs, claims, once) | 146 |
| `kernel/internal/records.ts` (log schema, fold) | 87 |
| `kernel/State.ts` | 84 |
| `kernel/Program.ts` | 77 |
| `kernel/Store.ts` (service, memory, file) | 63 |
| `kernel/Connection.ts` | 43 |
| `kernel/internal/errors.ts`, `Step.ts`, `index.ts` | 60 |
| **Kernel** | **792** |
| Notes 57, Watch 33, Brief 33 | 123 |
| Undo 53, Every 20, Sequence 6 | 79 |

For scale: today's `kalfa/program` counts 14,688 code lines (`lab/upstream/kalfa-today/count.json`), of which the
concerns this baseline also covers (declaration, step, journal, one life, inbox, events out, timers, takeover,
versions) are about 5,300. It is not the same job: today's also has supervisors, links, tools, views, permissions,
spans and a Cloudflare runner. None of that is here.

Owned concepts, every public name Effect does not already teach (33):

- To write Notes (9): `State.make`, yield / `set` / `update`, `State.Write`, `Program.make`, `Program.implement`,
  `program.say`, `Process.make`, `send` / `call`, `read`.
- To write a library (9): `Step.changes`, `Step.restore`, `Step.input`, `Step.once`, `around`, `background`,
  `Process.Self.run`, `State.family`, `modify` / `clear`.
- To change a program (4): `version`, `older`, `formerly` (state and program), `retired`.
- To run and connect (5): `Store` with `layerMemory` / `layerFile`, `Process.post`, `Connection.make`, `events`,
  `down`.
- Failures (6): `Process.Down`, `Refused`, `WrongProgram`, `Corrupt`, and `State.Newer` / `Unreadable` /
  `Duplicate`.

Speed on this box, memory store (`test/speed.test.ts`): start an empty process 2 to 5 ms, 1,000 inputs one after
another 150 to 280 ms, start with 2,001 records to fold 11 to 24 ms.

## The three things the product leaves open

**Library composition.** The smallest hook that worked is three things: `Step.changes`, `Step.restore`, and
`around`. `Step.changes` gives the write set in **saved form** (name, version, JSON), not as typed values, so a
library can store it in its own state with a plain schema and never needs another library's types. A wrapper layer
around the state store was the other option. It was dropped because it sees writes one at a time and has to rebuild
"the step", which the kernel already has. Cost: saved form is now public surface, and `Step.restore` can write any
state by name. A library that uses it can break another library's invariants. Sequence's "never reused" survives
Undo only because the program author wrote `except`. The state has no way to say "I am not undoable" itself.

**Identity.** (process id, state name). Not the program, not the declaration object, not the order. A library
instance is a name prefix the caller picks. Refactoring keeps the data as long as names are kept, and `formerly`
covers a rename. The first version of this kernel refused a second declaration object under a known name. That made
`State.make` inside a loop fail, which is the hook-style rule the spec forbids, so the check now compares the saved
shape (`Schema.toJsonSchemaDocument`). The price is the silent sharing case in T8.

**Evolution.** Schema alone covers adding a field. Everything else needed a version number saved beside each value,
because Schema cannot tell "newer than me" from "damaged". With it: older shapes decode through `older`, newer data
is a refusal that loses no input. Not covered: an input or event whose shape changed while it was pending in a log.
**Guess:** it would be refused as a bad payload and consumed, which loses it.

## What the kernel does that an Effect module could have done

| The kernel owns | Upstream candidate | Why not here |
| --- | --- | --- |
| Step buffer: read your own writes, all or nothing | `Effect.tx` with `TxRef` | The commit must be one durable append of encoded values, and Undo needs the write set by name. A `TxRef` journal is in memory and keyed by object. Not tried here: the tx contender tests it. |
| Durable inbox, one step at a time, dedupe by id | `effect/cluster` entity mailbox and `MessageStorage` | It is the thesis under test to do without. 60 lines here. |
| `Step.once`: an outside answer recorded once | `effect/workflow` `Activity` | Same. 15 lines here. An Activity also retries and has its own ids. |
| Log and fold | `effect/eventlog` `EventJournal`, or a table in `effect/sql` | Same. The fold is 40 lines. |
| `Store` service | `effect/persistence` `KeyValueStore` | The kernel needs "append whole or not at all". A key-value `set` overwrites. **Guess:** a KVS key per record would work. |
| File store with `node:fs` | `FileSystem` service of the platform | No good reason. 20 lines were faster to write synchronously. An Effect author would use `FileSystem`. |
| `Program.make` inputs, events, error | `effect/rpc` `Rpc.make` and `RpcGroup` | Not tried. Events are not responses, but inputs with payload and error schemas are close to an Rpc. |
| Timer (`lib/Every.ts`) | `effect/workflow` `DurableClock`, `Schedule` | `Schedule` has no memory across a restart. One state gave it one. |
| Connection fiber | `Stream`, `PubSub`, cluster messaging | A `PubSub` forgets on restart. The log is the queue. |
| Wake-up after a fold (`pulse`) | `SubscriptionRef`, `Latch` | Six lines with `Deferred`. Either would do. |
| `State.family` memo | `Atom.family` | Would pull in `effect/reactivity` for one `Map`. |
| Input ids | `Random` service | `crypto.randomUUID()` is used directly. A test cannot make it deterministic. |

## Upstream modules leaned on

All from `effect` 4.2.2, read in `lab/node_modules/effect/src`. Every API used carries `@stability stable`:
`Context.Service` and `Context.getOrUndefined`, `Layer`, `Scope` (through `Effect.forkScoped`), `Effectable.Class`,
`Queue`, `Deferred`, `Cause`, `Exit`, `Clock`, `Duration`, `Schedule.spaced`, and from `Schema`: `Struct`,
`TaggedStruct`, `Union`, `Record`, `Json`, `toCodecJson`, `fromJsonString`, `toJsonSchemaDocument`,
`withDecodingDefaultKey`, `decodeTo`, `TaggedError`. `SchemaGetter.transform` and `forbidden` in one test. No private
field of Effect is read. The upstream clone was made (`/tmp/effect-upstream`) and not needed.

## What an Effect author would find surprising

- **The state requirement is a phantom.** `State<"notes", A>` sits in `R`, but no `Layer` can provide it. `Process.make`
  removes every state with `Exclude` and a cast. Inside, all states read one service (`Buffer`). An Effect author
  expects that what is in `R` can be provided, swapped and seen. Here it is a label.
- **Refusals are defects.** `State.Newer`, `Unreadable` and `Duplicate` are `Effect.die`, so they stop the process
  without sitting in every handler's error type. They come back inside `Process.Down`.
- **A process is a handle, not a service.** `Process.make` returns an object with `send` and `call`. There is no
  `Process.layer`, no `LayerMap` of processes, no client derived from the program.
- **`around` is a rank-2 function** that may only add state requirements. It is not a `Layer` and not middleware in
  the `HttpApi` sense.
- **Handlers are not `Effect.fn`**, no spans anywhere, `node:fs` and `crypto` are called directly.
- **`State` extends `Effect`** through `Effectable.Class`. That is today's design and it reads well in programs.

## Against my own thesis

- **"A state is its own requirement" buys little.** In 31 tests the per-state requirement caught one mistake class:
  a state used outside a step (T10, case 3). `State.Write` caught the other (case 2). One marker "in a step" and
  one "may write" would catch both with a far simpler type. The per-state types also made `Around` awkward and force
  `any` in the handler map.
- **"Nearly right" hides three new rules.** The undo hook, the version beside each value and the `base` rule are
  each small, and none is in today's `State.ts` or `step.ts`.

## The strongest argument against this model, as its critic would write it

You wrote an event-sourced actor runtime by hand and called it small. The 792 lines are the riskiest lines in the
system: durability, dedupe, fencing, recovery. Upstream has people and test suites for exactly that, and you have 31
tests written by the author in one evening. The log never shrinks. There is no snapshot, so a start reads all
history, the set of seen ids grows for good, and every `save` rewrites the whole notes list into the log, which is
quadratic. One fiber per process means one slow or one dying step stops everything behind it, and you have no
supervisor, no retry policy and no dead-letter place. A background fiber that fails just disappears. Your "fencing"
lets the loser run its host calls anyway. Your connection redelivers the whole history after each restart and leans on
the receiver's ever-growing id set. Law 2 holds only when the author remembers `Step.once` and invents a key. And the
hook you are proud of makes the storage encoding public and lets any library write any other library's state by name:
the product has permission boundaries, this has none. Every one of these is a feature the upstream modules or today's
kernel already has, and each will cost you more than the lines you saved.

Each sentence in that paragraph is true of the code here. The ones with a test: the dying step (T1), the loser's
wasted work (T4), redelivery (connections test), the background step in undo (T9). The rest is read from the code.

## What this cannot tell us

- How any of this behaves off Node. **Guess:** one log per process maps well onto a Durable Object's storage.
- Real stores. The memory store appends atomically by construction. The file store does not `fsync` and was tested
  for torn tails only. Two OS processes on one file were not tried, and `wait` only wakes waiters in the same OS
  process.
- Load, long histories, or what compaction would do to the `base` rule and to redelivery.
- Whether the product's other guarantees fit on top. `lab/upstream/kalfa-today/laws.tsv` lists 670 laws. This
  baseline answers the two in `WORKERS.md` and the twelve questions, and was not checked against the rest.
  Supervisors, links, tools, views, permissions and spans are absent, not disproved.
- How the programs read to someone else. Nobody but the builder has read them.
- Whether `Effect.tx`, cluster or workflow would have been smaller or safer for the same answers. That is the other
  contenders' result, and this folder is the number to compare against.
