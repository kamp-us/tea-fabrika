# Declaring a typed protocol by name, in Effect 4.2.2

The answer first: every module here follows one shape. A value is made with `make(name, { payload, success, error })`.
It is implemented later, in another file, by `toLayer` (or a `group` builder). Metadata rides on a `Context` through
`.annotate(key, value)`. No module matches a Kalfa program whole. `Entity` is the closest in declared shape and in how
messages are run. `Workflow` is the closest in durability. Neither saves state between messages for you, neither has
named event or output channels, and only `Tool` has a list of needed services.

## Sources and how to read this

- `effect/src/...` is the installed package, version 4.2.2 (`lab/node_modules/effect`). All line numbers for source
  code are from it.
- `upstream/...` is the clone. It is also tagged 4.2.2 in `packages/effect/package.json`, but 214 source files differ
  from the installed copy (for example `cli/Command.ts`, `ai/Tool.ts`, `http-api/HttpApiEndpoint.ts`). So upstream
  is cited only for docs, tests and readme files.
- The task named `src/unstable/*`. That folder does not exist in 4.2.2. The modules live at `effect/src/rpc`,
  `effect/src/http-api`, `effect/src/cluster`, `effect/src/workflow`, `effect/src/ai`, `effect/src/eventlog`,
  `effect/src/cli`, `effect/src/reactivity`. `upstream/MIGRATION.md:60` says imports must drop the `unstable` segment.
  They are still marked `@stability unstable` in the doc comments.
- Sections 1 to 9 are findings, each with a path and line. Guesses are only in the section named "Guesses" and are
  marked.

## 1. Rpc and RpcGroup

Constructor. `Rpc.make(tag, options?)`, positional tag, then an option bag (`effect/src/rpc/Rpc.ts:985`).

```ts
export const make = <...>(tag: Tag, options?: {
  readonly payload?: Payload      // a Schema, or struct fields
  readonly success?: Success
  readonly error?: Error
  readonly defect?: DefectSchema
  readonly stream?: Stream
  readonly primaryKey?: ... (payload) => string
})
```

- Names: `payload`, `success`, `error`, `defect` in the bag. The stored fields are `payloadSchema`, `successSchema`,
  `errorSchema`, `defectSchema` (`effect/src/rpc/Rpc.ts:91-94`).
- Defaults: payload `Schema.Void`, success `Schema.Void`, error `Schema.Never`, defect `Schema.Defect()`
  (`effect/src/rpc/Rpc.ts:1007-1024`).
- `primaryKey` turns the payload into a `Schema.Class` that carries `PrimaryKey.symbol` (`effect/src/rpc/Rpc.ts:1012`).
  It is only allowed when the payload is struct fields (`effect/src/rpc/Rpc.ts:997`).
- `Rpc.custom(f)` makes a new constructor that rewrites the success and error schemas (`effect/src/rpc/Rpc.ts:1086`).

Fluent methods on the value: `setSuccess`, `setError`, `setPayload`, `middleware`, `prefix`, `annotate`,
`annotateMerge` (`effect/src/rpc/Rpc.ts:102-174`). Each returns a new value (`effect/src/rpc/Rpc.ts:866-945`). The
value is also `Pipeable`. There are no free-function forms of these.

Group. `RpcGroup.make(...rpcs)` (`effect/src/rpc/RpcGroup.ts:419`). Methods: `add`, `merge`, `omit`, `middleware`,
`prefix`, `annotate`, `annotateRpcs`, `annotateMerge`, `annotateRpcsMerge` (`effect/src/rpc/RpcGroup.ts:48-173`).

Implement step. It is separate, and lives on the group:

- `group.toLayer(build)`, where `build` is the handlers object or an `Effect` that makes it
  (`effect/src/rpc/RpcGroup.ts:98`). It returns `Layer<Rpc.ToHandler<R>, EX, Exclude<RX, Scope> | HandlersServices<R,
  Handlers>>`.
- `group.toHandlers(build)` gives the same as an `Effect` of a `Context` (`effect/src/rpc/RpcGroup.ts:80`).
- `group.toLayerHandler(tag, build)` implements one rpc (`effect/src/rpc/RpcGroup.ts:118`).
- `group.of(handlers)` is `identity`, only there for type inference (`effect/src/rpc/RpcGroup.ts:113`, `:343`).

Handler shape (`effect/src/rpc/Rpc.ts:669`):

```ts
export type ToHandlerFn<Current extends Any, R = any> = (
  payload: Payload<Current>,
  options: {
    readonly client: ServerClient
    readonly requestId: RequestId
    readonly remoteParentSpan: Tracer.ExternalSpan | undefined
    readonly headers: Headers
    readonly rpc: Current
  }
) => WrapperOr<ResultFrom<Current, R>>
```

It returns an `Effect` of the success value (or of a `Deferred`). For a stream rpc it returns a `Stream`, or an
`Effect` of a `Queue.Dequeue` (`effect/src/rpc/Rpc.ts:811-834`). `Rpc.fork(effect)` and `Rpc.uninterruptible(effect)`
wrap the result to change how the server runs it (`effect/src/rpc/Rpc.ts:1387`, `:1396`).

Dependencies.

- `toHandlers` reads the whole context once at build time and stores it beside each handler: `context: services`
  (`effect/src/rpc/RpcGroup.ts:315-323`). The handler later runs with that saved context
  (`effect/src/rpc/RpcGroup.ts:359-369`).
- The services a handler body uses are inferred from its return type and added to the layer's `R`
  (`effect/src/rpc/RpcGroup.ts:231-252`). Services used inside the build `Effect` are `RX`.
- There is no list of needed services on `Rpc.make`. The one declared form is middleware.
  `RpcMiddleware.Service<Self, { requires, provides, clientError }>()(id, { error, requiredForClient })`
  (`effect/src/rpc/RpcMiddleware.ts:287-307`). `rpc.middleware(M)` removes what `M` provides from the handler's needs
  and adds what `M` requires (`effect/src/rpc/RpcMiddleware.ts:209`, `effect/src/rpc/Rpc.ts:140-147`, `:774`, `:792`).
  The rpc keeps the result in a type-only field, `"~requires"` (`effect/src/rpc/Rpc.ts:97`).

Metadata. `.annotate(tag, value)` adds to a `Context` stored on the rpc as `annotations`
(`effect/src/rpc/Rpc.ts:95`, `:924`). Keys are `Context.Reference` or `Context.Service` values. The group has its own
`annotations` and can push one down to every rpc with `annotateRpcs` (`effect/src/rpc/RpcGroup.ts:379-398`).

Client. `RpcClient.make(group, options?)` returns one function per tag, `client.Tag(payload, options?)`
(`effect/src/rpc/RpcClient.ts:643`, `:95-103`). It needs `Protocol | Rpc.MiddlewareClient<Rpcs> | Scope`. With
`flatten: true` it is one function, `client(tag, payload)` (`effect/src/rpc/RpcClient.ts:105-113`).
`RpcTest.makeClient(group)` wires a client to the handlers in memory (`effect/src/rpc/RpcTest.ts:40-69`).

Server. `RpcServer.layer(group, options?)` needs `Protocol | Rpc.ToHandler<Rpcs> | Rpc.Middleware<Rpcs> |
Rpc.ServicesServer<Rpcs>` (`effect/src/rpc/RpcServer.ts:1133-1151`). The handlers layer feeds the `Rpc.ToHandler`
part.

Streams. `stream: true` wraps success and error in `RpcSchema.Stream(success, error)` and sets the plain error to
`Schema.Never` (`effect/src/rpc/Rpc.ts:1027-1030`, `effect/src/rpc/RpcSchema.ts:87`).

## 2. HttpApi, HttpApiGroup, HttpApiEndpoint, HttpApiBuilder

Constructor. Three levels, each named by a positional string.

- `HttpApi.make(identifier)` (`effect/src/http-api/HttpApi.ts:238`).
- `HttpApiGroup.make(identifier, { topLevel? })` (`effect/src/http-api/HttpApiGroup.ts:415`).
- `HttpApiEndpoint.get(identifier, path, options?)`, and `post`, `put`, `patch`, `query`, `head`, `options`. All come
  from `make(method)` (`effect/src/http-api/HttpApiEndpoint.ts:1280`, `:1766-1836`).

Endpoint option keys (`effect/src/http-api/HttpApiEndpoint.ts:1293-1300`):

```ts
options?: {
  readonly disableCodecs?: false | undefined
  readonly params?: ...
  readonly query?: Query | undefined
  readonly headers?: Headers | undefined
  readonly payload?: Payload | undefined
  readonly success?: Success | undefined
  readonly error?: ...
}
```

`success` and `error` may each be one schema or an array of schemas. The stored fields are sets
(`effect/src/http-api/HttpApiEndpoint.ts:315-316`). The names are the same three as Rpc: `payload`, `success`, `error`.

Fluent methods. Endpoint: `prefix`, `middleware`, `annotate`, `annotateMerge`
(`effect/src/http-api/HttpApiEndpoint.ts:324-380`). There are no `setPayload` or `addSuccess` methods in 4.2.2; schemas
are set only in the option bag. Group: `add`, `prefix`, `middleware`, `annotate`, `annotateMerge`,
`annotateEndpoints`, `annotateEndpointsMerge` (`effect/src/http-api/HttpApiGroup.ts:76-128`). Api: `add`, `addHttpApi`,
`prefix`, `middleware`, `annotate`, `annotateMerge` (`effect/src/http-api/HttpApi.ts:73-121`).

Implement step. Separate, and a free function in another module:

```ts
// effect/src/http-api/HttpApiBuilder.ts:149
export const group = <...>(
  api: HttpApi.HttpApi<ApiId, Groups>,
  groupIdentifier: Identifier,
  build: (handlers: Handlers.FromGroup<...>) => Handlers.ValidateReturn<Return>
): Layer.Layer<
  HttpApiGroup.Service<ApiId, Identifier>,
  Handlers.Error<Return>,
  Exclude<Handlers.Context<Return>, Scope.Scope>
>
```

`build` gets a `Handlers` builder with `handle(identifier, handler, options?)`, `handleAll({...})` and `handleRaw`
(`effect/src/http-api/HttpApiBuilder.ts:362`, `:382`, `:396`). It may return the builder or an `Effect` of it.
`HttpApiBuilder.layer(api, { openapiPath? })` then collects every group service into routes and dies with a clear
message when a group has no implementation (`effect/src/http-api/HttpApiBuilder.ts:71`, `:100-107`).

Handler shape. One argument object. Only the declared parts are present
(`effect/src/http-api/HttpApiEndpoint.ts:219-229`):

```ts
type RequestFromParts<...> =
  & ([ParamsType] extends [never] ? {} : { readonly params: ... })
  & ([QueryType] extends [never] ? {} : { readonly query: ... })
  & ([Payload] extends [never] ? {} : { readonly payload: ... })
  & ([HeadersType] extends [never] ? {} : { readonly headers: ... })
  & { readonly request: HttpServerRequest; readonly endpoint: Endpoint; readonly group: HttpApiGroup.Top }
```

It returns `Effect<Success | HttpServerResponse, Error | ..., R>` (`effect/src/http-api/HttpApiEndpoint.ts:759-765`).

Dependencies.

- `group` reads the context at layer build and passes it to each route
  (`effect/src/http-api/HttpApiBuilder.ts:165-176`).
- What a handler body needs is typed as `HttpRouter.Request.From<"Requires", R>`, after removing what the endpoint's
  middleware provides (`effect/src/http-api/HttpApiBuilder.ts:234-244`).
- `HttpApiMiddleware.Service<Self, { requires, provides, clientError }>()(id, { error, security, requiredForClient })`
  is the declared form (`effect/src/http-api/HttpApiMiddleware.ts:345-367`). The middleware function gets the
  `httpEffect` and `{ endpoint, group }` (`effect/src/http-api/HttpApiMiddleware.ts:60-66`).
- No endpoint lists its needed services.

Metadata. `.annotate(key, value)` on endpoint, group and api, into a `Context`. OpenApi keys are `Context.Service`
classes such as `OpenApi.Title`, `OpenApi.Description`, `OpenApi.Deprecated`, plus `OpenApi.Exclude` as a
`Context.Reference` (`effect/src/http-api/OpenApi.ts:42-153`). `OpenApi.annotations({ title, description, ... })`
builds a `Context` for `annotateMerge` (`effect/src/http-api/OpenApi.ts:200-216`). Wire details (status code, content
type) are schema annotations, for example `{ httpApiStatus: 401 }`
(`upstream/ai-docs/src/51_http-server/fixtures/api/Authorization.ts:13`).

Client. `HttpApiClient.make(api, { baseUrl?, transformClient?, transformResponse? })` needs `HttpClient |
HttpApiGroup.MiddlewareClient<Groups>` (`effect/src/http-api/HttpApiClient.ts:661-674`).

Streams. A success schema can be `HttpApiSchema.StreamSse`, `StreamNdjson`, `StreamUint8Array`, or `Upgrade`
(`effect/src/http-api/HttpApiSchema.ts:570`, `:704`, `:659`, `:847`). Not read further.

## 3. Cluster Entity

Constructor. `Entity.make(type, [rpc, ...])`, positional name then an array of `Rpc` values. It has no option bag
(`effect/src/cluster/Entity.ts:529-539`). It calls `RpcGroup.make(...protocol)`. `Entity.fromRpcGroup(type, group)`
takes a ready group (`effect/src/cluster/Entity.ts:483`). The entity stores `type` and `protocol`
(`effect/src/cluster/Entity.ts:76-90`). So payload, success and error are named by `Rpc.make`, as in section 1.

Implement step. Separate, a method on the entity (`effect/src/cluster/Entity.ts:143`):

```ts
toLayer<Handlers extends HandlersFrom<Rpcs>, RX = never>(
  build: Handlers | Effect.Effect<Handlers, never, RX>,
  options?: {
    readonly maxIdleTime?: Duration.Input
    readonly concurrency?: number | "unbounded"
    readonly mailboxCapacity?: number | "unbounded"
    readonly mailboxMetrics?: boolean
    readonly disableFatalDefects?: boolean
    readonly defectRetryPolicy?: Schedule.Schedule<any, unknown>
    readonly spanAttributes?: Record<string, string>
  }
): Layer.Layer<never, never,
  | Exclude<RX, Scope | CurrentAddress | CurrentRunnerAddress>
  | RpcGroup.HandlersServices<Rpcs, Handlers>
  | Rpc.ServicesClient<Rpcs> | Rpc.ServicesServer<Rpcs> | Rpc.Middleware<Rpcs> | Sharding>
```

- The layer provides nothing. It registers the entity with `Sharding` (`effect/src/cluster/Entity.ts:350-358`).
- `entity.of(handlers)` is `identity` (`effect/src/cluster/Entity.ts:181`).
- `toLayerQueue(build)` is the raw mailbox form. `build` gets `(queue: Queue.Dequeue<Envelope.Request<Rpcs>>, replier:
  Replier<Rpcs>)` and never returns (`effect/src/cluster/Entity.ts:190-199`). The replier has `succeed`, `fail`,
  `failCause`, `complete` (`effect/src/cluster/Entity.ts:587`). This form forces `concurrency: "unbounded"`
  (`effect/src/cluster/Entity.ts:470`).

Handler shape. One argument, the envelope, not `(payload, options)` (`effect/src/cluster/Entity.ts:262-266`):

```ts
export type HandlersFrom<Rpc extends Rpc.Any> = {
  readonly [Current in Rpc as Current["_tag"]]: (
    envelope: Request<Current>
  ) => Rpc.WrapperOr<Rpc.ResultFrom<Current, any>>
}
```

The envelope has `requestId`, `address`, `tag`, `payload`, `headers` and trace ids
(`effect/src/cluster/Envelope.ts:114-125`), plus `lastSentChunk` for resuming a stream
(`effect/src/cluster/Entity.ts:661-676`). The return type is the same as an Rpc handler.

Dependencies and state.

- The build `Effect` runs once per entity activation, with `CurrentAddress`, `CurrentRunnerAddress` and a `Scope` in
  context (`effect/src/cluster/internal/entityManager.ts:367-384`).
- State is whatever the build `Effect` closes over, such as a `Ref`. It lives in memory while the entity is active.
  The doc example says so: `upstream/ai-docs/src/80_cluster/10_entities.ts:29-31`. Nothing in `Entity.ts` saves or
  loads state.
- Default `concurrency` is 1, so handlers for one entity id run one at a time
  (`effect/src/cluster/internal/entityManager.ts:391`).
- No declared list of needed services. They are inferred into the layer's `R`.

Metadata. `entity.annotate(key, value)` and `annotateRpcs` forward to the group
(`effect/src/cluster/Entity.ts:105-120`, `:291-302`). Cluster behavior is set per rpc with `Context.Reference` keys in
`ClusterSchema`: `Persisted` (default false), `WithTransaction`, `Uninterruptible` (`boolean | "client" | "server"`),
`InterruptOnTermination`, `ShardGroup`, `ClientTracingEnabled`, `Dynamic`
(`effect/src/cluster/ClusterSchema.ts:47`, `:92`, `:111`, `:132`, `:194`, `:211`, `:232`).

Client. `entity.client` is an `Effect` that needs `Sharding` and gives `(entityId: string) => RpcClient`
(`effect/src/cluster/Entity.ts:125-134`). `Entity.makeTestClient(entity, layer)` runs it in memory
(`effect/src/cluster/Entity.ts:704`).

Durability and replies.

- A message is saved only when its rpc has `Persisted` set (`effect/src/cluster/Sharding.ts:1345-1387`).
- A saved request is found again by `entityType/entityId/tag/primaryKey`
  (`effect/src/cluster/Envelope.ts:468-494`). So `primaryKey` on the rpc is the idempotency key.
- Stream replies are `Reply.Chunk` values with a `sequence` number, and the end is `Reply.WithExit`
  (`effect/src/cluster/Reply.ts:188-192`, `:320`).
- `EntityProxy.toRpcGroup(entity)` and `toHttpApiGroup` turn an entity into a plain rpc group or http group, with
  `entityId` added to the payload (`effect/src/cluster/EntityProxy.ts:66-88`, `:188`).

Canonical use (`upstream/ai-docs/src/80_cluster/10_entities.ts:12-59`, shortened):

```ts
export const Increment = Rpc.make("Increment", {
  payload: { amount: Schema.Int },
  success: Schema.Int
})
export const GetCount = Rpc.make("GetCount", { success: Schema.Int })
  .annotate(ClusterSchema.Persisted, true)

export const Counter = Entity.make("Counter", [Increment, GetCount])

export const CounterEntityLayer = Counter.toLayer(
  Effect.gen(function*() {
    const count = yield* Ref.make(0)
    return Counter.of({
      Increment: ({ payload }) => Ref.updateAndGet(count, (current) => current + payload.amount),
      GetCount: () => Ref.get(count).pipe(Rpc.fork)
    })
  }),
  { maxIdleTime: "5 minutes" }
)

const clientFor = yield* Counter.client
const counter = clientFor("counter-123")
const afterIncrement = yield* counter.Increment({ amount: 1 })
```

## 4. Workflow, Activity, DurableDeferred, DurableClock

Workflow constructor. `Workflow.make(tag, options)`, positional tag, option bag required
(`effect/src/workflow/Workflow.ts:466-480`):

```ts
export const make = <...>(tag: Tag, options: {
  readonly payload: Payload                 // struct fields or a struct schema, required
  readonly idempotencyKey: (payload) => string   // required
  readonly success?: Success
  readonly error?: Error
  readonly suspendedRetrySchedule?: Schedule.Schedule<any, unknown>
  readonly annotations?: Context.Context<never>
})
```

Stored as `payloadSchema`, `successSchema`, `errorSchema` (`effect/src/workflow/Workflow.ts:49-63`). The execution id
is a hash of the tag and the idempotency key (`effect/src/workflow/Workflow.ts:342`).

Implement step. Separate, a method (`effect/src/workflow/Workflow.ts:142-160`):

```ts
readonly toLayer: <R>(
  execute: (payload: Payload["Type"], executionId: string) => Effect.Effect<Success["Type"], Error["Type"], R>
) => Layer.Layer<never, never,
  | WorkflowEngine
  | Exclude<R, WorkflowEngine | WorkflowInstance | Execution<Tag> | Scope.Scope>
  | ...schema services>
```

- It takes one function, not an `Effect` that builds handlers. A workflow has one entry, so there is no handler map
  and no `of`.
- The layer provides nothing and registers with `WorkflowEngine` by `engine.register(this, execute)`
  (`effect/src/workflow/Workflow.ts:416-418`).

Calling it. Methods on the value: `execute(payload, { discard?, detached? })`, `poll(executionId)`,
`interrupt(executionId)`, `resume(executionId)`, `executionId(payload)`, `withCompensation`
(`effect/src/workflow/Workflow.ts:98-181`). There is no separate client module. `WorkflowProxy.toRpcGroup(workflows,
{ prefix? })` and `toHttpApiGroup` expose workflows as rpcs or http endpoints
(`effect/src/workflow/WorkflowProxy.ts:57`, `:146`).

Metadata. `.annotate(key, value)` and `annotateMerge`, or the `annotations` option
(`effect/src/workflow/Workflow.ts:69-79`, `:480`). Keys are `Context.Reference`: `Workflow.CaptureDefects` (default
true) and `Workflow.SuspendOnFailure` (default false) (`effect/src/workflow/Workflow.ts:1081`, `:1104`). Cluster keys
such as `ClusterSchema.ShardGroup` are read from the same annotations
(`effect/src/cluster/ClusterWorkflowEngine.ts:172`).

Activity. `Activity.make({ name, success?, error?, execute, interruptRetryPolicy?, annotations? })`. This is an option
bag only, with the name inside it, and the implementation (`execute`) is inline, not separate
(`effect/src/workflow/Activity.ts:151-162`). An `Activity` is itself an `Effect` you yield
(`effect/src/workflow/Activity.ts:48-57`). Its `R` is kept in the type minus `WorkflowInstance | WorkflowEngine |
Scope`. It has no payload schema; inputs are closed over.

DurableDeferred. `DurableDeferred.make(name, { success?, error? })`, positional name
(`effect/src/workflow/DurableDeferred.ts:96-105`). Used with `DurableDeferred.await(d)`, `token(d)`,
`succeed(d, { token, value })` (`effect/src/workflow/DurableDeferred.ts:163`, `:590`, `:797`). It is a named, typed
signal a workflow waits for from outside.

DurableClock. `DurableClock.make({ name, duration })` and `DurableClock.sleep({ name, duration, inMemoryThreshold? })`
(`effect/src/workflow/DurableClock.ts:50`, `:103`). It is built on a `DurableDeferred` named `DurableClock/<name>`
(`effect/src/workflow/DurableClock.ts:57`).

DurableQueue. `DurableQueue.make({ name, payload, idempotencyKey, success?, error? })`
(`effect/src/workflow/DurableQueue.ts:130-142`).

How it is made durable. The cluster engine turns each workflow into an entity:

```ts
// effect/src/cluster/ClusterWorkflowEngine.ts:1201-1224
const makeWorkflowEntity = (workflow: Workflow.Any) =>
  Entity.make(`Workflow/${workflow._tag}`, [
    Rpc.make("run", {
      payload: { ...workflow.payloadSchema.fields, ... },
      primaryKey: () => "",
      success: Workflow.Result({ success: workflow.successSchema, error: workflow.errorSchema })
    })
      .annotate(ClusterSchema.Persisted, true)
      .annotate(ClusterSchema.Uninterruptible, true),
    DeferredRpc, ResumeRpc, ParentRpc, ActivityRpc
  ]).annotateMerge(workflow.annotations)
```

Each activity result is a persisted rpc reply keyed by activity name and attempt
(`effect/src/cluster/ClusterWorkflowEngine.ts:1086-1100`). A comment says the idle entity "is rebuilt from storage
when the next message arrives" (`effect/src/cluster/ClusterWorkflowEngine.ts:1195-1199`).

Canonical use (`upstream/packages/platform/node/test/cluster-integration/Workflow.test.ts:35-53`):

```ts
const ReplayGate = DurableDeferred.make("ClusterIntegrationReplayGate", {
  success: Schema.String
})

const ReplayWorkflow = Workflow.make("ClusterIntegrationReplay", {
  payload: { id: Schema.String },
  success: Schema.String,
  idempotencyKey: ({ id }) => id
})

const ReplayWorkflowLayer = ReplayWorkflow.toLayer(Effect.fnUntraced(function*({ id }) {
  yield* Activity.make({
    name: "BeforeSuspension",
    execute: Effect.sync(() => replayRuns.set(id, (replayRuns.get(id) ?? 0) + 1))
  })
  return yield* DurableDeferred.await(ReplayGate)
}))
```

There is no workflow page in `upstream/ai-docs/src`. The only readme example is
`upstream/packages/platform/cloudflare/README.md:336-345`.

## 5. AI Tool and Toolkit

Constructor. `Tool.make(name, options?)` (`effect/src/ai/Tool.ts:1583`, `:1672-1675`). Option keys
(`effect/src/ai/Tool.ts:1481-1551`):

```ts
interface MakeOptions<...> {
  readonly description?: string
  readonly parameters?: Parameters
  readonly success?: Success
  readonly failure?: Failure
  readonly failureMode?: Mode            // "error" (default) or "return"
  readonly dependencies?: Dependencies   // Array<Context.Key<any, any>>
  readonly needsApproval?: ...
  readonly toModelOutput?: ...
  readonly execution?: Exec
}
```

- This module names things differently: `parameters` (not `payload`) and `failure` (not `error`). Stored as
  `parametersSchema`, `successSchema`, `failureSchema` (`effect/src/ai/Tool.ts:262-274`).
- Other constructors: `Tool.dynamic` and `Tool.providerDefined` (`effect/src/ai/Tool.ts:1761`, `:1907`).

Fluent methods: `setParameters`, `setSuccess`, `setFailure`, `setNeedsApproval`, `addDependency`, `annotate`,
`annotateMerge` (`effect/src/ai/Tool.ts:316-393`).

The needs list. `Tool` is the only module here where a declaration lists services up front.

- `dependencies: [KeyA, KeyB]` or `.addDependency(Key)` puts the service ids in the tool's `Requirements` type
  parameter (`effect/src/ai/Tool.ts:1523`, `:330-332`, `:1632-1633`).
- A handler may then only need `Tool.HandlerServices<T> = SchemaServices<T> | Requirements<T>`
  (`effect/src/ai/Tool.ts:1087`, `effect/src/ai/Toolkit.ts:196-205`).
- Those services are asked of the caller at call time: `handle` returns an effect whose `R` is
  `Tool.HandlerServices` (`effect/src/ai/Toolkit.ts:229-243`). The doc comment calls them "request-level dependencies"
  (`effect/src/ai/Tool.ts:1090-1091`).
- It is a type-level list only. `make` does not store `dependencies` on the value (`effect/src/ai/Tool.ts:1700-1711`)
  and `addDependency` at run time just clones the tool (`effect/src/ai/Tool.ts:1349-1351`).

Group. `Toolkit.make(...tools)`, `Toolkit.merge(...toolkits)`, `Toolkit.empty` (`effect/src/ai/Toolkit.ts:739`,
`:818`, `:695`). A toolkit has no `add` method.

Implement step. Separate, same names as RpcGroup (`effect/src/ai/Toolkit.ts:90-106`):

```ts
of<Handlers extends HandlersFrom<Tools>>(handlers: Handlers): Handlers
toHandlers<Handlers, EX = never, RX = never>(
  build: Handlers | Effect.Effect<Handlers, EX, RX>
): Effect.Effect<Context.Context<Tool.HandlersFor<Tools>>, EX, RX>
toLayer<Handlers, EX = never, RX = never>(
  build: Handlers | Effect.Effect<Handlers, EX, RX>
): Layer.Layer<Tool.HandlersFor<Tools>, EX, Exclude<RX, Scope.Scope>>
```

Here the layer's `R` is only `RX`, the build-time services. Handler-time services are not added to it. The build
context is captured and stored with each handler (`effect/src/ai/Toolkit.ts:644-650`).

Handler shape. `(params, context) => Effect<Success, Failure | AiError | AiErrorReason, HandlerServices>`, where
`context` has `toolCallId`, `preliminary(result)` and `modelOutput(parts)` (`effect/src/ai/Toolkit.ts:196-205`,
`:119-123`). `preliminary` is how a tool sends partial results before it finishes.

Client. The toolkit is itself an `Effect` that gives `WithHandler<Tools>` with `handle(name, params)`
(`effect/src/ai/Toolkit.ts:71-76`, `:214`). You pass it to `LanguageModel.generateText({ toolkit })`
(`upstream/ai-docs/src/71_ai/20_tools.ts:123-135`).

Metadata. `.annotate(key, value)` into a `Context`. Keys: `Tool.Title` and `Tool.Meta` (`Context.Service`),
`Tool.Readonly`, `Tool.Destructive`, `Tool.Idempotent`, `Tool.OpenWorld`, `Tool.DeferLoading`, `Tool.Strict`
(`Context.Reference`) (`effect/src/ai/Tool.ts:2210-2405`). Parameter descriptions are schema annotations
(`upstream/ai-docs/src/71_ai/20_tools.ts:32-36`).

Canonical use (`upstream/ai-docs/src/71_ai/20_tools.ts:53-96`, shortened):

```ts
const GetInventory = Tool.make("GetInventory", {
  description: "Check current stock level for a product",
  parameters: Schema.Struct({ productId: ProductId }),
  success: Schema.Struct({ productId: ProductId, available: Schema.Natural })
})

const ProductToolkit = Toolkit.make(SearchProducts, GetInventory)

const ProductToolkitLayer = ProductToolkit.toLayer(Effect.gen(function*() {
  // const client = yield* SomeDatabaseClient
  return ProductToolkit.of({
    SearchProducts: Effect.fn("ProductToolkit.SearchProducts")(function*({ query, maxResults }) { ... }),
    GetInventory: Effect.fn("ProductToolkit.GetInventory")(function*({ productId }) {
      return { productId, available: 42 }
    })
  })
}))
```

## 6. EventLog: Event, EventGroup, EventLog

Constructor. `Event.make({ tag, primaryKey, payload?, success?, error? })`. Option bag only, the name is the `tag`
key, and `primaryKey` is required (`effect/src/eventlog/Event.ts:421-432`). Stored as `payload`, `success`, `error`
with no `Schema` suffix (`effect/src/eventlog/Event.ts:58-70`). In practice events are made through
the group.

Group. `EventGroup.empty.add({ tag, primaryKey, payload?, success?, error? })`, chained. There is no
`EventGroup.make` (`effect/src/eventlog/EventGroup.ts:205`, `:68-79`). `addError(schema)` adds an error to every event
(`effect/src/eventlog/EventGroup.ts:84`). `EventLog.schema(...groups)` joins groups
(`effect/src/eventlog/EventLog.ts:385`). Events and groups have no `annotate`.

Implement step. Separate, a free function with a builder (`effect/src/eventlog/EventLog.ts:764-771`):

```ts
export const group = <Events extends Event.Any, Return>(
  group: EventGroup.EventGroup<Events>,
  f: (handlers: Handlers<never, Events>) => Handlers.ValidateReturn<Return>
): Layer.Layer<
  Event.ToService<Events>,
  Handlers.Error<Return>,
  Exclude<Handlers.Services<Return>, Scope.Scope | Identity> | Registry
>
```

Handler shape (`effect/src/eventlog/EventLog.ts:440-451`): one object, `{ storeId, payload, entry, conflicts }`,
returning `Effect<Success, Error, R1>`. `handle` removes the tag from the set left to handle, so the types show which
events still lack a handler. The context is read at layer build (`effect/src/eventlog/EventLog.ts:775`).

Other layers: `EventLog.groupCompaction`, `groupBatchCompaction`, `groupReactivity(group, keys)`
(`effect/src/eventlog/EventLog.ts:985`, `:908`, `:1071`). `EventLog.layer(schema, handlersLayer, { replay? })` needs
`EventJournal | Identity` (`effect/src/eventlog/EventLog.ts:1715-1725`).

Client. `EventLog.makeClient(schema)` gives one function, `client({ event: "Tag", payload })`
(`effect/src/eventlog/EventLog.ts:1762-1784`). The module doc says the handler runs first and the journal entry is
committed only after the handler succeeds (`effect/src/eventlog/EventLog.ts:4-7`).

Stored form and evolving data.

- A journal entry is `{ id, event, primaryKey, payload: Uint8Array }` (`effect/src/eventlog/EventJournal.ts:460-465`).
  The entry has no version field.
- The module lists as a known limit: "Changes to a field's meaning between schema versions aren't detected. Strict
  decoding only catches unknown fields." (`effect/src/eventlog/EventLog.ts:42-43`).
- A test shows a replay handler reading an older payload shape through a wider group
  (`upstream/packages/effect/test/eventlog/EventLog.test.ts:58-63`).
- The only version numbers are for storage layout: the IndexedDB upgrade steps
  (`effect/src/eventlog/EventJournal.ts:824-850`) and SQL schema migration
  (`effect/src/eventlog/SqlEventJournal.ts:34`, `:292`).

Canonical use (`upstream/packages/effect/test/eventlog/EventLog.test.ts:39-45`, `:165-172`):

```ts
const UserGroup = EventGroup.empty.add({
  tag: "UserCreated",
  primaryKey: (payload) => payload.id,
  payload: UserPayload
})
const schema = EventLog.schema(UserGroup)

const handlerLayer = (handled: Ref.Ref<ReadonlyArray<string>>) =>
  EventLog.group(
    UserGroup,
    (handlers) =>
      handlers.handle("UserCreated", ({ payload }) => Ref.update(handled, (values) => [...values, payload.id]))
  ).pipe(Layer.provide(EventLog.layerRegistry))
```

## 7. CLI Command, Flag, Argument

Constructor. `Command.make(name)`, `Command.make(name, config)`, `Command.make(name, config, handler)`
(`effect/src/cli/Command.ts:747`, `:845`, `:943-947`). The second argument is a record of named params, not a
`{ payload, success, error }` bag. A command has no success or error schema; the handler returns `Effect<void, E, R>`.

Params. `Flag.String(name)`, `Flag.Boolean(name)`, `Flag.Int(name)`, `Argument.String(name)`, each a positional name
(`effect/src/cli/Flag.ts:62-101`, `effect/src/cli/Argument.ts:64`). They are refined with pipeable functions:
`Flag.withAlias`, `Flag.withDescription`, `Flag.optional`, `Flag.withDefault`, `Flag.withSchema`
(`effect/src/cli/Flag.ts:483`, `:568`, `:1120`, `:1153`, `:2552`).

Implement step. It can be inline (third argument) or later with `Command.withHandler(handler)`
(`effect/src/cli/Command.ts:1024`, `:1088`). The handler gets one object, the parsed config. A subcommand reads
its parent's input by yielding the parent command, since a command is an `Effect` needing `CommandContext<Name>`
(`effect/src/cli/Command.ts:124-130`, `upstream/ai-docs/src/70_cli/10_basics.ts:60-62`).

Dependencies. The handler's `R` is kept in the command type (the fifth parameter). `Command.provide(layer)` or
`Command.provide((input) => layer)` removes services from it, and `provideSync`, `provideEffect`,
`provideEffectDiscard` do the same (`effect/src/cli/Command.ts:2891`, `:2955-2962`, `:3056`, `:3120`, `:3185`). No
list of needed services is declared.

Metadata. `Command.annotate(service, value)` and `annotateMerge`, into a `Context`
(`effect/src/cli/Command.ts:2500`, `:2524`, `:2588`). Help text uses `withDescription`, `withShortDescription`,
`withAlias`, `withExamples` (`effect/src/cli/Command.ts:2230-2697`).

Group. `Command.withSubcommands([a, b])` (`effect/src/cli/Command.ts:1728`). Shared params:
`Command.withSharedFlags`, `withGlobalFlags` (`effect/src/cli/Command.ts:1987`, `:2112`).

Run. `Command.run({ version })` and `Command.runWith(command, { version })(argv)`
(`effect/src/cli/Command.ts:3410`, `:3636`).

Style. The `Command` interface has data fields only (`effect/src/cli/Command.ts:124-177`). Everything is a pipeable
free function made with `dual`. This is the one module here with no fluent methods.

Canonical use (`upstream/ai-docs/src/70_cli/10_basics.ts:21-31`, `:153-157`):

```ts
const tasks = Command.make("tasks").pipe(
  Command.withSharedFlags({
    workspace,
    verbose: Flag.Boolean("verbose").pipe(Flag.withAlias("v"), Flag.withDefault(false))
  }),
  Command.withDescription("Track and manage tasks")
)

tasks.pipe(
  Command.withSubcommands([create, list]),
  Command.run({ version: "1.0.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
```

## 8. AtomRpc, AtomHttpApi, and the ui wrappers

Both exist, in `effect/src/reactivity`. They do not declare a protocol. They take one and derive a client service.

- `AtomRpc.Service<Self>()(id, { group, protocol, ... })` makes a `Context.Service` class whose value is the flat rpc
  client, plus `runtime`, `mutation(tag)` and `query(tag, payload, options)` atoms
  (`effect/src/reactivity/AtomRpc.ts:151-177`, `:44-56`). The client is `RpcClient.make(group, { flatten: true })`
  (`effect/src/reactivity/AtomRpc.ts:189-192`).
- `AtomHttpApi.Service<Self>()(id, { api, httpClient, baseUrl?, ... })` does the same from an `HttpApi`
  (`effect/src/reactivity/AtomHttpApi.ts:171-192`).
- Calls can pass `reactivityKeys`. A mutation invalidates those keys through `Reactivity.mutation`
  (`effect/src/reactivity/AtomRpc.ts:213-222`, `effect/src/reactivity/Reactivity.ts:321`).
- `effect/src/ui/UiRpc.ts` has `QueryService`, `StreamService`, `CommandService`, each `<Self>()(name, options)` built
  from one rpc tag (`effect/src/ui/UiRpc.ts:611`, `:664`, `:710`). `effect/src/ui/UiHttpApi.ts:420`, `:498` do the same
  for http. Not read further.

## 9. Request.Class, Request.TaggedClass, Persistable.Class

- `Request.Class<A, Success, Error, Context>` is a base class. Fields are the payload. Success, error and services
  are type parameters only, with no schemas (`effect/src/Request.ts:401-412`).
- `Request.TaggedClass(tag)<A, Success, Error, Services>` adds `_tag` (`effect/src/Request.ts:444-453`).
- The implement step is a `RequestResolver`, not read here.
- `Persistable.Class<{ payload }>()(tag, { primaryKey, success?, error? })` is the schema-carrying form, used for
  persisted caches (`effect/src/persistence/Persistable.ts:156-169`). It follows the same `(tag, { primaryKey,
  success, error })` bag.
- `Schema.TaggedRequest` is not in `effect/src/Schema.ts` in 4.2.2 (a search finds no match).

## The common shape

Findings, drawn from the sections above.

1. A name comes first, as a positional string literal kept in the type (`const Tag extends string`). Exceptions:
   `Activity.make`, `DurableClock.make`, `DurableQueue.make` and `Event.make` put the name inside the bag (`name` or
   `tag`).
2. Then one option bag of schemas. The keys are `payload`, `success`, `error` in rpc, http-api, workflow and eventlog.
   Only `ai/Tool` says `parameters` and `failure`. Defaults are `Void`, `Void`, `Never`. `payload` accepts bare struct
   fields and wraps them in `Schema.Struct`.
3. Identity for dedupe is a function of the payload: `primaryKey` (rpc, eventlog, persistable) or `idempotencyKey`
   (workflow, durable queue).
4. The declaration is a plain immutable value with no server code in it. The http docs say why: so it can be shared
   with clients (`upstream/ai-docs/src/51_http-server/10_basics.ts:12-15`).
5. Implementation is a `Layer`. Either `x.toLayer(handlersOrEffect)` with `x.of(handlers)` for inference (RpcGroup,
   Entity, Toolkit, Workflow), or `Builder.group(decl, handlers => handlers.handle(tag, fn))` (HttpApiBuilder,
   EventLog). The build step reads the context once and keeps it for the handlers.
6. Needed services are inferred into the layer's `R`, not declared. The declared forms are middleware `requires` and
   `provides`, and `Tool` `dependencies`.
7. Metadata is `.annotate(ContextKey, value)` into a `Context` on the value. Runtimes read it with `Context.get`, and
   `Context.Reference` keys carry defaults. Schema annotations are used only for things about the data itself
   (descriptions, http status).
8. Groups are sets keyed by name: `make(...items)`, plus `add`, `merge`, `prefix`.
9. A typed client is derived from the same value: `RpcClient.make(group)`, `entity.client`, `HttpApiClient.make(api)`,
   `workflow.execute`, `EventLog.makeClient(schema)`, the toolkit itself.
10. Style is fluent methods on the value, and the value is also `Pipeable`. Only `cli` uses free functions.

| Module | Constructor | Schema keys | Implement step | Handler gets | Handler returns | Needs declared? | Metadata | Group | Client | Style |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rpc + RpcGroup | `Rpc.make(tag, {...})` | `payload`, `success`, `error`, `defect`, `stream`, `primaryKey` | `group.toLayer(obj or Effect)`, `of`, `toLayerHandler` | `(payload, { client, requestId, headers, rpc })` | Effect, or Stream | No. Middleware `requires`/`provides` only | `.annotate(key, value)` to Context | `RpcGroup.make(...rpcs)`, `add`, `merge`, `omit`, `prefix` | `RpcClient.make(group)` | methods |
| HttpApi | `HttpApiEndpoint.get(id, path, {...})` | `params`, `query`, `headers`, `payload`, `success`, `error` | `HttpApiBuilder.group(api, id, h => h.handle(...))` | `{ params, query, payload, headers, request, endpoint, group }` | Effect | No. Middleware `requires`/`provides` only | `.annotate`, `OpenApi.*` keys, schema annotations for wire details | `HttpApiGroup.make(id).add(...)`, `HttpApi.make(id).add(...)` | `HttpApiClient.make(api)` | methods |
| Entity | `Entity.make(type, [rpcs])` | from `Rpc.make` | `entity.toLayer(obj or Effect, options)`, `of`, `toLayerQueue` | `envelope` with `payload`, `address`, `requestId`, `headers` | Effect, or Stream | No | `.annotate`, `ClusterSchema.*` References on rpcs | the rpc array | `entity.client` then `(entityId)` | methods |
| Workflow | `Workflow.make(tag, {...})` | `payload`, `success`, `error`, `idempotencyKey` | `workflow.toLayer((payload, executionId) => Effect)` | `(payload, executionId)` | Effect | No | `.annotate`, `annotations` option, `CaptureDefects`, `SuspendOnFailure` | none (proxy takes an array) | `workflow.execute(payload)` | methods |
| Activity | `Activity.make({ name, ... })` | `success`, `error`, `execute` | inline | nothing | Effect | No | `annotations` option, `.annotate` | none | yield it | methods |
| Tool + Toolkit | `Tool.make(name, {...})` | `parameters`, `success`, `failure`, `failureMode`, `dependencies` | `toolkit.toLayer(obj or Effect)`, `of` | `(params, { toolCallId, preliminary, modelOutput })` | Effect | Yes, `dependencies` (types only) | `.annotate`, `Tool.Title`, `Readonly`, `Destructive`... | `Toolkit.make(...tools)`, `merge` | `yield* toolkit` then `handle` | methods |
| EventLog | `EventGroup.empty.add({ tag, ... })` | `tag`, `primaryKey`, `payload`, `success`, `error` | `EventLog.group(group, h => h.handle(...))` | `{ storeId, payload, entry, conflicts }` | Effect | No | none | `EventGroup.empty.add`, `EventLog.schema(...groups)` | `EventLog.makeClient(schema)` | methods |
| CLI | `Command.make(name, config, handler?)` | named `Flag`/`Argument` record | inline or `Command.withHandler` | parsed config object | `Effect<void>` | No. `Command.provide` supplies | `Command.annotate` | `Command.withSubcommands([...])` | `Command.run` | free functions |

## Which module is closest to a Kalfa program

The brief describes a Kalfa program as: declared by name with args, inputs (named message schemas), events (named
schemas it emits), outputs (named schemas), and needs (services the host must supply). It is implemented separately
and run durably, one message at a time, with saved state.

What the source shows for each part:

| Kalfa part | Entity | Workflow | Other |
| --- | --- | --- | --- |
| Declared by name | Yes, `Entity.make(type, ...)` | Yes, `Workflow.make(tag, ...)` | all |
| Args (fixed at start) | No. Only the `entityId` string | Yes. `payload` is the one input and fixes the execution id | CLI config |
| Inputs, many named message schemas | Yes. One `Rpc` per message, `payload` schema each | No. One payload. Later inputs are separate `DurableDeferred` values, declared outside the workflow | RpcGroup |
| Events it emits, named schemas | No such channel. Only a stream reply to one request | No | `EventGroup` names events, but clients write them |
| Outputs, named schemas | Per message: `success`, `error` | One `success`, one `error` | |
| Needs list | No. Inferred `R` | No. Inferred `R` | `Tool` `dependencies`, middleware `requires` |
| Implemented separately | Yes, `toLayer` | Yes, `toLayer` | all but Activity |
| One message at a time | Yes, default `concurrency` 1 | Not applicable, one run | |
| Durable messages | Opt in per rpc with `Persisted`, dedupe by `primaryKey` | Yes | EventJournal |
| Saved state | No. In memory per activation | Yes, as replayed activity results, not as a state value | EventLog rebuilds state by replaying handlers |

Findings that test the "it is Entity" guess:

1. For the declared shape, Entity fits best. It is the only one that is a named thing with several named inbound
   message schemas, each with typed replies, implemented apart, with a mailbox that runs one message at a time
   (`effect/src/cluster/Entity.ts:529`, `effect/src/cluster/internal/entityManager.ts:391`).
2. Entity does not save state. The doc example keeps a `Ref` and says the entity "is stopped and later recreated on
   demand" (`upstream/ai-docs/src/80_cluster/10_entities.ts:29-31`). After passivation the `Ref` starts again from its
   first value. This is the largest gap.
3. Entity messages are not durable by default. `Persisted` defaults to false
   (`effect/src/cluster/ClusterSchema.ts:47`).
4. Entity has no args. An instance is addressed by a string id and nothing else (`effect/src/cluster/Entity.ts:127`).
5. Entity has no outbound named channel. A handler replies to the caller of that one message. To emit, it must call
   another entity's client.
6. Workflow has the args and the durability, but it is one function run once per execution id, not a loop over
   messages. Its extra inputs (`DurableDeferred`) are not listed on the workflow declaration.
7. Workflow is built from Entity in the cluster engine (`effect/src/cluster/ClusterWorkflowEngine.ts:1201-1224`). So
   upstream's own durable, stateful thing is "an entity whose rpcs are all `Persisted` with a `primaryKey`, plus a
   replay log". That is one layer above Entity, not Entity itself.
8. Nothing upstream declares inputs, events and outputs side by side on one value.

So the guess holds for "named thing + rpc protocol + `toLayer` handlers + mailbox". It does not hold for args, events,
needs, or saved state. Those four have relatives in four different modules: Workflow `payload` and `idempotencyKey`,
EventGroup, Tool `dependencies`, and the cluster workflow engine's persisted entity.

## Guesses

Each item here is a guess, not a finding.

- Guess: a Kalfa declaration would read most like upstream if it were `Program.make(name, { args, inputs, events,
  outputs, needs })` with `inputs`, `events` and `outputs` as records or groups of named schemas, and `toLayer(Effect
  of handlers)` plus `of` as the implement step. This copies points 1, 2 and 5 of the common shape. Upstream has no
  example with this many keys in one bag, so the fit is untested.
- Guess: for `needs`, the `Tool` way (an array of `Context` keys that becomes a type parameter, and the handler's `R`
  is limited to it) is the nearest model. Kalfa would have to keep the array on the value if the host must read it at
  run time, since upstream drops it.
- Guess: Kalfa "saved state" has no upstream API to copy. The two upstream patterns are replay (workflow activities,
  eventlog handlers) and in-memory `Ref` (entity). A state schema on the declaration would be new ground.
- Guess: `HttpRouter.Request.From<"Requires", R>` means handler services are asked for per request, not at layer
  build. The type was read, the router code was not.
- Guess: `Workflow.toLayer` takes a function and not an `Effect` of handlers because a workflow body must be re-run
  from the top on replay, so build-time capture would hide work from the replay log. No source comment says this.
- Guess: metadata as `Context` keys was chosen over an option bag so other packages can add keys without changing the
  constructor. `ClusterSchema` keys on plain `Rpc` values fit this reading. No source comment says this.

## What this cannot tell us

- No code was run. Types and layer `R` shapes are read from signatures, not checked with a compiler.
- `RpcServer`, `Sharding`, `WorkflowEngine.register` and `HttpRouter` internals were only skimmed, so claims about when
  a handler's services are resolved are from types and the few cited lines.
- `effect/src/graphql` has the same pattern (`GraphQL.query(name, { document, variables, result })`,
  `GraphQLGroup.make(...operations)` at `effect/src/graphql/GraphQL.ts:317`, `effect/src/graphql/GraphQLGroup.ts:115`)
  and was not surveyed. `effect/src/ai/McpServer.ts`, `effect/src/chat` and `effect/src/ui` were not surveyed either.
- `Persistence` uses store ids and has no version field that was found
  (`effect/src/persistence/Persistence.ts:63-64`, `:112`). How upstream expects stored rpc payloads, workflow results or
  journal entries to change shape over time is not written down anywhere that was read, beyond the eventlog limit
  quoted in section 6 and the SQL table migrations (`effect/src/cluster/SqlMessageStorage.ts:41`).
- The upstream clone is newer than the installed package in 214 files. Doc and test snippets were not checked to
  compile against the installed 4.2.2.
- All of these modules are marked `@stability unstable`, so the names can change in a patch release
  (`upstream/MIGRATION.md:46`).
