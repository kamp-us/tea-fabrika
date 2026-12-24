// The kernel: everything Kalfa would own in this model. The rest is effect/workflow, effect/cluster and effect/sql.
//
//   program  = one Workflow, one execution per input, found by (process, message id)
//   step     = one Activity annotated WithTransaction: its state writes, its said events and its stored result
//              commit in ONE SQL transaction
//   state    = a named, typed row keyed by (process, name), read and written through the Store service
//   event    = part of a step's stored result. The workflow body hands it to the connections after the step.
import { NodeCrypto } from "@effect/platform-node"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { ClusterSchema, ClusterWorkflowEngine, SingleRunner } from "effect/cluster"
import { SqlClient } from "effect/sql"
import { Activity, Workflow, WorkflowEngine } from "effect/workflow"

// ---------------------------------------------------------------------------------------------- services

/** Where durable state lives. A library may wrap this service (Undo does). */
export class Store extends Context.Service<Store, {
  readonly get: (process: string, name: string) => Effect.Effect<Option.Option<string>>
  readonly set: (process: string, name: string, value: string) => Effect.Effect<void>
  readonly remove: (process: string, name: string) => Effect.Effect<void>
}>()("kalfa/Store") {
  static readonly layer = Layer.effect(
    Store,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE IF NOT EXISTS kalfa_state
        (process TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (process, name))`.pipe(Effect.orDie)
      return Store.of({
        get: (process, name) =>
          sql<{ value: string }>`SELECT value FROM kalfa_state WHERE process = ${process} AND name = ${name}`.pipe(
            Effect.map((rows) => Option.fromNullishOr(rows[0]?.value)),
            Effect.orDie
          ),
        set: (process, name, value) =>
          sql`INSERT INTO kalfa_state (process, name, value) VALUES (${process}, ${name}, ${value})
              ON CONFLICT (process, name) DO UPDATE SET value = ${value}`.pipe(Effect.asVoid, Effect.orDie),
        remove: (process, name) =>
          sql`DELETE FROM kalfa_state WHERE process = ${process} AND name = ${name}`.pipe(Effect.asVoid, Effect.orDie)
      })
    })
  )
}

/** The process this code runs for. */
export class Process extends Context.Service<Process, { readonly id: string }>()("kalfa/Process") {}

/** The step this code runs in. `id` is the execution id plus the step's name: the same on every replay. */
export class Step extends Context.Service<Step, {
  readonly id: string
  readonly said: Array<Said>
}>()("kalfa/Step") {}

/** A marker: only code inside `step` may write. `view` does not provide it. */
export class Writing extends Context.Service<Writing, true>()("kalfa/Writing") {}

// ---------------------------------------------------------------------------------------------- state

export interface State<A> {
  readonly name: string
  readonly get: Effect.Effect<A, never, Store | Process>
  readonly set: (value: A) => Effect.Effect<void, never, Store | Process | Writing>
  readonly update: (f: (value: A) => A) => Effect.Effect<A, never, Store | Process | Writing>
}

/** A durable typed cell. Its identity is (process, name). Nothing else: not the order, not the place in the code. */
export const state = <A, I>(name: string, schema: Schema.Codec<A, I>, initial: () => A): State<A> => {
  const text = Schema.fromJsonString(Schema.toCodecJson(schema))
  const decode = Schema.decodeEffect(text)
  const encode = Schema.encodeEffect(text)
  const get = Effect.gen(function*() {
    const store = yield* Store
    const process = yield* Process
    const row = yield* store.get(process.id, name)
    if (Option.isNone(row)) return initial()
    return yield* Effect.orDie(decode(row.value))
  })
  const set = Effect.fnUntraced(function*(value: A) {
    const store = yield* Store
    const process = yield* Process
    yield* Writing
    yield* store.set(process.id, name, yield* Effect.orDie(encode(value)))
  })
  return {
    name,
    get,
    set,
    update: (f) => Effect.flatMap(get, (old) => Effect.as(set(f(old)), f(old)))
  }
}

// ---------------------------------------------------------------------------------------------- steps and events

const Said = Schema.Struct({ event: Schema.String, payload: Schema.Unknown })
export type Said = typeof Said.Type

/** What a handler has said so far, and the connections that carry it on. One per execution. */
class Execution extends Context.Service<Execution, {
  readonly program: string
  readonly said: Array<Said>
}>()("kalfa/Execution") {}

export interface Route {
  readonly from: { readonly program: string; readonly process: string; readonly event: string }
  readonly deliver: (payload: unknown, id: string) => Effect.Effect<void, never, WorkflowEngine.WorkflowEngine>
}

/** The connections a person has made. Data, not code: a list of routes. */
export class Connections extends Context.Service<Connections, { readonly routes: Array<Route> }>()("kalfa/Connections") {
  static readonly layer = Layer.sync(Connections, () => ({ routes: [] }))
}

const run = <A, E, R>(
  name: string,
  atomic: boolean,
  effect: Effect.Effect<A, E, R>,
  options: { readonly success?: Schema.Codec<A, any> | undefined; readonly error?: Schema.Codec<E, any> | undefined }
) =>
  Effect.gen(function*() {
    const instance = yield* WorkflowEngine.WorkflowInstance
    const execution = yield* Execution
    const process = yield* Process
    const connections = yield* Connections
    const sql = yield* SqlClient.SqlClient
    const id = `${instance.executionId}/${name}`
    const out = yield* Activity.make({
      name,
      success: Schema.Struct({ value: (options.success ?? Schema.Void) as Schema.Codec<A, any>, said: Schema.Array(Said) }),
      error: (options.error ?? Schema.Never) as Schema.Codec<E, any>,
      execute: Effect.suspend(() => {
        const said: Array<Said> = []
        const body = Effect.map(Effect.provideService(effect, Step, { id, said }), (value) => ({ value, said }))
        // WithTransaction commits the step with its stored result, and a FAILED step also has a stored result.
        // So a failure would commit its writes. The inner transaction (a savepoint) takes them back first.
        return atomic ? Effect.catchTag(sql.withTransaction(body), "SqlError", Effect.die) : body
      })
    }).annotate(ClusterSchema.WithTransaction, true)
    // From here on the step is committed. Delivery is at least once, and the receiver's execution id makes it once.
    for (const [index, said] of out.said.entries()) {
      execution.said.push(said)
      for (const route of connections.routes) {
        const from = route.from
        if (from.program === execution.program && from.process === process.id && from.event === said.event) {
          yield* route.deliver(said.payload, `${id}/${index}`)
        }
      }
    }
    return out.value
  })

/** A step's result and its error are stored, so each needs a schema. Only `void` and "cannot fail" need none. */
type StepOptions<A, E> = {
  readonly success?: Schema.Codec<A, any> | undefined
  readonly error?: Schema.Codec<E, any> | undefined
}
type Ran<A, E, R> = ReturnType<typeof run<A, E, R>>

/** One atomic step: all its state writes and all its events commit together, or none do. */
export const step: {
  <R>(name: string, effect: Effect.Effect<void, never, R>): Ran<void, never, Exclude<R, Writing>>
  <A, E, R>(
    name: string,
    effect: Effect.Effect<A, E, R>,
    options: StepOptions<A, E>
  ): Ran<A, E, Exclude<R, Writing>>
} = (name: string, effect: Effect.Effect<any, any, any>, options: any = {}) =>
  run(name, true, Effect.provideService(effect, Writing, true), options) as any

type ReadOnly<R> = [Writing] extends [R] ? "a view cannot write" : R

/** A step that may read and say, and cannot write: a `set` inside it does not compile. */
export const view: {
  <R>(name: string, effect: Effect.Effect<void, never, ReadOnly<R>>): Ran<void, never, R>
  <A, E, R>(
    name: string,
    effect: Effect.Effect<A, E, ReadOnly<R>>,
    options: StepOptions<A, E>
  ): Ran<A, E, R>
} = (name: string, effect: Effect.Effect<any, any, any>, options: any = {}) => run(name, false, effect, options) as any

// ---------------------------------------------------------------------------------------------- programs

type Shapes = Record<string, Schema.Codec<any, any>>

const Message = {
  process: Schema.String,
  id: Schema.String,
  input: Schema.String,
  body: Schema.Unknown
}

/** A program: its name, the inputs it takes and the events it says. */
export const program = <const Name extends string, I extends Shapes, E extends Shapes>(
  name: Name,
  shape: { readonly inputs: I; readonly events: E }
) => {
  const workflow = Workflow.make(name, {
    payload: Message,
    success: Schema.Array(Said),
    idempotencyKey: (message) => `${message.process}/${message.id}`
  })
  const encodeInput = <K extends keyof I & string>(input: K, body: I[K]["Type"]) =>
    Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(shape.inputs[input]!))(body))

  /** Send one input to one process. The same `id` twice is the same message: it runs once. */
  const send = <K extends keyof I & string>(process: string, id: string, input: K, body: I[K]["Type"]) =>
    Effect.flatMap(encodeInput(input, body), (encoded) => workflow.execute({ process, id, input, body: encoded }))

  /** Send and do not wait for the answer. */
  const post = <K extends keyof I & string>(process: string, id: string, input: K, body: I[K]["Type"]) =>
    Effect.flatMap(
      encodeInput(input, body),
      (encoded) => workflow.execute({ process, id, input, body: encoded }, { discard: true, detached: true })
    )

  /** Say an event. It becomes part of the step's stored result. */
  const say = <K extends keyof E & string>(event: K, payload: E[K]["Type"]) =>
    Effect.gen(function*() {
      const current = yield* Step
      const encoded = yield* Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(shape.events[event]!))(payload))
      current.said.push({ event, payload: encoded })
    })

  const toLayer = <H extends { readonly [K in keyof I]: (body: I[K]["Type"]) => Effect.Effect<void, never, any> }>(
    handlers: H
  ) =>
    workflow.toLayer((message): Effect.Effect<
      ReadonlyArray<Said>,
      never,
      Exclude<Exclude<Effect.Services<ReturnType<H[keyof I]>>, Execution>, Process>
    > =>
      Effect.gen(function*() {
        const schema = shape.inputs[message.input]
        const handler = handlers[message.input] as
          | ((body: unknown) => Effect.Effect<void, never, Effect.Services<ReturnType<H[keyof I]>>>)
          | undefined
        if (!schema || !handler) return yield* Effect.die(`${name} has no input "${message.input}"`)
        const body = yield* Effect.orDie(Schema.decodeUnknownEffect(Schema.toCodecJson(schema))(message.body))
        const said: Array<Said> = []
        yield* handler(body).pipe(
          Effect.provideService(Execution, { program: name, said }),
          Effect.provideService(Process, { id: message.process })
        )
        return said
      })
    )

  /** Read an event's payload out of what `send` returned. */
  const heard = <K extends keyof E & string>(said: ReadonlyArray<Said>, event: K): Array<E[K]["Type"]> =>
    said.filter((s) => s.event === event).map((s) =>
      Schema.decodeUnknownSync(Schema.toCodecJson(shape.events[event]!))(s.payload)
    )

  return { name, shape, workflow, send, post, say, toLayer, heard }
}

type AnyProgram = ReturnType<typeof program<string, Shapes, Shapes>>

/** A connection: one process's event becomes another process's input. Written as a Layer, one line each. */
export const connect = <A extends AnyProgram, B extends AnyProgram>(
  from: { readonly program: A; readonly process: string; readonly event: keyof A["shape"]["events"] & string },
  to: { readonly program: B; readonly process: string; readonly input: keyof B["shape"]["inputs"] & string }
) =>
  Layer.effectDiscard(Effect.gen(function*() {
    const connections = yield* Connections
    connections.routes.push({
      from: { program: from.program.name, process: from.process, event: from.event },
      deliver: (payload, id) =>
        to.program.workflow.execute({ process: to.process, id, input: to.input, body: payload }, { discard: true, detached: true }).pipe(
          Effect.asVoid
        )
    })
  }))

// ---------------------------------------------------------------------------------------------- the engine

/** One Node process, one SQLite file. Messages, step results, timers and state all live in that file. */
export const engine = (filename: string, pollMillis = 200) =>
  Layer.mergeAll(Store.layer, Connections.layer).pipe(
    Layer.provideMerge(ClusterWorkflowEngine.layer),
    Layer.provideMerge(
      SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: `${pollMillis} millis` } })
    ),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.orDie
  )
