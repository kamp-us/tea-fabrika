/**
 * A process is one running copy of a program, with its own saved states. It takes one message at a time.
 *
 * Every message goes the same way, whoever brings it: a person, another process, the outside world with an answer. It is
 * first kept in the inbox, so whoever brought it may go. Then its step runs, at once and without the world, and the whole of
 * it is kept as one record, or none of it.
 */
import type { Entry, RemoteLedger } from "@kalfa/ledger"
import { Cause, Clock, Context, Deferred, Duration, Effect, Exit, Fiber, Schedule, Schema, Scope, Semaphore, Stream, Supervisor } from "effect"
import * as Construction from "./Construction.ts"
import { type Answer, type Asked, codec, isAnswer, requests, strict, toSaved } from "./Construction.ts"
import * as Patch from "./Patch.ts"
import * as Program from "./Program.ts"
import { CurrentProcess, memberOf, type State } from "./State.ts"
import * as Step from "./Step.ts"
import * as Store from "./Store.ts"

export { StepRefused } from "./Step.ts"
export { TakenOver, Unavailable } from "./Store.ts"

type Json = Schema.Json

/** The process has stopped: a step died, or the store stayed away. Its message is kept, and is handled when code that can opens the process. */
export class Stopped extends Schema.TaggedError<Stopped>("@kalfa/lab/joined/Stopped")("Stopped", {
  process: Schema.String,
  cause: Schema.Defect()
}) {
  override get message() {
    // A test runner may read this from a copy whose cause has lost its prototype, and `String` throws on that.
    const cause = this.cause as { readonly message?: unknown } | undefined
    return `${this.process} stopped: ${typeof cause === "object" && cause !== null && typeof cause.message === "string" ? cause.message : JSON.stringify(cause)}`
  }
}

/** What is saved and what this code makes do not fit. Nothing was written: a copy that runs goes on, and older code opens the process as before. */
export class NotOpened extends Schema.TaggedError<NotOpened>("@kalfa/lab/joined/NotOpened")("NotOpened", {
  process: Schema.String,
  problems: Schema.Array(Schema.String)
}) {
  override get message() {
    return `${this.process} was not opened: ${this.problems.join("; ")}`
  }
}

/** An event that was said by older code, in a form that today's program cannot read. */
export class Unreadable extends Schema.TaggedClass<Unreadable>("@kalfa/lab/joined/UnreadableEvent")("Unreadable", { tag: Schema.String, event: Schema.Json }) {}

/** What may go wrong beside the program's own errors. */
export type Trouble = Step.StepRefused | Stopped | Store.TakenOver | Store.Unavailable

/** Outside work that was asked for and is not answered. */
export interface Request {
  readonly id: string
  readonly command: string
  readonly payload: Json
  /** Why it waits for a person: its work died each time, or the step for its answer was refused. */
  readonly stuck: string | undefined
}

/** One running copy of a program. */
export interface Process<P extends Program.Any> {
  readonly id: string
  readonly program: P
  /**
   * Sends one input, waits for its step and gives its reply.
   *
   * `id` names the message, with letters, digits, `-`, `_`, `.` and `:`. The same id again, at once, later or after a restart, runs
   * nothing and gives the first reply, a typed failure too. The same id with another content is a defect.
   */
  readonly send: <const Tag extends keyof Program.Payloads<P> & string>(
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string | undefined }
  ) => Effect.Effect<Program.Reply<P, Tag>, P["error"]["Type"] | Trouble>
  /** Sends one input and waits only until it is kept. */
  readonly post: <const Tag extends keyof Program.Payloads<P> & string>(
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string | undefined }
  ) => Effect.Effect<void, Step.StepRefused | Store.Unavailable>
  /** Reads a view, as the last step left it. It is no message, and leaves nothing on record. */
  readonly view: <const Tag extends keyof P["views"] & string>(view: Tag, argument?: unknown) => Effect.Effect<P["views"][Tag]["Type"], Stopped | Store.TakenOver | Store.Unavailable>
  /**
   * Reads any state by its name, in saved form, for a test or a tool. A page reads a view. A member of a family has its key after the name:
   * `saved("told", "src/a.ts")`. A state that nobody wrote gives its first value.
   */
  readonly saved: (name: string, ...key: ReadonlyArray<string>) => Effect.Effect<Json, Stopped | Store.TakenOver | Store.Unavailable>
  /** Every event this process has said, from the first, and then each new one. */
  readonly events: Stream.Stream<Program.Event<P> | Unreadable, Store.Unavailable>
  /** The outside work that waits for an answer. */
  readonly requests: Effect.Effect<ReadonlyArray<Request>>
  /** Tries a stuck request again. An answer that was refused is taken again, and the work is not done again. */
  readonly retry: (request: string) => Effect.Effect<void, Store.Unavailable>
  /** Gives up on a request: its answer is not taken any more. The outside may have acted already. */
  readonly abandon: (request: string) => Effect.Effect<void, Store.Unavailable>
  /**
   * Runs again a message whose step died, by its place, at a new place. Asked for by a person, after the code is mended. The old
   * message id keeps its answer. One place is replayed once: asked again, it gives the first replay's record. A replay that
   * died too is replayed by its own place.
   */
  readonly replay: (of: number) => Effect.Effect<Store.Record, Stopped | Store.Unavailable>
  /** Waits until this copy works no more. */
  readonly ended: Effect.Effect<Store.TakenOver | Stopped>
  /** @internal */
  readonly store: Store.Store
}

export interface Settings extends Store.Settings {
  /** How long a copy goes on trying when the store does not answer. */
  readonly patience: Duration.Input
}

/** What was read is shared by all who read it, so nobody may change it in place. */
const frozen = <A>(value: A): A => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value) || ArrayBuffer.isView(value)) return value
  for (const item of Object.values(value)) frozen(item)
  return Object.freeze(value)
}

/**
 * Runs an effect to its end at once. What waits is a defect, and so is what leaves a fiber behind, a detached one too: each is
 * interrupted. Upstream's synchronous runner does the first half, and its `Supervisor` shows every fiber for the second.
 */
const atOnce = <A, E>(what: string, context: Context.Context<any>, effect: Effect.Effect<A, E, any>): Exit.Exit<A, E> => {
  const alive = new Set<Fiber.Fiber<unknown, unknown>>()
  const watch: Supervisor.Supervisor = { onStart: (fiber) => void alive.add(fiber), onEnd: (fiber) => void alive.delete(fiber), onBlock: () => {}, onUnblock: () => {} }
  const exit = Effect.runSyncExitWith(Context.add(context, Supervisor.Supervisor, watch))(effect)
  if (alive.size === 0) return exit
  for (const fiber of alive) fiber.interruptUnsafe()
  return Exit.die(new Error(`${what} waits, or leaves work running. Work that takes time is a Command`))
}

/** The time of the message that a step handles, as the only clock the step can read. */
const fixed = (time: number): Clock.Clock => {
  const nanos = BigInt(time) * 1000000n
  return {
    currentTimeMillisUnsafe: () => time, currentTimeMillis: Effect.succeed(time),
    currentTimeNanosUnsafe: () => nanos, currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos, monotonicTimeNanos: Effect.succeed(nanos),
    sleep: () => Effect.never
  }
}
const spread = <A extends object>(when: boolean, value: A) => (when ? value : {})
const short = (cause: Cause.Cause<unknown>) => String(Cause.squash(cause)).slice(0, 1000)
/** Work that dies is tried again after 1, 2, 4, 8 and 16 seconds. */
const tries = Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 5 }))

interface Options<P extends Program.Any, R> {
  readonly id: string
  /** The host's own part. */
  readonly with?: Effect.Effect<unknown, never, R> | undefined
  readonly settings?: Partial<Settings> | undefined
}
type Arguments<P extends Program.Any> = {} extends P["argsSchema"]["Type"] ? { readonly args?: P["argsSchema"]["~type.make.in"] }
  : { readonly args: P["argsSchema"]["~type.make.in"] }
type Making = Construction.Construction | Construction.Outside<any>
type Needs<P extends Program.Any, R> = RemoteLedger | Program.Implementation<P["name"]> | (R extends Construction.Outside<infer Needs> ? Needs : never)

/** What opening a process with this code would do. */
export interface Look {
  /** Why it would not open. None: it would. */
  readonly problems: ReadonlyArray<string>
  /** The saved values that would change, once: renames and migrations. */
  readonly changes: Store.Changes
  /** The states this code makes that this process has no value for. */
  readonly unsaved: ReadonlyArray<string>
}

/**
 * Says what {@link make} would do with this code, and does none of it. It writes nothing, a copy that runs goes on, and nothing
 * outside is asked, since construction cannot. So a new version can be looked at, and declined.
 */
export const look = <P extends Program.Any, R extends Making = never>(
  program: P,
  options: Options<P, R> & Arguments<P>
): Effect.Effect<Look, Store.Unavailable, Needs<P, R>> =>
  (open(program, options, "look") as Effect.Effect<Look, NotOpened | Store.Unavailable, any>).pipe(
    Effect.catchTag("NotOpened", ({ problems }) => Effect.succeed({ problems, changes: [], unsaved: [] })),
    Effect.scoped
  ) as never

/**
 * Starts a process, or starts it again from what the Ledger holds under its id. It runs until the scope closes. The newest
 * start owns the process: an older copy ends, and can write nothing more.
 *
 * `with` is the host's own part: what it makes is made as if the program had made it, such as a budget or a permission that
 * looks at every step with `Step.after`.
 */
export const make = <P extends Program.Any, R extends Making = never>(
  program: P,
  options: Options<P, R> & Arguments<P>
): Effect.Effect<Process<P>, NotOpened | Store.Unavailable, Scope.Scope | Needs<P, R>> => open(program, options, "make") as never

const open = <P extends Program.Any>(program: P, options: Options<P, any> & { readonly args?: unknown }, act: "look" | "make"): Effect.Effect<Process<P> | Look, NotOpened | Store.Unavailable, any> =>
  Effect.gen(function*() {
    const id = options.id
    const settings: Settings = { ...Store.defaults, patience: "30 seconds", ...options.settings }
    const around = yield* Effect.context<never>()
    const built = yield* Program.implementationKey(program.name)
    const store = yield* Store.make(id, settings)
    const args = yield* Effect.orDie(program.argsSchema.makeEffect((options.args ?? {}) as never))
    const savedArgs = yield* encode(program.argsSchema, args)
    const refuse = (...problems: ReadonlyArray<string>) => new NotOpened({ process: id, problems })

    // Construction: it makes the names, and nothing else can happen in it.
    const names = new Construction.Names()
    const inside = Context.add(around, Program.runningKey(program.name), { args })
    const constructed = atOnce(
      `the construction of ${program.name}`,
      Context.add(inside, Construction.Construction, { names, prefix: "" }),
      Effect.tap(built.build, () => options.with ?? Effect.void)
    )
    if (Exit.isFailure(constructed)) return yield* refuse(short(constructed.cause))
    names.closed = true
    const handlers = constructed.value
    for (const view of Object.keys(program.views)) if (!names.views.has(view)) return yield* refuse(`the view "${view}" is declared, and construction does not say how it is read`)

    /** The message waits for its step: whoever sent it, if they are still here. */
    const waiting = new Map<number, Deferred.Deferred<Store.Record>>()
    const log = yield* store.open([program.name, ...program.renamedFrom], savedArgs, (record) => {
      const waiter = record._tag === "opened" ? undefined : waiting.get(record.cursor)
      if (waiter === undefined) return
      waiting.delete(record.cursor)
      Deferred.doneUnsafe(waiter, Effect.succeed(record))
    }).pipe(Effect.catchTags({ Unreadable: ({ reason }) => refuse(reason), TakenOver: Effect.die }))
    const nameOf = (tag: string) => program.renamed[tag] ?? tag
    const requested = (request: string) => log.states.get(`${requests}${request}`) as Asked | undefined

    /** The message that this process handles now. Of the process, since one host may run many. */
    let message: { readonly id: string; readonly at: number; readonly time: number | undefined } | undefined

    // ---- reading ----
    const decoded = new Map<string, { readonly from: Json; readonly value: unknown }>()
    const valueOf = <A>(state: State<A>, from: Json): A => {
      const before = decoded.get(state.name)
      if (before !== undefined && before.from === from) return before.value as A
      const value = frozen(Schema.decodeUnknownSync(codec(state.definition.schema))(from, strict))
      decoded.set(state.name, { from, value })
      return value as A
    }
    const owned = <B>(state: State<any>, f: () => B): Effect.Effect<B> =>
      Effect.sync(() => {
        if (!names.owns(state)) throw new Error(`the state "${state.name}" was not made while this process was constructed`)
        return f()
      })
    /** Reads what the last step left. */
    const outside = CurrentProcess.of({
      read: (state) => owned(state, () => {
        const saved = log.states.get(state.name)
        return saved === undefined ? frozen(state.definition.defaultValue() as never) : valueOf(state, saved)
      })
    })

    // ---- one step ----
    interface About extends Pick<Step.Whole, "kind" | "name" | "payload" | "at" | "root"> {
      /** The request that this step answers, and its answer. The request is over with the step. */
      readonly answers?: { readonly request: string; readonly answer: Json } | undefined
    }
    /** Runs a handler on a draft, and lets every watcher look at the whole of it. It keeps nothing: it says what to keep. */
    const runStep = (about: About, handler: Effect.Effect<unknown, unknown, any>, replies: Schema.Top | undefined): Effect.Effect<Store.NewRecord> => {
      const cursor = about.at
      const draft = new Map<string, Json | undefined>()
      /** First values that this step was the first to read. They are saved with it, so that they stand from then on. */
      const fresh = new Map<string, Json>()
      const events: Array<{ readonly tag: string; readonly event: Json }> = []
      const asked: Array<{ readonly command: string; readonly payload: Json }> = []
      let phase: "handler" | "watchers" | "over" = "handler"
      if (about.answers !== undefined) draft.set(`${requests}${about.answers.request}`, undefined)

      const before = (name: string) => fresh.get(name) ?? log.states.get(name)
      const now = (name: string) => (draft.has(name) ? draft.get(name) : before(name))
      const current = (name: string, definition: State<any>["definition"]): Json | undefined => {
        const held = now(name)
        if (held !== undefined || definition.name !== name) return held
        const first = toSaved(definition.schema, definition.defaultValue())
        if (!draft.has(name)) fresh.set(name, first)
        return first
      }
      const reader = CurrentProcess.of({
        read: (state) => owned(state, () => {
          const held = current(state.name, state.definition)
          return held === undefined ? frozen(state.definition.defaultValue() as never) : valueOf(state, held)
        })
      })
      const writing = <B>(definition: State<any>["definition"] | undefined, write: () => B): Effect.Effect<B> =>
        Effect.sync(() => {
          if (phase === "over") throw new Error(`${id}: a write after its step was over`)
          if (phase === "watchers" && definition?.reversible === true) throw new Error(`a watcher wrote "${definition.name}", which is not its own: a watcher's state is not reversible`)
          return write()
        })
      const step = Step.CurrentStep.of({
        modify: (state, f) =>
          Effect.flatMap(reader.read(state), (value) =>
            writing(state.definition, () => {
              const [result, next] = f(value)
              draft.set(state.name, toSaved(state.definition.schema, next))
              return result
            })),
        remove: (state) => Effect.andThen(owned(state, () => undefined), writing(state.definition, () => void draft.set(state.name, undefined))),
        apply: (changes) =>
          Effect.suspend(() => {
            const next = new Map<string, Json | undefined>()
            for (const change of changes) {
              const name = Construction.nowOf(log.about().renamed, change.state)
              const cannot = (reason: Step.CannotApply["reason"]) => Effect.fail(new Step.CannotApply({ state: name, reason }))
              const definition = names.of(name)
              if (definition === undefined || name.startsWith(requests)) return cannot("unknown")
              if ((change.version ?? 0) !== definition.version) return cannot("version")
              const held = next.has(name) ? next.get(name) : current(name, definition)
              const moved = Patch.fits(change.redo, change.undo, held)
              if (moved === undefined) return cannot("moved")
              if (moved.value !== undefined && Construction.misfit(definition.schema, moved.value) !== undefined) return cannot("unreadable")
              next.set(name, moved.value)
            }
            return writing(undefined, () => {
              for (const [name, value] of next) draft.set(name, value)
            })
          }),
        emit: (tag, event) => writing(undefined, () => void events.push({ tag, event })),
        request: (command, payload) =>
          writing(undefined, () => {
            draft.set(`${requests}${cursor}.${asked.length}`, { command, payload, ...spread(about.root !== undefined, { root: about.root! }) })
            asked.push({ command, payload })
          })
      })
      const { time, ...handled } = message!
      const held = Context.add(Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader), Step.CurrentMessage, handled)
      const context = time === undefined ? held : Context.add(held, Clock.Clock, fixed(time))
      const died = (cause: Cause.Cause<unknown>) => Effect.die(Cause.hasInterruptsOnly(cause) ? new Error(`${id}: a step interrupted itself`) : Cause.squash(cause))

      const exit = atOnce(`the step "${about.name}"`, context, handler)
      if (Exit.isFailure(exit)) {
        phase = "over"
        const error = Cause.findErrorOption(exit.cause)
        if (error._tag === "None" || Cause.hasDies(exit.cause)) return died(exit.cause)
        return Effect.map(encode(program.error, error.value), (error) => ({ _tag: "failed", cursor, error }))
      }
      const whole: Step.Whole = {
        kind: about.kind,
        name: about.name,
        payload: about.payload,
        at: about.at,
        root: about.root,
        changes: [...draft].flatMap(([state, value]) => {
          const definition = names.of(state)
          if (definition === undefined) return []
          const [redo, undo] = [Patch.between(before(state), value), Patch.between(value, before(state))]
          if (redo === undefined || undo === undefined) return []
          return [{ state, redo, undo, ...spread(definition.version > 0, { version: definition.version }), reversible: definition.reversible }]
        }),
        events: [...events],
        requests: [...asked]
      }
      phase = "watchers"
      // By name, so that the order of the lines that made them is no rule.
      const watchers = [...names.watchers].toSorted(([a], [b]) => (a < b ? -1 : 1))
      const seen = atOnce(`a watcher of "${about.name}"`, context, Effect.forEach(watchers, ([, watcher]) => watcher(whole), { discard: true }))
      phase = "over"
      if (Exit.isFailure(seen)) {
        const refused = Cause.findErrorOption(seen.cause)
        return refused._tag === "None" ? died(seen.cause) : Effect.succeed(refusal(about, (refused.value as Step.StepRefused).reason))
      }
      const changes = [...new Set([...fresh.keys(), ...draft.keys()])].flatMap((state) => {
        const patch = Patch.between(log.states.get(state), now(state))
        return patch === undefined ? [] : [{ state, patch }]
      })
      const reply = replies === undefined ? Effect.succeed({}) : Effect.map(encode(replies, exit.value), (reply) => ({ reply }))
      return Effect.map(reply, (reply) => ({ _tag: "step", cursor, changes, ...spread(events.length > 0, { events }), ...reply }))
    }
    /** What is kept of a refused step. An answer from outside is not lost with it: it stays with its request, for a person to try again. */
    const refusal = ({ answers, at }: Pick<About, "answers" | "at">, reason: string): Store.NewRecord => {
      const asked = answers && requested(answers.request)
      if (asked === undefined) return { _tag: "refused", cursor: at, reason }
      return { _tag: "refused", cursor: at, reason, changes: [{ state: `${requests}${answers!.request}`, patch: { set: { ...asked, stuck: reason, answer: answers!.answer } } }] }
    }

    // ---- what each kind of message does ----
    interface InputBody { readonly input: string; readonly payload: Json }
    interface AnswerBody { readonly request: string; readonly answer: Answer }
    const nothing = (at: number): Store.NewRecord => ({ _tag: "step", cursor: at, changes: [] })
    const answered = (at: number, request: string, asked: Asked, answer: Answer): Effect.Effect<Store.NewRecord> => {
      const state = `${requests}${request}`
      if ("died" in answer) return Effect.succeed({ _tag: "step", cursor: at, changes: [{ state, patch: { set: { ...asked, stuck: answer.died } } }] })
      const command = names.command(asked.command)!
      return Effect.flatMap(decode(command.payload, asked.payload), (payload) =>
        Effect.flatMap(
          "success" in answer
            ? Effect.map(decode(command.success, answer.success), (value) => Effect.suspend(() => command.onSuccess(value, payload)))
            : Effect.map(decode(command.error, answer.failure), (error) => Effect.suspend(() => command.onFailure(error, payload))),
          (handler) => runStep({ kind: "answer", name: command.name, payload: asked.payload, at, root: asked.root, answers: { request, answer: answer as Json } }, handler, undefined)
        ))
    }
    const recordFor = (entry: Entry): Effect.Effect<Store.NewRecord> => {
      const at = entry.revision as number
      message = { id: entry.id, at, time: (entry.body as { readonly time?: number }).time }
      switch (entry.type) {
        case "input": {
          const { input, payload } = entry.body as unknown as InputBody
          const tag = nameOf(input)
          return Effect.flatMap(decode(program.inputs[tag]!, payload), (value) =>
            runStep({ kind: "input", name: tag, payload, at, root: at }, Effect.suspend(() => handlers[tag]!(value)), program.replies[tag]))
        }
        case "unfit":
          return Effect.succeed({ _tag: "refused", cursor: at, reason: "misfit" })
        case "start": {
          const asleep = [...names.commands.values()].filter(({ name, start }) => start !== undefined && ![...pending()].some(([, asked]) => asked.command === name))
          const ask = Effect.forEach(asleep, ({ name, payload, start }) =>
            Effect.flatMap(Effect.orDie(payload.makeEffect(start as never) as Effect.Effect<unknown, unknown>), (made) =>
              Effect.flatMap(encode(payload, made), (json) => Step.CurrentStep.use((step) => step.request(name, json)))), { discard: true })
          return asleep.length === 0 ? Effect.succeed(nothing(at)) : runStep({ kind: "start", name: "start", payload: null, at, root: undefined }, ask, undefined)
        }
        case "answer": {
          const { answer, request } = entry.body as unknown as AnswerBody
          const asked = requested(request)
          return asked === undefined ? Effect.succeed(nothing(at)) : answered(at, request, asked, answer)
        }
        case "retry": {
          const { request } = entry.body as unknown as AnswerBody
          const asked = requested(request)
          if (asked?.stuck === undefined) return Effect.succeed(nothing(at))
          const { answer, stuck: _, ...rest } = asked
          if (answer !== undefined && isAnswer(answer)) return answered(at, request, asked, answer)
          return Effect.succeed({ _tag: "step", cursor: at, changes: [{ state: `${requests}${request}`, patch: { set: { ...rest, tries: (asked.tries ?? 0) + 1 } } }] })
        }
        case "abandon": {
          const { request } = entry.body as unknown as AnswerBody
          return Effect.succeed(requested(request) === undefined ? nothing(at) : { _tag: "step", cursor: at, changes: [{ state: `${requests}${request}`, patch: { unset: true } }] })
        }
        case "replay": {
          // A person asked for a message that died to run again. It runs here, at a new place: the old id keeps its old answer.
          const { of } = entry.body as unknown as { readonly of: number }
          return Effect.flatMap(Effect.orDie(Effect.all([store.messages(of - 1), store.outcomeOf(of)])), ([[old], outcome]) => {
            if (old?.revision !== of || outcome?._tag !== "refused" || !outcome.reason.startsWith("died:")) return Effect.succeed<Store.NewRecord>({ _tag: "refused", cursor: at, reason: "nothing to replay" })
            return recordFor({ ...old, revision: entry.revision } as Entry)
          })
        }
        default:
          return Effect.die(new Error(`${id}: a message of a kind that this kernel does not know: ${entry.type}`))
      }
    }
    const pending = function*(): Generator<readonly [string, Asked]> {
      for (const [name, asked] of log.states) if (name.startsWith(requests)) yield [name.slice(requests.length), asked as Asked]
    }

    // ---- opening ----
    /** The messages that wait. They were taken in, so code that cannot read them must not open the process and lose them. */
    const unread = Effect.gen(function*() {
      const problems: Array<string> = []
      const answers = new Set<string>()
      for (let after = log.cursor();;) {
        const found = yield* store.messages(after)
        if (found.length === 0) return { problems, answers }
        after = found.at(-1)!.revision
        for (const { body, type } of found) {
          if (type === "input") {
            const { input, payload } = body as unknown as InputBody
            const schema = program.inputs[nameOf(input)]
            if (schema === undefined) problems.push(`a message "${input}" waits, and no input has that name. Renamed? Write  renamed: { ${input}: "the new name" }  in Program.make. Or let the code before finish it first`)
            else if (Exit.isFailure(Schema.decodeUnknownExit(codec(schema))(payload))) problems.push(`a message "${input}" waits, and this code cannot read it. A new field? Give it a default with Schema.withDecodingDefaultKey. Or let the code before finish it first`)
          }
          if (type === "answer") {
            const { answer, request } = body as unknown as AnswerBody
            answers.add(request)
            const command = names.command(requested(request)?.command ?? "")
            const why = command === undefined ? undefined : names.unanswerable(command, answer)
            if (why !== undefined) problems.push(`an answer of "${command!.name}" waits, and this code cannot read it: ${why}`)
          }
        }
      }
    })
    let there = new Set<string>()
    while (true) {
      const checked = names.check(log.states, log.about())
      const { answers, problems } = yield* unread
      if (checked.problems.length + problems.length > 0) return yield* refuse(...checked.problems, ...problems)
      if (act === "look") {
        const saved = new Set([...log.states.keys()].map((name) => Construction.nowOf(checked.known.renamed, name)))
        return { problems: [], changes: checked.changes, unsaved: [...names.states.keys()].filter((name) => !saved.has(name)) }
      }
      there = answers
      const claimed = yield* log.claim(checked.changes, checked.known).pipe(Effect.catchTag("TooBig", () => refuse("the renames and migrations of this start are more than one entry may hold")))
      if (claimed) break
      // Another copy wrote between the look and the claim. Only what is new is read, so a busy copy cannot keep this one out.
      yield* log.readOn.pipe(Effect.catch((error): Effect.Effect<never, Store.Unavailable | NotOpened> => (error._tag === "Unavailable" ? Effect.fail(error) : refuse(String(error)))))
    }
    const wake = [...names.commands.values()].some(({ name, start }) => start !== undefined && ![...pending()].some(([, asked]) => asked.command === name))
    if (wake) yield* store.accept(`start:${crypto.randomUUID()}`, "start", {}, () => false).pipe(Effect.catchTag("TooBig", Effect.die))

    // ---- living ----
    const ended = yield* Deferred.make<Store.TakenOver | Stopped>()
    const lost = yield* Deferred.make<never, Store.TakenOver | Store.Unreadable>()
    const lock = yield* Semaphore.make(1)
    /** Makes sure that no other copy has written since. */
    const confirm = lock.withPermit(Effect.flatMap(log.isNewest, (newest) => (newest ? Effect.void : log.readOn))).pipe(
      Effect.tapError((error) => (error._tag === "Unavailable" ? Effect.void : Deferred.fail(lost, error)))
    )

    const queues = new Map<string, Semaphore.Semaphore>()
    const running = new Map<string, Fiber.Fiber<unknown, unknown>>()
    /** Does one request, outside any step, and takes its answer in. */
    const perform = (request: string, asked: Asked) =>
      Effect.gen(function*() {
        const command = names.command(asked.command)!
        const payload = yield* decode(command.payload, asked.payload)
        let queue = queues.get(command.name)
        if (queue === undefined) queues.set(command.name, (queue = Semaphore.makeUnsafe(1)))
        const work = Effect.gen(function*() {
          yield* confirm
          const exit = yield* Effect.exit(Effect.provideContext(Effect.suspend(() => command.run(payload, { id: `${id}:${log.born()}:${request}` })), Context.merge(around, built.context)))
          if (Exit.isSuccess(exit)) return { success: yield* encode(command.success, exit.value) }
          const error = Cause.findErrorOption(exit.cause)
          if (error._tag === "None" || Cause.hasDies(exit.cause)) return yield* Effect.failCause(exit.cause as Cause.Cause<never>)
          return { failure: yield* encode(command.error, error.value) }
        })
        const bring = (answer: Answer) =>
          Effect.flatMap(Clock.currentTimeMillis, (time) => store.accept("died" in answer ? `died:${request}.${asked.tries ?? 0}` : `answer:${request}`, "answer", { request, answer: answer as Json, time }, () => true)).pipe(
            Effect.retry({ while: (error) => error._tag === "Unavailable", schedule: Schedule.spaced("1 second") })
          )
        // The answer is taken in before the next one of the queue begins. Between two tries of work that dies, others go first.
        const once = work.pipe(
          Effect.flatMap((answer: Answer) => Effect.catchTag(bring(answer), "TooBig", () => bring({ died: "the answer is more than one entry may hold" }))),
          Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.fail(cause)))
        )
        yield* (command.mode === "queue" ? queue.withPermit(once) : once).pipe(
          Effect.tapError((cause) => Effect.logWarning(`${id}: the command "${command.name}" died, request ${request}`, cause)),
          Effect.retry(command.retry ?? tries),
          Effect.catch((cause) => bring({ died: short(cause as Cause.Cause<unknown>) }))
        )
      })
    const launch = (request: string, scope: Scope.Scope) =>
      Effect.gen(function*() {
        const asked = requested(request)
        const fiber = running.get(request)
        if (asked === undefined) {
          if (fiber !== undefined) yield* Effect.forkIn(Fiber.interrupt(fiber), scope)
        } else if (asked.stuck === undefined && fiber === undefined) {
          running.set(request, yield* Effect.forkIn(Effect.ensuring(perform(request, asked), Effect.sync(() => running.delete(request))), scope))
        }
      })

    /** One message is one record, whatever its step ends with. A defect keeps nothing of the step, and its record is `refused` with `died: ...`. */
    const handle = (entry: Entry, scope: Scope.Scope) =>
      Effect.gen(function*() {
        while (log.cursor() < entry.revision) {
          const name = `step:${entry.revision}`
          /** A step that cannot be kept is one refused message: nothing of it is kept, and an answer from outside stays with its request. */
          const unkept = (reason: string): Store.NewRecord => {
            const { answer, request } = entry.body as unknown as AnswerBody
            const given = (answer as Json | undefined) ?? requested(request)?.answer
            return refusal({ at: entry.revision, answers: given === undefined ? undefined : { request, answer: given } }, reason)
          }
          let record = yield* Effect.suspend(() => recordFor(entry)).pipe(Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.as(Effect.logWarning(`${id}: the step of message ${entry.revision} died`, cause), unkept(`died: ${short(cause)}`))))
          const kept = yield* log.append(name, record).pipe(Effect.catchTag("TooBig", () => {
            record = unkept("too big")
            return Effect.orDie(log.append(name, record))
          }))
          if (!kept) {
            yield* log.readOn
            continue
          }
          if (record._tag !== "failed") {
            for (const { state } of record.changes ?? []) if (state.startsWith(requests)) yield* launch(state.slice(requests.length), scope)
          }
          yield* log.snapshot
        }
      }).pipe(lock.withPermit)
    let misses = 0
    const serve = (scope: Scope.Scope) =>
      Effect.gen(function*() {
        yield* lock.withPermit(log.readOn)
        for (let idle = false; ;) {
          const found = yield* store.messages(log.cursor())
          misses = 0
          for (const entry of found) yield* handle(entry, scope)
          // A copy with nothing to do still asks now and then whether it was replaced: its outside work must end then.
          if (found.length === 0 && idle) yield* lock.withPermit(log.readOn)
          idle = found.length === 0
          if (idle) yield* store.message(log.cursor())
        }
      })
    const patience = Duration.toMillis(Duration.fromInputUnsafe(settings.patience))
    /** A store that does not answer is asked again, after longer and longer, until patience is over. */
    const life = Effect.gen(function*() {
      const scope = yield* Scope.Scope
      for (const [request] of pending()) if (!there.has(request)) yield* launch(request, scope)
      return yield* serve(scope).pipe(
        Effect.catchTag("Unavailable", (error) => {
          const wait = 5 * 2 ** misses++
          return wait > patience ? Effect.fail(error) : Effect.logDebug(`${id}: the store does not answer`, error).pipe(Effect.andThen(Effect.sleep(wait)))
        }),
        Effect.forever,
        Effect.raceFirst(Deferred.await(lost))
      )
    }).pipe(Effect.scoped)
    yield* life.pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.void
        const why = Cause.squash(cause)
        return Deferred.succeed(ended, why instanceof Store.TakenOver ? why : new Stopped({ process: id, cause: why }))
      }),
      Effect.forkScoped
    )

    // ---- the front door ----
    const accept = (tag: string, payload: unknown, messageId: string = crypto.randomUUID()) =>
      Effect.gen(function*() {
        const schema = program.inputs[tag]!
        const json = yield* encode(schema, yield* Effect.orDie(schema.makeEffect(payload as never)))
        /** The first one may be from before a field was added. Today's schema fills it in for both. */
        const same = ({ body }: Entry) => {
          const { input, payload } = body as unknown as InputBody
          const first = Schema.decodeUnknownExit(codec(schema))(payload)
          return nameOf(input) === tag && Exit.isSuccess(first) && Patch.same(toSaved(schema, first.value), json)
        }
        return yield* store.accept(`in:${messageId}`, "input", { input: tag, payload: json, time: yield* Clock.currentTimeMillis }, same)
      }).pipe(Effect.catchTag("TooBig", () => Effect.fail(new Step.StepRefused({ reason: "too big" }))))
    const replyOf = (tag: string, record: Store.Record): Effect.Effect<any, any> => {
      switch (record._tag) {
        case "step":
          return record.reply === undefined ? Effect.void : saved(program.replies[tag], record.reply)
        case "failed":
          return Effect.flatMap(saved(program.error, record.error), Effect.fail)
        case "refused":
          return Effect.fail(new Step.StepRefused({ reason: record.reason }))
        default:
          return Effect.die(new Error(`${id}: no outcome in ${record._tag}`))
      }
    }
    const readable = <A, E>(effect: Effect.Effect<A, E | Store.Unreadable>) =>
      Effect.catchIf(effect, (error): error is Store.Unreadable => error instanceof Store.Unreadable, Effect.die) as Effect.Effect<A, Exclude<E, Store.Unreadable>>
    /** Taken over, this copy still tells its senders the truth: the newer copy's records say how the step ended. */
    const elsewhere = (at: number) =>
      Effect.flatMap(Deferred.await(ended), (why): Effect.Effect<Store.Record, Stopped | Store.Unavailable> => (why._tag === "TakenOver" ? readable(store.waitFor(at)) : Effect.fail(why)))
    /** THE MEND (`x/replayed`): a message that died and was replayed by a person answers with its last replay that was kept. */
    const replayedOf = (at: number, record: Store.Record): Effect.Effect<Store.Record, Store.Unavailable> =>
      Effect.gen(function*() {
        if (record._tag !== "refused" || !record.reason.startsWith("died:")) return record
        const replay = yield* store.placeOf(`replay:${at}`)
        if (replay === undefined || replay > log.cursor()) return record
        return yield* replayedOf(replay, (yield* readable(store.outcomeOf(replay)))!)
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
          if (at <= log.cursor()) return yield* replyOf(input, yield* replayedOf(at, (yield* readable(store.outcomeOf(at)))!))
          let waiter = waiting.get(at)
          if (waiter === undefined) waiting.set(at, (waiter = Deferred.makeUnsafe<Store.Record>()))
          return yield* replyOf(input, yield* Effect.raceFirst(Deferred.await(waiter), elsewhere(at)))
        }).pipe(Effect.withSpan(`${program.name}.${input}`)),
      view: (view, argument) =>
        Effect.gen(function*() {
          if (yield* Deferred.isDone(ended)) return yield* Effect.flatMap(Deferred.await(ended), Effect.fail)
          yield* readable(confirm)
          // A view that was given as a function is a read with an argument (lab/findings/v1, question 8). It is still no message.
          const read = names.views.get(view)!
          return yield* atOnce(`the view "${view}"`, Context.add(inside, CurrentProcess, outside), Effect.isEffect(read) ? read : (read as (argument: unknown) => Effect.Effect<unknown, never, any>)(argument))
        }) as never,
      saved: (state, ...key) =>
        Effect.gen(function*() {
          if (yield* Deferred.isDone(ended)) return yield* Effect.flatMap(Deferred.await(ended), Effect.fail)
          yield* readable(confirm)
          const name = key.length === 0 ? state : memberOf(state, key)
          const definition = names.of(name)
          if (definition === undefined || (definition.name === state && names.families.has(state) && key.length === 0)) {
            const all = [...names.states.keys(), ...[...names.families.keys()].map((family) => `${family} (a family: give a key)`)]
            return yield* Effect.die(new Error(`${id} has no state "${name}". It has: ${all.join(", ")}`))
          }
          return log.states.get(name) ?? toSaved(definition.schema, definition.defaultValue())
        }),
      events: store.said(0).pipe(Stream.flatMap(({ events }) => Stream.fromIterable(events)), Stream.map(({ event, tag }) => {
        const schema = program.events[nameOf(tag)]
        const read = schema === undefined ? undefined : Schema.decodeUnknownExit(codec(schema))(event)
        return read !== undefined && Exit.isSuccess(read) ? ({ _tag: nameOf(tag), ...(read.value as object) }) as Program.Event<P> : new Unreadable({ tag, event })
      })),
      replay: (of) =>
        Effect.gen(function*() {
          const at = yield* Effect.catchTag(store.accept(`replay:${of}`, "replay", { of }, () => true), "TooBig", Effect.die)
          if (at <= log.cursor()) return (yield* readable(store.outcomeOf(at)))!
          let waiter = waiting.get(at)
          if (waiter === undefined) waiting.set(at, (waiter = Deferred.makeUnsafe<Store.Record>()))
          return yield* Effect.raceFirst(Deferred.await(waiter), elsewhere(at))
        }),
      requests: Effect.sync(() => [...pending()].map(([id, { command, payload, stuck }]) => ({ id, command, payload, stuck }))),
      retry: (request) => Effect.asVoid(Effect.catchTag(store.accept(`retry:${crypto.randomUUID()}`, "retry", { request }, () => false), "TooBig", Effect.die)),
      abandon: (request) => Effect.asVoid(Effect.catchTag(store.accept(`abandon:${crypto.randomUUID()}`, "abandon", { request }, () => false), "TooBig", Effect.die))
    }
    return process
  })

const encode = (schema: Schema.Top, value: unknown): Effect.Effect<Json> =>
  Effect.sync(() => toSaved(schema, value))
/** A saved answer that today's contract cannot read is a refusal a caller can match, and never a defect. */
const saved = (schema: Schema.Top | undefined, value: Json): Effect.Effect<any, Step.StepRefused> =>
  schema === undefined
    ? Effect.fail(new Step.StepRefused({ reason: "outdated" }))
    : Effect.mapError(Schema.decodeUnknownEffect(codec(schema))(value) as Effect.Effect<any, unknown>, () => new Step.StepRefused({ reason: "outdated" }))
const decode = (schema: Schema.Top, value: Json): Effect.Effect<any> =>
  Effect.orDie(Schema.decodeUnknownEffect(codec(schema))(value)) as Effect.Effect<any>
