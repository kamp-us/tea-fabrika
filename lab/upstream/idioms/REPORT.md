# R3 idioms: how Effect 4.2.2 shapes an API, and how Kalfa's reads beside it

Worker R3, branch `claude/lab-r3-idioms`, 24 December. Paths that start with `effect/src/` are the installed
`lab/node_modules/effect/src` (4.2.2). Paths that start with `upstream/` are the clone at `/tmp/effect-upstream`. The
clone worked. It is newer than the installed package in 214 files, so every source line cites the installed copy and
only docs cite the clone.

## Verdict

**Kalfa's public API is Effect-shaped at the edges and home-made in the middle.** The services (`Journal`, `Step`,
`Supervisor`), the layers (`Journal.layerMemory`, `JournalLedger.layer`), the errors and the state option bag already
read as upstream. The middle does not: the declaration (`Program.make` with seven required keys), the implement step
(`Program.implement` and `Program.bind`), the events (`Program.emit(declaration, "saved", note)`), the needs
(a hand-written contract object) and the `Program.gen` / `Program.Schema` / `Program.Service` re-exports have no
upstream precedent, and upstream has one settled shape for exactly this job, used in seven modules.

How sure: high for the naming findings, since each is a line in the source. Medium for "closest relative", since no
upstream module has all of Kalfa's parts. Low for which rendering in Part 3 is best: that needs the lab's twelve
tests, and I ran none of them.

### The ten rules that matter most

| # | Rule | One upstream citation |
| --- | --- | --- |
| 1 | Declare a protocol as plain values with schemas. Implement it later as a `Layer`, with `toLayer(handlers or Effect of handlers)` and `of(handlers)` for inference. | `effect/src/cluster/Entity.ts:143` (`toLayer`), `:181` (`of`) |
| 2 | Name first as a string literal, then one option bag. The schema keys are `payload`, `success`, `error`. Every key has a default (`Void`, `Void`, `Never`). | `effect/src/rpc/Rpc.ts:985-996` |
| 3 | Each message is a value of its own and a group is a list of them. Metadata goes on the message with `.annotate(key, value)`, where the key is a `Context.Reference` with a default. Schema annotations are for facts about the data. | `effect/src/cluster/ClusterSchema.ts:47` (`Persisted`) |
| 4 | A service is a class that extends `Context.Service`, keyed `"package/path/Name"`, with `static layer` and `Name.of`. A value with a default is a `Context.Reference`. | `effect/AGENTS.md:128-160`, `effect/src/Context.ts:2312` |
| 5 | What handlers need is read when the layer is built and shows up in the layer's `R`. Nothing lists needs by hand. What the runtime supplies per call is taken out of `R` by the type. | `effect/src/cluster/Entity.ts:170-178` |
| 6 | Layers are named `layer`, `layerMemory`, `layerNoop`, `layerTest`, `layerXxx`. Never `Live`. | `effect/src/persistence/KeyValueStore.ts:406` |
| 7 | A state cell is not yieldable. Reads and writes are free functions with the cell first: `get`, `set`, `update`, `modify`. Saved state takes `key`, `schema`, `defaultValue`. | `upstream/migration/yieldable.md:88-100`, `effect/src/reactivity/Atom.ts:2844-2849` |
| 8 | One module per concept, imported as a namespace. No module re-exports another module's functions under its own name. | `effect/src/index.ts` (`export * as X`), and no hit for a re-exported `Effect.gen` anywhere in `effect/src` |
| 9 | A reusable effectful function is `Effect.fn("Service.method")`. Library internals use `Effect.fnUntraced`. Never a function that only wraps `Effect.gen`. | `effect/AGENTS.md:13-17` |
| 10 | An error is a `Schema.TaggedError` class, raised with `return yield* new E(...)`, handled with `catchTag`. A family of errors is one class with a tagged `reason` field. | `effect/src/Schema.ts:17924`, `upstream/ai-docs/src/01_effect/04_errors/20_reason-errors.ts:23-25` |

### What this cannot tell us

- **Whether an upstream shape keeps Kalfa's two laws.** I ran no crash, replay or stop test. Rendering A below runs,
  but only its happy path. The durable workers answer that, not this report.
- **Why Kalfa chose each shape.** I read the code and the package docs, not every decision record. Some shapes I call
  unidiomatic are on purpose: a pack is loaded as untrusted code (so `Program.bind` returns a `Result`), and a program
  may import only `@kalfa/program` (so the re-exports). An idiom is not a reason to drop a safety boundary. Each row
  in Part 2 says when I know of such a reason.
- **What reads best to a person or an agent.** "Reads as upstream" is a proxy. The rubric's reading test is the
  measure, and nobody has run it on these renderings.
- **Stability.** Every module Part 1 leans on for the protocol shape (`rpc`, `cluster`, `workflow`, `ai`, `eventlog`,
  `http-api`, `reactivity`) is marked `@stability unstable`: breaking changes are allowed in a minor release
  (`upstream/MIGRATION.md:46`). The shape has held across seven modules, the names inside may not.
- **Evolving data.** Upstream has no written idiom for versioned data (see 1.5). There is nothing to copy for T7.
- The surveys in `notes/` were written by sub-agents. I spot-checked the lines this report cites, not all of them.

## Part 1. The idioms, from upstream

Detail and many more citations are in [`notes/protocols.md`](./notes/protocols.md),
[`notes/modules-services-state.md`](./notes/modules-services-state.md) and
[`notes/schema-errors-fn-testing-docs.md`](./notes/schema-errors-fn-testing-docs.md).

### 1.1 Module shape

- **One module per concept, namespace imports.** `import { Effect, Schema } from "effect"` and
  `import { Entity } from "effect/cluster"`. The 4.2.2 package has no `unstable/` folder. The modules are
  `effect/rpc`, `effect/cluster`, `effect/workflow` and so on (`upstream/MIGRATION.md:60`).
- **No re-exports across modules.** The only `gen` exports outside `Effect.ts` are `Option.gen` and `Result.gen`,
  which are their own generators (`effect/src/Option.ts:4568`, `effect/src/Result.ts:2863`). No module exports
  `Schema`, `Effect.gen` or `Context.Service` as a member. Finding, by `grep` over `effect/src`. Single member
  aliases do exist (`Array.fromOption = Option.toArray`, `Atom.batch = Registry.batch`), and seven modules export
  their own `Service` factory (`LayerMap.Service`, `AtomRpc.Service`). Those are new things, not `Context.Service`
  under another name.
- **`make` is the constructor**, in 183 of 450 modules. `Rpc.make`, `Entity.make`, `Workflow.make`, `Tool.make`, `Ref.make`, `Atom.make`.
  `empty` for the empty group (`effect/src/eventlog/EventGroup.ts:205`).
- **Name first, then one option bag.** `Rpc.make(tag, options?)` with every key optional
  (`effect/src/rpc/Rpc.ts:991-996`). `Workflow.make(tag, { payload, idempotencyKey, success?, error? })`
  (`effect/src/workflow/Workflow.ts:466-480`). A few put the name in the bag: `Activity.make({ name, ... })`
  (`effect/src/workflow/Activity.ts:151-162`).
- **Fluent methods on the declared value, and it is `Pipeable` too.** `.annotate`, `.add`, `.merge`, `.prefix`,
  `.middleware`. Only `cli` uses free functions (`notes/protocols.md`, "The common shape", point 10).
- **`dual` is for combinators on a data value.** Constructors and option-bag functions are not dual. Upstream has no
  written rule for this. It is what the code does.
- **Suffixes.** `makeUnsafe`, `getUnsafe` (`effect/src/Ref.ts`): the `Unsafe` word is a suffix in v4, 158 times
  against 2 with the old prefix.
  `updateEffect`, `modifyEffect` for the effectful form of an op (`effect/src/SubscriptionRef.ts`).
- **Guards are `isXxx`.** `isTxRef` (`effect/src/TxRef.ts`), `isSubscriptionRef`, `Schema.isSchema`. A type id is a
  string of the form `"~effect/..."`, 260 times.

### 1.2 Services

- **The class form.** `class Database extends Context.Service<Database, {...}>()("myapp/db/Database")`, with
  `static readonly layer = Layer.effect(Database, Effect.gen(...))` and `Database.of({...})`
  (`effect/AGENTS.md:139-162`). The key "should include the package name and the subdirectory path"
  (`effect/AGENTS.md:142-143`).
- **Accessors are gone.** v3's static proxies were removed because generic methods lost their types. The replacement
  is `Service.use((s) => s.method())` or `yield* Service` (`upstream/migration/services.md:66-110`).
- **`Context.Reference` is a service with a default.** "For defining configuration values, feature flags, or any
  other service that has a default value" (`effect/AGENTS.md:176`). Cluster uses it for every piece of message
  metadata: `Persisted`, `Uninterruptible`, `ShardGroup`, `ClientTracingEnabled`
  (`effect/src/cluster/ClusterSchema.ts:47`, `:111`, `:194`, `:211`).
- **Ambient per-call values are services named `CurrentXxx`.** `Entity.CurrentAddress`, `CurrentRunnerAddress`
  (`effect/src/cluster/Entity.ts:553`, `:570`). About 30 exports in `effect/src` start with `Current`.
- **Layers by name.** 59 modules export `layer`, there are 164 `layerXxx` exports and no `Live` one. The rule is
  written down at `upstream/migration/services.md:196-199`. `layerMemory` is in six modules, `layerNoop` in four,
  `layerTest` in two. Compose with `Layer.provide` and `Layer.provideMerge`
  (`upstream/ai-docs/src/01_effect/03_services/20_layer-composition.ts:53-68`).
- **Depend on the key, provide at the edge.** No upstream text says it in those words. It is what the shape does: `toLayer`
  returns `Layer<never, never, RX | ...>`, so the needs travel in the type to whoever launches the layer.

### 1.3 Declaring a typed protocol by name

Seven modules, one shape. The full table is in `notes/protocols.md`. In short:

| Module | Declare | Schema keys | Implement | Client |
| --- | --- | --- | --- | --- |
| Rpc, RpcGroup | `Rpc.make(tag, {})`, `RpcGroup.make(...rpcs)` | `payload`, `success`, `error` | `group.toLayer(...)`, `of` | `RpcClient.make(group)` |
| HttpApi | `HttpApiEndpoint.get(id, path, {})` | `params`, `query`, `payload`, `success`, `error` | `HttpApiBuilder.group(api, id, h => ...)` | `HttpApiClient.make(api)` |
| Entity | `Entity.make(type, [rpcs])` | from `Rpc` | `entity.toLayer(...)`, `of` | `entity.client` |
| Workflow | `Workflow.make(tag, {})` | `payload`, `success`, `error`, `idempotencyKey` | `workflow.toLayer(fn)` | `workflow.execute` |
| Activity | `Activity.make({ name, ... })` | `success`, `error`, `execute` | inline | yield it |
| Tool, Toolkit | `Tool.make(name, {})` | `parameters`, `success`, `failure` | `toolkit.toLayer(...)`, `of` | the toolkit |
| EventLog | `EventGroup.empty.add({ tag, ... })` | `payload`, `success`, `error`, `primaryKey` | `EventLog.group(group, h => ...)` | `EventLog.makeClient(schema)` |

- **Declare first, implement later.** The declaration has no server code, so a client can import it
  (`upstream/ai-docs/src/51_http-server/10_basics.ts:12-15`).
- **Names.** `payload`, `success`, `error` everywhere but `ai/Tool`, which says `parameters` and `failure`.
  `payload` takes bare struct fields and wraps them (`effect/src/rpc/Rpc.ts:1018-1022`).
- **Metadata.** `.annotate(Key, value)` into a `Context` on the value (`effect/src/cluster/Entity.ts:105`). The
  canonical use: `Rpc.make("GetCount", {...}).annotate(ClusterSchema.Persisted, true)`
  (`upstream/ai-docs/src/80_cluster/10_entities.ts:17-23`). Rendering A reads it back with
  `Context.get(rpc.annotations, Key)`, and that test passes.
- **Dependencies.** `toLayer` takes the handlers or an Effect that builds them. What the build reads lands in the
  layer's `R` (`effect/src/cluster/Entity.ts:143-178`). Needs are listed by hand in two places only: middleware
  `requires` and `provides` (`effect/src/rpc/RpcMiddleware.ts:287-307`), and `Tool`'s `dependencies`, which is
  type-only and not kept on the value (`effect/src/ai/Tool.ts:1700-1711`).
- **Things the runtime gives a handler are removed from `R` by the type.** `toLayer` excludes `Scope`,
  `CurrentAddress` and `CurrentRunnerAddress` (`effect/src/cluster/Entity.ts:172`). An Rpc middleware's `provides`
  is removed the same way.
- **Events out.** No module has a named outbound channel. An Rpc can reply with a stream (`stream: true`,
  `effect/src/rpc/Rpc.ts:996`). EventLog's client writes named events as `client({ event: "Tag", payload })`
  (`effect/src/eventlog/EventLog.ts:1762-1774`), which is the one precedent for "a tag string plus a payload".

**The closest relative of a Kalfa program is `Entity`, for shape only.** It is the one module that is a named thing
with several named inbound messages, handlers given apart, and a mailbox that runs one message at a time by default
(`effect/src/cluster/Entity.ts:529`, `effect/src/cluster/internal/entityManager.ts:391`). It does not have four of
Kalfa's parts:

| Kalfa part | Entity | Nearest upstream thing |
| --- | --- | --- |
| Saved state | None. The doc example keeps a `Ref`, lost when the entity is stopped (`upstream/ai-docs/src/80_cluster/10_entities.ts:29-31`) | Workflow replay, or a `KeyValueStore` by hand |
| Args | None, only a string `entityId` | `Workflow` `payload` |
| Named events out | None, only the reply to one request | `EventGroup` |
| Needs list | None, inferred `R` | `Tool` `dependencies` |

Messages are also not durable unless the Rpc is annotated `Persisted` (`effect/src/cluster/ClusterSchema.ts:47`).
Upstream's own durable thing, the workflow engine, is built on a persisted Entity plus a replay log
(`effect/src/cluster/ClusterWorkflowEngine.ts:1201-1224`). So a Kalfa program sits one layer above Entity, where
upstream has Workflow, but with Entity's many-message shape. Nothing upstream declares inputs, events and outputs
side by side on one value.

### 1.4 State-like things

- **Not yieldable.** v3's `Ref`, `Deferred` and `Fiber` were Effects. v4 took that away, on purpose: "the type system
  could not distinguish between 'I have a Ref' and 'I have an Effect that reads the Ref'"
  (`upstream/migration/yieldable.md:164-172`). `Ref` now extends only `Pipeable` (`effect/src/Ref.ts:61`).
- **What is still yieldable:** `Context.Service` keys, `Context.Reference` keys (`effect/src/Context.ts:503`),
  `Config`, error instances (`upstream/migration/yieldable.md:66-69`, `effect/src/Cause.ts:1315`), and a few values
  that are one piece of work: a workflow `Activity`, a SQL `Statement`, a CLI `Prompt`. Not yieldable: `Ref`,
  `SynchronizedRef`, `SubscriptionRef`, `TxRef`, `Deferred`, `Fiber`, `RcRef`, `Atom`, `Option`, `Result`.
- **`FiberRef` is gone.** `Context.Reference(key, { defaultValue })` replaces it, set with `Effect.provideService`.
- **Op names, free functions, cell first.** `Ref`: `get`, `set`, `update`, `modify`, `getAndSet`, `getAndUpdate`,
  `updateAndGet`, `setAndGet`, and `*Some` forms. `TxRef`: `get`, `set`, `update`, `modify`. `SubscriptionRef`: the
  `Ref` set, plus `changes` and the `*Effect` forms. All from the export lists of `effect/src/Ref.ts`,
  `effect/src/TxRef.ts` and `effect/src/SubscriptionRef.ts`.
- **Atom is the one that reads through a context.** A read function gets `get`, and `get(atom)` reads. A write gets a
  wider context. The read context cannot write, by its type (`effect/src/reactivity/Atom.ts:175` `AtomContext`,
  `:216` `WriteContext`, `:1193` `FnContext`).
- **Saved state.** `Atom.kvs({ runtime, key, schema, defaultValue })` (`effect/src/reactivity/Atom.ts:2844-2849`),
  `Atom.serializable({ key, schema })` (`:3275`), and `KeyValueStore.toSchemaStore(store, schema)` with `get`, `set`,
  `modify` by key (`effect/src/persistence/KeyValueStore.ts:963`). Identity is always an explicit string `key`.
  Nothing upstream identifies a state by position or call order.
- **Stores keep their ops as fields:** `KeyValueStore`, `PersistedQueue`, `LayerRef` (it exists, unstable),
  `LayerMap`. So "free functions" is the rule for cells, and "methods on the service" the rule for stores.
- The identity word differs by module: `key` (Atom), `name` (PersistedQueue), `storeId` (Persistence). The default
  is `defaultValue` as a thunk (`Atom.kvs`, `Context.Reference`), or `initialValue` (`Atom.make`).

### 1.5 Schema

- **Models.** `Schema.Class` for a domain model (`effect/AGENTS.md`, "Defining schemas and domain models"),
  `Schema.TaggedStruct` and `Schema.TaggedUnion` for plain tagged data. Types read as `typeof X.Type` and
  `S["Type"]`. `X.make(...)` builds a struct value, `new X(...)` a class value.
- **Annotations.** `.annotate({...})` and `.annotateKey({...})` (`effect/src/Schema.ts:210-211`). Standard keys are
  `title`, `description`, `identifier`, `examples` and a few more. Any other key is accepted untyped
  (`effect/src/Schema.ts:19129`). A typed custom key is added by module augmentation of
  `Schema.Annotations.Augment` (`upstream/packages/effect/SCHEMA.md:7154-7167`). The survey compiled that form.
- **Defaults.** `Schema.withDecodingDefaultKey(Effect.succeed(x))` for a key missing in saved data
  (`effect/src/Schema.ts:6050`), `Schema.withConstructorDefault` for `make` and `new` (`:5970`). They are separate.
- **Transformations.** `A.pipe(Schema.decodeTo(B, transformation))`. JSON through `Schema.toCodecJson`.
- **Evolving data: no idiom.** `SCHEMA.md` has no section on versions. The one worked example keeps a single schema
  and makes it read old rows with a decoding default (`effect/src/eventlog/EventRow.ts:89-108`). The event log says
  plainly what it does not catch: "Changes to a field's meaning between schema versions aren't detected"
  (`effect/src/eventlog/EventLog.ts:42`). Workflows, Rpcs and persisted values carry no version field. A union of
  old shapes that decodes to the newest does work (the survey ran it), but it is our construction, not upstream's.

### 1.6 Errors

- **`Schema.TaggedError` is the name in 4.2.2.** `Schema.TaggedErrorClass` does not exist: my first sketch failed
  with `TypeError: Schema.TaggedErrorClass is not a function`, and the migration notes say the name was removed
  (`upstream/migration/v3-to-v4.md:15048`). Form:
  `class E extends Schema.TaggedError<E>()("E", { ... }) {}` (`effect/AGENTS.md:46`).
- **Library errors carry a path identifier:** `Schema.TaggedError<ConnectionError>("effect/sql/SqlError/ConnectionError")`
  (`effect/src/sql/SqlError.ts:33`), 48 of 50 classes.
- **`Data.TaggedError` is still used** (99 classes), by the look of it for errors that hold a value no schema
  describes. That reading is a guess.
- **Raise and catch.** `return yield* new E({...})` (`effect/AGENTS.md:32-34`), `Effect.catchTag("A", ...)`, also
  with an array of tags (`effect/AGENTS.md:201-204`), `Effect.catchTags`, `Effect.catch` for all.
- **Reasons.** One error class with `reason: Schema.Union([...tagged classes])`, handled by
  `Effect.catchReason("AiError", "RateLimitError", ...)` or `Effect.unwrapReason`
  (`effect/src/Effect.ts:5226`, `:5838`).
- `cause: Schema.Defect()` is a call in v4 (`effect/AGENTS.md:167`).

### 1.7 Generators

- The rule: `Effect.gen` inline, `Effect.fn("name")` for a reusable function when a span helps, `Effect.fnUntraced`
  "particularly in library implementations and hot paths", and "avoid functions that only wrap and return
  `Effect.gen`" (`effect/AGENTS.md:13-17`).
- Span names are `Service.method` (`effect/AGENTS.md:152`, `"Database.query"`).
- The library follows its own rule hard: 579 `Effect.fnUntraced(` and one `Effect.fn(` in `effect/src`
  (`notes/schema-errors-fn-testing-docs.md`, 3.3). Handlers in docs use `Effect.fn`.
- Extra behavior goes in as more arguments to `Effect.fn`, not `.pipe` (`effect/AGENTS.md:80-81`).

### 1.8 Testing

- `import { assert, describe, it } from "@effect/vitest"` is the top line of 467 upstream test files.
- `it.effect` runs with `TestClock` and `TestConsole`. `it.live` uses the real clock. `layer(L)("name", (it) => ...)`
  shares a layer. `it.effect.prop` for property tests (7 uses, so it is rare).
- `assert`, not `expect`. `TestClock.adjust("1 second")` from `effect/testing`.
- A module ships its own test door: `Entity.makeTestClient` (`effect/src/cluster/Entity.ts:704`), `RpcTest.makeClient`,
  `HttpApiTest.groups`, `GraphQLClient.layerTest`, `Layer.mock(Service, partial)` (`effect/src/Layer.ts:4143`).

### 1.9 JSDoc

- There is a written rule set: `upstream/.agents/skills/jsdocs/declarations.md`. One summary paragraph that starts
  with a present-tense verb, then at most `**When to use**`, `**Details**`, `**Gotchas**` in that order, then
  `**Example** (Title)` with one `ts` fence, then tags in the order `@see`, `@stability`, `@category`, `@since`.
- Counts in `effect/src`: `**Details**` 6863, `**Example**` 6675, `**When to use**` 4234, `**Gotchas**` 1518.
  `@since` 17100, `@stability` 16642, `@category` 15315. `@example` as a tag: 0.
- Categories are lowercase plurals: `models`, `constructors`, `combinators`, `schemas`, `guards`, `services`,
  `layers`, `errors`.

## Part 2. Kalfa today, name by name

Read: `kalfa/program/README.md`, `src/index.ts`, `Program.ts`, `State.ts`, `Step.ts`, `Journal.ts`, `Tool.ts`, the
export list of `Process.ts`, `internal/declaration.ts`, `internal/implementation.ts`, `internal/words.ts`, and the
four programs in `lab/reference/first-pack/`.

### 2.1 What already reads as upstream

| Name | Why it is idiomatic |
| --- | --- |
| `Journal`, `Step`, `Supervisor` as `Context.Service` classes keyed `"@kalfa/program/Journal"` | Rule 4, to the letter (`kalfa/program/src/Journal.ts:47`) |
| `Journal.layerMemory`, `JournalLedger.layer(settings)`, `Process.layerMemory` | Rule 6 |
| `export * as Program`, `export * as State`, `export * as Tool` | Rule 8, the namespace half |
| `State.make(name, { schema, defaultValue })` with a lazy `defaultValue` | The option names of `Atom.kvs` and `Context.Reference` |
| `Tool.make(name, { parameters, success, error, execute })`, and a tool use is an Effect | `ai/Tool`'s `parameters` plus `Activity`'s `execute`, defaults `Void` and `Never` as upstream. An `Activity` is yieldable too. The nearer upstream name for a journaled piece of outside work is `Activity`, not `Tool` |
| `Tool.deferred` with `token`, `succeed`, `fail` | `DurableDeferred.token`, `succeed`, `fail` (`effect/src/workflow/DurableDeferred.ts:590`, `:797`, `:851`) |
| `Program.supervise` as a `dual` with a `Schedule` | A combinator on a value, with upstream's own retry type |
| `InvalidProgram`, `ProgramUnavailable` as `Schema.TaggedError` | Rule 10 |
| JSDoc with a summary, `**Details**` and `@category` | Half of 1.9 |
| State identity by an explicit name | Same as every upstream saved state (1.4) |

### 2.2 What an Effect author would expect instead

| Kalfa today | Verdict | What an Effect author expects, and the precedent | What the change costs |
| --- | --- | --- | --- |
| `Program.make(name, { args, inputs, events, outputs, startup, needs })`, all seven keys required, so Notes writes `args: {}`, `outputs: {}`, `startup: { actions: [] }`, `needs: []` | Not idiomatic | Every key optional with a default (`Rpc.make("GetCount", { success })`, `effect/src/rpc/Rpc.ts:991`). | Small. Loses the "say it even when empty" habit, if that was on purpose. |
| `Program.make` has three overloads. One returns a callable `Program`, one a `Declaration`, picked by which keys the bag has | Not idiomatic | One constructor, one result type. Upstream splits by module (`Rpc.make` and `RpcGroup.make`), never by the shape of the bag. | Medium: two public models (the pipe-built program and the declared one) become one. |
| `inputs: { save: Schema.Struct({...}) }`, a record of bare schemas | Half | Each message a value: `Rpc.make("save", { payload: {...} })`, then a list. A value can carry its own metadata, be exported, reused and prefixed (rule 3). Record-of-schemas has a precedent only in `Schema.TaggedUnion` and `cli`. | Medium. Reads longer for small programs. |
| `Schema.Struct({...}).annotate({ actions: ["save"], description })` | Not idiomatic for `actions` | `description` on the schema is right. `actions` is not a fact about the data, it says who may send. Upstream puts that on the message: `.annotate(ClusterSchema.Persisted, true)`, typed, with a default (rule 3). The bare `actions` key is untyped (`effect/src/Schema.ts:19129` accepts any key) and is not namespaced, while `say` uses `"@kalfa/program/words"`. | Small. A `Context.Reference` gives the type and the default for free: rendering A does it in one line. |
| `startup: { actions: [] }` | Not idiomatic | The same key, set with `.annotate` on the program. | Small. |
| `Program.say(schema, fn)` | Half | It is a schema annotation behind a helper, which upstream does too. But the words are how an event is shown, not what its data is. Expected: an annotation on the event value, such as `.annotate(Program.Words, fn)`. The name `say` matches nothing upstream. | Small. |
| `Program.implement(declaration, { inputs: {...} })` returns an opaque object found again through a `WeakMap` | Not idiomatic | `Notes.toLayer(Notes.of({...}))`, or `toLayer(Effect.gen(...))` when handlers share setup (rule 1). The result is a `Layer`, so it composes with every other layer. | Large. The run today is a stream operator, not a layer. See 2.3. |
| `Program.bind({ declaration, implementation })` returns `Result<Program, InvalidProgram>` | Different job | Upstream trusts the types, so it has no runtime check of a declaration. Kalfa loads packs it does not trust, so a checked door is a real need. Keep it, as the host's door, apart from the author's API. | None. Naming only: it validates and registers, it does not "bind". |
| `Program.emit(declaration, "saved", note)` | Half | The tag string plus payload has a precedent (`EventLog` client, 1.3). Passing the declaration as an argument has none: upstream hangs the call on the declared value (`workflow.execute`, `entity.client`). Expected: `Notes.emit("saved", note)`. | Small. |
| Messages are `{ _tag: "add", data: {...} }` | Not idiomatic | `payload`, the word in five modules. `data` is used nowhere upstream for this. | Wire format change: needs a migration of saved journals. |
| `needs: [{ service: Worktree, contract: scan }]` with `scan = { role, operation, path, version, input, answer, events }` written by hand | Not idiomatic | A capability is a protocol, so declare it with the protocol tools: `Rpc.make("changes", { payload, success })`, and the service is its client. `input` and `answer` are `payload` and `success`. `version`, `role` and `path` are annotations. The list itself is the one part upstream also writes by hand when the runtime must know: `Tool` `dependencies`, middleware `requires`. | Medium. Kalfa must keep the list on the value, since the host reads it before start and a type is gone by then. |
| `class Worktree extends Program.Service<Worktree, Program.Provider<typeof scan>>()` then `(yield* Worktree).call({ folder })` | Half | A service class is right. One generic `call` is not: an Effect service has named methods (`worktree.changes({ folder })`), as an `RpcClient` has one method per Rpc. | Comes with the row above. |
| `Program.gen`, `Program.Schema`, `Program.Service`, `Program.Clock`, `Program.DateTime`, `Program.Duration` | Not idiomatic | `import { Effect, Schema, Context } from "effect"`. No upstream module re-exports another's API (1.1). A reader who knows Effect has to learn that `Program.gen` is `Effect.gen`. | The import rule for packs would allow `effect` beside `@kalfa/program`. That is a product boundary, so it is the owner's call, not an idiom's. |
| `State` is an `Effect`: `yield* notes` reads it, and it has `.set` and `.update` methods | Half | Two readings. As a key (it is its own requirement), yielding is fine: a `Context.Reference` yields its value. As a cell, it is what v4 removed: "prevent those values from being passed accidentally to Effect combinators" (`upstream/migration/yieldable.md:172-174`). `Effect.all([notes, told])` reads both today, in silence. Expected: `State.get(notes)`, `State.set(notes, v)`, `State.update(notes, f)`, `State.modify(notes, f)` as free functions (rule 7). | Small in code, wide in use: every program and doc. `modify` is missing today and is the op Notes wants (make the note and store it in one go). |
| A state is its own requirement, and the run removes it | Idiomatic in spirit | It is the `Exclude<RX, CurrentAddress>` move of `Entity.toLayer` and of middleware `provides` (1.3). The `Write` marker for "outputs cannot write" is the same idea as `AtomContext` against `WriteContext`. | None. Keep. |
| `State.make("notes", ...)` with a bare local name | Half | Upstream keys are paths: `"effect/cluster/ClusterSchema/Persisted"`. A bare `"notes"` is what makes two libraries clash (T8). | Small, if the key may carry a library prefix. |
| `Program.Step` service with `{ id, metadata }` | Half | Right kind of thing, other name: `CurrentStep` or `CurrentDelivery` (1.2). | A rename. |
| `Process` is a class with 20 statics, schemas and functions together (`Process.startChild`, `Process.Name`, `Process.layerMemory`) | Half | A module `Process` (namespace) that exports the service class, the schemas and the functions. v4 removed static accessors on service classes (1.2). Kalfa's statics are hand-written, so they keep their types, but the shape is the v3 habit. | Medium, mostly a move. |
| `whereis`, `demonitor`, `startChild`, `terminateChild` | On purpose, I think | These are OTP's words. Upstream would write `whereIs`. A known vocabulary is a fair reason to keep them. | None. |
| Calling a program as a function: `counter()` gives a stream operator | Not idiomatic | Declared values are not callable upstream. Running is a method or a client: `workflow.execute(payload)`, `entity.client`. | Comes with `toLayer`. |
| Step handlers given as `(data) => Program.gen(function* () {...})` | Not idiomatic | `Effect.fn("Notes.save")(function* ({ payload }) {...})`. The first is the "function that only wraps `Effect.gen`" the guide says to avoid (rule 9), and it gives no span name. | Small. Needs `effect` importable (see the re-export row). |
| Lowercase tags: `"add"`, `"saved"`, `"tool_answer"`, `"taken_over"` | Half | Upstream tags are PascalCase (`"Increment"`, `"UserCreated"`). Kalfa's input names are typed by a person in a room (`@mine save`), which is a reason for the inputs. It is no reason for `tool_answer`. | Wire format. Low value. |
| `InvalidProgram` with `reason: Literals([...])` | Half | A `reason` field is the upstream word, but it holds tagged classes so `catchReason` works (rule 10). A literal union cannot carry per-reason data. | Small. |
| JSDoc has no `@since`, no `@stability`, no `**When to use**`, no `**Example**` | Half | See 1.9. `@stability` matters most: it tells a pack author what may change. | Hours of writing, no code. |
| `Program.retryWhile`, `Program.ask`, `Program.PositiveInt`, `Program.NonBlankString`, `Program.ActorName` on the `Program` module | Not idiomatic | One module per concept (rule 8). Schemas for fields are not "program". They sit there because a pack can import one module. | Comes with the import rule. |

### 2.3 The one finding that is not a rename

Most rows above are names. One is a shape: **Kalfa runs a program as a stream operator, and upstream runs a declared
protocol as a layer.** `counter()` maps an input stream to an output stream and needs `Journal`. `Notes.toLayer(...)`
registers handlers with a runtime service (`Sharding`, `WorkflowEngine`) that owns the mailbox.

The stream form is not wrong. It is simple to test and it makes "one message is one step" plain. But it is why
`implement`, `bind`, the `WeakMap` and the callable value exist: there is no layer to hang the handlers on. Moving to
`toLayer` means Kalfa owns a runtime service, say `Programs`, that the layer registers with. That is the shape of
`Entity` plus `Sharding`, and it is the largest change in this report. I did not build it, so its cost is a guess:
the kernel keeps its journal and step logic, and gains a registry.

## Part 3. Three renderings of Notes

All three are in [`sketches/`](./sketches/). None uses positional identity or an ordering rule: every state and every
message is found by an explicit name or key.

| | A. Entity, pure upstream | B. Declared like an Entity, run by Kalfa | C. State like an Atom |
| --- | --- | --- | --- |
| File | `sketches/a-entity.test.ts` | `sketches/b-declared.sketch.ts` | `sketches/c-atom.sketch.ts` |
| Status | **Runs.** 2 tests pass, types check | **Sketch.** Types check against a `declare`d API, nothing runs | **Sketch.** Types check against a `declare`d API, nothing runs |
| Modeled on | `Entity` + `Rpc` + `KeyValueStore.toSchemaStore` | `Entity.make` / `toLayer` / `of`, `Context.Reference` for state keys, `Ref` for op names | `Atom.kvs`, `Atom.readable`, `runtime.fn` |
| Notes program, lines | 47 | 48 | 35 |
| New public names Kalfa would own | 0 | About 12, of which 8 are names upstream already teaches | About 8 |

### A. Notes as an upstream `Entity`

```ts
const Save = Rpc.make("Save", { payload: { text: Schema.NonEmptyString }, success: Note })
  .annotate(Actions, ["save"])
  .annotate(ClusterSchema.Persisted, true)

export const Notes = Entity.make("Notes", [Save, Find, Archive])

export const NotesLayer = Notes.toLayer(
  Effect.gen(function*() {
    const address = yield* Entity.CurrentAddress
    const store = KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, Schema.Array(Note))
    // ...
    return Notes.of({
      Save: Effect.fn("Notes.Save")(function*({ payload }) { /* read, write, return the note */ })
    })
  })
)
```

**What holds, by test:** a typed client (`mine.Save({ text })`), a typed error by tag (`NoteMissing`), two processes
with separate notes, and the metadata read back from the declaration with no handler in sight.

**What it costs:**

- **An event is only the reply to its own request.** `Save` returns the note to whoever sent it. There is no `saved`
  that a person can connect to another program's input. Connections would be Kalfa's to build, on top.
- **A write is not tied to the step.** `store.set` lands when it runs. A handler that writes and then fails leaves
  the write (T1). Nothing saves "the step ended" with the state, so a crash between the write and the reply runs
  the write again on redelivery (T2, T6). I did not test these, the code shows them: there is no step boundary to
  hold them.
- **State is by hand.** The key is built from the entity id in the handler. No read-only door for outputs.
- **It needs a cluster runtime** (`Sharding`, storage) even on one box. `TestRunner.layer` exists for that.
- It leans on `cluster` and `rpc`, both `@stability unstable`.

This is the "hand everything to Effect" end. It reads best to someone who knows Effect, and it drops the two laws
unless Kalfa adds them back around it.

### B. Declared like an Entity, run by Kalfa

```ts
class NotesState extends State.Service<NotesState>()("@kalfa/first/notes/NotesState", {
  schema: Schema.Array(Note),
  defaultValue: () => []
}) {}

const Save = Rpc.make("save", { payload: { text: Schema.NonEmptyString } }).annotate(Program.Actions, ["save"])
const Saved = Rpc.make("saved", { payload: Note }).annotate(Program.Words, (note: Note) => `saved note ${note.id}`)

export const Notes = Program.make("notes", {
  inputs: [Save, Find, Archive],
  events: [Saved, Found, Archived, Missing]
})

export const NotesLayer = Notes.toLayer(
  Notes.of({
    save: Effect.fn("Notes.save")(function*({ payload }) {
      const note = yield* State.modify(NotesState, (before) => {
        const note = new Note({ id: before.length + 1, text: payload.text, archived: false })
        return [note, [...before, note]]
      })
      yield* Notes.emit("saved", note)
    })
  })
)
```

**The idea:** Kalfa keeps its own run (a message is one saved step, events leave with the step) and takes every name
from upstream. An input is a real `Rpc`. An event is a real `Rpc` with only a payload. A state is a keyed class that
is its own requirement, as today, read and written with `State.get`, `set`, `update`, `modify`.

**What the types hold, checked by `tsc`:** an event the program did not declare does not compile, a payload that does
not fit does not compile, a missing handler does not compile (three `@ts-expect-error` lines in the file).

**What it costs:**

- The largest change of the three: `toLayer` needs the registry of 2.3, and messages become `{ _tag, payload }`.
- Using `Rpc` for an event borrows a type that has `success` and `error` slots an event never uses. A small own
  `Event.make(tag, { payload })` would be cleaner and is one more name.
- A class per state is heavier than `State.make`. `State.make({ key, schema, defaultValue })` with free functions
  would be the lighter form and loses only the class.
- Needs are not in the sketch, since Notes has none. For Watch I would write the host capability as an `Rpc` list
  and `needs: [Worktree]`. That part is a guess with no file behind it.
- How sure: medium that it reads as upstream, since every name is copied. Unknown whether the registry is cheap.

### C. State like an Atom

```ts
const notes = State.make({ key: "notes", schema: Schema.Array(Note), defaultValue: () => [] })
const active = State.readable((get) => get(notes).filter((note) => !note.archived))

export const NotesLayer = Notes.toLayer({
  save: Notes.fn(Schema.Struct({ text: Schema.NonEmptyString }), ({ text }, get) => {
    const note = { id: get(notes).length + 1, text, archived: false }
    get.update(notes, (before) => [...before, note])
    get.emit("saved", note)
  })
})
```

**The idea:** a handler gets a context. `get(state)` reads, `get.set` and `get.update` write, `get.emit` says an
event. A derived value gets a context with no `set`, so read-only is a type, as with `Atom.readable`.

**What it costs:**

- **No state is in a type.** Two libraries that both pick `key: "notes"` compile, and nothing says which states a
  program touches. Today's Kalfa catches the first at compile time when the types differ. This gives that up.
- Reads are plain calls, so every state a step may read has to be in memory before the step starts. Fine for a
  journal that replays everything, a limit for a state per key made in a loop (T8).
- A plain-function handler cannot `yield*` a host service. The sketch lets a handler return an Effect for that, so
  there are two handler styles.
- It is the shortest to read and the furthest from "an Effect program": the step is a callback, not an Effect.

### Which one

**B, if the owner wants Kalfa to read as upstream and keep its laws.** It is the only one of the three that keeps
compile-time state identity, the step boundary and named events, and its cost is known in kind (a registry, a wire
rename) if not in size. A shows what is lost when Effect owns everything. C reads shortest and gives up the type
checks that T8 and T10 ask about.

Short of B, six changes get most of the "reads as upstream" value at low cost, in this order: optional keys with
defaults, `payload` for `data`, `Notes.emit(...)` on the declared value, `State.get/set/update/modify` as free
functions with `modify` added, `actions` as a typed annotation, and `Step` renamed `CurrentStep`. Each is a rename
or an addition. None touches the journal's logic. How sure: high that each matches upstream, since each has a line
in Part 1. Not known: how many product files and saved journals each one touches. I did not count.

## How this was made

- Set up as `lab/WORKERS.md` says. `npx vitest run smoke` passed. The clone worked.
- Ran: `npx vitest run upstream/idioms` (2 tests pass) and `npx tsc --noEmit -p upstream/idioms` (no errors).
- Three background surveys read upstream and wrote the files in `notes/`. I read `effect/AGENTS.md` in full, and checked by
  `grep` or by running every line this report cites from `effect/src`.
- A failure, told whole: the brief named `Schema.TaggedErrorClass`. I used it, and the test file failed to load with
  `TypeError: Schema.TaggedErrorClass is not a function`. The 4.2.2 name is `Schema.TaggedError`.
- Owned lines: 0 kernel lines. The sketches declare an API and do not build it.
