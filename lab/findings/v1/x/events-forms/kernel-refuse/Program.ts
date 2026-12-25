/**
 * A program is a declared protocol: the inputs it takes, the replies it gives, the events it says, the views it shows and
 * the arguments it starts with. The declaration is a plain value, apart from the code: a page, a connection or another
 * program can import it alone. `toLayer` gives the code.
 *
 * **Example** (A counter that says when it passes ten)
 *
 * ```ts
 * const Counter = Program.make("counter", {
 *   inputs: { add: { by: Schema.Int } },
 *   events: { passed: { count: Schema.Int } }
 * })
 *
 * const CounterLayer = Counter.toLayer(Effect.gen(function*() {
 *   const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
 *   return Counter.of({
 *     add: Effect.fnUntraced(function*({ by }) {
 *       const now = yield* State.updateAndGet(count, (n) => n + by)
 *       if (now > 10) yield* Counter.emit("passed", { count: now })
 *     })
 *   })
 * }))
 * ```
 */
import { Context, Effect, Layer, Schema } from "effect"
import { claim, type Construction, type Outside, toSaved } from "./Construction.ts"
import type { CurrentProcess } from "./State.ts"
import { CurrentStep } from "./Step.ts"

const TypeId = "~@kalfa/lab/joined/Program"

type Fields = Schema.Struct.Fields
type AnyStruct = Schema.Struct<any>
type ToStruct<S> = S extends Schema.Struct<infer F> ? Schema.Struct<F> : S extends Fields ? Schema.Struct<S> : never
type ToStructs<R> = { readonly [K in keyof R]: ToStruct<R[K]> }
type Structs = { readonly [tag: string]: AnyStruct }
type Schemas = { readonly [tag: string]: Schema.Codec<any, any> }
/** Fields, or a `Schema.Struct` when the message needs a description. */
type StructInput = AnyStruct | Fields
/** What an event may be: a listener gets its fields beside a `_tag` with the event's name, so it has no `_tag` of its own. */
type EventInput = (AnyStruct & { readonly fields: { readonly _tag?: never } }) | (Fields & { readonly _tag?: never })

/** Being inside a process of one program. It keeps one program from saying another's events. */
export interface Running<out Name extends string> {
  readonly [TypeId]: { readonly running: Name }
}
/** The code of one program. `toLayer` provides it. */
export interface Implementation<out Name extends string> {
  readonly [TypeId]: { readonly implements: Name }
}

/** What a handler may use. Nothing of the host is here: a step asks for a command instead. */
export type InStep<Name extends string> = CurrentStep | CurrentProcess | Running<Name>

/** One handler for each input. A handler is one step, and what it returns is the reply. */
export type Handlers<Name extends string, Inputs extends Structs, Replies extends Schemas, E> = {
  readonly [Tag in keyof Inputs]: (
    payload: Inputs[Tag]["Type"]
  ) => Effect.Effect<Tag extends keyof Replies ? Replies[Tag]["Type"] : void, E, InStep<Name>>
}

type OutsideOf<R> = R extends Outside<infer Needs> ? Needs : never

/** A declared program. */
export interface Program<
  Name extends string,
  Inputs extends Structs,
  Replies extends Schemas = {},
  Events extends Structs = {},
  Views extends Schemas = {},
  Args extends AnyStruct = Schema.Struct<{}>,
  Failure extends Schema.Codec<any, any> = Schema.Never
> {
  readonly [TypeId]: typeof TypeId
  readonly name: Name
  readonly inputs: Inputs
  readonly replies: Replies
  readonly events: Events
  readonly views: Views
  readonly argsSchema: Args
  readonly error: Failure
  /** @internal */
  readonly renamed: Readonly<Record<string, string>>
  /** @internal */
  readonly renamedFrom: ReadonlyArray<string>

  /** The arguments this process was started with. They stand for its whole life. */
  readonly args: Effect.Effect<Args["Type"], never, Running<Name>>
  /** Says an event. It is kept with the step, and nobody hears it unless the step is kept. */
  readonly emit: <const Tag extends keyof Events & string>(
    tag: Tag,
    event: Events[Tag]["~type.make.in"]
  ) => Effect.Effect<void, never, CurrentStep | Running<Name>>
  /** Says, in construction, how a view is read from the states. An effect that writes does not compile here. */
  readonly view: <const Tag extends keyof Views & string>(
    tag: Tag,
    read: Effect.Effect<Views[Tag]["Type"], never, CurrentProcess | Running<Name>>
  ) => Effect.Effect<void, never, Construction>
  /** Types a record of handlers. */
  readonly of: (handlers: Handlers<Name, Inputs, Replies, Failure["Type"]>) => Handlers<Name, Inputs, Replies, Failure["Type"]>
  /**
   * Implements the program. The effect makes its states, commands and libraries, and gives its handlers.
   *
   * What its commands need from the host becomes a requirement of the layer. Nothing else may be asked of the host: an effect
   * that needs a service does not compile, neither here nor in a handler.
   */
  readonly toLayer: <R extends Construction | Running<Name> | Outside<any> = never>(
    build: Handlers<Name, Inputs, Replies, Failure["Type"]> | Effect.Effect<Handlers<Name, Inputs, Replies, Failure["Type"]>, never, R>
  ) => Layer.Layer<Implementation<Name>, never, OutsideOf<R>>
}

/** Any program, whatever it declares. */
export interface Any {
  readonly [TypeId]: typeof TypeId
  readonly name: string
  readonly inputs: Structs
  readonly replies: Schemas
  readonly events: Structs
  readonly views: Schemas
  readonly argsSchema: AnyStruct
  readonly error: Schema.Codec<any, any>
  /** @internal */
  readonly renamed: Readonly<Record<string, string>>
  /** @internal */
  readonly renamedFrom: ReadonlyArray<string>
}

/** The payload of each input, as its sender writes it. */
export type Payloads<P extends Any> = { readonly [K in keyof P["inputs"] & string]: P["inputs"][K]["~type.make.in"] }
/** What a sender gets back. */
export type Reply<P extends Any, Tag> = Tag extends keyof P["replies"] ? P["replies"][Tag]["Type"] : void
/** An event of a program: its fields and a `_tag`. */
export type Event<P extends Any, Tag extends keyof P["events"] = keyof P["events"]> = {
  readonly [K in Tag & string]: { readonly _tag: K } & P["events"][K]["Type"]
}[Tag & string]

/** @internal What `toLayer` puts in the context. */
export interface Built {
  readonly context: Context.Context<never>
  readonly build: Effect.Effect<Record<string, (payload: any) => Effect.Effect<unknown, any, any>>, never, any>
}
/** @internal */
export const implementationKey = (name: string): Context.Key<Implementation<string>, Built> =>
  Context.Service<Implementation<string>, Built>(`@kalfa/lab/joined/Implementation/${name}`)
/** @internal */
export const runningKey = (name: string): Context.Key<Running<string>, { readonly args: unknown }> =>
  Context.Service<Running<string>, { readonly args: unknown }>(`@kalfa/lab/joined/Running/${name}`)

const toStruct = (input: StructInput): AnyStruct => (Schema.isSchema(input) ? input : Schema.Struct(input)) as AnyStruct
const toStructs = (record: Record<string, StructInput>): Structs =>
  Object.fromEntries(Object.entries(record).map(([tag, input]) => [tag, toStruct(input)]))

/**
 * Declares a program.
 *
 * - `inputs` are the messages it takes, each as its fields.
 * - `replies` are what a sender gets back, for the inputs that have an answer. A reply is for the one who asked, matched by the message's id.
 * - `events` are what it says to whoever listens.
 * - `views` are what anyone may read, with no message and nothing on record.
 * - `error` is the typed failure of its handlers. A handler that fails keeps nothing, and the failure is the answer of that message.
 * - `renamed` gives old names of inputs and events, and `renamedFrom` those of the program, for what is saved already.
 */
export const make = <
  const Name extends string,
  const Inputs extends { readonly [tag: string]: StructInput },
  const Replies extends { readonly [K in keyof Inputs]?: Schema.Codec<any, any> } = {},
  const Events extends { readonly [tag: string]: EventInput } = {},
  const Views extends Schemas = {},
  const Args extends StructInput = {},
  Failure extends Schema.Codec<any, any> = Schema.Never
>(
  name: Name,
  options: {
    readonly inputs: Inputs
    readonly replies?: Replies | undefined
    readonly events?: Events | undefined
    readonly views?: Views | undefined
    readonly args?: Args | undefined
    readonly error?: Failure | undefined
    readonly renamed?: Readonly<Record<string, string>> | undefined
    readonly renamedFrom?: ReadonlyArray<string> | undefined
  }
): Program<Name, ToStructs<Inputs>, Replies extends Schemas ? Replies : {}, ToStructs<Events>, Views, ToStruct<Args>, Failure> => {
  const events = toStructs(options.events ?? {})
  for (const [tag, { fields }] of Object.entries(events)) {
    if (fields === undefined || "_tag" in fields) throw new Error(`the event "${tag}" of ${name} must be fields, with no "_tag" among them: a listener finds the event's name there`)
  }
  const running = runningKey(name)
  return {
    [TypeId]: TypeId,
    name,
    inputs: toStructs(options.inputs),
    replies: options.replies ?? {},
    events,
    views: options.views ?? {},
    argsSchema: toStruct(options.args ?? {}),
    error: options.error ?? Schema.Never,
    renamed: options.renamed ?? {},
    renamedFrom: options.renamedFrom ?? [],
    args: Effect.map(running, ({ args }) => args),
    emit: (tag: string, event: unknown) =>
      CurrentStep.use((step) =>
        Effect.flatMap(
          Effect.orDie(events[tag]!.makeEffect(event as never)),
          (made) => step.emit(tag, toSaved(events[tag]!, made))
        )),
    view: (tag: string, read: Effect.Effect<unknown, never, any>) => claim(tag, (names) => void names.add("views", names.views, tag, read)),
    of: (handlers: unknown) => handlers,
    toLayer: (build: any) =>
      Layer.effect(
        implementationKey(name) as any,
        Effect.contextWith((context: Context.Context<never>) =>
          Effect.succeed({ context, build: Effect.isEffect(build) ? build : Effect.succeed(build) } as Built))
      )
  } as any
}
