/**
 * A program is a declared protocol: the messages it takes, the events it emits and the arguments it starts with.
 *
 * It is declared apart from the code that handles it, as an `Entity` or an `RpcGroup` is. The declaration is a plain
 * value: a page, a connection or another program can import it without its handlers. `toLayer` gives the handlers.
 *
 * **Example** (A counter that says when it passes ten)
 *
 * ```ts
 * const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
 *
 * const Counter = Program.make("counter", {
 *   inputs: { add: { by: Schema.Int } },
 *   events: { passed: { count: Schema.Int } }
 * })
 *
 * const CounterLayer = Counter.toLayer({
 *   add: Effect.fnUntraced(function*({ by }) {
 *     const now = yield* State.updateAndGet(count, (n) => n + by)
 *     if (now > 10) yield* Counter.emit("passed", { count: now })
 *   })
 * })
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Layer, Pipeable, Schema, type Scope } from "effect"
import { dual } from "effect/Function"
import type * as Middleware from "./Middleware.ts"
import type { CurrentProcess } from "./State.ts"
import { CurrentStep, type Self } from "./Step.ts"

const TypeId = "~@kalfa/program/Program"

type Fields = Schema.Struct.Fields
type AnyStruct = Schema.Struct<any>
type ToStruct<S> = S extends Schema.Struct<infer F> ? Schema.Struct<F> : S extends Fields ? Schema.Struct<S> : never
type ToStructs<R> = { readonly [K in keyof R]: ToStruct<R[K]> }
type Structs = { readonly [tag: string]: AnyStruct }
/** Fields, or a `Schema.Struct` when the message needs a description. */
type StructInput = AnyStruct | Fields

/**
 * A declared program.
 *
 * **Details**
 *
 * - `Inputs` are the messages it handles itself, and `Merged` the messages of the programs merged into it.
 * - `Requires` is what its layer needs on top of its handlers: the layers of merged programs and of middleware.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Program<
  Name extends string,
  Inputs extends Structs,
  Events extends Structs = {},
  Args extends AnyStruct = Schema.Struct<{}>,
  Failure extends Schema.Top = Schema.Never,
  Merged extends Structs = {},
  Requires = never
> extends Pipeable.Pipeable {
  readonly [TypeId]: typeof TypeId
  readonly name: Name
  readonly inputs: Inputs
  readonly events: Events
  readonly argsSchema: Args
  readonly error: Failure
  readonly merged: Merged
  /** @internal */
  readonly programs: ReadonlyArray<Any>
  /** @internal */
  readonly middlewares: ReadonlyMap<string, ReadonlyArray<Middleware.Any>>
  readonly "~Requires"?: Requires

  /** The arguments this process was started with. */
  readonly args: Effect.Effect<Args["Type"], never, Running<Name>>

  /**
   * Emits an event. It is kept with the step, and nobody hears it unless the step is kept.
   */
  readonly emit: <const Tag extends keyof Events & string>(
    tag: Tag,
    event: Events[Tag]["~type.make.in"]
  ) => Effect.Effect<void, never, CurrentStep | Running<Name>>

  /** Types a record of handlers, for a layer that builds its handlers in an effect. */
  readonly of: <const H extends Handlers<Inputs, Failure["Type"]>>(handlers: H) => H

  /**
   * Implements the program.
   *
   * **Details**
   *
   * It takes the handlers, or an effect that builds them. The effect runs once for each process, in the process's
   * `Scope`, so work it forks lives as long as the process.
   *
   * What the handlers need from the host stays a requirement of the layer. What a process gives them does not.
   */
  readonly toLayer: <H extends Handlers<Inputs, Failure["Type"]>, RX = never>(
    build: H | Effect.Effect<H, never, RX>
  ) => Layer.Layer<
    Implementation<Name>,
    never,
    | Requires
    | Exclude<RX, Scope.Scope | CurrentProcess | Self | Running<Name> | RunningOf<Requires>>
    | Exclude<HandlersServices<H>, CurrentStep | CurrentProcess | Running<Name> | RunningOf<Requires>>
  >
}

/**
 * Any program, whatever it declares.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Any extends Pipeable.Pipeable {
  readonly [TypeId]: typeof TypeId
  readonly name: string
  readonly inputs: Structs
  readonly events: Structs
  readonly argsSchema: AnyStruct
  readonly error: Schema.Top
  readonly merged: Structs
  /** @internal */
  readonly programs: ReadonlyArray<Any>
  /** @internal */
  readonly middlewares: ReadonlyMap<string, ReadonlyArray<Middleware.Any>>
  readonly "~Requires"?: unknown
}

/**
 * The requirement for the handlers of one program. `toLayer` provides it.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Implementation<out Name extends string> {
  readonly [TypeId]: { readonly implements: Name }
}

/**
 * The requirement for being inside a process of one program. It keeps one program from emitting another's events.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Running<out Name extends string> {
  readonly [TypeId]: { readonly running: Name }
}

/**
 * The handlers a program needs, one for each input. A handler is one step.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type Handlers<Inputs extends Structs, E = never> = {
  readonly [Tag in keyof Inputs]: (payload: Inputs[Tag]["Type"]) => Effect.Effect<void, E, any>
}

type HandlersServices<H> = {
  [K in keyof H]: H[K] extends (...args: any) => Effect.Effect<any, any, infer R> ? R : never
}[keyof H]

/**
 * The payload of each message a program takes, merged programs included.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type Payloads<P extends Any> =
  & { readonly [K in keyof P["inputs"] & string]: P["inputs"][K]["~type.make.in"] }
  & { readonly [K in keyof P["merged"] & string]: P["merged"][K]["~type.make.in"] }

/**
 * An event of a program: the declared fields and a `_tag`.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type Event<P extends Any, Tag extends keyof P["events"] = keyof P["events"]> = {
  readonly [K in Tag & string]: { readonly _tag: K } & P["events"][K]["Type"]
}[Tag & string]

type Taken<P extends Any> = keyof P["inputs"] | keyof P["merged"]

/**
 * The type of a program after `merge`: a program, or a sentence that says what clashes. The compiler prints it where
 * the program is first used.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type Merge<P extends Any, Q extends Any> = [Extract<Taken<P>, Taken<Q>>] extends [never]
  ? [Extract<keyof P["events"], keyof Q["events"]>] extends [never] ? Program<
      P["name"],
      P["inputs"],
      P["events"] & Q["events"],
      P["argsSchema"],
      P["error"] | Q["error"],
      P["merged"] & Q["inputs"] & Q["merged"],
      RequiresOf<P> | Implementation<Q["name"]>
    >
  : `"${P["name"]}" and "${Q["name"]}" both declare the event "${Extract<keyof P["events"], keyof Q["events"]> & string}"`
  : `"${P["name"]}" and "${Q["name"]}" both declare the input "${Extract<Taken<P>, Taken<Q>> & string}"`

/**
 * The type of a program after `middleware`.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type AddMiddleware<P extends Any, M extends Middleware.Any> = Program<
  P["name"],
  P["inputs"],
  P["events"],
  P["argsSchema"],
  P["error"] | M["error"],
  P["merged"],
  RequiresOf<P> | M["Identifier"]
>

/** A program may emit the events of the programs merged into it. */
type RunningOf<R> = R extends Implementation<infer Name> ? Running<Name> : never

type RequiresOf<P> = P extends { readonly "~Requires"?: infer R } ? Exclude<R, undefined> : never

/** @internal What `toLayer` puts in the context: how one process gets its handlers. */
export interface Built {
  readonly context: Context.Context<never>
  readonly build: Effect.Effect<Record<string, (payload: any) => Effect.Effect<void, any, any>>, never, any>
}
/** @internal */
export const implementationKey = (name: string): Context.Key<Implementation<string>, Built> =>
  Context.Service<Implementation<string>, Built>(`@kalfa/program/Program/Implementation/${name}`)
/** @internal */
export const runningKey = (name: string): Context.Key<Running<string>, { readonly args: unknown }> =>
  Context.Service<Running<string>, { readonly args: unknown }>(`@kalfa/program/Program/Running/${name}`)

const toStruct = (input: StructInput): AnyStruct => (Schema.isSchema(input) ? input : Schema.Struct(input)) as AnyStruct
const toStructs = (record: Record<string, StructInput>): Structs =>
  Object.fromEntries(Object.entries(record).map(([tag, input]) => [tag, toStruct(input)]))

type Parts = Pick<Any, "name" | "inputs" | "events" | "argsSchema" | "error" | "merged" | "programs" | "middlewares">

const fromParts = (parts: Parts): any => ({
  ...Pipeable.Prototype,
  [TypeId]: TypeId,
  ...parts,
  args: Effect.map(runningKey(parts.name), ({ args }) => args),
  emit: (tag: string, event: unknown) =>
    CurrentStep.use((step) => {
      const schema = Schema.toCodecJson(parts.events[tag]!)
      return Effect.flatMap(
        Effect.orDie(Effect.flatMap(parts.events[tag]!.makeEffect(event as never), Schema.encodeUnknownEffect(schema) as any)),
        (encoded) => step.emit(tag, encoded as Schema.Json)
      )
    }),
  of: (handlers: unknown) => handlers,
  toLayer: (build: any) =>
    Layer.effect(
      implementationKey(parts.name) as any,
      Effect.contextWith((context: Context.Context<never>) =>
        Effect.succeed({ context, build: Effect.isEffect(build) ? build : Effect.succeed(build) } as Built)
      )
    )
})

/**
 * Declares a program.
 *
 * **Details**
 *
 * - `inputs` are the messages it takes. Each is the message's fields, or a `Schema.Struct` with a description.
 * - `events` are what it can emit, in the same form.
 * - `args` are the values a process is started with. They are fixed for the life of the process.
 * - `error` is the schema of the typed errors its handlers may fail with. A handler that fails keeps nothing.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  const Name extends string,
  const Inputs extends { readonly [tag: string]: StructInput },
  const Events extends { readonly [tag: string]: StructInput } = {},
  const Args extends StructInput = {},
  Failure extends Schema.Top = Schema.Never
>(
  name: Name,
  options: {
    readonly inputs: Inputs
    readonly events?: Events | undefined
    readonly args?: Args | undefined
    readonly error?: Failure | undefined
  }
): Program<Name, ToStructs<Inputs>, ToStructs<Events>, ToStruct<Args>, Failure> =>
  fromParts({
    name,
    inputs: toStructs(options.inputs),
    events: toStructs(options.events ?? {}),
    argsSchema: toStruct(options.args ?? {}),
    error: options.error ?? Schema.Never,
    merged: {},
    programs: [],
    middlewares: new Map()
  })

/**
 * Adds the inputs and events of another program to this one. They run in the same process, one step at a time.
 *
 * **When to use**
 *
 * Use when a library brings messages of its own, such as `undo` and `redo`.
 *
 * **Details**
 *
 * The other program keeps its own handlers. The layer of this program then requires the layer of the other one.
 *
 * **Gotchas**
 *
 * Two inputs or two events with one name do not compile.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const merge: {
  <const Q extends Any>(that: Q): <const P extends Any>(self: P) => Merge<P, Q>
  <const P extends Any, const Q extends Any>(self: P, that: Q): Merge<P, Q>
} = dual(2, (self: Any, that: Any) =>
  fromParts({
    ...self,
    events: { ...self.events, ...that.events },
    error: Schema.Union([self.error, that.error]),
    merged: { ...self.merged, ...that.inputs, ...that.merged },
    programs: [...self.programs, that, ...that.programs],
    middlewares: new Map([...self.middlewares, ...that.middlewares])
  }))

/**
 * Wraps the step of every input declared so far, merged ones included. Inputs merged later are not wrapped.
 *
 * **Details**
 *
 * The middleware added last runs outermost.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const middleware: {
  <const M extends Middleware.Any>(middleware: M): <const P extends Any>(self: P) => AddMiddleware<P, M>
  <const P extends Any, const M extends Middleware.Any>(self: P, middleware: M): AddMiddleware<P, M>
} = dual(2, (self: Any, middleware: Middleware.Any) =>
  fromParts({
    ...self,
    error: Schema.Union([self.error, middleware.error]),
    middlewares: new Map(
      Object.keys({ ...self.inputs, ...self.merged }).map((tag) => [tag, [...(self.middlewares.get(tag) ?? []), middleware]])
    )
  }))
