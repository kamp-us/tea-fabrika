/**
 * What a program may ask about processes: start one, send to one, find one, end one, and end itself.
 *
 * Each request is an event of the step that makes it. It is kept with the step or not at all, and the tree carries it
 * out after the step is kept. So there is no moment where a child runs and its parent does not know.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Sequence from "./Sequence.ts"

/**
 * Why a life ended. A defect is named by its class, never by its message.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Reason = Schema.Union([
  Schema.Struct({ _tag: Schema.Literals(["normal", "shutdown", "killed", "noproc"]) }),
  Schema.Struct({ _tag: Schema.Literal("defect"), class: Schema.String })
])
/**
 * Why a life ended.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Reason = typeof Reason.Type

/** Who to tell, and by which input, when a life ends. */
const Watch = Schema.Struct({ ref: Schema.String, input: Schema.String })

/**
 * The message a parent gets when a child it started is ready.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Ready = Schema.Struct({ process: Schema.String, pid: Schema.String })

/** @internal What a program can ask of the tree. */
export const Request = Schema.Union([
  Schema.TaggedStruct("start", {
    name: Schema.String,
    program: Schema.String,
    args: Schema.Json,
    held: Schema.Boolean,
    within: Schema.Finite,
    link: Schema.Boolean,
    watch: Schema.optionalKey(Watch),
    /** The parent's input that hears when the child is ready. */
    ready: Schema.optionalKey(Schema.String)
  }),
  Schema.TaggedStruct("restart", { name: Schema.String, watch: Schema.optionalKey(Watch) }),
  Schema.TaggedStruct("release", { name: Schema.String }),
  Schema.TaggedStruct("stop", { name: Schema.String }),
  /** `to` is the receiver's key. One that the sender could not know yet is a name, and the table finds it. */
  Schema.TaggedStruct("send", {
    to: Schema.Union([Schema.Struct({ key: Schema.String }), Schema.Struct({ name: Schema.String })]),
    input: Schema.String,
    payload: Schema.Json
  }),
  Schema.TaggedStruct("monitor", { ...Watch.fields, name: Schema.String, pid: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("end", { reason: Reason }),
  Schema.TaggedStruct("demonitor", { ref: Schema.String }),
  Schema.TaggedStruct("link", { self: Schema.String, name: Schema.String, pid: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("unlink", { self: Schema.String, pid: Schema.String }),
  Schema.TaggedStruct("signal", { pid: Schema.String, signal: Schema.Literals(["shutdown", "kill"]) })
])
/** @internal */
export type Request = typeof Request.Type

/** @internal The one event every request is kept as. */
export const Calls = Program.make("calls", { inputs: {}, events: { asked: { request: Request } } })

/** @internal */
export const ask = (request: Request) => Calls.emit("asked", { request })

/**
 * What a step needs to make a request: the program must be `Life.acting`.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type Acting = Step.CurrentStep | Program.Running<"calls">

/**
 * Lets the handlers of a program make requests. A program that makes one without it does not compile.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const acting = Program.merge(Calls)

/**
 * Where a live process is found: its key names its journal, and its pid names one life of it.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Where {
  readonly name: string
  readonly key: string
  readonly pid: string
  readonly program: string
  readonly live: boolean
}

type Find = (by: { readonly name: string } | { readonly key: string }) => Effect.Effect<Option.Option<Where>>

/**
 * The names of the tree, as the last kept step of its table left them.
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 */
export class Directory extends Context.Service<Directory, {
  readonly find: Find
  /** @internal */
  readonly connect: (find: Find) => Effect.Effect<void>
}>()("@kalfa/tree/Life/Directory") {
  static readonly layer = Layer.sync(Directory, () => {
    let find: Find = () => Effect.succeedNone
    return Directory.of({
      find: (by) => Effect.suspend(() => find(by)),
      connect: (to) => Effect.sync(() => void (find = to))
    })
  })
}

/**
 * What a program that is `acting` needs from its host.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = Calls.toLayer({})

/**
 * Nothing holds this name.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class NoProcess extends Schema.TaggedError<NoProcess>("@kalfa/tree/Life/NoProcess")("NoProcess", {
  name: Schema.String
}) {}

const refs = Sequence.make("@kalfa/tree/refs")
/** @internal A ref is this process's own, so no other process can use it. */
export const makeRef = Effect.gen(function*() {
  return `${(yield* State.CurrentProcess).id}/${yield* Sequence.next(refs)}`
})

/**
 * Which input of a program takes a message of this shape. A program that lists none does not compile.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type InputTaking<P extends Program.Any, A> = {
  [K in keyof P["inputs"] & string]: A extends P["inputs"][K]["Type"] ? K : never
}[keyof P["inputs"] & string]

type ArgsOf<P extends Program.Any> = {} extends P["argsSchema"]["Type"] ? { readonly args?: P["argsSchema"]["Type"] }
  : { readonly args: P["argsSchema"]["Type"] }

/**
 * How a child is started.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type StartOptions<P extends Program.Any> = ArgsOf<P> & {
  readonly name: string
  /** How long a stop waits for work in hand before it kills, in milliseconds. */
  readonly within?: number | undefined
}

/** @internal */
export const startRequest = <P extends Program.Any>(
  program: P,
  options: StartOptions<P> & {
    readonly held?: boolean
    readonly link?: boolean
    readonly watch?: typeof Watch.Type
    readonly ready?: string
  }
): Effect.Effect<Extract<Request, { _tag: "start" }>> =>
  Effect.map(
    Effect.orDie(Effect.flatMap(
      program.argsSchema.makeEffect((options as { args?: {} }).args ?? {}),
      Schema.encodeUnknownEffect(Schema.toCodecJson(program.argsSchema)) as (a: unknown) => Effect.Effect<Schema.Json, unknown>
    )),
    (args) => ({
      _tag: "start" as const,
      name: options.name,
      program: program.name,
      args,
      held: options.held ?? false,
      within: options.within ?? 5_000,
      link: options.link ?? false,
      ...(options.watch === undefined ? {} : { watch: options.watch }),
      ...(options.ready === undefined ? {} : { ready: options.ready })
    })
  )

/**
 * A child that this step asked for. It does not run yet, and it can be sent to all the same.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Child<out P extends Program.Any> {
  readonly name: string
  readonly program: P
}

/**
 * Starts a child. It runs after this step is kept.
 *
 * **Details**
 *
 * What the same step then asks of that name, a monitor, a link or a message to the {@link Child}, finds this child.
 *
 * `link` ties the child's first life to this process in the same step. A child without it outlives its parent.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const start = <P extends Program.Any>(
  program: P,
  options: StartOptions<P> & { readonly link?: boolean }
): Effect.Effect<Child<P>, never, Acting> =>
  startRequest(program, options).pipe(Effect.flatMap(ask), Effect.as({ name: options.name, program }))

/**
 * Asks a child of this process to stop. It finishes the messages it already has, or is killed when its time is up.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const stop = (name: string): Effect.Effect<void, never, Acting> => ask({ _tag: "stop", name })

/**
 * Finds the live process under a name. One that is down, starting or gone is not live.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const whereis = (name: string): Effect.Effect<Option.Option<Where>, never, Directory> =>
  Directory.use((directory) => Effect.map(directory.find({ name }), Option.filter((where) => where.live)))

/**
 * Sends a message to the process that holds a name now. It is delivered once, also when that process is down for a
 * while. A later process under the same name never gets it. `to` is a name, or a child that this step started.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const send = <P extends Program.Any, const Tag extends keyof Program.Payloads<P> & string>(
  program: P,
  to: string | Child<P>,
  input: Tag,
  payload: Program.Payloads<P>[Tag]
): Effect.Effect<void, NoProcess, Acting | Directory> =>
  Effect.gen(function*() {
    const name = typeof to === "string" ? to : to.name
    const found = typeof to === "string" ? yield* Directory.use((directory) => directory.find({ name })) : Option.none()
    if (typeof to === "string" && (Option.isNone(found) || found.value.program !== program.name)) {
      return yield* new NoProcess({ name })
    }
    const schema = (program.inputs[input] ?? program.merged[input])!
    const encoded = yield* Effect.orDie(Effect.flatMap(
      schema.makeEffect(payload as never),
      Schema.encodeUnknownEffect(Schema.toCodecJson(schema)) as (a: unknown) => Effect.Effect<Schema.Json, unknown>
    ))
    yield* ask({
      _tag: "send",
      to: Option.isSome(found) ? { key: found.value.key } : { name },
      input,
      payload: encoded
    })
  })

/**
 * Makes this step the last one of the process. It ends as `normal`, and its name is free again.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const finish: Effect.Effect<void, never, Step.CurrentStep> = Step.last

/**
 * Makes this step the last one of the process, and ends it as a defect of this class. What the step wrote is kept.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const fail = (defect: string): Effect.Effect<void, never, Acting> =>
  Effect.andThen(ask({ _tag: "end", reason: { _tag: "defect", class: defect } }), Step.last)
