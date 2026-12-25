/**
 * A process is one running copy of a program, with its own states. It takes one message at a time.
 *
 * A message is first kept in the process's inbox, so its sender may go. Then its step runs, and all of it is kept as
 * one entry of the Ledger, or none of it.
 *
 * It differs from the ledger candidate in one thing: a life constructs its program first, holds the names that came out
 * of that against what is saved, and only then takes the process over.
 *
 * @stability experimental
 * @since 0.1.0
 */
import type { RemoteLedger } from "@kalfa/ledger"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Option, Schedule, Schema, Scope, Semaphore, Stream } from "effect"
import { CurrentWork, refuse, StepRefused, type Work } from "../../../candidates/ledger/kalfa/Host.ts"
import type * as Middleware from "../../../candidates/ledger/kalfa/Middleware.ts"
import * as Patch from "../../../candidates/ledger/kalfa/Patch.ts"
import * as Program from "../../../candidates/ledger/kalfa/Program.ts"
import { CurrentProcess, type State } from "../../../candidates/ledger/kalfa/State.ts"
import * as Step from "../../../candidates/ledger/kalfa/Step.ts"
import { Current, Names, Reply, strict } from "./Names.ts"
import * as Store from "./Store.ts"
import { Uses } from "../../../candidates/ledger/kalfa/Tool.ts"

export { StepRefused } from "../../../candidates/ledger/kalfa/Host.ts"
export { TakenOver, Unavailable } from "./Store.ts"

type Json = Schema.Json
type Codec = Schema.Codec<any, any>

/**
 * The process has stopped: a defect ended it and its restarts are used up. The message is kept, and is handled when the
 * process is opened again, by this code or by an older one.
 */
export class Stopped extends Schema.TaggedError<Stopped>("@kalfa/program/Process/Stopped")("Stopped", {
  process: Schema.String,
  cause: Schema.Defect()
}) {}

/**
 * What is saved and what this code makes do not fit, so the process was not opened. Nothing was written: an older copy
 * that runs goes on, and older code opens the process as before.
 */
export class NotOpened extends Schema.TaggedError<NotOpened>("@kalfa/lab/construction/NotOpened")("NotOpened", {
  process: Schema.String,
  problems: Schema.Array(Schema.String)
}) {
  override get message() {
    return `${this.process} was not opened: ${this.problems.join("; ")}`
  }
}

/** What may go wrong beside the program's own errors. */
export type Trouble = StepRefused | Stopped | Store.Unavailable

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
   * `id` names the message, with letters, digits, `-`, `_`, `.` and `:`. A second message with the same id is not
   * handled again: it gets the first one's answer, a typed error too, also after a restart. The same id with another
   * content is a defect.
   */
  readonly send: <const Tag extends keyof Program.Payloads<P> & string>(
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string | undefined }
  ) => Effect.Effect<ReadonlyArray<Program.Event<P>>, P["error"]["Type"] | Trouble>
  /** Sends one message and waits only until it is kept. */
  readonly post: <const Tag extends keyof Program.Payloads<P> & string>(
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string | undefined }
  ) => Effect.Effect<void, Store.Unavailable>
  /** Runs read-only code on the states as the last step left them. Code that writes does not compile here. */
  readonly query: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentProcess>>
  /** Every event this process has emitted, from the first, and then each new one. */
  readonly events: Stream.Stream<Program.Event<P>>
  /** Waits until this copy works no more: another copy opened the process, or its restarts are used up. */
  readonly ended: Effect.Effect<Store.TakenOver | Stopped>
  /** @internal Reads one output, by its name, from the states as the last step left them. */
  readonly output: (name: string) => Effect.Effect<Json>
  /** @internal */
  readonly store: Effect.Success<ReturnType<typeof Store.make>>
}

/** Three restarts, soon after each other. The count begins again after each step that is kept. */
const restarts = Schedule.max([Schedule.spaced("5 millis"), Schedule.recurs(3)])

/** What was read is shared by all who read it, so nobody may change it in place. */
const frozen = <A>(value: A): A => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value) || ArrayBuffer.isView(value)) return value
  for (const item of Object.values(value)) frozen(item)
  return Object.freeze(value)
}

/**
 * Starts a process, or starts it again from what the Ledger holds under its id. It runs until the scope closes. The
 * newest start owns the process: an older copy can write nothing more.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <P extends Program.Any>(
  program: P,
  options:
    & {
      readonly id: string
      readonly restart?: Schedule.Schedule<unknown, Cause.Cause<unknown>> | undefined
      readonly settings?: Partial<Store.Settings> | undefined
    }
    & ({} extends P["argsSchema"]["Type"] ? { readonly args?: P["argsSchema"]["~type.make.in"] }
      : { readonly args: P["argsSchema"]["~type.make.in"] })
): Effect.Effect<Process<P>, NotOpened | Store.Unavailable, RemoteLedger | Scope.Scope | Program.Implementation<P["name"]>> =>
  Effect.gen(function*() {
    const id = options.id
    const store = yield* Store.make(id, { ...Store.defaults, ...options.settings })
    const args = yield* Effect.orDie(program.argsSchema.makeEffect(options.args ?? {}))
    const savedArgs = yield* encodeWith(program.argsSchema, args)
    const inputs: Program.Any["inputs"] = { ...program.inputs, ...program.merged }

    type Outcome = Exit.Exit<ReadonlyArray<Program.Event<P>>, P["error"]["Type"] | StepRefused>
    const waiting = new Map<number, Deferred.Deferred<Outcome>>()
    const ended = yield* Deferred.make<Store.TakenOver | Stopped>()
    /** The states of the life that runs now. */
    let current: { readonly states: ReadonlyMap<string, Json>; cursor: number } = { states: new Map(), cursor: 0 }

    const decodeEvent = ({ event, tag }: { readonly tag: string; readonly event: Json }) =>
      Effect.map(
        decodeWith(program.events[tag]!, event),
        (decoded) => ({ _tag: tag, ...(decoded as object) }) as Program.Event<P>
      )
    const outcomeOf = (record: Store.NewRecord): Effect.Effect<Outcome> => {
      switch (record._tag) {
        case "step":
          return Effect.exit(Effect.forEach(record.events, decodeEvent))
        case "failed":
          return Effect.map(decodeWith(program.error, record.error), (error) => Exit.fail(error as P["error"]["Type"]))
        case "refused":
          return Effect.succeed(Exit.fail(new StepRefused({ reason: record.reason })))
        default:
          return Effect.die(new Error(`${id}: no outcome in ${record._tag}`))
      }
    }

    let names = new Names()
    const decoded = new Map<string, { readonly from: Json; readonly value: unknown }>()
    type Draft = Map<string, Json | undefined>
    const valueOf = (draft: Draft | undefined, key: string) =>
      draft?.has(key) === true ? draft.get(key) : current.states.get(key)
    const read = <A>(state: State<A>, draft?: Draft): Effect.Effect<A> => {
      if (!names.owns(state)) return Effect.die(new Error(`the state "${state.key}" was not made while this process was constructed`))
      const from = valueOf(draft, state.key)
      if (from === undefined) return Effect.sync(state.defaultValue)
      const known = decoded.get(state.key)
      if (known !== undefined && known.from === from) return Effect.succeed(known.value as A)
      return Schema.decodeUnknownEffect(codec(state.schema))(from, strict).pipe(
        Effect.mapError((error) => new Error(`the saved value of the state "${state.key}" does not fit its schema: ${error}`)),
        Effect.orDie,
        Effect.tap((value) => Effect.sync(() => decoded.set(state.key, { from, value: frozen(value) })))
      ) as Effect.Effect<A>
    }
    const reader = (draft?: Draft) => CurrentProcess.of({ id, read: (state) => read(state, draft) })

    /** One life: it owns the process until another copy opens it, a defect ends it, or the scope closes. */
    const live = (kept: () => void, ready: Effect.Effect<unknown>) =>
      Effect.gen(function*() {
        const scope = yield* Scope.Scope
        const log = yield* store.look(program.name, savedArgs)
        current = { states: log.states, cursor: log.cursor }
        // The program is constructed again for each life, and its states are made while it is.
        names = new Names()
        decoded.clear()
        const lock = yield* Semaphore.make(1)
        /** What ended this life from background work. */
        const broken = yield* Deferred.make<never>()

        /** Runs a body on a draft. The body has a fiber of its own, so that a host can end it from outside. */
        const run = <A, E, R>(body: Effect.Effect<A, E, R>, message?: { readonly id: string; readonly at: number }) =>
          Effect.gen(function*() {
            const draft: Draft = new Map()
            const events: Array<{ tag: string; event: Json }> = []
            const uses = new Map<string, number>()
            let open = true
            let reply: Json | undefined
            const writing = <B>(write: () => B) =>
              Effect.suspend(() =>
                open ? Effect.succeed(write()) : Effect.die(new Error(`${id}: a write after its step was over`))
              )
            const changes = Effect.sync(() =>
              [...draft].flatMap(([state, after]): ReadonlyArray<Step.AnnotatedChange> => {
                const before = current.states.get(state)
                const [redo, undo] = [Patch.between(before, after), Patch.between(after, before)]
                if (redo === undefined || undo === undefined) return []
                const annotations = names.annotationsOf(state)
                return [{ state, redo, undo, from: Patch.print(before), to: Patch.print(after), annotations }]
              })
            )
            const step = Step.CurrentStep.of({
              messageId: Option.fromUndefinedOr(message?.id),
              changes,
              modify: (state, f) =>
                Effect.flatMap(read(state, draft), (value) => {
                  const [result, next] = f(value)
                  return Effect.flatMap(encodeWith(state.schema, next), (encoded) =>
                    writing(() => (draft.set(state.key, encoded), result)))
                }),
              put: (change) => {
                // A library's own record may hold a name from before a rename.
                const name = Object.hasOwn(renamed, change.state) ? renamed[change.state]! : change.state
                if (!names.knows(name)) return refuse(`unknown:${name}`)
                const now = valueOf(draft, name)
                if ("ops" in change.redo && Patch.print(now) !== change.from) return refuse(`moved:${name}`)
                return Effect.asVoid(writing(() => draft.set(name, Patch.apply(change.redo, now))))
              },
              emit: (tag, event) => Effect.asVoid(writing(() => events.push({ tag, event })))
            })
            const work: Work = { refused: undefined, stop: () => undefined }
            const once: Effect.Success<typeof Uses> = (tool, params, execute) =>
              Effect.gen(function*() {
                const what = `${tool} ${JSON.stringify(params)}`
                const nth = (uses.get(what) ?? 0) + 1
                uses.set(what, nth)
                const known = log.answers.get(`${what} ${nth}`)
                if (known !== undefined && message !== undefined) return known
                const print = (Patch.print(params) >>> 0).toString(36)
                const place = message === undefined ? crypto.randomUUID() : String(message.at)
                const answer = yield* execute(`${id}.${place}.${tool}.${print}.${nth}`)
                if (message !== undefined) {
                  const name = `answer:${message.at}.${tool}.${print}.${nth}`
                  yield* Effect.orDie(
                    log.append(name, { _tag: "answer", cursor: current.cursor, use: `${what} ${nth}`, answer })
                  )
                }
                return answer
              })
            const fiber = yield* Effect.withFiber<A, E, R>((self) => {
              work.stop = () => self.interruptUnsafe()
              return body
            }).pipe(
              Effect.provideService(Step.CurrentStep, step),
              Effect.provideService(CurrentProcess, reader(draft)),
              Effect.provideService(Uses, once),
              Effect.provideService(CurrentWork, work),
              Effect.provideService(Reply, (json) => writing(() => void (reply = json))),
              Effect.forkChild({ startImmediately: true })
            )
            const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)))
            open = false
            const written = [...draft].flatMap(([state, after]) => {
              const patch = Patch.between(current.states.get(state), after)
              return patch === undefined ? [] : [{ state, patch }]
            })
            return { exit, refused: work.refused, wrote: { changes: written, events, ...(reply === undefined ? {} : { reply }) } }
          })

        /** A step of the process's own background work. */
        const own = <A, E, R>(body: Effect.Effect<A, E, R>) =>
          Effect.gen(function*() {
            const { exit, refused, wrote } = yield* run(body)
            if (refused !== undefined) return yield* Effect.die(new StepRefused({ reason: refused }))
            const answer = yield* exit
            if (wrote.changes.length + wrote.events.length > 0) {
              yield* log.append(`own:${crypto.randomUUID()}`, { _tag: "own", cursor: current.cursor, ...wrote }).pipe(
                Effect.tapError((error) => error._tag === "TooBig" ? Effect.void : Deferred.die(broken, error)),
                Effect.orDie
              )
              yield* log.snapshot
            }
            return answer
          }).pipe(lock.withPermit)

        // Background work that construction starts can read, and its steps wait until the process is ours.
        yield* lock.take(1)
        const handlers = yield* build(own, scope, names)
        const checked = names.check(log.states, log.renamed)
        if (checked.problems !== undefined) return yield* Effect.fail(new NotOpened({ process: id, problems: checked.problems }))
        const renamed = checked.renamed
        const claimed = yield* log.claim(checked.born, renamed).pipe(
          Effect.as(true),
          Effect.catchTag("TakenOver", () => Effect.succeed(false))
        )
        // Another copy wrote between the look and the claim: look again.
        if (!claimed) return "again" as const
        yield* lock.release(1)

        /** One message is one entry, whatever its step ends with, save a defect: that keeps nothing. */
        const handle = (at: number, messageId: string, input: string, payload: Json) =>
          Effect.gen(function*() {
            const cursor = at
            const schema = inputs[input]
            const message = yield* Effect.exit(
              schema === undefined
                ? Effect.fail("no such input")
                : Schema.decodeUnknownEffect(codec(schema))(payload) as Effect.Effect<unknown, unknown>
            )
            const record: Store.NewRecord = yield* Exit.isFailure(message)
              ? Effect.succeed({ _tag: "refused" as const, cursor, reason: "misfit" })
              : Effect.gen(function*() {
                const { exit, refused, wrote } = yield* run(handlers.get(input)!(message.value), { id: messageId, at })
                if (refused !== undefined) return { _tag: "refused" as const, cursor, reason: refused }
                if (Exit.isSuccess(exit)) return { _tag: "step" as const, cursor, ...wrote }
                const error = Cause.findErrorOption(exit.cause)
                if (Cause.hasDies(exit.cause) || Option.isNone(error)) {
                  return yield* Effect.die(
                    Cause.hasInterruptsOnly(exit.cause) ? new Error(`${id}: a step interrupted itself`) : Cause.squash(exit.cause)
                  )
                }
                return { _tag: "failed" as const, cursor, error: yield* encodeWith(program.error, error.value) }
              })
            const keep = (record: Store.NewRecord) =>
              Effect.andThen(
                log.append(`step:${at}`, record),
                Effect.gen(function*() {
                  current.cursor = at
                  kept()
                  const waiter = waiting.get(at)
                  if (waiter === undefined) return
                  waiting.delete(at)
                  yield* Deferred.succeed(waiter, yield* outcomeOf(record))
                })
              ).pipe(Effect.uninterruptible)
            yield* keep(record).pipe(
              Effect.catchTag("TooBig", () => keep({ _tag: "refused", cursor, reason: "too big" }))
            )
            yield* log.snapshot
          }).pipe(lock.withPermit, Effect.withSpan(`${program.name}.${input}`))

        yield* ready
        // A stop between the append and the answer leaves a sender waiting: the entry has the answer.
        for (const [at, waiter] of waiting) {
          if (at > current.cursor) continue
          const found = yield* store.outcomeOf(at)
          if (found === undefined) continue
          waiting.delete(at)
          yield* Deferred.succeed(waiter, yield* outcomeOf(found.record))
        }
        yield* store.messages(current.cursor).pipe(
          Stream.runForEach((entry) => handle(entry.revision, entry.id, entry.type, entry.body)),
          Effect.raceFirst(Deferred.await(broken))
        )
        return "over" as const
      }).pipe(Effect.scoped)

    /** Every program in this process gets its own handlers, built once for each life, in the life's scope. */
    type Handler = (payload: any) => Effect.Effect<void, any>
    const root = yield* Program.implementationKey(program.name)
    const build = (own: Step.Self["Service"]["run"], scope: Scope.Scope, names: Names) =>
      Effect.gen(function*() {
        const handlers = new Map<string, Handler>()
        for (const part of [program, ...program.programs] as ReadonlyArray<Program.Any>) {
          const built = part === program ? root : Context.getUnsafe(root.context, Program.implementationKey(part.name))
          const context = Context.merge(root.context, built.context).pipe(Context.add(Program.runningKey(part.name), { args }))
          const made = yield* built.build.pipe(
            Effect.provideService(Step.Self, { run: own }),
            Effect.provideService(Current, names),
            Effect.provideService(CurrentProcess, reader()),
            // The layer's context holds the layer's own scope. What a program forks must end with the life instead.
            Effect.provideService(Scope.Scope, scope),
            Effect.provideContext(context)
          ) as Effect.Effect<Record<string, Handler>, never, Scope.Scope>
          for (const [tag, handler] of Object.entries(made)) {
            const wrapped = (payload: unknown) =>
              (program.middlewares.get(tag) ?? []).reduce(
                (step, key) => (Context.getUnsafe(root.context, key) as Middleware.Middleware<any>)(step, { input: tag }),
                handler(payload) as Effect.Effect<void, any, any>
              )
            handlers.set(tag, (payload) => Effect.provideContext(wrapped(payload), context) as Effect.Effect<void, any>)
          }
        }
        return handlers
      })

    /** Lives one life after another, until another copy takes over or the restarts are used up. */
    const opened = yield* Deferred.make<void, NotOpened | Store.Unavailable>()
    const lives = Effect.gen(function*() {
      const policy = options.restart ?? restarts
      let again = yield* Schedule.toStepWithSleep(policy)
      while (true) {
        let progress = false
        const exit = yield* Effect.exit(live(() => (progress = true), Deferred.succeed(opened, undefined)))
        if (Exit.isSuccess(exit)) {
          if (exit.value === "again") continue
          return
        }
        const reason = Cause.squash(exit.cause)
        // The same code on the same data is refused again, so there is no restart.
        if (reason instanceof NotOpened) {
          yield* Deferred.fail(opened, reason)
          return yield* Deferred.succeed(ended, new Stopped({ process: id, cause: reason }))
        }
        if (reason instanceof Store.TakenOver) return yield* Deferred.succeed(ended, reason)
        if (Cause.hasInterruptsOnly(exit.cause)) return
        yield* Effect.logDebug(`${id}: a life ended`, exit.cause)
        if (progress) again = yield* Schedule.toStepWithSleep(policy)
        if (Exit.isFailure(yield* Effect.exit(again(exit.cause)))) {
          yield* Deferred.failCause(opened, exit.cause as Cause.Cause<NotOpened | Store.Unavailable>)
          return yield* Deferred.succeed(ended, new Stopped({ process: id, cause: reason }))
        }
      }
    })
    yield* Effect.forkScoped(lives)
    yield* Deferred.await(opened)

    const accept = (input: string, payload: unknown, messageId: string = crypto.randomUUID()) =>
      Effect.gen(function*() {
        const schema = inputs[input]!
        const made = yield* Effect.orDie(schema.makeEffect(payload as never))
        return yield* store.accept(messageId, input, yield* encodeWith(schema, made))
      })
    const process: Process<P> = {
      id,
      program,
      store,
      ended: Deferred.await(ended),
      post: (input, payload, options) => Effect.asVoid(accept(input, payload, options?.id)),
      send: (input, payload, options) =>
        Effect.gen(function*() {
          const at = yield* accept(input, payload, options?.id)
          const waiter = waiting.get(at) ?? Deferred.makeUnsafe<Outcome>()
          if (at > current.cursor) waiting.set(at, waiter)
          // Taken over, this copy still tells its senders the truth: the newer copy's entries say how the step ended.
          const elsewhere = Effect.flatMap(Deferred.await(ended), (why): Effect.Effect<Outcome, Stopped | Store.Unavailable> =>
            why._tag === "TakenOver" ? Effect.flatMap(store.waitFor(at), ({ record }) => outcomeOf(record)) : Effect.fail(why))
          const earlier = at <= current.cursor ? yield* store.outcomeOf(at) : undefined
          const outcome = earlier !== undefined
            ? yield* outcomeOf(earlier.record)
            : yield* Effect.raceFirst(Deferred.await(waiter), elsewhere)
          return yield* outcome
        }).pipe(Effect.withSpan(`${program.name}.send`)),
      query: (effect) => Effect.provideService(effect, CurrentProcess, reader()),
      output: (name) =>
        Effect.suspend(() => names.outputs.get(name) ?? Effect.die(new Error(`${id} has no output named "${name}"`))).pipe(
          Effect.provideService(CurrentProcess, reader())
        ),
      events: store.said(0).pipe(Stream.mapEffect(decodeEvent), Stream.orDie)
    }
    return process
  }) as never

const codec = (schema: Schema.Top) => Schema.toCodecJson(schema) as unknown as Codec
const encodeWith = (schema: Schema.Top, value: unknown): Effect.Effect<Json> =>
  Effect.orDie(Schema.encodeUnknownEffect(codec(schema))(value)) as Effect.Effect<Json>
const decodeWith = (schema: Schema.Top, value: Json): Effect.Effect<unknown> =>
  Effect.orDie(Schema.decodeUnknownEffect(codec(schema))(value)) as Effect.Effect<unknown>
