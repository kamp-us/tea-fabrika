/**
 * A process is one running copy of a program, with its own states. It takes one message at a time.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Option, Schema, Scope, Semaphore, Stream, SubscriptionRef } from "effect"
import { Journal, type JournalError, type TakenOver } from "./Journal.ts"
import type * as Middleware from "./Middleware.ts"
import * as Program from "./Program.ts"
import { CurrentProcess, type State } from "./State.ts"
import * as Step from "./Step.ts"

type Json = Schema.Json

/** An event as it is kept: `n` counts the events of the process, from 0. */
const Kept = Schema.Struct({ tag: Schema.String, event: Schema.Json })
const Line = Schema.fromJsonString(Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  last: Schema.optionalKey(Schema.Literal(true)),
  changes: Schema.Array(Step.Change),
  events: Schema.Array(Kept)
}))

/**
 * The process took its last step, see `Step.last`.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class Ended extends Schema.TaggedError<Ended>("@kalfa/program/Process/Ended")("Ended", {
  process: Schema.String
}) {}

/**
 * What the journal holds of a process, running or not.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Saved<P extends Program.Any> {
  readonly query: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentProcess>>
  readonly events: ReadonlyArray<Program.Event<P>>
  /** How many messages it has handled. */
  readonly handled: number
  /** Whether it took its last step. */
  readonly ended: boolean
}

/**
 * One running copy of a program.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Process<P extends Program.Any> {
  readonly id: string
  readonly program: P
  /**
   * Sends one message and waits for its step. It returns the events the step emitted.
   *
   * **Details**
   *
   * `id` names the message. A second message with the same id is not handled again: it gets the first one's events,
   * also after a restart. Without an id each call is a new message.
   */
  readonly send: <const Tag extends keyof Program.Payloads<P> & string>(
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string | undefined }
  ) => Effect.Effect<ReadonlyArray<Program.Event<P>>, P["error"]["Type"] | JournalError | TakenOver | Ended>
  /** Runs read-only code on the states as the last step left them. Code that writes does not compile here. */
  readonly query: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentProcess>>
  /** Every event this process has emitted, from the first, and then each new one. */
  readonly events: Stream.Stream<Program.Event<P>>
  /** What is kept so far. */
  readonly saved: Effect.Effect<Saved<P>>
}

/** What the journal holds of one process, as values. Only `keep` changes these, after a line is appended. */
const open = Effect.fnUntraced(function*<P extends Program.Any>(program: P, id: string) {
  const journal = yield* Journal
  const saved = new Map<string, Json>()
  const handled = new Map<string, ReadonlyArray<Program.Event<P>>>()
  const events: Array<Program.Event<P>> = []
  const at = { lines: 0, ended: false }
  const keep = Effect.fnUntraced(function*(line: typeof Line.Type) {
    const emitted = yield* Effect.forEach(line.events, decodeEvent)
    for (const change of line.changes) {
      if (change.after === undefined) saved.delete(change.state)
      else saved.set(change.state, change.after)
    }
    if (line.id !== undefined) handled.set(line.id, emitted)
    events.push(...emitted)
    at.lines++
    if (line.last) at.ended = true
    return emitted
  })
  const decodeEvent = ({ event, tag }: typeof Kept.Type) =>
    Effect.map(
      Effect.orDie(Schema.decodeUnknownEffect(Schema.toCodecJson(program.events[tag]!))(event) as Effect.Effect<object, unknown>),
      (decoded) => ({ _tag: tag, ...decoded }) as Program.Event<P>
    )

  const declared = new Map<string, State<any>>()
  const read = <A>(state: State<A>, values: ReadonlyMap<string, Json | undefined>): Effect.Effect<A> => {
    const first = declared.get(state.key)
    if (first !== undefined && first !== state) {
      return Effect.die(new Error(`two states have the key "${state.key}": declare it once and share it, or rename one`))
    }
    declared.set(state.key, state)
    const at = [state.key, ...state.renamedFrom].find((key) => (values.has(key) ? values.get(key) : saved.get(key)) !== undefined)
    if (at === undefined) return Effect.sync(state.defaultValue)
    return Schema.decodeUnknownEffect(Schema.toCodecJson(state.schema))(values.has(at) ? values.get(at) : saved.get(at)).pipe(
      Effect.mapError((error) => new Error(`the saved value of the state "${state.key}" does not fit its schema: ${error}`)),
      Effect.orDie
    ) as Effect.Effect<A>
  }

  for (const text of yield* journal.read(id)) {
    yield* keep(yield* Effect.orDie(Schema.decodeEffect(Line)(text)))
  }
  const view: Effect.Effect<Saved<P>> = Effect.sync(() => ({
    query: (effect) => Effect.provideService(effect, CurrentProcess, { id, read: (state) => read(state, new Map()) }),
    events: [...events],
    handled: handled.size,
    ended: at.ended
  }))
  return { journal, saved, handled, events, at, keep, declared, read, view }
})

/**
 * Reads what the journal holds of a process, without running it: no handler is built and nothing is written.
 *
 * **When to use**
 *
 * Use for a process that ended, or that runs somewhere else.
 *
 * @stability experimental
 * @category accessors
 * @since 0.1.0
 */
export const saved = <P extends Program.Any>(
  program: P,
  options: { readonly id: string }
): Effect.Effect<Saved<P>, JournalError, Journal> => Effect.flatMap(open(program, options.id), ({ view }) => view)

/**
 * Starts a process, or starts it again from what the journal holds under its id. It runs until the scope closes.
 *
 * **Example** (Starting Notes and saving a note)
 *
 * ```ts
 * const program = Effect.gen(function*() {
 *   const notes = yield* Process.make(Notes, { id: "mine" })
 *   return yield* notes.send("save", { text: "Buy oat milk" })
 * }).pipe(Effect.scoped, Effect.provide([NotesLayer, Journal.layerMemory]))
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <P extends Program.Any>(
  program: P,
  options:
    & { readonly id: string }
    & ({} extends P["argsSchema"]["Type"] ? { readonly args?: P["argsSchema"]["~type.make.in"] }
      : { readonly args: P["argsSchema"]["~type.make.in"] })
): Effect.Effect<Process<P>, JournalError | TakenOver, Journal | Scope.Scope | Program.Implementation<P["name"]>> =>
  Effect.gen(function*() {
    const id = options.id
    const scope = yield* Scope.Scope
    const lock = yield* Semaphore.make(1)
    const args = yield* Effect.orDie(program.argsSchema.makeEffect(options.args ?? {}))

    const { at, declared, events, handled, journal, keep, read, saved, view } = yield* open(program, id)
    const count = yield* SubscriptionRef.make(events.length)

    /** The whole of the kernel: run the body on a draft, append one line, and only then change memory. */
    const step = <A, E, R>(body: Effect.Effect<A, E, R>, messageId?: string) =>
      Effect.gen(function*() {
        const draft = new Map<string, Json | undefined>()
        const emitted: Array<typeof Kept.Type> = []
        let last = false
        const changes = (): ReadonlyArray<Step.AnnotatedChange> =>
          [...draft].flatMap(([state, after]) => {
            const before = saved.get(state)
            if (JSON.stringify(before) === JSON.stringify(after)) return []
            return [{
              state,
              ...(before === undefined ? {} : { before }),
              ...(after === undefined ? {} : { after }),
              annotations: declared.get(state)?.annotations ?? Context.empty()
            }]
          })
        const current = Step.CurrentStep.of({
          messageId: Option.fromUndefinedOr(messageId),
          changes: Effect.sync(changes),
          modify: (state, f) =>
            Effect.flatMap(read(state, draft), (value) => {
              const [result, next] = f(value)
              return Schema.encodeUnknownEffect(Schema.toCodecJson(state.schema))(next).pipe(
                Effect.orDie,
                Effect.map((encoded) => (draft.set(state.key, encoded as Json), result))
              ) as Effect.Effect<any>
            }),
          put: (change) => Effect.sync(() => void draft.set(change.state, change.after)),
          last: Effect.sync(() => void (last = true)),
          emit: (tag, event) => Effect.sync(() => void emitted.push({ tag, event }))
        })
        const result = yield* body.pipe(
          Effect.provideService(Step.CurrentStep, current),
          Effect.provideService(CurrentProcess, { id, read: (state) => read(state, draft) })
        )
        const line = {
          ...(messageId === undefined ? {} : { id: messageId }),
          ...(last ? { last } : {}),
          changes: changes().map(({ annotations: _, ...change }) => change),
          events: emitted
        }
        return [result, yield* append(line)] as const
      })

    const append = Effect.fnUntraced(function*(line: typeof Line.Type) {
      const text = yield* Effect.orDie(Schema.encodeEffect(Line)(line))
      return yield* journal.append(id, at.lines, text).pipe(
        Effect.andThen(keep(line)),
        Effect.tap(() => SubscriptionRef.set(count, events.length)),
        Effect.uninterruptible
      )
    })
    // The newest open owns the process: this line takes the place where an older copy would write next.
    if (!at.ended) yield* append({ changes: [], events: [] })

    // Every program in this process gets its own handlers, built once, in the process's scope.
    type Handler = (payload: any) => Effect.Effect<void, any>
    const handlers = new Map<string, Handler>()
    const root = yield* Program.implementationKey(program.name)
    const self = Step.Self.of({
      run: (effect) =>
        // Work beside an ended process stops here, and ends with the scope. An interrupt could be caught.
        Effect.flatten(lock.withPermit(Effect.suspend(() =>
          at.ended ? Effect.succeed(Effect.never) : Effect.map(step(effect), ([result]) => Effect.succeed(result))
        ))) as never
    })
    for (const part of (at.ended ? [] : [program, ...program.programs]) as ReadonlyArray<Program.Any>) {
      const built = part === program ? root : Context.getUnsafe(root.context, Program.implementationKey(part.name))
      const context = Context.merge(root.context, built.context).pipe(Context.add(Program.runningKey(part.name), { args }))
      const own = yield* built.build.pipe(
        Effect.provideService(Step.Self, self),
        Effect.provideService(CurrentProcess, { id, read: (state) => read(state, new Map()) }),
        // The layer's context holds the layer's own scope. What a program forks must end with the process instead.
        Effect.provideService(Scope.Scope, scope),
        Effect.provideContext(context)
      ) as Effect.Effect<Record<string, Handler>, never, Scope.Scope>
      for (const [tag, handler] of Object.entries(own)) {
        const wrapped = (payload: unknown) =>
          (program.middlewares.get(tag) ?? []).reduce(
            (step, key) => (Context.getUnsafe(root.context, key) as Middleware.Middleware<any>)(step, { input: tag }),
            handler(payload) as Effect.Effect<void, any, any>
          )
        handlers.set(tag, (payload) => Effect.provideContext(wrapped(payload), context) as Effect.Effect<void, any>)
      }
    }

    const inputs: Program.Any["inputs"] = { ...program.inputs, ...program.merged }
    const process: Process<P> = {
      id,
      program,
      send: (input, payload, sendOptions) =>
        Effect.gen(function*() {
          const before = sendOptions?.id === undefined ? undefined : handled.get(sendOptions.id)
          if (before !== undefined) return before
          if (at.ended) return yield* new Ended({ process: id })
          const decoded = yield* Effect.orDie(inputs[input]!.makeEffect(payload as never))
          return (yield* step(handlers.get(input)!(decoded), sendOptions?.id))[1]
        }).pipe(lock.withPermit, Effect.withSpan(`${program.name}.${input}`)),
      saved: view,
      query: (effect) => Effect.provideService(effect, CurrentProcess, { id, read: (state) => read(state, new Map()) }),
      events: Stream.suspend(() => {
        let from = 0
        return Stream.flatMap(SubscriptionRef.changes(count), (to) => {
          const next = events.slice(from, to)
          from = Math.max(from, to)
          return Stream.fromIterable(next)
        })
      })
    }
    return process
  }) as never
