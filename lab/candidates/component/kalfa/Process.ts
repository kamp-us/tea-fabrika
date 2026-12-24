/**
 * A process is one running copy of a program with its own saved Model. It takes one message at a time: run the pure
 * `update`, save one entry (the message, the Model's change, the events and the Commands it asked for), and only then
 * let anything out. An answer from outside comes back as a message, and is one more step.
 */
import { Cause, Clock, type Context, Deferred, Effect, Exit, Hash, JsonPatch, Option, Queue, Schedule, Schema, SchemaAST, type Scope, Stream, SubscriptionRef } from "effect"
import { Command, Component, MessageLog } from "effect/ui"
import { decode, diff, encoder, type Json } from "./Encoding.ts"
import { Journal, type JournalError, type Row, type Snapshot } from "./Journal.ts"
import * as Outside from "./Outside.ts"
import { Step, type StepInfo, type StepService } from "./Step.ts"

// ---- What a program is: any upstream component, with or without a view, or an upstream provider -----------------

/** The members of a component that a process uses. All are public. */
export interface Program {
  readonly definition: Component.Definition.Any
  readonly model: Schema.Codec<any, any>
  readonly message: Schema.Codec<any, any>
  readonly init: (props: any) => Component.Next<any, any, any, any>
  // `never`: an upstream provider types its `update` so, and every other fits.
  readonly update: (model: any, message: never, props: any, queries?: undefined, shared?: any) => Component.Next<any, any, any, any>
  readonly subscriptions: ((model: any, props: any) => ReadonlyArray<unknown>) | undefined
}
interface Parts<Props, Model, Msg, Events, R, Rcv> { readonly props: Props; readonly model: Model; readonly msg: Msg; readonly events: Events; readonly r: R; readonly rcv: Rcv }
type PartsOf<C> = C extends Component.Members<infer _N, infer P, infer M, infer Msg, infer E, infer R, infer _V, infer _L, infer _Sl>
  ? Parts<P, M, Msg, E, R, Msg>
  : C extends Component.Headless<infer P, infer E, infer _Parts, infer R, infer Rcv, infer _Sh, infer _SV, infer _Rp, infer _K, infer M, infer Msg, infer _L>
    ? Parts<P, M, Msg, E, R, [Rcv] extends [never] ? Msg : Rcv>
  : Parts<any, any, any, any, never, any>
export type ModelOf<C> = PartsOf<C>["model"]
export type EventsOf<C> = PartsOf<C>["events"]
export type PropsOf<C> = PartsOf<C>["props"]
/** What others may send. A provider lists it in `shares.receives`. Any other program takes every message it has. */
export type ReceivesOf<C> = PartsOf<C>["rcv"]
export type ServicesOf<C> = Exclude<PartsOf<C>["r"], StepService>

// ---- Failures ---------------------------------------------------------------------------------------------------

/** The step did not happen: the message does not fit, the program does not take it, or `update` threw. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { process: Schema.String, message: Schema.String }) {}
/** This copy has stopped: another copy took over, or the storage failed. Open the process again to go on. */
export class Closed extends Schema.TaggedError<Closed>()("Closed", {
  process: Schema.String, reason: Schema.Literals(["taken", "unavailable", "crashed"]), message: Schema.String
}) {}
/** The saved data does not fit this code. Nothing was changed. */
export class Unreadable extends Schema.TaggedError<Unreadable>()("Unreadable", { process: Schema.String, message: Schema.String }) {}

// ---- What is saved ----------------------------------------------------------------------------------------------

/** Where a message came from: event `index` of step `seq` of a process, over one wire. `born` tells a new life from an old one. */
export interface Origin { readonly process: string; readonly born: number; readonly wire: string; readonly seq: number; readonly index: number }
/** One saved step. `cause` is the step that began it: its own number, or an earlier one's for an answer. */
export interface Entry {
  readonly at: number
  /** The mark of the entry before it, so the mark of the last entry stands for all of them. */
  readonly prev?: number
  readonly cause: number
  readonly from?: Origin
  /** A hash of a message that came with an id, so that one id cannot stand for two messages. */
  readonly print?: number
  readonly message?: Json
  readonly patch?: JsonPatch.JsonPatch
  readonly events?: ReadonlyArray<Json>
  /** The Commands this step asked for, and the keys of those that are over with it. */
  readonly asks?: ReadonlyArray<{ readonly key: string; readonly name: string; readonly group?: string }>
  readonly ends?: ReadonlyArray<string>
  /** The program's name, on the first entry. */
  readonly program?: string
  /** Why a message was put aside instead of handled. The message stays with it, for `retry`. */
  readonly refused?: string
}
/** A Command whose answer is not saved. `before` and `message` are what `update` had, so it can be made again. */
interface Waiting { readonly name: string; readonly group?: string | undefined; readonly seq: number; readonly cause: number; readonly at: number; readonly id: string; readonly before: Json; readonly message: Json }
interface Saved {
  readonly program: string
  readonly seq: number
  /** The hash of the last entry's bytes. */
  readonly mark: number | undefined
  readonly at: number
  readonly json: Json
  readonly model: unknown
  readonly waiting: ReadonlyMap<string, Waiting>
  readonly cursors: ReadonlyMap<string, Origin>
}
const nothing: Saved = { program: "", seq: 0, mark: undefined, at: 0, json: null, model: undefined, waiting: new Map(), cursors: new Map() }
const entryOf = (row: { readonly body: string }): Entry => JSON.parse(row.body)
const wireOf = ({ process, wire }: Pick<Origin, "process" | "wire">) => JSON.stringify([process, wire])
const isAfter = (a: Origin, b: Origin | undefined) => b === undefined || a.born !== b.born || a.seq > b.seq || (a.seq === b.seq && a.index > b.index)
const stepId = (seq: number, id: string | null | undefined) => id ?? `step-${seq}`

const fold = (saved: Saved, { body, id, seq }: Row, entry = entryOf({ body })): Saved => {
  let { cursors, waiting } = saved
  if (entry.asks !== undefined || entry.ends !== undefined) {
    const next = new Map(waiting)
    for (const key of entry.ends ?? []) next.delete(key)
    for (const { group, key, name } of entry.asks ?? [])
      next.set(key, { name, group, seq, cause: entry.cause, at: entry.at, id: stepId(seq, id), before: saved.json, message: entry.message ?? null })
    waiting = next
  }
  if (entry.from !== undefined) cursors = new Map(cursors).set(wireOf(entry.from), entry.from)
  return { ...saved, program: entry.program ?? saved.program, seq, mark: Hash.string(body), at: entry.at, waiting, cursors, json: entry.patch === undefined ? saved.json : JsonPatch.apply(entry.patch, saved.json) }
}
/** A snapshot is a copy. It names the entry it was made from, and a hash of itself. */
const snapshotOf = ({ at, cursors, json, mark, program, seq, waiting }: Saved): Snapshot => {
  const state = JSON.stringify({ program, at, json, waiting: [...waiting], cursors: [...cursors] })
  return { seq, body: `${mark} ${Hash.string(state)} ${state}` }
}
/** Nothing when it is damaged, or was made from other entries than the ones that are there: the entries decide. */
const fromSnapshot = ({ body, seq }: Snapshot, row: Row | undefined): Saved | undefined => {
  const [, mark, own, state] = /^(-?\d+) (-?\d+) (.*)$/s.exec(body) ?? []
  if (row?.seq !== seq || Number(mark) !== Hash.string(row.body) || Number(own) !== Hash.string(state!)) return undefined
  const { at, cursors, json, program, waiting } = JSON.parse(state!)
  return { ...nothing, program, seq, mark: Number(mark), at, json, waiting: new Map(waiting), cursors: new Map(cursors) }
}

// ---- One step, pure ---------------------------------------------------------------------------------------------

interface Stepped { readonly model: unknown; readonly events: ReadonlyArray<unknown>; readonly asks: ReadonlyArray<Outside.Ask>; readonly interrupts: ReadonlyArray<Command.Interrupt> }

/** `reads: { step: Step }` is met here, whatever the program calls it. */
const readsOf = (program: Program, step: StepInfo): Record<string, unknown> => {
  const reads: Record<string, unknown> = {}
  for (const [name, read] of Object.entries(program.definition.reads ?? {}))
    if (read === Step || (read as { readonly provider?: unknown }).provider === Step) reads[name] = step
    else if ((read as { readonly optional?: boolean }).optional !== true)
      throw new Error(`"${program.definition.name}" reads "${name}" from another component. A process has no component above it: keep that state in the Model`)
  return reads
}
const take = (program: Program, model: unknown, message: { readonly value: unknown } | undefined, props: unknown, seq: number, step: StepInfo): Stepped => {
  const reads = readsOf(program, step)
  const next: Component.Next<any, any, any, any> = message === undefined
    ? program.init(props)
    : program.update(model, message.value as never, props, undefined, reads)
  if ((next.sends?.length ?? 0) > 0 || (next.lists?.length ?? 0) > 0)
    throw new Error("a process takes no `$.send`, `$.loadMore` or `$.reset`: there is no component above it")
  const asks: Array<Outside.Ask> = []
  const interrupts: Array<Command.Interrupt> = []
  const taken = new Set<string>()
  for (const command of next.commands) {
    if (command._tag === "Interrupt") { interrupts.push(command); continue }
    if (command._tag === "Stream") throw new Error(`Command "${command.name}" is a Stream. Its messages could be told twice after a stop: use a Subscription`)
    // The key is the step, the Command's name and its args. Two equal Commands of one step differ by a count.
    const base = `${seq}/${command.name}/${(Hash.string(JSON.stringify(MessageLog.encodeCommand(command).args)) >>> 0).toString(36)}`
    let key = base
    for (let n = 2; taken.has(key); n++) key = `${base}/${n}`
    taken.add(key)
    asks.push({ key, command })
  }
  return { model: next.model, events: next.events, asks, interrupts }
}

const rowsAfter = (journal: Journal["Service"], process: string, after: number): Stream.Stream<Row, JournalError> =>
  Stream.paginate(after, (from) => Effect.map(journal.read(process, from), (rows) =>
    [rows, rows.length === 0 ? Option.none<number>() : Option.some(rows.at(-1)!.seq)] as const))

// ---- The process ------------------------------------------------------------------------------------------------

interface Job {
  readonly message: unknown
  readonly id?: string | undefined
  readonly from?: Origin | undefined
  /** The Command this answers. */
  readonly answers?: string | undefined
  /** Set when there is nothing for `update`: a silent Command, a defect, or an event that no longer fits. */
  readonly aside?: { readonly refused?: string } | undefined
  readonly encoded?: boolean | undefined
  readonly reply: Deferred.Deferred<Receipt, Refused>
}
interface Receipt { readonly seq: number; readonly events: ReadonlyArray<unknown>; readonly print?: number | undefined; /** Its events no longer fit the program. */ readonly lost?: Refused }

export interface Process<C extends Program> {
  readonly id: string
  readonly program: C
  /**
   * Takes one message as one step and gives back the events of that step. With an `id`, sending again changes nothing
   * and gives the same events. What the step asked of the outside world is not waited for: see `ask`.
   */
  readonly send: (message: ReceivesOf<C>, options?: { readonly id?: string | undefined }) => Effect.Effect<ReadonlyArray<EventsOf<C>>, Refused | Closed>
  /** `send`, then waits for every answer that follows from it, and gives back all their events. */
  readonly ask: (message: ReceivesOf<C>, options?: { readonly id?: string | undefined }) => Effect.Effect<ReadonlyArray<EventsOf<C>>, Refused | Closed>
  /** The Model as last saved. It is plain data: there is nothing here to write with. */
  readonly model: Effect.Effect<ModelOf<C>>
  /** Everything it said after a step, then each new event once its step is saved. */
  readonly events: (after?: number) => Stream.Stream<{ readonly seq: number; readonly event: EventsOf<C> }, JournalError | Unreadable>
  /** Steps that put a message aside, with the reason. */
  readonly refusals: Effect.Effect<ReadonlyArray<{ readonly seq: number; readonly refused: string }>, JournalError>
  /** Takes a message that was put aside once more, after the program was fixed. */
  readonly retry: (seq: number) => Effect.Effect<ReadonlyArray<EventsOf<C>>, Refused | Closed | JournalError>
  /** The Commands that have no saved answer. */
  readonly waiting: Effect.Effect<ReadonlyArray<string>>
  readonly idle: Effect.Effect<void, Closed>
  readonly closed: Effect.Effect<never, Closed>
  /** For connections. */
  readonly deliver: (message: unknown, from: Origin, refused?: string) => Effect.Effect<void, Closed>
  readonly saved: SubscriptionRef.SubscriptionRef<Saved>
}

export interface Options<C extends Program> {
  readonly id: string
  readonly outside?: Outside.Make
  readonly props?: PropsOf<C>
}
type NeedsProps<C> = {} extends PropsOf<C> ? unknown : { readonly props: PropsOf<C> }

export const make = <C extends Program>(program: C, options: Options<C> & NeedsProps<C>): Effect.Effect<
  Process<C>, JournalError | Unreadable, Journal | ServicesOf<C> | Scope.Scope
> => Effect.gen(function*() {
  const { id } = options
  const props: unknown = options.props ?? {}
  const definition = program.definition
  if (definition.children !== undefined || definition.queries !== undefined)
    return yield* Effect.die(`"${definition.name}" has children or queries. A process saves one Model and runs neither.`)
  const journal = yield* Journal
  const services = yield* Effect.context<ServicesOf<C>>()
  const encodeModel = encoder(program.model)
  const encodeMessage = encoder(program.message)
  const encodeEvent = encoder(definition.events)
  const isMessage = Schema.is(program.message)
  const takes = definition.shares === undefined
    ? isMessage : Schema.is(definition.receives)
  const jobs = yield* Queue.unbounded<Job>()
  const stopped = yield* Deferred.make<never, Closed>()
  const unreadable = (what: string) => Effect.mapError((error: Error) => new Unreadable({ process: id, message: `${what} of "${id}" does not fit "${definition.name}" as it is now: ${error.message}` }))

  // Open: the snapshot, every entry after it, and the Commands that were asked and not answered.
  const opened = yield* journal.open(id)
  const copy = opened.snapshot === undefined ? undefined : fromSnapshot(opened.snapshot, opened.rows[0])
  const rows = copy !== undefined ? opened.rows.slice(1)
    : opened.snapshot === undefined ? opened.rows : yield* Stream.runCollect(rowsAfter(journal, id, 0))
  let saved = rows.reduce((at, row) => fold(at, row), copy ?? nothing)
  let patchBytes = rows.reduce((sum, row) => sum + row.body.length, 0)
  let snapshotBytes = copy === undefined ? 0 : opened.snapshot!.body.length
  if (saved.seq > 0 && saved.program !== definition.name)
    return yield* new Unreadable({ process: id, message: `"${id}" was saved by the program "${saved.program}", and this is "${definition.name}"` })
  if (saved.seq > 0) saved = { ...saved, model: yield* decode(program.model, saved.json).pipe(unreadable("the saved Model")) }
  const again: Array<Outside.Ask> = []
  const abandoned: Array<string> = []
  for (const [key, wait] of saved.waiting) {
    // `update` is pure, so the same Model and message give the same Command, mapping and all.
    const first = wait.message === null
    const model = first ? undefined : yield* decode(program.model, wait.before).pipe(unreadable(`the Model before step ${wait.seq}`))
    const message = first ? undefined : { value: yield* decode(program.message, wait.message).pipe(unreadable(`the message of step ${wait.seq}`)) }
    const found = take(program, model, message, props, wait.seq, { id: wait.id, at: wait.at }).asks.find((ask) => ask.key === key)
    if (found === undefined) abandoned.push(key)
    else again.push(found)
  }
  const current = yield* SubscriptionRef.make(saved)

  const offer = (job: Omit<Job, "reply">): Effect.Effect<Receipt, Refused | Closed> => Effect.gen(function*() {
    const reply = yield* Deferred.make<Receipt, Refused>()
    yield* Queue.offer(jobs, { ...job, reply })
    return yield* Effect.raceFirst(Deferred.await(reply), Deferred.await(stopped))
  })
  const outside = yield* (options.outside ?? Outside.upstream)({
    answer: (key, exit) => {
      if (Exit.isFailure(exit)) return Effect.ignore(offer({ answers: key, message: undefined, aside: { refused: `Command ${key} failed: ${Cause.pretty(exit.cause)}` } }))
      return Effect.ignore(offer({ answers: key, message: exit.value, aside: Component.isNoop(exit.value) ? {} : undefined }))
    },
    message: (message) => offer({ message }).pipe(
      Effect.catchTag("Refused", (error) => Effect.logError(`a Subscription of "${id}" said what the program refuses`, error)),
      Effect.ignore
    ),
    failed: (cause) => Effect.asVoid(Deferred.fail(stopped, new Closed({ process: id, reason: "crashed", message: Cause.pretty(cause) })))
  }).pipe(Effect.provideContext(services as Context.Context<any>))
  const subscriptionsOf = (model: unknown) => (program.subscriptions?.(model, props) ?? []) as Outside.Work["subscriptions"]

  /** Handles a batch in memory, saves it in one write, and only then answers the senders and starts what was asked. */
  const handle = Effect.fnUntraced(function*(batch: ReadonlyArray<Job>) {
    const now = yield* Clock.currentTimeMillis
    const named = batch.flatMap((job) => job.id === undefined ? [] : [job.id])
    const seen = new Map<string, Receipt>()
    if (named.length > 0)
      for (const row of yield* journal.find(id, named)) {
        const { print } = entryOf(row)
        const events = yield* Effect.result(eventsOf(row))
        seen.set(row.id!, events._tag === "Success" ? { seq: row.seq, print, events: events.success } : { seq: row.seq, print, events: [], lost: events.failure })
      }
    const rows: Array<Row> = []
    const after: Array<Effect.Effect<unknown>> = []
    let draft = saved
    const asks: Array<Outside.Ask> = []
    const interrupts: Array<Command.Interrupt> = []
    const add = (entry: Entry, named?: string) => {
      const seq = draft.seq + 1
      const row = { seq, id: named ?? null, body: JSON.stringify({ ...entry, prev: draft.mark }) }
      rows.push(row)
      patchBytes += row.body.length
      draft = fold(draft, row, entry)
    }
    for (const job of batch) {
      const repeated = job.id === undefined ? undefined : seen.get(job.id)
      const print = job.id === undefined ? undefined : printOf(job.message)
      if (repeated !== undefined && repeated.print !== print) {
        after.push(Deferred.fail(job.reply, new Refused({ process: id, message: `the id "${job.id}" was already used for another message` })))
        continue
      }
      if (repeated?.lost !== undefined) {
        after.push(Deferred.fail(job.reply, repeated.lost))
        continue
      }
      if (repeated !== undefined || (job.from !== undefined && !isAfter(job.from, draft.cursors.get(wireOf(job.from))))
        || (job.answers !== undefined && !draft.waiting.has(job.answers))) {
        after.push(Deferred.succeed(job.reply, repeated ?? { seq: 0, events: [] }))
        continue
      }
      const seq = draft.seq + 1
      const at = Math.max(now, draft.at)
      const base = {
        at, cause: job.answers === undefined ? seq : draft.waiting.get(job.answers)!.cause,
        ...(job.from === undefined ? undefined : { from: job.from }),
        ...(print === undefined ? undefined : { print }),
        ...(job.answers === undefined ? undefined : { ends: [job.answers] })
      }
      const aside = (refused?: string) => {
        add(refused === undefined ? base : { ...base, refused, ...(job.message == null ? undefined : { message: job.encoded === true ? job.message as Json : safe(job.message) }) })
        if (refused !== undefined) after.push(Effect.logError(`"${id}" put a message aside: ${refused}`))
        after.push(Deferred.succeed(job.reply, { seq, events: [] }))
      }
      if (job.aside !== undefined) { aside(job.aside.refused); continue }
      try {
        const value = job.encoded === true ? decodeMessage(job.message) : job.message
        const mine = job.answers !== undefined
        if (!isMessage(value) || (job.from !== undefined && !takes(value)))
          throw new Error(`"${definition.name}" does not take ${JSON.stringify(value)}${mine ? ", the answer of its own Command" : ""}`)
        const next = take(program, draft.model, { value }, props, seq, { id: stepId(seq, job.id), at })
        const json = encodeModel(next.model)
        const patch = diff(draft.json, json)
        const events = next.events.map(encodeEvent)
        const ends = [...(base.ends ?? []), ...cut(draft.waiting, next)]
        // Nothing changed, nothing was said, and nobody will ask about it: an idle process does not grow.
        if (patch.length === 0 && events.length === 0 && next.asks.length === 0 && ends.length === 0 && job.id === undefined && job.from === undefined) {
          after.push(Deferred.succeed(job.reply, { seq: draft.seq, events: [] }))
          interrupts.push(...next.interrupts)
          continue
        }
        // The message is kept only while a Command may have to be made again from it.
        add({
          ...base,
          ...(next.asks.length === 0 ? undefined : { message: encodeMessage(value), asks: next.asks.map(asked) }),
          ...(patch.length === 0 ? undefined : { patch }),
          ...(events.length === 0 ? undefined : { events }),
          ...(ends.length === 0 ? undefined : { ends })
        }, job.id)
        draft = { ...draft, json, model: next.model }
        asks.push(...next.asks)
        interrupts.push(...next.interrupts)
        const receipt = { seq, print, events: next.events }
        if (job.id !== undefined) seen.set(job.id, receipt)
        after.push(Deferred.succeed(job.reply, receipt))
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        // A sender that can hear is told and nothing is saved. A connection or a Command is not waiting to hear.
        if (job.from !== undefined || job.answers !== undefined) aside(why)
        else after.push(Deferred.fail(job.reply, new Refused({ process: id, message: why })))
      }
    }
    if (rows.length > 0) {
      // A snapshot each time the entries since the last one outgrow it: opening stays short, and the disk at most doubles.
      const due = patchBytes > Math.max(16_384, snapshotBytes)
      const snapshot = due ? snapshotOf(draft) : undefined
      yield* Effect.uninterruptible(journal.append(id, rows, snapshot))
      if (snapshot !== undefined) { snapshotBytes = snapshot.body.length; patchBytes = 0 }
      saved = draft
      yield* SubscriptionRef.set(current, saved)
      // A Command that a later step of this batch already ended is never started.
      yield* outside.run({ asks: asks.filter((ask) => saved.waiting.has(ask.key)), interrupts, subscriptions: subscriptionsOf(saved.model) })
    }
    for (const effect of after) yield* effect
  })
  const safe = (message: unknown): Json => { try { return encodeMessage(message) } catch { return String(message) } }
  const printOf = (message: unknown) => Hash.string(JSON.stringify(encodeMessage(message)))
  const eventsOf = (row: Row): Effect.Effect<ReadonlyArray<unknown>, Refused> =>
    Effect.forEach(entryOf(row).events ?? [], (json) => decode(definition.events, json)).pipe(
      Effect.mapError((error) => new Refused({ process: id, message: `step ${row.seq} took this message and is saved, and what it said does not fit "${definition.name}" as it is now: ${error.message}` })))
  const decodeMessage = Schema.decodeUnknownSync(Schema.toCodecJson(program.message) as unknown as Schema.Codec<unknown, Json>)

  if (saved.seq === 0) {
    const at = yield* Clock.currentTimeMillis
    const first = take(program, undefined, undefined, props, 1, { id: stepId(1, null), at })
    const json = encodeModel(first.model)
    const entry: Entry = {
      at, cause: 1, program: definition.name, patch: [{ op: "replace", path: "", value: json }],
      ...(first.events.length === 0 ? undefined : { events: first.events.map(encodeEvent) }),
      ...(first.asks.length === 0 ? undefined : { asks: first.asks.map(asked) })
    }
    const row = { seq: 1, id: null, body: JSON.stringify(entry) }
    yield* journal.append(id, [row])
    saved = { ...fold(saved, row, entry), model: first.model }
    yield* SubscriptionRef.set(current, saved)
    again.push(...first.asks)
  }
  yield* outside.run({ asks: again, interrupts: [], subscriptions: subscriptionsOf(saved.model) })
  yield* Queue.takeBetween(jobs, 1, 128).pipe(
    Effect.flatMap(handle),
    Effect.forever,
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause)
      return Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Deferred.fail(stopped, new Closed({
        process: id,
        reason: (error as JournalError)._tag === "JournalError" ? (error as JournalError).reason : "crashed",
        message: error instanceof Error ? error.message : String(error)
      }))
    }),
    Effect.ensuring(Deferred.fail(stopped, new Closed({ process: id, reason: "unavailable", message: `"${id}" was stopped` }))),
    Effect.forkScoped
  )
  yield* Effect.forEach(abandoned, (key) => offer({ answers: key, message: undefined, aside: { refused: `Command ${key} was asked for and not answered, and the program as it is now no longer asks for it` } }).pipe(Effect.ignore, Effect.forkScoped), { discard: true })

  const allRows = (after: number): Stream.Stream<Row, JournalError> =>
    rowsAfter(journal, id, after)
  const until = (ready: (saved: Saved) => boolean) =>
    Effect.raceFirst(Stream.runHead(Stream.filter(SubscriptionRef.changes(current), ready)), Deferred.await(stopped))
  const send: Process<C>["send"] = (message, options) => {
    if (!takes(message)) return Effect.fail(new Refused({ process: id, message: `"${definition.name}" does not take ${JSON.stringify(message)}` }))
    return Effect.map(offer({ message, id: options?.id }), (receipt) => receipt.events as ReadonlyArray<EventsOf<C>>)
  }
  const process: Process<C> = {
    id, program, send, saved: current,
    ask: (message, options) => Effect.gen(function*() {
      if (!takes(message)) return yield* new Refused({ process: id, message: `"${definition.name}" does not take ${JSON.stringify(message)}` })
      const { seq } = yield* offer({ message, id: options?.id })
      yield* until((saved) => ![...saved.waiting.values()].some((wait) => wait.cause === seq))
      const events: Array<unknown> = []
      yield* Stream.runForEach(allRows(seq - 1), (row) => entryOf(row).cause !== seq ? Effect.void :
        Effect.map(eventsOf(row), (said) => { events.push(...said) })
      ).pipe(Effect.catchTag("JournalError", (error) => Effect.fail(new Closed({ process: id, reason: "unavailable", message: error.message }))))
      return events as ReadonlyArray<EventsOf<C>>
    }),
    model: Effect.map(SubscriptionRef.get(current), (saved) => saved.model as ModelOf<C>),
    events: (after = 0) => Stream.unwrap(Effect.sync(() => {
      let last = after
      return SubscriptionRef.changes(current).pipe(
        Stream.flatMap(() => Stream.suspend(() => allRows(last))),
        Stream.mapEffect((row) => Effect.gen(function*() {
          last = row.seq
          return yield* Effect.forEach(entryOf(row).events ?? [], (json) => Effect.map(decode(definition.events, json).pipe(unreadable(`an event of step ${row.seq}`)), (event) => ({ seq: row.seq, event: event as EventsOf<C> })))
        })),
        Stream.flattenIterable
      )
    })),
    refusals: Stream.runCollect(allRows(0)).pipe(Effect.map((rows) => [...rows].flatMap((row) => {
      const { refused } = entryOf(row)
      return refused === undefined ? [] : [{ seq: row.seq, refused }]
    }))),
    retry: (seq) => Effect.gen(function*() {
      const [row] = yield* journal.read(id, seq - 1)
      const entry = row === undefined ? undefined : entryOf(row)
      if (row?.seq !== seq || entry?.refused === undefined || entry.message === undefined)
        return yield* new Refused({ process: id, message: `step ${seq} of "${id}" put no message aside` })
      const message = yield* Effect.try({ try: () => decodeMessage(entry.message), catch: (error) => new Refused({ process: id, message: String((error as Error).message) }) })
      return (yield* offer({ message, id: `retry-${seq}` })).events as ReadonlyArray<EventsOf<C>>
    }),
    waiting: Effect.map(SubscriptionRef.get(current), (saved) => [...saved.waiting.keys()]),
    idle: Effect.asVoid(until((saved) => saved.waiting.size === 0)),
    closed: Deferred.await(stopped),
    deliver: (message, from, refused) => offer({ message, from, encoded: true, aside: refused === undefined ? undefined : { refused } }).pipe(Effect.catchTag("Refused", Effect.die), Effect.asVoid)
  }
  return process
}) as never

const asked = ({ command, key }: Outside.Ask) => ({ key, name: command.name, ...(command.groupKey === undefined ? undefined : { group: command.groupKey }) })

/** The Commands that a step cuts: those it interrupts, and the earlier runs of a `switch` Command's group. */
const cut = (waiting: ReadonlyMap<string, Waiting>, { asks, interrupts }: Stepped): ReadonlyArray<string> =>
  [...waiting].flatMap(([key, { group, name }]) =>
    interrupts.some((each) => each.name === name && (each.groupKey === undefined || each.groupKey === group)) ||
      asks.some(({ command }) => command.mode === "switch" && command.name === name && command.groupKey === group) ? [key] : [])

// ---- Connections ------------------------------------------------------------------------------------------------

type Tagged = { readonly _tag: string }
/** For each event of the sender, the messages of the receiver that can take its fields. */
export type Routes<From extends Program, To extends Program> = {
  readonly [E in Extract<EventsOf<From>, Tagged> as E["_tag"]]?: {
    [M in Extract<ReceivesOf<To>, Tagged> as M["_tag"]]: Omit<E, "_tag"> extends Omit<M, "_tag"> ? M["_tag"] : never
  } extends infer Fits ? Fits[keyof Fits] : never
}

/** The tags of a tagged union's schema. */
const tagsOf = (schema: Schema.Top): ReadonlySet<string> => {
  const flat = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => SchemaAST.isUnion(ast) ? ast.types.flatMap(flat) : [ast]
  const members = flat(schema.ast)
  return new Set(members.flatMap((ast) => {
    const tag = SchemaAST.isObjects(ast) ? ast.propertySignatures.find((each) => each.name === "_tag")?.type : undefined
    return tag !== undefined && SchemaAST.isLiteral(tag) ? [String(tag.literal)] : []
  }))
}

/** Where a connection reads from: a process of this machine, or the name of one that runs elsewhere on this storage. */
export type Source<C extends Program> = Process<C> | { readonly id: string; readonly program: C }

/**
 * Carries events of one process to another as messages: `connect(notes, brief, { found: "heard" })`. The message is the
 * event under another tag. The sender's journal is the outbox, and the receiver saves its place with each step, so an
 * event is one step of the receiver, whichever of the two stops.
 */
export const connect = <From extends Program, To extends Program>(
  from: Source<From>, to: Process<To>, routes: Routes<From, To>, options: { readonly every?: "10 millis" | "1 second" } = {}
): Effect.Effect<void, never, Journal | Scope.Scope> => Effect.gen(function*() {
  const journal = yield* Journal
  const known = tagsOf(from.program.definition.events)
  const named = routes as Record<string, string | undefined>
  const saved = yield* SubscriptionRef.get(to.saved)
  const wires = Object.entries(named).map(([event, message]) => `${event}->${message}`)
  let born: number | undefined
  // Each route keeps its own place, so a new one hears the past and the others do not hear it again.
  let last = Math.min(...wires.map((wire) => (saved.cursors.get(wireOf({ process: from.id, wire }))?.seq ?? 1) - 1))
  const carry = Stream.unwrap(Effect.gen(function*() {
    if (born === undefined) {
      const [first] = yield* journal.read(from.id, 0)
      if (first === undefined) return Stream.empty
      born = entryOf(first).at
      if ([...saved.cursors.values()].some((cursor) => cursor.process === from.id && cursor.born !== born)) last = 0
    }
    return rowsAfter(journal, from.id, last)
  })).pipe(Stream.runForEach((row) => Effect.gen(function*() {
    for (const [index, event] of (entryOf(row).events ?? []).entries()) {
      const tag = (event as Tagged)._tag
      const message = Object.hasOwn(named, tag) ? named[tag] : undefined
      const origin = { process: from.id, born: born!, wire: `${tag}->${message ?? ""}`, seq: row.seq, index }
      if (message !== undefined) yield* to.deliver({ ...(event as object), _tag: message }, origin)
      // An event under a name the sender no longer has would be lost without a word. It is put aside, and seen.
      else if (!known.has(tag)) yield* to.deliver(null, origin, `"${from.id}" said "${tag}" in step ${row.seq}, and "${from.program.definition.name}" has no such event any more. Add a route for "${tag}"`)
    }
    last = row.seq
  })))
  const wake = "saved" in from ? Stream.map(SubscriptionRef.changes(from.saved), () => undefined) : Stream.fromSchedule(Schedule.spaced(options.every ?? "1 second"))
  yield* Stream.runForEach(Stream.concat(Stream.succeed(undefined), wake as Stream.Stream<undefined>), () => carry).pipe(
    Effect.retry({ schedule: Schedule.spaced("200 millis"), while: (error) => error._tag === "JournalError" }),
    Effect.catchTag("Closed", () => Effect.void),
    Effect.orDie,
    Effect.forkScoped
  )
})
