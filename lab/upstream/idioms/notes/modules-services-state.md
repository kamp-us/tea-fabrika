# Effect 4.2.2 naming idioms: modules, services, state

Read from the installed `effect@4.2.2` source and the upstream clone at commit `dae59779` (also 4.2.2).
Paths: `effect/src/...` is `lab/node_modules/effect/src/...`. `upstream/...` is the clone in `/tmp/effect-upstream`.
`@effect/<pkg>/src/...` is `lab/node_modules/@effect/<pkg>/src/...`.

Counts come from a script that blanks block comments, then matches lines. They cover 450 public module files
(no `internal/`, no `index.ts`, no `ui/`). Treat each count as right to within a few.

Every line under "Findings" was checked in the source. Guesses sit under "Guesses" at the end of each part.

## The five facts that matter most

1. **There is no `Yieldable` in 4.2.2.** A value works with `yield*` in `Effect.gen` only if it is an `Effect` subtype.
   `upstream/migration/yieldable.md:12-14`: "There is no `Yieldable` trait that makes non-Effect values usable in `Effect.gen`."
2. **State values are plain values.** `Ref`, `SynchronizedRef`, `SubscriptionRef`, `TxRef`, `Deferred`, `Fiber`, `RcRef`,
   `Atom` cannot be yielded. You call a free function: `Ref.get(ref)`, `Deferred.await(d)`, `Fiber.join(f)`.
3. **Service keys are Effects.** `Context.Service` and `Context.Reference` keys, `Config`, `Exit` and yieldable errors can be yielded.
4. **Layers are named `layer` or `layerXxx`.** 59 modules export `layer`, 164 exports are `layerXxx`. No export ends in `Live` as a layer.
5. **No module re-exports `Effect.gen` or the `Schema` module as a member.** Modules that need the same idea build their own
   and reuse the word (`Option.gen`, `Atom.fn`, `LayerMap.Service`, `Model.Class`).

---

## A. Module shape

### A1. One module per concept, namespace imports, barrels

Findings

- 149 top-level modules, each a file named after its concept (`Ref.ts`, `Cache.ts`, `Layer.ts`).
  The root barrel has 149 lines of this shape. `effect/src/index.ts:51`: `export * as Arbitrary from "./Arbitrary.ts"`.
- The barrel is generated. `effect/src/index.ts:45`: `// @barrel: Auto-generated exports. Do not edit manually.`
  Same in sub-barrels: `effect/src/reactivity/index.ts:6`.
- The only value re-exports in the root barrel are six function helpers.
  `effect/src/index.ts:6-43`: `export { absurd, cast, flow, hole, identity, pipe } from "./Function.ts"`, each tagged `@category re-exports`.
  That tag is used nowhere else in `effect/src` outside `ui/` (grep `@category re-exports`: 6 hits, all in `index.ts`).
- Inside the library, modules import each other as namespaces.
  `effect/src/reactivity/Atom.ts:19`: `import * as Effect from "../Effect.ts"`.
  `effect/src/reactivity/Atom.ts:36`: `import * as Schema from "../Schema.ts"`.
- User code imports named namespaces from a barrel.
  `upstream/ai-docs/src/01_effect/03_services/01_service.ts:9`: `import { Context, Effect, Layer, Schema } from "effect"`.
  `upstream/ai-docs/src/01_effect/03_services/20_layer-composition.ts:10`: `import { SqlClient, SqlError } from "effect/sql"`.
- The `unstable` path segment is gone. `upstream/MIGRATION.md:60-61`:
  "Imports using `effect/unstable/<module>` must drop the `unstable` segment. For example, replace `effect/unstable/http` with `effect/http`".
  So Atom lives at `effect/reactivity/Atom`, not `effect/unstable/reactivity/Atom`.

### A2. Does a module re-export another module's function under its own namespace?

Findings, precedents (a member that is another module's value)

- `References` re-exports references that live in `Scheduler` and `Tracer`, same names.
  `effect/src/References.ts:24`: `export {` ... `CurrentTraceLevel,` ... `DisablePropagation,` (from `./Tracer.ts`, import at line 22),
  and `effect/src/References.ts:658-696`: `export { ... Scheduler } from "./Scheduler.ts"`.
- A member is an alias of another module's function, renamed to fit the local namespace:
  - `effect/src/Array.ts:513`: `export const fromOption: <A>(self: Option.Option<A>) => Array<A> = Option.toArray`
  - `effect/src/Array.ts:489`: `export const fromRecord ... = Record.toEntries`
  - `effect/src/Schema.ts:1466`: `export const is: typeof SchemaParser.is = SchemaParser.is`
  - `effect/src/reactivity/Atom.ts:2755`: `export const batch: (f: () => void) => void = Registry.batch`
  - `effect/src/Stream.ts:330`: `export const DefaultChunkSize: number = Channel.DefaultChunkSize`
  - `effect/src/devtools/DevTools.ts:24`: `export const layerSocket: Layer.Layer<never, never, Socket.Socket> = DevToolsClient.layerTracer`
  - `effect/src/schema/Model.ts:206`: `export const Override: <A>(value: A) => A & Brand<"Override"> = VariantSchema.Override`
- A whole module is re-exported by another package's barrel:
  - `upstream/packages/atom/vue/src/index.ts:41`: `export * as Atom from "effect/reactivity/Atom"` (also `AtomRegistry`, `AsyncResult`, `AtomRef`, `AtomHttpApi`, `AtomRpc`, lines 23-68).
  - `@effect/platform-node/src/NodeSocket.ts:20`: `export * from "@effect/platform-node-shared/NodeSocket"` (10 files do this).
  - `effect/src/protobuf/ProtobufDescriptor.ts:503`: `export * from "./ProtobufDescriptorProto.ts"` (the only `export * from` in a non-index module of `effect`).
- The other `export { ... }` blocks in modules only rename reserved words:
  `effect/src/Effect.ts:1900`: `export { void_ as void }`, `effect/src/Latch.ts:285`: `export { _await as await }`,
  `effect/src/Schema.ts:4696`: `export { ArraySchema as Array }`.

Findings, counter-precedents (no re-export of `Effect.gen`, `Effect.fn` or `Schema`)

- Only three modules export `gen`, each with its own implementation:
  `effect/src/Effect.ts:2268`, `effect/src/Option.ts:4568` (`export const gen: Gen.Gen<OptionTypeLambda> = (...args) => {`), `effect/src/Result.ts:2863`.
- Only three modules export `fn`: `effect/src/Effect.ts:25174`, `effect/src/Match.ts:399`, `effect/src/reactivity/Atom.ts:1358`.
  `Atom.fn` is not `Effect.fn`. It builds a function atom: `effect/src/reactivity/Atom.ts:1377-1383`:
  `<E, A, Arg = void>(fn: (arg: Arg, get: FnContext) => Effect.Effect<A, E, Scope.Scope | AtomRegistry>, options?: {...}): AtomResultFn<Arg, A, E>`.
- No module has a member named `Schema`, `Effect` or `Layer` that is the other module. Grep for
  `^export const \w+ = (Effect|Schema|Layer|Stream|Context)\.\w+$` in public modules finds one hit, a type alias for a field:
  `effect/src/ai/McpSchema.ts:326`: `export const Cursor: typeof Schema.String = Schema.String`.
- Atom and Rpc import `Schema` and take schemas as arguments. They do not hand `Schema` back.

Findings, same word reused for a new factory (not a re-export)

- Seven modules export their own `Service` class factory that wraps `Context.Service` with a different signature:
  `effect/src/LayerMap.ts:424`, `effect/src/LayerRef.ts:314`, `effect/src/reactivity/AtomRpc.ts:151`, `effect/src/reactivity/AtomHttpApi.ts:171`,
  `effect/src/rpc/RpcMiddleware.ts:287`, `effect/src/http-api/HttpApiMiddleware.ts:345`, `effect/src/graphql/GraphQLMiddleware.ts:187`.
  Shape: `export const Service = <Self>() => <const Id extends string, ...>(id: Id, options: {...})`.
- `Class` is exported by `Data`, `Schema`, `Request`, `Pipeable`, `persistence/Persistable` and `schema/Model`
  (`effect/src/Data.ts:50`, `effect/src/Schema.ts:17606`, `effect/src/Request.ts:401`, `effect/src/Pipeable.ts:604`,
  `effect/src/persistence/Persistable.ts:156`, `effect/src/schema/Model.ts:80-89`).
  `TaggedError` is exported by `Data` and `Schema` (`effect/src/Data.ts:919`, `effect/src/Schema.ts:17924`).

### A3. Constructor names: `make`, `empty`, `fromXxx`, `of`

Findings

- `make`: 183 of 450 modules export `make`. 223 more exports are `makeXxx` in 113 modules (`makeUnsafe`, `makeWith`, `makeFactory`).
  `effect/src/Ref.ts:178`: `export const make = <A>(value: A): Effect.Effect<Ref<A>> => Effect.sync(() => makeUnsafe(value))`.
- `make` returns an `Effect` when building needs the runtime or a scope, and a plain value when it does not:
  `effect/src/MutableRef.ts:121`: `export const make = <T>(value: T): MutableRef<T> => {`;
  `effect/src/reactivity/AtomRegistry.ts:147`: `export const make = (options?: {...}): AtomRegistry =>`;
  `effect/src/persistence/KeyValueStore.ts:256`: `export const make = (options: MakeOptions): KeyValueStore =>`.
- `make` can also be a ready `Effect` value, not a function: `effect/src/reactivity/Reactivity.ts:161`: `export const make = Effect.sync(() => {`.
- `empty`: 30 modules. `effect/src/Context.ts:966`: `export const empty = (): Context<never> => emptyContext`.
  `effect/src/HashMap.ts:291`. A constant, not a function, for Layer: `effect/src/Layer.ts:1207`: `export const empty: Layer<never> = succeedContext(Context.empty())`.
- `fromXxx`: 213 exports in 78 modules. `effect/src/Effect.ts:2822` `fromOption`, `effect/src/Effect.ts:2780` `fromResult`,
  `effect/src/HashMap.ts:331` `fromIterable`, `effect/src/ScopedRef.ts:87` `fromAcquire`, `effect/src/LayerMap.ts:270` `fromRecord`.
- Named variants beside `make` when one argument tells the whole story:
  `effect/src/Queue.ts:535`: `export const bounded = <A, E = never>(capacity: number): Effect<Queue<A, E>> => make({ capacity })`,
  also `sliding` (573), `dropping` (610), `unbounded` (649).
- `of`:
  - On a service key, `of` is an identity that only types the value. `effect/src/Context.ts:448`: `of<Service>(this: void, self: Service): Service {` `return self`.
    Used as `Database.of({ query })` (`upstream/ai-docs/src/01_effect/03_services/01_service.ts:33`).
  - The same identity helper sits on other definition objects: `effect/src/cluster/Entity.ts:181`: `of<Handlers extends HandlersFrom<Rpcs>>(handlers: Handlers): Handlers`.
  - As a free function, `of` wraps one value: `effect/src/Array.ts:7746`, `effect/src/Chunk.ts:393`, `effect/src/Iterable.ts:3057`. Only 4 modules export `of`.

### A4. `layer`, `layerXxx`

Findings

- Stated rule. `upstream/migration/services.md:196-199`:
  "Note: v4 adopts the convention of naming layers with `layer` (e.g. `Logger.layer`) instead of v3's `Default` or `Live`. Use `layer`
  for the primary layer and descriptive suffixes for variants (e.g. `layerTest`, `layerConfig`)."
- Counts in `effect/src` (no `ui/`): `export const layer` in 59 modules; 164 `layerXxx` exports in 76 modules; 3 `static readonly layer` on classes.
  Exports ending in `Live`: 2, neither is a layer (`effect/src/ai/TranscriptionModel.ts:430` `transcribeLive`, `effect/src/testing/TestClock.ts:740` `withLive`).
- Sample with paths:
  - `layerMemory`: `effect/src/persistence/KeyValueStore.ts:406`, `effect/src/persistence/Persistence.ts:1188`, `effect/src/workflow/WorkflowEngine.ts:742`,
    `effect/src/cluster/MessageStorage.ts:1401`, `effect/src/cluster/RunnerStorage.ts:255`, `effect/src/eventlog/EventJournal.ts:794`
  - `layerNoop`: `effect/src/FileSystem.ts:864`, `effect/src/cluster/MessageStorage.ts:1392`, `effect/src/cluster/RunnerHealth.ts:54`, `effect/src/cluster/Runners.ts:563`
  - `layerTest`: `effect/src/Stdio.ts:166`, `effect/src/graphql/GraphQLClient.ts:892`, `@effect/platform-node/src/NodeHttpServer.ts:947`
  - `layerSql`: `effect/src/persistence/KeyValueStore.ts:644`. `layerFileSystem`: `effect/src/persistence/KeyValueStore.ts:453`. `layerStorage`: `effect/src/persistence/KeyValueStore.ts:1039`
  - `layerKvs`, `layerRedis`: `effect/src/persistence/Persistence.ts:1177`, `:1199`. `layerBackingMemory`, `layerBackingSql`: `effect/src/persistence/Persistence.ts:253`, `:554`
  - `layerStoreMemory`, `layerStoreRedis`: `effect/src/persistence/PersistedQueue.ts:623`, `:1578`
  - `layerHttp`: `effect/src/rpc/RpcServer.ts:1165`, `effect/src/cluster/HttpRunner.ts:292`
  - `layerProtocolHttp`: `effect/src/rpc/RpcClient.ts:1282`, `effect/src/rpc/RpcServer.ts:1645`. `layerProtocolSocket`: `effect/src/rpc/RpcClient.ts:1608`
  - `layerJson`, `layerNdjson`: `effect/src/rpc/RpcSerialization.ts:864`, `:879`
  - `layerOptions`: `effect/src/reactivity/AtomRegistry.ts:188`. `layerFromConfig`: `effect/src/observability/Otlp.ts:147`
  - `layerDefaults`, `layerFromEnv`: `effect/src/cluster/ShardingConfig.ts:309`, `:462`
  - `layerConfig`: `@effect/sql-sqlite-node/src/SqliteClient.ts:384`, `@effect/platform-node/src/NodeRedis.ts:257`
  - `layerNoDeps`: `effect/src/LayerMap.ts:340`, `effect/src/LayerRef.ts:242`, and the docs (`upstream/ai-docs/src/01_effect/03_services/20_layer-composition.ts:32`)
- A `layer` export is a `Layer` value when it takes no input and a function when it takes options:
  `effect/src/reactivity/AtomRegistry.ts:214`: `export const layer: Layer.Layer<AtomRegistry> = layerOptions()`;
  `effect/src/cluster/ShardingConfig.ts:299`: `export const layer = (options?: Partial<ShardingConfig["Service"]>): Layer.Layer<ShardingConfig> =>`.
- v3 names with the word after were turned around. `upstream/migration/v3-to-v4.md:6609`: "`NodeHttpClient.agentLayer` -> `NodeHttpClient.layerAgent`: Direct rename".
  `upstream/migration/v3-to-v4.md:5441`: "`CliConfig.defaultLayer` -> `CliConfig.layer`".
- The docs still use a `Live` suffix for two local, app-level composed layers:
  `upstream/ai-docs/src/01_effect/06_running/20_layer-launch.ts:18`: `export const HttpServerLive = HttpRouter.serve(HealthRoutes).pipe(`,
  `upstream/ai-docs/src/40_sql/10_basics.ts:81`: `const SqlLive = MigratorLayer.pipe(Layer.provideMerge(SqlLayer))`.
  In the same docs, `layer` appears 44 times as a static or const name, `layerNoDeps` 4, `layerTest` 3, `layerMemory` 2.

### A5. TypeId and guards

Findings

- A TypeId is a string literal that starts with `~effect/` and follows the module path. 260 such declarations in 192 modules.
  `effect/src/Ref.ts:22`: `const TypeId = "~effect/Ref"`.
  `effect/src/persistence/KeyValueStore.ts:31`: `const TypeId = "~effect/persistence/KeyValueStore" as const`.
- When the id is public, a type and a const share the name:
  `effect/src/reactivity/Atom.ts:53`: `export type TypeId = "~effect/reactivity/Atom"` and `:62`: `export const TypeId: TypeId = "~effect/reactivity/Atom"`.
- Most ids are private in v4. `upstream/migration/v3-to-v4.md:13818`: "`Ref.RefTypeId` -> `none`: The Ref type id is internal in v4".
- Sub-ids add a path part: `effect/src/reactivity/Atom.ts:145`: `"~effect/reactivity/Atom/Writable"`; `effect/src/Context.ts:466`: `const ReferenceTypeId = "~effect/Context/Reference" as const`.
- Leftovers: 3 `Symbol.for` ids (`effect/src/http/Headers.ts:44`, `effect/src/sql/Statement.ts:38`, `:56`), and two ids with an old prefix
  (`effect/src/reactivity/Atom.ts:3219`: `"~effect-atom/atom/Atom/Serializable"`).
- Guards are `isXxx`, built on `hasProperty(u, TypeId)`. 599 `is*` exports in 173 modules (this count includes value predicates such as `isSome`).
  `effect/src/reactivity/Atom.ts:90`: `export const isAtom = (u: unknown): u is Atom<any> => hasProperty(u, TypeId)`.
  `effect/src/Context.ts:928`: `export const isKey = (u: unknown): u is Key<any, any> => hasProperty(u, ServiceTypeId)`.
- The contributor guide keeps guards and predicates apart. `upstream/.agents/skills/jsdocs/categories.md:23-24`: "guards narrow while predicates return booleans."

### A6. `dual` functions

Findings

- What it is. `effect/src/Function.ts:41-53`: "Creates a function that can be called in data-first style or data-last (`pipe`-friendly) style." and
  "Pass either the arity of the uncurried function or a predicate that decides whether the current call is data-first. Arity is the common case.
  Use a predicate when optional arguments make arity ambiguous."
- Use: about 1254 `dual(` assignments in 126 modules. 71 of them use the predicate form, for example `effect/src/Effect.ts:25795`: `(args) => isEffect(args[0]),`.
- Used when a function takes `self` plus at least one more argument:
  `effect/src/Ref.ts:243-316`: `export const set = dual<` `<A>(value: A) => (self: Ref<A>) => Effect.Effect<void>,` `<A>(self: Ref<A>, value: A) => Effect.Effect<void>` `>(2, ...`.
- Skipped, with examples:
  - One-argument functions: `effect/src/Ref.ts:206`: `export const get = <A>(self: Ref<A>) => Effect.sync(() => self.ref.current)`.
  - Constructors: `effect/src/Ref.ts:178`, `effect/src/Cache.ts:298`, `effect/src/rpc/Rpc.ts:985`. No `make` in the files read here is dual.
  - Functions on a service object are plain methods on the interface: `effect/src/persistence/KeyValueStore.ts:55`:
    `readonly set: (key: string, value: string | Uint8Array) => Effect.Effect<void, KeyValueStoreError>`.
  - Functions that take only an option bag: `effect/src/reactivity/Atom.ts:2844`: `export const kvs = <...>(options: {`.
- Not skipped for option bags that come with a `self`: `effect/src/reactivity/Atom.ts:3275-3289`, `serializable` is dual and its second argument is `options: { readonly key: string; readonly schema: S }`.
- A different two-step form for "key first, value second": `effect/src/Layer.ts:1404-1486`, `Layer.effect` accepts `(service)(effect)` and `(service, effect)`.
  Same for `Layer.succeed` (1060), `Layer.sync` (1244), `Layer.mock` (4143) and `Effect.provideService` (`effect/src/Effect.ts:13796-13799`).
- No written rule about when to use `dual` was found in `upstream/.agents`, `upstream/LLMS.md` or `upstream/ai-docs/src` (grep for `dual`, `data-first`, `data-last`: no hits).

### A7. Suffixes

Findings

- `Unsafe` is a suffix in v4. 158 exports end in `Unsafe`, 2 start with `unsafe` (`effect/src/ai/Tool.ts:2519`, `effect/src/persistence/Persistence.ts:1247`).
  `upstream/migration/v3-to-v4.md:13836`: "`Ref.unsafeMake` -> `Ref.makeUnsafe`: The unsafe suffix moved to the end."
  `upstream/migration/v3-to-v4.md:9231`: "Renamed to use the v4 Unsafe suffix convention." 75 rows in that file start from an `unsafeXxx` v3 name.
  It also applies to service methods: `effect/src/reactivity/Reactivity.ts:117`: `readonly invalidateUnsafe: (keys: ...) => void`.
- Meaning of `Unsafe` as documented: it runs now, outside `Effect`, and may throw.
  `effect/src/Ref.ts:126-131`: "Use when you need immediate synchronous construction and can guarantee that creating the `Ref` outside of `Effect` is safe." "Prefer `Ref.make` for Effect-wrapped creation in Effect programs."
  `upstream/migration/v3-to-v4.md:9213`: "`Array.unsafeGet` -> `Array.getUnsafe`: Direct word-order rename; it still throws for an out-of-bounds index."
- `Effect` (101 exports): the callback returns an `Effect`.
  `effect/src/SynchronizedRef.ts:905-945`: `updateEffect ... <A, R, E>(self: SynchronizedRef<A>, f: (a: A) => Effect.Effect<A, E, R>): Effect.Effect<void, E, R>`,
  beside `update` at 843-879 with `f: (a: A) => A`. Doc at `effect/src/SynchronizedRef.ts:260`: "@see {@link getAndUpdate} for pure updates that return the previous value".
- `Sync` (26 exports): the argument is a thunk, or the result comes back synchronously.
  `effect/src/Deferred.ts:725-795`: `failSync ... <A, E>(self: Deferred<A, E>, evaluate: LazyArg<E>): Effect<boolean>`.
  `effect/src/Schema.ts:1921` `decodeSync`. `effect/src/Context.ts:107`: `useSync<A>(f: (service: Shape) => A): Effect<A, never, Identifier>`.
- `Exit` (21), `Option` (33), plus `Result` and `Promise`: the suffix names the return container. Schema has the full row:
  `effect/src/Schema.ts:1571` `decodeEffect`, `:1646` `decodeExit`, `:1707` `decodeOption`, `:1776` `decodeResult`, `:1846` `decodePromise`, `:1921` `decodeSync`.
  `effect/src/Cache.ts:873-1081`: `getOption ... Effect.Effect<Option.Option<A>, E>`.
- `With` (85 exports): takes a function or extra settings where the plain name takes a value or uses defaults.
  `effect/src/Cache.ts:198-207`: `makeWith ... (lookup: (key: Key) => Effect.Effect<A, E, R>, options: { ... readonly timeToLive?: ((exit: Exit.Exit<A, E>, key: Key) => Duration.Input) | undefined`
  against `make` at 298-309 with `readonly timeToLive?: Duration.Input | undefined`. Doc at `effect/src/Cache.ts:193`: "@see {@link make} for a simpler cache constructor with a fixed time-to-live for all entries".
  Most common: `zipWith` (8 modules), `makeWith` (8), `containsWith` (4), `contextWith`, `clockWith`.
- `Some`: the callback returns an `Option`, `None` means no change. `effect/src/Ref.ts:1352-1442` `updateSome`.
  `upstream/migration/v3-to-v4.md:13842`: "`Ref.updateSome` -> `Ref.updateSome`: The operation remains; Option.none leaves the value unchanged."
- `Scoped` is rare (9 exports). `upstream/migration/v3-to-v4.md:12066`: "`Layer.scoped` -> `Layer.effect`: Scoped acquisition was merged into Layer.effect".

### A8. Option bags and positional arguments

Findings

- Stated rule for option types. `upstream/.agents/skills/effect-development/SKILL.md:20-21`:
  "Write option types inline in the signature by default. Mark fields `readonly` and add `| undefined` to optional fields".
  Lines 30-38: name the type only when "A substantial set of options is shared across several APIs" or it "needs complex conditional logic";
  "A long option list for a single API is not on its own a reason to extract a named type."
- Pattern 1, name or tag first, then `options`:
  - `effect/src/rpc/Rpc.ts:991-996`: `>(tag: Tag, options?: {` `readonly payload?: Payload` `readonly success?: Success` `readonly error?: Error`
  - `effect/src/workflow/Workflow.ts:471-477`: `>(tag: Tag, options: {` `readonly payload: Payload` `readonly idempotencyKey: (...) => string` `readonly success?: Success`
  - `effect/src/workflow/DurableDeferred.ts:100-104`: `name: string,` `options?: {` `readonly success?: Success | undefined`
  - `effect/src/cluster/Singleton.ts:49-53`: `name: string,` `run: Effect.Effect<void, E, R>,` `options?: { readonly shardGroup?: string | undefined }`
  - `effect/src/Context.ts:2312-2318`: `Reference: <Service>(key: string, options: { readonly defaultValue: () => Service`
  - `effect/src/reactivity/Atom.ts:2921-2925`: `searchParam = <...>(name: string, options?: { readonly schema?: S | undefined })`
- Pattern 2, one option bag that also holds the name:
  - `effect/src/workflow/Activity.ts:155-161`: `>(options: {` `readonly name: string` ... `readonly execute: Effect.Effect<...>`
  - `effect/src/persistence/PersistedQueue.ts:213-217`: `make = <S extends Schema.Constraint>(options: {` `readonly name: string` `readonly schema: S`
  - `effect/src/Pool.ts:284-288`: `make = <A, E, R>(options: {` `readonly acquire: Effect.Effect<A, E, R>` `readonly size: number`
  - `effect/src/Cache.ts:305-310`: `options: {` `readonly lookup: (key: Key) => Effect.Effect<A, E, R>` `readonly capacity: number`
  - `effect/src/RcRef.ts:161-176`: `options: {` `readonly acquire: Effect.Effect<A, E, R>` `readonly idleTimeToLive?: Duration.Input | undefined`
  - `effect/src/Queue.ts:482-486`: `options?: {` `readonly capacity?: number | undefined` `readonly strategy?: "suspend" | "dropping" | "sliding" | undefined`
- Pattern 3, the main function first, then `options`:
  - `effect/src/persistence/PersistedCache.ts:64-69`: `>(lookup: (key: K) => Effect.Effect<...>, options: {` `readonly storeId: string` `readonly timeToLive: Persistable.TimeToLiveFn<K>`
  - `effect/src/LayerMap.ts:165-173`: `lookup: (key: K) => L,` `options?: { readonly idleTimeToLive?: ...; readonly preloadKeys?: PreloadKeys }`
  - `effect/src/LayerRef.ts:138-153`: `layer: Layer.Layer<I, E, R>,` `options?: { readonly idleTimeToLive?: ...; readonly preload?: ...; readonly invalidationSchedule?: ... }`
- Pattern 4, variadic members: `effect/src/rpc/RpcGroup.ts:419-420`: `make = <const Rpcs extends ReadonlyArray<Rpc.Any>>(...rpcs: Rpcs)`.
  `effect/src/cluster/Entity.ts:529-538`: `make = <...>(type: Type, protocol: Rpcs)`.
- `Cache.make` (lookup in the bag) and `Cache.makeWith` (lookup positional) differ, so upstream is not fully uniform here.

### A9. Pipeable, fluent methods, free functions

Findings

- `effect/src/Pipeable.ts:46`: `export interface Pipeable {` `pipe<A>(this: A): A` ... Module doc, lines 6-7:
  "code can be written as `value.pipe(f, g, h)` instead of deeply nesting calls. This is the method form used by many Effect data types".
- Data types get `.pipe` from a shared prototype: `effect/src/Ref.ts:112`: `...PipeInspectableProto,`. About 167 such sites in 77 modules.
  `effect/src/Ref.ts:61`: `export interface Ref<in out A> extends Ref.Variance<A>, Pipeable {`.
- Data types have no other methods. Their operations are free functions in the module (see part C).
- "Definition" objects have fluent methods that return a new definition:
  - `effect/src/rpc/Rpc.ts:102-126`: `setSuccess<S extends Schema.Top>(schema: S): Rpc<`, `setError<...>`, `setPayload<...>`
  - `effect/src/rpc/RpcGroup.ts:48-80`: `add<...>(`, `merge<...>(`, `omit<...>(`, `middleware<...>(`, `prefix<...>(`, `toHandlers<`
  - `effect/src/cluster/Entity.ts:105-190`: `annotate<I, S>(key: Context.Key<I, S>, value: S): Entity<Type, Rpcs>`, `toLayer<`, `of<...>`, `toLayerQueue<`
  - `effect/src/workflow/Workflow.ts:69-134`: `annotate<I, S>(`, `readonly execute:`, `readonly poll:`, `readonly interrupt:`, `readonly resume:`
  - Used as a chain: `effect/src/cluster/ClusterCron.ts:144`: `Rpc.make("start").annotate(Persisted, true)`.
- Service objects have their operations as `readonly` fields (see `KeyValueStore`, `PersistenceStore`, `AtomRegistry`, `Reactivity` in part C).

Guesses for part A

- Guess: the split is "plain data type: free functions plus `.pipe`", "schema-like definition: fluent methods", "service: fields". No upstream text states it.
- Guess: `dual` is skipped for constructors and service methods because there is no `self` to pipe. No stated rule found.
- Guess: positional `tag`/`name` first is used when the string is the identity of a definition, and a bag holds the name when the thing is a runtime instance.

---

## B. Services

### B1. `Context.Service`

Findings

- Three call forms, all on one value (`effect/src/Context.ts:210`):
  1. Function style: `effect/src/Context.ts:262-268`: `<Identifier, Shape = Identifier>(key: string, options?: {...}): Service<Identifier, Shape>`.
     Used as `effect/src/sql/SqlClient.ts:306`: `export const SqlClient = Context.Service<SqlClient>("effect/sql/SqlClient")`.
  2. Class style with a shape: `effect/src/Context.ts:320-331`: `<Self, Shape>(): <const Identifier extends string, E, R = Types.unassigned, Args extends ReadonlyArray<any> = never>(id: Identifier, options?: {`
     `readonly make?: ((...args: Args) => Effect<Shape, E, R>) | Effect<Shape, E, R> | undefined`.
  3. Class style where the shape comes from `make`: `effect/src/Context.ts:387-395`: `<Self>(): <const Identifier extends string, Make extends Effect<any, any, any> | ((...args: any) => Effect<any, any, any>)>(id: Identifier, options: {` `readonly make: Make`.
     The class then has a static `make`: `& { readonly make: Make }`.
- `make` is stored, no layer is made. `upstream/migration/services.md:173-175`:
  "`Context.Service` with `make` stores the constructor effect on the class but does **not** auto-generate a layer. Define layers explicitly using `Layer.effect`".
  Real use: `effect/src/cluster/MessageStorage.ts:1380`: `static readonly layer: Layer.Layer<MemoryDriver> = Layer.effect(this)(this.make).pipe(`.
  `effect/src/ai/McpServer.ts:1610`: `static readonly layer: Layer.Layer<McpServer> = Layer.effect(McpServer)(McpServer.make)`.
- Use in `effect/src` (no `ui/`): 150 `extends Context.Service<` class declarations in 96 modules, 42 `= Context.Service` const declarations in 35 modules.
- Key string. Docs rule, `upstream/ai-docs/src/01_effect/03_services/01_service.ts:16-18`:
  "The string identifier for the service, which should include the package name and the subdirectory path to the service file." with `"myapp/db/Database"`.
  In the library, 143 of 151 class keys start with `effect/` and follow the module path:
  `effect/src/persistence/Persistence.ts:67`: `}>()("effect/persistence/Persistence") {}`;
  `effect/src/persistence/PersistedQueue.ts:184`: `>()("effect/persistence/PersistedQueue/PersistedQueueFactory") {}`;
  `effect/src/cluster/Sharding.ts:230`: `}>()("effect/cluster/Sharding") {}`; `effect/src/Effect.ts:27483`: `>()("effect/Effect/Transaction") {}`.
  Service keys have no `~`. TypeIds have it. A few modules pass their TypeId as the key anyway: `effect/src/reactivity/AtomRegistry.ts:174`: `export const AtomRegistry = Context.Service<AtomRegistry>(TypeId)`.
  Leftover old keys: `effect/src/ai/IdGenerator.ts:58`: `"@effect/ai/IdGenerator"`, `effect/src/socket/SocketServer.ts:27`: `"@effect/platform/SocketServer"`.
- The key is the identity. `effect/src/Context.ts:176-178`: "The string key is the runtime identity of the service. Reusing the same key string for unrelated services makes them occupy the same slot in a `Context`."
- Members of a key (`effect/src/Context.ts:104-109`):
  `of(this: void, self: Shape): Shape`, `context(self: Shape): Context<Identifier>`,
  `use<A, E, R>(f: (service: Shape) => Effect<A, E, R>): Effect<A, E, R | Identifier>`, `useSync<A>(f: (service: Shape) => A): Effect<A, never, Identifier>`.
  From `Key` (`effect/src/Context.ts:69-74`): `readonly Service: Shape`, `readonly Identifier: Identifier`, `readonly key: string`.
- `Foo["Service"]` is the way to name the shape type. `upstream/ai-docs/src/01_effect/03_services/01_service.ts:44-45`:
  "If you ever need to access the service type, use `Database["Service"]`". Library use: `effect/src/cluster/ShardingConfig.ts:241`: `export const defaults: ShardingConfig["Service"] = {`.
- No accessors. `upstream/migration/services.md:81`: "In v4, accessors are removed. The most direct replacement is `Service.use`".
  And `:126`: "**Prefer `yield*` over `use` in most cases.**"
- The module that owns a key often also exports small free functions that read the service, so callers need no `yield*`:
  `effect/src/reactivity/Reactivity.ts:458-460`: `export const invalidate = (keys: KeysInput): Effect.Effect<void, never, Reactivity> => Reactivity.use((r) => r.invalidate(keys))`.
  `effect/src/reactivity/Atom.ts:3061-3062`: `export const get = <A>(self: Atom<A>): Effect.Effect<A, never, AtomRegistry> => AtomRegistry.use((r) => Effect.succeed(r.get(self)))`.
- Two shapes for the key and its module:
  - Class in user code and in newer modules: `export class Persistence extends Context.Service<Persistence, {...}>()("...") {}` (`effect/src/persistence/Persistence.ts:62`).
  - Interface plus same-named const, with `make` and `layer*` as module exports: `effect/src/persistence/KeyValueStore.ts:40` (`export interface KeyValueStore {`),
    `:235-238` (`export const KeyValueStore: Context.Service<KeyValueStore, KeyValueStore> = Context.Service("effect/persistence/KeyValueStore")`), `:256` `make`, `:406` `layerMemory`.

### B2. `Context.Reference`

Findings

- Signature. `effect/src/Context.ts:2312-2319`: `export const Reference: <Service>(key: string, options: { readonly defaultValue: () => Service ... }) => Reference<Service> = Service as any`.
  The option is `defaultValue`, and it is a thunk. `effect/src/Context.ts:2278-2279`: "The default value is computed lazily and cached on the reference."
- Type. `effect/src/Context.ts:500-505`: `export interface Reference<in out Shape> extends Service<never, Shape> {` `readonly defaultValue: () => Shape`.
  It needs nothing from the context (`never`), so yielding it adds no requirement.
- It replaces `FiberRef`. `upstream/migration/fiberref.md:3-5`: "In v4, `FiberRef`, `FiberRefs`, `FiberRefsPatch`, and `Differ` have been removed.
  Fiber-local state is now handled by `Context.Reference`". There is no `effect/src/FiberRef.ts`.
- Use: 102 `Context.Reference(` calls in 47 public modules. Ten real ones:
  1. `effect/src/internal/references.ts:58`: `export const CurrentLogLevel: Context.Reference<Severity> = Context.Reference<Severity>(CurrentLogLevelKey, {` (public at `effect/src/References.ts:234`)
  2. `effect/src/Tracer.ts:578-580`: `export const DisablePropagation = Context.Reference<boolean>("effect/Tracer/DisablePropagation", { defaultValue: constFalse }`
  3. `effect/src/Schedule.ts:101`: `export const CurrentMetadata = Context.Reference<Metadata>("effect/Schedule/CurrentMetadata", {`
  4. `effect/src/cluster/ClusterSchema.ts:47`: `export const Persisted = Context.Reference<boolean>("effect/cluster/ClusterSchema/Persisted", {`
  5. `effect/src/cluster/ClusterSchema.ts:194-196`: `export const ShardGroup = Context.Reference<(entityId: EntityId) => string>("effect/cluster/ClusterSchema/ShardGroup", { defaultValue: () => (_) => "default" }`
  6. `effect/src/rpc/Rpc.ts:1276`: `export const TracingEnabled = Context.Reference<"client" | "server" | "both" | "none">(`
  7. `effect/src/http/HttpClient.ts:3456`: `export const TracerPropagationEnabled = Context.Reference<boolean>("effect/http/HttpClient/TracerPropagationEnabled", {`
  8. `effect/src/workflow/Workflow.ts:1081`: `export const CaptureDefects = Context.Reference<boolean>(`
  9. `effect/src/sql/SqlClient.ts:1077`: `export const SafeIntegers = Context.Reference<boolean>("effect/sql/SqlClient/SafeIntegers", {`
  10. `effect/src/http/Multipart.ts:895`: `export const MaxParts = Context.Reference<number | undefined>("effect/http/Multipart/MaxParts", {`
  Also a class form: `effect/src/cli/CliConfig.ts:24`: `export class CliConfig extends Context.Reference<CliConfig.Service>("effect/cli/CliConfig", {`.
- Names are PascalCase nouns, often `CurrentXxx`, `XxxEnabled`, `MaxXxx`. Keys are `effect/<Module>/<Name>`.
- How it is read: yield it. `upstream/migration/fiberref.md:25-26`: the text ends "`yield*` them directly."
- How it is set:
  - For one effect: `upstream/migration/fiberref.md:81-82`: "In v4, references are set via `Effect.provideService`, which scopes the value to the provided effect."
    Signature: `effect/src/Effect.ts:13848`: `<I, S>(service: Context.Key<I, S>, implementation: S): <A, E, R>(self: Effect<A, E, R>) => Effect<A, E, Exclude<R, I>>`.
  - For a layer graph: `effect/src/sql/SqlClient.ts:1062` (doc example): `Layer.succeed(SqlClient.SafeIntegers, true)`;
    `effect/src/cli/CliConfig.ts:92`: `Layer.succeed(CliConfig, make(options))`; `effect/src/http/HttpRouter.ts:1525`: `Layer.succeed(RouterConfig)(options.routerConfig)`.
  - As an annotation on a definition: `effect/src/cluster/ClusterCron.ts:142`: `.annotate(Persisted, true)`. The same references double as annotation keys
    (`effect/src/cluster/Entity.ts:105`: `annotate<I, S>(key: Context.Key<I, S>, value: S)`).
  - There is no `set` that mutates a reference in place. `upstream/migration/v3-to-v4.md:11601`: "references have a defaultValue and no fork/join patching."
- A config with defaults can also be a plain `Service` plus `defaults` and `layer(options?)`: `effect/src/cluster/ShardingConfig.ts:31`, `:241`, `:299`.

### B3. How modules ship layers, and "depend on the key, provide at the edge"

Findings

- The exact words "depend on the tag" or "provide at the edge" do not appear in `upstream/LLMS.md`, `upstream/ai-docs/src` or `upstream/.agents` (grep for `edge`, `entry point`, `once`).
- The closest stated guidance:
  - `upstream/LLMS.md:124-126`: "Effect services are the most common way to structure Effect code. Prefer using services to encapsulate behaviour over other approaches, as it ensures that your code is modular, testable, and maintainable."
  - `upstream/ai-docs/src/01_effect/03_services/01_service.ts:20-21`: "Attach a static layer to the service, which will be used to provide an implementation of the service."
  - `upstream/ai-docs/src/01_effect/03_services/20_layer-composition.ts:4-5`: "Build focused service layers, then compose them with `Layer.provide` and `Layer.provideMerge` based on what services you want to expose."
  - `upstream/ai-docs/src/01_effect/06_running/20_layer-launch.ts:25-26`: "This entrypoint pattern works well when the whole app is represented as layers (for example: HTTP server + background workers)."
  - `upstream/.agents/skills/jsdocs/categories.md:20-21`: "services are contracts, tags identify services, and layers provide them".
- The shape the docs teach (`upstream/ai-docs/src/01_effect/03_services/20_layer-composition.ts:32-69`):
  `static readonly layerNoDeps` needs `SqlClient.SqlClient`; `static readonly layer = this.layerNoDeps.pipe(Layer.provide(SqlClientLayer))`;
  `static readonly layerWithSqlClient = this.layerNoDeps.pipe(Layer.provideMerge(SqlClientLayer))`.
- The shape the library uses: the layer names its needs in its type and the caller provides them.
  `effect/src/persistence/Persistence.ts:1177`: `export const layerKvs: Layer.Layer<Persistence, never, KeyValueStore.KeyValueStore> =`;
  `effect/src/persistence/PersistedQueue.ts:354-358`: `export const layer: Layer.Layer<PersistedQueueFactory, never, PersistedQueueStore> = Layer.effect(PersistedQueueFactory, makeFactory)`.
- Test layers follow the same naming: `upstream/ai-docs/src/09_testing/20_layer-tests.ts:24`: `static readonly layerTest = Layer.effect(`.

### B4. Layer helpers

Findings

- `Layer.effect` also covers scoped builds: `effect/src/Layer.ts:1486`: `<I, S, E, R>(service: Context.Key<I, S>, effect: Effect<Types.NoInfer<S>, E, R>): Layer<I, E, Exclude<R, Scope.Scope>>`.
- `Layer.unwrap`: `effect/src/Layer.ts:1645-1647`: `export const unwrap = <A, E1, R1, E, R>(self: Effect<Layer<A, E1, R1>, E, R>): Layer<A, E | E1, R1 | Exclude<R, Scope.Scope>>`.
  Doc use: pick a layer from config (`upstream/ai-docs/src/01_effect/03_services/20_layer-unwrap.ts:51`).
- `Layer.effectDiscard`: `effect/src/Layer.ts:1573`: `export const effectDiscard = <X, E, R>(effect: Effect<X, E, R>): Layer<never, E, Exclude<R, Scope.Scope>>`.
  `upstream/LLMS.md:232`: "Use Layer.effectDiscard to encapsulate background tasks without a service interface."
- `Layer.mock` exists: `effect/src/Layer.ts:4143-4264`: `<I, S extends object>(service: Context.Key<I, S>, implementation: Types.NoInfer<PartialEffectful<S>>): Layer<I>`.
- `Layer.launch`: `effect/src/Layer.ts:4044`: `export const launch = <RIn, E, ROut>(self: Layer<ROut, E, RIn>): Effect<never, E, RIn>`.
- `LayerMap`: `effect/src/LayerMap.ts:81-115`, methods `get(key: K): Layer.Layer<I, E>`, `contextEffect(key: K)`, `invalidate(key: K): Effect.Effect<void>`.
  Class form: `effect/src/LayerMap.ts:424-452`, `LayerMap.Service<Self>()(id, { lookup, dependencies?, idleTimeToLive?, preloadKeys? })` or `{ layers, ... }`.
  The class gets `layer`, `layerNoDeps`, `get`, `contextEffect`, `invalidate` (`effect/src/LayerMap.ts:330-369`).
- `LayerRef` exists in 4.2.2 (`effect/src/LayerRef.ts`, `@stability unstable`). See C.

Guesses for part B

- Guess: "interface plus same-named const plus module-level `make`/`layer*`" is the older library shape and "class with static `layer`" is the taught app shape. Both are current. Upstream does not say which a new library module should pick.
- Guess: a reference is the right tool for a flag or setting with a safe default, and a service for anything that must be built. This matches all ten uses above and the doc line
  "For defining configuration values, feature flags, or any other service that has a default value" (`upstream/ai-docs/src/01_effect/03_services/10_reference.ts:4`), but the "must be built" half is our reading.

---

## C. State-like things

### C1. What can be yielded in 4.2.2

Findings

- `Effect.gen` only accepts Effects. `effect/src/Effect.ts:2322`: `<Eff extends Effect<any, any, any>, AEff>(f: () => Generator<Eff, AEff, never>): Effect<`.
- No `Yieldable` type exists. Grep for `Yieldable` in `effect/src` finds only `YieldableError` and one doc word in `effect/src/Config.ts:106`.
  `asEffect` exists only in `effect/src/Effectable.ts:74` (`abstract asEffect(): Effect.Effect<A, E, R>`), as a way to write a custom Effect class.
  `upstream/migration/yieldable.md:85-86`: "`Effectable.Class.asEffect()` is a mechanism for defining custom Effects, not a conversion method available on every iterable value."
- Yieldable (they are `Effect` subtypes), with where that is implemented:
  | Value | Where |
  | --- | --- |
  | `Context.Service` key | `effect/src/Context.ts:69`: `export interface Key<out Identifier, out Shape> extends Effect<Shape, never, Identifier> {`; runtime at `effect/src/Context.ts:435-440`: `Effectable.Prototype<Service<never, any>>({ label: "Service", evaluate(fiber) { return exitSucceed(get(fiber.context, this)) } })` |
  | `Context.Reference` | `effect/src/Context.ts:500`: `export interface Reference<in out Shape> extends Service<never, Shape> {` |
  | `Config` | `effect/src/Config.ts:116`: `export interface Config<out T> extends Effect.Effect<T, ConfigError> {`; runtime `effect/src/Config.ts:135` |
  | `Exit` | `effect/src/Exit.ts:89`: `export interface Proto<out A, out E = never> extends Effect.Effect<A, E> {` |
  | Errors (`Data.TaggedError`, `Schema.TaggedError`, `Cause.*Error`) | `effect/src/Cause.ts:1315-1318`: `export interface YieldableError extends Error, Pipeable, Inspectable {` `readonly [Effect.TypeId]: Effect.Variance<never, this, never>` `[Symbol.iterator](): Effect.EffectIterator<Effect.Effect<never, this, never>>`; runtime `effect/src/internal/core.ts:696-712` |
  | `Pull` | `effect/src/Pull.ts:42-43`: `export interface Pull<...>` `extends Effect<A, E | Cause.Done<Done>, R>` |
  | SQL `Statement` | `effect/src/sql/Statement.ts:112`: `export interface Statement<A> extends Fragment, Effect.Effect<ReadonlyArray<A>, SqlError> {` |
  | CLI `Prompt`, CLI `Command` | `effect/src/cli/Prompt.ts:56`, `effect/src/cli/Command.ts:361` |
  | `ChildProcess` command | `effect/src/process/ChildProcess.ts:665`: `...Effectable.Prototype<Command>({` |
  | AI `Toolkit` | `effect/src/ai/Toolkit.ts:415`: `...Effectable.Prototype({` |
  | Workflow `Activity` | `effect/src/workflow/internal/activity.ts:39`: `...Effectable.Prototype<Activity<Success, Error, R>>({` |
- Not yieldable, with the stated replacement:
  | Value | Evidence | Use instead |
  | --- | --- | --- |
  | `Option`, `Result` | `upstream/migration/yieldable.md:18-21`: "plain values, not Effects. They do not have an `.asEffect()` method, and cannot be yielded directly in `Effect.gen`. Their iterators work with `Option.gen` and `Result.gen`" (`effect/src/Option.ts:85`, `effect/src/Result.ts:107`) | `Effect.fromOption` (`effect/src/Effect.ts:2822`), `Effect.fromResult` (`:2780`) |
  | `Ref` | `upstream/migration/v3-to-v4.md:13814`: "now Pipeable rather than an Effect or Readable subtype; read it explicitly with Ref.get" | `Ref.get` |
  | `Deferred` | `upstream/migration/v3-to-v4.md:10013`: "now Pipeable rather than an Effect subtype; replace yielding the Deferred itself with Deferred.await" | `Deferred.await` |
  | `Fiber` | `effect/src/Fiber.ts:79`: `export interface Fiber<out A, out E = never> extends Pipeable {`; `upstream/migration/v3-to-v4.md:11435` | `Fiber.join` (`effect/src/Fiber.ts:342`) |
  | `RcRef` | `upstream/migration/v3-to-v4.md:13682`: "now only Pipeable; replace yielding or reading the RcRef directly with RcRef.get in a Scope" | `RcRef.get` |
  | `Either` | gone, `upstream/migration/v3-to-v4.md:22`: `effect/Either -> effect/Result` | `Result` |
  | `Readable`, `Subscribable` | no such files; `upstream/migration/v3-to-v4.md:13692`: "`Readable.Readable` -> `Effect.Effect`: The branded wrapper was removed" | a plain `Effect` |
- Why. `upstream/migration/yieldable.md:166-168`: "The v3 subtyping approach meant the type system could not distinguish between "I have a Ref" and "I have an Effect that reads the Ref."
  For example, `Effect.all` could accept an array of refs and silently read all of them."
- In the state files themselves, grep for `Symbol.iterator` and `asEffect` in `Ref.ts`, `SynchronizedRef.ts`, `SubscriptionRef.ts`, `TxRef.ts`, `Deferred.ts`, `Fiber.ts`,
  `ScopedRef.ts`, `RcRef.ts`, `LayerRef.ts`, `MutableRef.ts`, `Cache.ts`, `reactivity/Atom.ts`, `reactivity/AtomRef.ts`, `Queue.ts`, `Latch.ts` finds nothing.

### C2. Per type

All ops below are free functions `Module.op(self, ...)` unless the row says "methods". "Dual" means both `op(self, x)` and `op(x)(self)` exist.

**Ref** (`effect/src/Ref.ts`)

- Type: `:61`: `export interface Ref<in out A> extends Ref.Variance<A>, Pipeable {` `readonly ref: MutableRef.MutableRef<A>`.
- Make: `:178` `make = <A>(value: A): Effect.Effect<Ref<A>>`; `:146` `makeUnsafe = <A>(value: A): Ref<A>`.
- Read: `:206` `get = <A>(self: Ref<A>) => Effect.sync(...)`; `:1617` `getUnsafe = <A>(self: Ref<A>): A`.
- Write, all dual: `set` `:315` `<A>(self: Ref<A>, value: A) => Effect.Effect<void>`; `getAndSet` `:410` `=> Effect.Effect<A>`; `setAndGet` `:767`;
  `update` `:1207` `<A>(self: Ref<A>, f: (a: A) => A) => Effect.Effect<void>`; `getAndUpdate` `:510`; `updateAndGet` `:1305`;
  `modify` `:919` `<A, B>(self: Ref<A>, f: (a: A) => readonly [B, A]) => Effect.Effect<B>`;
  `updateSome` `:1442`, `getAndUpdateSome` `:652`, `updateSomeAndGet` `:1582`, `modifySome` `:1082` `(self, pf: (a: A) => readonly [B, Option.Option<A>])`.
- `modify` returns `[result, newState]`, result first.
- Identity, default, schema: none. The initial value is the one positional argument.

**SynchronizedRef** (`effect/src/SynchronizedRef.ts`)

- Type: `:40-44`: `extends Pipeable` with `readonly backing: Ref.Ref<A>` and `readonly semaphore: Semaphore.Semaphore`. It does not extend `Ref`.
- Make: `:96` `make`, `:69` `makeUnsafe`. Read: `:129` `get`, `:113` `getUnsafe`.
- Same op names as `Ref`, plus an `Effect` twin for each that takes a function:
  `updateEffect` `:945` `<A, R, E>(self: SynchronizedRef<A>, f: (a: A) => Effect.Effect<A, E, R>): Effect.Effect<void, E, R>`,
  `modifyEffect` `:565`, `getAndUpdateEffect` `:310`, `updateAndGetEffect` `:1064`, `updateSomeEffect` `:1184`, `modifySomeEffect` `:693`, `getAndUpdateSomeEffect` `:436`, `updateSomeAndGetEffect` `:1315`.

**SubscriptionRef** (`effect/src/SubscriptionRef.ts`)

- Type: `:39-43`: `extends SubscriptionRef.Variance<A>, Pipeable` with `value: A`, `semaphore`, `pubsub: PubSub.PubSub<A>`. It does not extend `Ref` or `SynchronizedRef`.
- Make: `:116` `make = <A>(value: A): Effect.Effect<SubscriptionRef<A>>`. No `makeUnsafe`.
- Read: `:223` `get`, `:200` `getUnsafe`. Stream of values: `:166`: `export const changes = <A>(self: SubscriptionRef<A>): Stream.Stream<A> => Stream.fromPubSub(self.pubsub)`.
  `changes` is a free function, not a property.
- Write: the full `Ref` and `SynchronizedRef` name set, including the `Effect` twins (`set` `:1290`, `update` `:1445`, `updateEffect` `:1526`, `modify` `:832`, `modifyEffect` `:929`, ...).
- Guard: `:57` `isSubscriptionRef`.

**TxRef and the Tx family** (`effect/src/TxRef.ts`)

- Type: `:65-71`: `export interface TxRef<in out A> extends Pipeable {` with `version: number`, `pending`, `value: A`.
- Make: `:120` `make = <A>(initial: A) => Effect.sync(() => makeUnsafe(initial))`; `:148` `makeUnsafe`.
- Ops: `get` `:403`, `set` `:501` (dual), `update` `:367` (dual), `modify` `:257` `<A, R>(self: TxRef<A>, f: (current: A) => [returnValue: R, newValue: A]): Effect.Effect<R>`. Only these four.
- They return plain `Effect`. The transaction is a service: `effect/src/Effect.ts:27480-27483`: `export class Transaction extends Context.Service<Transaction, TransactionMeta>()("effect/Effect/Transaction") {}`,
  opened with `Effect.tx` (`effect/src/Effect.ts:27532`), retried with `Effect.txRetry` (`:27697`). There is no `STM` module.
- Renamed from `T*`. `upstream/migration/v3-to-v4.md:31`: `effect/TRef -> effect/TxRef`.
- Siblings, same style (free functions, `isTxXxx` guard): `TxHashMap` (`empty`, `make`, `fromIterable`, `get`, `set`, `has`, `remove`, `modify`, `modifyAt`, ...; `effect/src/TxHashMap.ts:262`, `:299`),
  `TxQueue` (`bounded`, `unbounded`, `dropping`, `sliding`, `offer`, `take`, `poll`, ...), `TxSubscriptionRef` (`make` `effect/src/TxSubscriptionRef.ts:123`, `get`, `set`, `update`, `modify`, `getAndSet`, `getAndUpdate`, `updateAndGet`,
  `changes` `:822` returns `Effect.Effect<TxQueue.TxQueue<A>, never, Scope.Scope>`, `changesStream` `:870` returns a `Stream`), `TxDeferred`, `TxSemaphore`, `TxChunk`, `TxHashSet`, `TxPubSub`, `TxPriorityQueue`, `TxReentrantLock`.
- Identity, default, schema: none.

**MutableRef** (`effect/src/MutableRef.ts`)

- Type: `:72-75`: `extends Pipeable, Inspectable` with a public mutable `current: T`.
- Make: `:121` `make = <T>(value: T): MutableRef<T>` (plain, no Effect).
- Ops are synchronous free functions: `get` `:410`, `set` `:1085` (returns the ref), `update` `:1416`, `getAndSet` `:657`, `getAndUpdate` `:831`, `setAndGet` `:1237`, `updateAndGet` `:1598`,
  `compareAndSet` `:276`, `increment` `:881`, `decrement` `:327`, `toggle` `:1657`.

**ScopedRef** (`effect/src/ScopedRef.ts`)

- Make: `:160` `make = <A>(evaluate: LazyArg<A>): Effect.Effect<ScopedRef<A>, never, Scope.Scope>`; `:87` `fromAcquire(acquire: Effect.Effect<A, E, R>)`.
- Ops: `get` `:132`, `getUnsafe` `:116`, `set` `:222` `<A, R, E>(self: ScopedRef<A>, acquire: Effect.Effect<A, E, R>): Effect.Effect<void, E, Exclude<R, Scope.Scope>>` (dual). `set` takes an effect, not a value.

**RcRef** (`effect/src/RcRef.ts`)

- Make: `:161-177`: `make: <A, E, R>(options: { readonly acquire: Effect.Effect<A, E, R>; readonly idleTimeToLive?: Duration.Input | undefined }) => Effect.Effect<RcRef<A, E>, never, R | Scope>`.
- Ops: `:225` `get: <A, E>(self: RcRef<A, E>) => Effect.Effect<A, E, Scope>`; `:250` `invalidate: <A, E>(self: RcRef<A, E>) => Effect.Effect<void>`. No `set`.

**LayerRef** (`effect/src/LayerRef.ts`, exists, `@stability unstable`)

- Doc `:2-6`: "Creates refreshable references to a single layer-built service context."
- Make: `:136-153`: `make(layer: Layer.Layer<I, E, R>, options?: { idleTimeToLive?, preload?, invalidationSchedule? })`.
- Ops are fields on the object, not free functions: `:56` `readonly get: Layer.Layer<I, E>`, `:61` `readonly contextEffect`, `:66` `readonly invalidate: Effect.Effect<void>`, `:72` `readonly refresh: Effect.Effect<void, E>`.
- Class form: `:314-349` `LayerRef.Service<Self>()(id, { layer, dependencies?, idleTimeToLive?, preload?, invalidationSchedule? })`, giving statics `layer`, `layerNoDeps`, `get`, `contextEffect`, `invalidate`, `refresh` (`:232-262`).

**FiberRef**: removed. Replaced by `Context.Reference` (see B2). Built-in refs live in `effect/src/References.ts` (`CurrentLogLevel` `:234`, `MinimumLogLevel` `:361`, `TracerEnabled` `:404`).

**Deferred** (`effect/src/Deferred.ts`)

- Make: `:178` `make = <A, E = never>(): Effect<Deferred<A, E>>`; `:151` `makeUnsafe`. No arguments.
- Read: `:180` `const _await = <A, E>(self: Deferred<A, E>): Effect<A, E>`, exported at `:195-232` as `await`. `:1456` `poll`, `:1406` `isDone`, `:1423` `isDoneUnsafe`.
- Write, dual, each returns `Effect<boolean>`: `succeed` `:1558`, `fail` `:688`, `failCause` `:900`, `die` `:1118`, `done` `:587` (takes an `Exit`), `complete` `:341` (takes an `Effect`), `completeWith` `:470`,
  `sync` `:1662`, `failSync` `:795`, `interrupt` `:1267`, `doneUnsafe` `:1697`. Reverse direction: `into` `:1826` `(self: Effect<A, E, R>, deferred: Deferred<A, E>)`.

**Cache** (`effect/src/Cache.ts`)

- Make: `:298-310`: `make(options: { readonly lookup: (key: Key) => Effect.Effect<A, E, R>; readonly capacity: number; readonly timeToLive?: Duration.Input | undefined; readonly requireServicesAt?: ServiceMode | undefined })`.
  `:198-207` `makeWith(lookup, options)` where `timeToLive` is a function of `(exit, key)`.
- Ops, dual on `(self, key)`: `get` `:625` `=> Effect.Effect<A, E, R>`, `getOption` `:1081`, `getSuccess` `:1163`, `set` `:1511` `(self, key, value): Effect.Effect<void>`, `has` `:1829`,
  `invalidate` `:2006`, `invalidateWhen` `:2227`, `refresh` `:2558`. One-argument: `invalidateAll` `:2614`, `size` `:2662`, `keys` `:2698`, `values` `:2743`, `entries` `:2762`.
- Identity is the `Key` value passed to each call. No default, no schema.

**KeyValueStore** (`effect/src/persistence/KeyValueStore.ts`)

- A service whose ops are fields (methods): `:45` `readonly get: (key: string) => Effect.Effect<string | undefined, KeyValueStoreError>`, `:50` `getUint8Array`,
  `:55` `set: (key: string, value: string | Uint8Array)`, `:60` `remove`, `:65` `clear`, `:70` `clearPrefix`, `:75` `size`, `:80` `keys`,
  `:85-88` `modify: (key: string, f: (value: string) => string) => Effect.Effect<string | undefined, KeyValueStoreError>`, `:101` `has`, `:106` `isEmpty`.
- A missing key reads as `undefined` here. `upstream/migration/v3-to-v4.md:7639`: "missing values now use undefined and operations fail with KeyValueStoreError."
- Key: `:235-238`. Make: `:256` `make(options: MakeOptions): KeyValueStore`, `:307` `makeStringOnly`. Scope a store by prefix: `:344-376` `prefix(self, prefix: string): KeyValueStore` (dual).
- Layers: `layerMemory` `:406`, `layerFileSystem(directory)` `:453`, `layerSql(options)` `:644`, `layerStorage(evaluate: LazyArg<Storage>)` `:1039`.
- Schema: `:963-979`: `toSchemaStore ... <S extends Schema.Constraint>(self: KeyValueStore, schema: S): SchemaStore<S>` (dual). The schema is a positional argument, one schema for the whole store.
  `SchemaStore` (`:896-954`) has the same op names. `get` returns an `Option` there: `:901-903`: `readonly get: (key: string) => Effect.Effect<Option.Option<S["Type"]>, KeyValueStoreError | Schema.SchemaError, S["DecodingServices"]>`.
  `upstream/migration/v3-to-v4.md:7647`: "`KeyValueStore.layerSchema` -> `KeyValueStore.toSchemaStore`: Schema stores are now derived with toSchemaStore; define the desired Context.Service and layer explicitly."
- Identity: the string key per call. Default: none (the caller handles `undefined` or `None`).

**Persistence** (`effect/src/persistence/Persistence.ts`)

- Service `:62-67`: `readonly make: (options: { readonly storeId: string; readonly timeToLive?: (exit, key: Persistable.Any) => Duration.Input }) => Effect.Effect<PersistenceStore, never, Scope.Scope>`.
- `PersistenceStore` (`:76-102`), methods: `get(key)`, `getMany(keys)`, `set(key, value: Exit)`, `setMany(entries)`, `remove(key)`, `clear`.
  It stores `Exit` values, and `get` returns `Exit | undefined`.
- Identity has two levels: `storeId` for the store, and the key object's primary key. The key carries its own schemas:
  `effect/src/persistence/Persistable.ts:156-170`: `Persistable.Class<Config>()(tag, { readonly primaryKey: (payload) => string; readonly success?: A; readonly error?: E })`.
  `effect/src/PrimaryKey.ts:128`: `export const value = (self: PrimaryKey): string => self[symbol]()`.
- Lower level: `BackingPersistence` `:111-113`: `readonly make: (storeId: string) => Effect.Effect<BackingPersistenceStore, never, Scope.Scope>`.
- Layers: `layer` `:152`, `layerBackingMemory` `:253`, `layerBackingSqlMultiTable` `:326`, `layerBackingSql` `:554`, `layerKvs` `:1177`, `layerMemory` `:1188`, `layerRedis` `:1199`.

**PersistedCache** (`effect/src/persistence/PersistedCache.ts`)

- Make `:60-69`: `make(lookup: (key: K) => Effect.Effect<...>, options: { readonly storeId: string; readonly timeToLive: Persistable.TimeToLiveFn<K>; readonly inMemoryCapacity?: number; readonly inMemoryTTL?: ...; readonly requireServicesAt?: ... })`.
- Ops are fields on the object (`:31-45`): `readonly get: (key: K) => Effect.Effect<...>`, `readonly invalidate: (key: K) => Effect.Effect<void, Persistence.PersistenceError>`, `readonly inMemory: Cache.Cache<...>`.

**PersistedQueue** (`effect/src/persistence/PersistedQueue.ts`)

- Make `:213-217`: `make(options: { readonly name: string; readonly schema: S; readonly maxAttempts?: number | undefined; readonly retrySchedule?: Schedule.Schedule<any, number> | undefined })`.
  Identity is `name`. The schema option is named `schema`.
- Ops are fields (`:128-164`): `readonly offer: (value: A, options?: { readonly id?: string; readonly delay?: Duration.Input; readonly deduplicate?: "untilExecuted" | "untilRemoved" })`,
  `readonly take: <XA, XE, XR>(f: (value: A, metadata: { readonly id: string; readonly attempts: number }) => Effect.Effect<XA, XE, XR>)`.
- Services: `PersistedQueueFactory` `:174`, `PersistedQueueStore` `:543`. Layers: `layer` `:354`, `layerCleanup` `:378`, `layerStoreMemory` `:623`, `layerStoreRedis` `:1578`.

**Reactivity** (`effect/src/reactivity/Reactivity.ts`)

- A service (`:147`) with fields `invalidateUnsafe`, `registerUnsafe`, `invalidate`, `mutation`, `query`, `stream` (`:115-136`).
- Free functions that read the service, dual, effect first and keys second:
  `mutation` `:345` `<A, E, R>(effect: Effect.Effect<A, E, R>, keys: KeysInput): Effect.Effect<A, E, R | Reactivity>`, `query` `:391`, `stream` `:436`, `invalidate(keys)` `:458`.
- Keys are loose values, or typed by module augmentation: `:89` `export interface Keys {}`. Doc `:58`: "Only applications should augment this interface, never libraries."
- `make` `:161` is an `Effect` value. `layer` `:469`.

**Atom** (`effect/src/reactivity/Atom.ts`, import path `effect/reactivity`)

- Type: `:71-81`: `export interface Atom<A> extends Pipeable, Inspectable.Inspectable {` `readonly read: (get: AtomContext) => A` ...
  `:163-166`: `export interface Writable<R, W = R> extends Atom<R> {` `readonly write: (ctx: WriteContext<R>, value: W) => void`.
- Make: one overloaded `make` (`:453`). Forms: a plain value gives a writable atom, `:547`: `<A>(initialValue: A): Writable<A>`;
  a read function gives a derived atom, `:535`: `<A>(create: (get: AtomContext) => A): Atom<A>`;
  an `Effect` or `Stream` (or a function of `get` that returns one) gives `Atom<AsyncResult.AsyncResult<A, E>>` with `options?: { readonly initialValue?: A }` (`:465-524`).
  Lower level: `readable` `:405`, `writable` `:424`. From a ref: `subscriptionRef` `:1080`.
- An atom is a description, not a store. The value lives in an `AtomRegistry` (`effect/src/reactivity/AtomRegistry.ts:71`), which is a service (`:174`) with layers `layer` `:214` and `layerOptions` `:188`.
- Read and write from Effect code, free functions that need `AtomRegistry`:
  `get` `:3061` `<A>(self: Atom<A>): Effect.Effect<A, never, AtomRegistry>`;
  `set` `:3104-3111` `<R, W>(self: Writable<R, W>, value: W): Effect.Effect<void, never, AtomRegistry>` (dual);
  `update` `:3135-3142` `(self, f: (_: R) => W)` (dual); `modify` `:3072-3078` `(self, f: (_: R) => [returnValue: A, nextValue: W]): Effect.Effect<A, never, AtomRegistry>` (dual);
  `getResult` `:3173`, `refresh` `:3190`, `mount` `:3205`, `toStream` `:3036`, `toStreamResult` `:3051`.
- Read and write on the registry, synchronous methods: `effect/src/reactivity/AtomRegistry.ts:77` `readonly get: <A>(atom: Atom.Atom<A>) => A`, `:94` `set`, `:97` `modify`, `:98` `update`, `:99` `subscribe`, `:93` `refresh`.
- Inside a read function, `get` is both callable and an object: `:175-177`: `export interface AtomContext {` `<A>(atom: Atom<A>): A` `get<A>(...)`, plus `result`, `once`, `set`, `setSelf`, `refresh`, `mount`, `subscribe`, `stream`.
- Not yieldable. No `Symbol.iterator` in the file.
- Identity: an atom has no key. The object is the identity (the registry maps `Atom.Atom<any> | string` to nodes, `effect/src/reactivity/AtomRegistry.ts:75`).
  Keys are added only where needed:
  - `family` `:1604-1607`: `<Arg, T extends object>(f: (arg: Arg) => T): (arg: Arg) => T`, memoized by `Arg` in a `MutableHashMap` with weak refs.
  - `serializable` `:3275-3289` (dual): `options: { readonly key: string; readonly schema: S } & InitialValueOptions`. Used for hydration and server values.
  - `kvs` `:2844-2850`: `options: { readonly runtime: AtomRuntime<KeyValueStore.KeyValueStore, any>; readonly key: string; readonly schema: S; readonly defaultValue: LazyArg<S["Type"]>; readonly mode?: Mode | undefined }`.
    It reads and writes through `KeyValueStore.toSchemaStore(store, options.schema)` (`:2855`).
  - `searchParam` `:2921-2925`: `(name: string, options?: { readonly schema?: S | undefined })`.
  - `withLabel` `:1931-1957` (dual): a debug name only.
- Default value option names: `kvs` uses `defaultValue` (a thunk, `:2848`). `Atom.make` with an effect uses `initialValue` (`:468`). `Context.Reference` uses `defaultValue` (a thunk). `AtomRegistry.make` uses `initialValues` (`effect/src/reactivity/AtomRegistry.ts:149`).
- Schema option name: `schema` in `kvs`, `serializable`, `searchParam`, `PersistedQueue.make`. `KeyValueStore.toSchemaStore` takes it positionally.
- Services for atoms: `Atom.runtime(layer)` (`:971`, type `RuntimeFactory` `:838-843`) gives an `AtomRuntime` with methods `atom`, `fn`, `pull`, `subscriptionRef` (`:755-775`).
  This is where "methods on a service-like object" and "no `dual`" show up again.
- Combinators that return a new atom are free functions, dual when they take an argument: `map` `:2196`, `withFallback` `:1651`, `setIdleTTL` `:230`, `debounce` `:2293`; one-argument ones are plain: `keepAlive` `:1743`, `autoDispose` `:1760`.
- `AtomRef` (`effect/src/reactivity/AtomRef.ts`) is a separate small type with methods and a sync `value`: `:47-53` `readonly key: string`, `readonly value: A`, `subscribe`, `map`; `:67-71` `prop`, `set`, `update`. `make` `:99`, `collection` `:113`.
- `@effect/atom-*`: the clone has `upstream/packages/atom/react`, `solid`, `vue`. They hold only framework bindings.
  React hooks: `upstream/packages/atom/react/src/Hooks.ts:187` `useAtomValue`, `:291` `useAtomSet`, `:364` `useAtom`, `:333` `useAtomRefresh`, `:463` `useAtomSuspense`.
  Not installed in `lab/node_modules/@effect` (only `platform-node`, `platform-node-shared`, `sql-sqlite-node`, `vitest` are).

### C3. Side by side

| Thing | Make | Read | Write | Ops live | Yield the value? | Identity | Default | Schema |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `Ref` | `make(value)` | `get` | `set`, `update`, `modify`, `getAndSet`, `updateAndGet`, ... | free, dual | no | the object | positional initial | none |
| `SynchronizedRef` | `make(value)` | `get` | same + `*Effect` | free, dual | no | the object | positional initial | none |
| `SubscriptionRef` | `make(value)` | `get`, `changes` | same + `*Effect` | free, dual | no | the object | positional initial | none |
| `TxRef` | `make(initial)` | `get` | `set`, `update`, `modify` | free, dual | no | the object | positional initial | none |
| `MutableRef` | `make(value)` (sync) | `get`, `.current` | `set`, `update`, ... (sync) | free, dual | no | the object | positional initial | none |
| `ScopedRef` | `make(thunk)`, `fromAcquire(effect)` | `get` | `set(self, acquire)` | free, dual | no | the object | thunk | none |
| `RcRef` | `make({ acquire, idleTimeToLive? })` | `get` (scoped) | `invalidate` | free | no | the object | none | none |
| `LayerRef` | `make(layer, options?)`, `LayerRef.Service` | `.get` (a Layer) | `.invalidate`, `.refresh` | fields | no (the class key is) | service key string | none | none |
| `Deferred` | `make()` | `await`, `poll` | `succeed`, `fail`, `done`, `complete` | free, dual | no | the object | none | none |
| `Cache` | `make({ lookup, capacity, timeToLive? })` | `get(self, key)` | `set`, `invalidate`, `refresh` | free, dual | no | key value per call | `lookup` | none |
| `Context.Reference` | `Context.Reference<T>(key, { defaultValue })` | `yield*` it | `Effect.provideService`, `Layer.succeed` | on `Effect`/`Layer` | yes | key string | `defaultValue: () => T` | none |
| `KeyValueStore` | `make(options)`, `layerMemory`, ... | `store.get(key)` | `store.set`, `store.modify`, `store.remove` | fields on service | key is yieldable | string key per call | none | `toSchemaStore(store, schema)` |
| `Persistence` | `persistence.make({ storeId, timeToLive? })` | `store.get(key)` | `store.set(key, exit)` | fields | key is yieldable | `storeId` + `primaryKey` | none | on the key (`success`, `error`) |
| `PersistedCache` | `make(lookup, { storeId, timeToLive, ... })` | `cache.get(key)` | `cache.invalidate(key)` | fields | no | `storeId` + `primaryKey` | `lookup` | on the key |
| `PersistedQueue` | `make({ name, schema, ... })` | `queue.take(f)` | `queue.offer(value, options?)` | fields | no | `name` | none | `schema` |
| `Atom` | `Atom.make(value or fn or effect)` | `Atom.get(atom)`, `registry.get(atom)`, `get(atom)` | `Atom.set`, `Atom.update`, `Atom.modify` | free, dual; registry methods | no | the object; `family`; `serializable({ key })`; `kvs({ key })` | `initialValue`, or `kvs` `defaultValue` thunk | `schema` in `kvs`, `serializable`, `searchParam` |
| `Reactivity` | `layer` | `query`, `stream` | `mutation`, `invalidate` | free, dual; fields on service | key is yieldable | loose keys per call | none | none |

Guesses for part C

- Guess: for a new state-like type, the upstream habit says: do not make it yieldable; give it `make`, `get`, `set`, `update`, `modify` as free dual functions; add `changes` as a free function if it has a stream; keep `modify` as `[result, next]`.
- Guess: a thing that is saved under a name takes `key` (Atom) or `name` (PersistedQueue) or `storeId` (Persistence) in an option bag, and `schema` in the same bag. Three different words are in use, so upstream has no single word for "saved identity".
- Guess: `Option` vs `undefined` for a missing value is not settled upstream. `KeyValueStore.get` gives `undefined`, `SchemaStore.get` gives `Option`, `PersistenceStore.get` gives `Exit | undefined`, `Cache.getOption` gives `Option`.
- Guess: "ops as fields" is used when the object is built by a service or holds a resource (`PersistedCache`, `PersistedQueue`, `LayerRef`, `LayerMap`), and "free functions" when it is a small data cell. No upstream text says this.

---

## What these notes cannot tell us

- Why upstream chose each shape. Only three rules are written down: the `layer` naming note (`upstream/migration/services.md:196-199`),
  the inline option type rule (`upstream/.agents/skills/effect-development/SKILL.md:18-38`), and the key string comment (`upstream/ai-docs/src/01_effect/03_services/01_service.ts:16-18`).
  The rest is read off the code.
- Whether the patterns hold in `effect/src/ui/`. It was left out of the counts and not read.
- Whether the unstable modules (`reactivity`, `persistence`, `cluster`, `workflow`, `rpc`, `LayerRef`) will keep these names. `upstream/MIGRATION.md:46-47` says unstable APIs
  "may receive new features in patch releases and breaking changes in minor releases".
- Runtime behavior. Nothing was run. No test suite and no install was run.
- The counts are line matches after comment removal. A declaration split in an unusual way can be missed, and `is*` counts mix guards with value predicates.
- `CHANGELOG.md` files and package READMEs were not read line by line. Only `MIGRATION.md`, `migration/*.md`, `LLMS.md`, `ai-docs/src` and `.agents` were searched.
