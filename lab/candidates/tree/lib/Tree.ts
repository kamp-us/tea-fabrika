/**
 * Runs the processes that the table says should run, carries the messages between them, and reports their ends.
 *
 * It keeps nothing itself. After a stop of the host, the table and each process's own journal say what to go on with.
 *
 * @stability experimental
 * @since 0.1.0
 */
import {
  Cause, Deferred, Effect, Exit, FiberMap, FiberSet, Latch, Layer, Option, Predicate, Queue, Schema, Scope, Stream
} from "effect"
import { Journal, Process, Program } from "../kalfa/index.ts"
import * as Life from "./Life.ts"
import { app, type Entry, entries, find, Installed, pidOf, Table, TableLayer } from "./Table.ts"

/**
 * The caller did not start this process, or nothing runs under the name.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class NotChild extends Schema.TaggedError<NotChild>("@kalfa/tree/Tree/NotChild")("NotChild", {
  name: Schema.String
}) {}

/**
 * How a start from the app ended.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Started =
  | { readonly _tag: "started"; readonly pid: string }
  | { readonly _tag: "taken" }
  | { readonly _tag: "not_started"; readonly reason: Life.Reason }

type SendError<P extends Program.Any> = P["error"]["Type"] | Life.NoProcess

/**
 * A running tree, as the app sees it.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Tree {
  /** Starts a process, and answers when it is ready. The same `id` again starts nothing and gets the first answer. */
  readonly start: <P extends Program.Any>(
    program: P,
    options: Life.StartOptions<P> & { readonly id?: string }
  ) => Effect.Effect<Started>
  /** Stops a process, and answers when it has ended. */
  readonly stop: (name: string) => Effect.Effect<void, NotChild>
  readonly signal: (pid: string, signal: "shutdown" | "kill") => Effect.Effect<void>
  readonly whereis: (name: string) => Effect.Effect<Option.Option<Life.Where>>
  /** Sends one message and waits for its step, across restarts of the process. */
  readonly send: <P extends Program.Any, const Tag extends keyof Program.Payloads<P> & string>(
    program: P,
    name: string,
    input: Tag,
    payload: Program.Payloads<P>[Tag],
    options?: { readonly id?: string }
  ) => Effect.Effect<ReadonlyArray<Program.Event<P>>, SendError<P>>
  /** What a process holds, running or not, by its key. */
  readonly saved: <P extends Program.Any>(program: P, key: string) => Effect.Effect<Process.Saved<P>, Journal.JournalError>
  /** Every process on record. */
  readonly ps: Effect.Effect<ReadonlyArray<Entry>>
  /** Fails when the store fails, or when another host has taken the tree over. This host then runs nothing more. */
  readonly failed: Effect.Effect<never, Journal.JournalError | Journal.TakenOver>
}

type ImplementationsOf<P extends Program.Any> = P extends Program.Any ? Program.Implementation<P["name"]> : never

interface Letter {
  readonly input: string
  readonly payload: unknown
  readonly id?: string | undefined
  readonly encoded: boolean
  readonly settled: Deferred.Deferred<ReadonlyArray<any>, any>
}
/** The end of the messages a stopping process still takes. */
const enough = "enough"

interface Box {
  readonly key: string
  readonly mail: Queue.Queue<Letter | typeof enough>
  /** The message in hand. A life that dies on it leaves it for the next life. */
  head: Letter | typeof enough | undefined
  /** How many of this process's events were carried on, since the host started. */
  forwarded: number
  /** Letters of this process that nobody has settled yet. */
  readonly out: Set<Letter>
  readonly changed: Latch.Latch
  hard: Deferred.Deferred<Life.Reason>
  stopping: boolean
}

interface Milestones {
  readonly ready: Deferred.Deferred<string>
  readonly ended: Deferred.Deferred<Life.Reason>
}

/** The host cannot go on with this life, though the program did nothing wrong. */
class Trouble extends Schema.TaggedError<Trouble>()("Trouble", {}) {}

const classOf = (defect: unknown): string =>
  Predicate.hasProperty(defect, "_tag") && typeof defect._tag === "string" ? defect._tag
  : defect instanceof Error ? defect.constructor.name
  : typeof defect

/**
 * Opens the tree. It goes on from what the journal holds, and runs until the scope closes.
 *
 * **Details**
 *
 * `programs` are the ones it can run. A process whose program is not among them waits, with its messages.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <const Programs extends ReadonlyArray<Program.Any>>(options: {
  readonly programs: Programs
  readonly id?: string
}): Effect.Effect<
  Tree,
  Journal.JournalError | Journal.TakenOver,
  Journal.Journal | Scope.Scope | Life.Directory | ImplementationsOf<Programs[number]>
> =>
  Effect.gen(function*() {
    const programs = new Map(options.programs.map((program) => [program.name, program]))
    const tableId = options.id ?? "table"
    const boxes = new Map<string, Box>()
    const broken = yield* Deferred.make<never, Journal.JournalError | Journal.TakenOver>()
    const context = yield* Effect.context<Journal.Journal>()
    const table = yield* Process.make(Table, { id: tableId }).pipe(
      Effect.provide(TableLayer.pipe(Layer.provide(Layer.succeed(Installed, {
        hears: (program, input) => programs.get(program)?.inputs[input] !== undefined
      }))))
    )
    const runners = yield* FiberMap.make<string>()
    const fibers = yield* FiberSet.make()

    /** The store failed under the tree itself. Nothing is lost by stopping: a new host goes on from the journal. */
    const breakDown = (error: Journal.JournalError | Journal.TakenOver): Effect.Effect<never> =>
      Deferred.fail(broken, error).pipe(
        Effect.andThen(Effect.forkDetach(FiberMap.clear(runners))),
        Effect.andThen(Effect.interrupt)
      )
    const isBroken = () => Deferred.isDoneUnsafe(broken)

    const report = (input: "asked" | "up" | "exited" | "drained", payload: any, id?: string) =>
      Effect.suspend(() => isBroken() ? Effect.interrupt : table.send(input, payload, id === undefined ? {} : { id })).pipe(
        Effect.catch((error) =>
          error._tag === "JournalError" || error._tag === "TakenOver" ? breakDown(error) : Effect.die(error)
        ),
        Effect.tap(() => reconcile)
      )

    const lookup = (key: string) => Effect.map(table.query(find({ key })), Option.getOrUndefined)

    // Messages. Each process has one box, and takes one letter at a time out of it.

    const boxOf = (key: string): Box => {
      const found = boxes.get(key)
      if (found !== undefined) return found
      const box: Box = {
        key,
        mail: Effect.runSync(Queue.unbounded<Letter | typeof enough>()),
        head: undefined,
        forwarded: 0,
        out: new Set(),
        changed: Latch.makeUnsafe(false),
        hard: Deferred.makeUnsafe(),
        stopping: false
      }
      boxes.set(key, box)
      return box
    }

    const post = (key: string, letter: Omit<Letter, "settled">, from?: Box): Letter => {
      const full: Letter = { ...letter, settled: Deferred.makeUnsafe() }
      const box = boxes.get(key)
      if (box === undefined) {
        Deferred.doneUnsafe(full.settled, Exit.fail(new Life.NoProcess({ name: key })))
        return full
      }
      from?.out.add(full)
      Queue.offerUnsafe(box.mail, full)
      return full
    }

    const settle = (letter: Letter, exit: Exit.Exit<ReadonlyArray<any>, any>) => {
      Deferred.doneUnsafe(letter.settled, exit)
      for (const box of boxes.values()) box.out.delete(letter)
    }

    /** Carries on what a process said and was not carried yet, in order. A request goes to the table, a message to its box. */
    const carry = Effect.fnUntraced(function*(box: Box, event: any, index: number) {
      if (index < box.forwarded) return
      if (event._tag === "asked") {
        const id = `${box.key}/${index}`
        const request = event.request as Life.Request
        if (request._tag === "send" && "key" in request.to) post(request.to.key, { input: request.input, payload: request.payload, id, encoded: true }, box)
        else yield* report("asked", { from: box.key, request }, id)
      }
      box.forwarded = index + 1
    }, Effect.uninterruptible)
    const forward = (box: Box, events: ReadonlyArray<any>) =>
      Effect.forEach(events, (event, index) => carry(box, event, index), { discard: true })

    // One life.

    const deliver = Effect.fnUntraced(function*(process: Process.Process<any>, letter: Letter) {
      const inputs = { ...process.program.inputs, ...process.program.merged }
      const schema = inputs[letter.input]
      const payload = schema === undefined ? Exit.fail("no such input") : letter.encoded
        ? yield* Effect.exit(Schema.decodeUnknownEffect(Schema.toCodecJson(schema))(letter.payload) as Effect.Effect<unknown, unknown>)
        : Exit.succeed(letter.payload)
      if (Exit.isFailure(payload)) {
        yield* Effect.logWarning(`${process.id} cannot read a message for "${letter.input}"`)
        return settle(letter, Exit.succeed([]))
      }
      const exit = yield* Effect.exit(
        (process.send as any)(letter.input, payload.value, { id: letter.id }) as Effect.Effect<ReadonlyArray<any>, any>
      )
      if (Exit.isSuccess(exit)) return settle(letter, exit)
      const failure = Option.getOrUndefined(Exit.findErrorOption(exit))
      if (failure === undefined) return yield* Effect.failCause(exit.cause as Cause.Cause<never>)
      if (failure instanceof Journal.JournalError) return yield* new Trouble()
      if (failure instanceof Journal.TakenOver) return yield* breakDown(failure)
      if (letter.encoded) yield* Effect.logWarning(`${process.id} refused "${letter.input}"`, failure)
      settle(letter, exit)
    })

    /** Runs one life to its end, and says why it ended. Its scope is closed by then, so nothing of it runs on. */
    const live = (box: Box, entry: Entry, program: Program.Any) =>
      Effect.scoped(Effect.gen(function*() {
        const process = (yield* Process.make(program, { id: entry.key, args: entry.args as never }).pipe(
          Effect.provideContext(context as never),
          Effect.catchTag("TakenOver", breakDown),
          Effect.catchTag("JournalError", () => new Trouble())
        )) as Process.Process<any>
        yield* process.events.pipe(
          Stream.zipWithIndex,
          Stream.runForEach(([event, index]) => carry(box, event, index)),
          Effect.forkScoped
        )
        yield* report("up", { key: entry.key, life: entry.life }, `${pidOf(entry)}/up`)
        while (!(yield* process.saved).ended) {
          const letter: Letter | typeof enough = box.head ?? (yield* Queue.take(box.mail))
          box.head = letter
          if (letter === enough) return { _tag: "shutdown" } as Life.Reason
          yield* deliver(process, letter)
          box.head = undefined
          // What this step asked for comes before the next message: it may have asked for its own end.
          yield* forward(box, (yield* process.saved).events)
        }
        return { _tag: "normal" } as Life.Reason
      }))

    const runner = Effect.fnUntraced(function*(box: Box) {
      while (true) {
        box.changed.closeUnsafe()
        const entry = yield* lookup(box.key)
        if (entry === undefined) break
        const program = programs.get(entry.program)
        if (entry.status === "down" || program === undefined) {
          yield* box.changed.await
          continue
        }
        const exit = yield* (entry.stop?.kill === true
          ? Effect.succeed(entry.stop.reason)
          : Effect.raceFirst(live(box, entry, program), Deferred.await(box.hard))).pipe(Effect.exit)
        if (isBroken()) return
        const failure = Exit.isFailure(exit) ? Exit.findErrorOption(exit) : Option.none()
        if (Option.isSome(failure)) {
          yield* Effect.sleep("1 second")
          continue
        }
        const reason: Life.Reason = Exit.isSuccess(exit)
          ? exit.value
          : { _tag: "defect", class: classOf(Cause.squash(exit.cause)) }
        const saved = yield* savedOf(program, box.key)
        // What it said comes before the news of its end.
        yield* forward(box, saved.events)
        yield* report("exited", {
          key: entry.key, life: entry.life, reason, last: saved.ended, handled: saved.handled
        }, `${pidOf(entry)}/exited`)
        box.hard = Deferred.makeUnsafe()
        box.stopping = false
      }
      // It ended for good. Nobody reads its box, and it is forgotten once its own letters have arrived.
      boxes.delete(box.key)
      for (const letter of [box.head, ...(yield* Queue.clear(box.mail))]) {
        if (letter !== undefined && letter !== enough) settle(letter, Exit.fail(new Life.NoProcess({ name: box.key })))
      }
      yield* Effect.forEach([...box.out], ({ settled }) => Effect.exit(Deferred.await(settled)), { discard: true })
      yield* report("drained", { key: box.key }, `${box.key}/drained`)
    })

    const savedOf = (program: Program.Any, key: string) =>
      Process.saved(program, { id: key }).pipe(
        Effect.provideContext(context),
        Effect.catch((error) => breakDown(error))
      )

    /** Makes what runs match what the table says. It runs after every step of the table. */
    const reconcile: Effect.Effect<void> = Effect.gen(function*() {
      for (const entry of yield* table.query(entries)) {
        if (entry.status !== "ended") boxOf(entry.key)
        const box = boxes.get(entry.key)
        if (box === undefined) continue
        // It must not start before the map has it: its first report reconciles again, and would start a second one.
        yield* FiberMap.run(runners, entry.key, runner(box), { onlyIfMissing: true, startImmediately: false })
        if (entry.stop?.kill === true) Deferred.doneUnsafe(box.hard, Exit.succeed(entry.stop.reason))
        else if (entry.stop !== undefined && !box.stopping) {
          box.stopping = true
          if (programs.get(entry.program)?.inputs.exit !== undefined) {
            const parent = Option.getOrUndefined(yield* table.query(find({ key: entry.parent })))
            post(entry.key, {
              input: "exit",
              payload: { ...(parent === undefined ? {} : { pid: pidOf(parent) }), reason: entry.stop.reason },
              id: `${pidOf(entry)}/stop`,
              encoded: true
            })
          }
          Queue.offerUnsafe(box.mail, enough)
          const { hard } = box
          yield* FiberSet.run(fibers, Effect.andThen(Effect.sleep(entry.within), Deferred.succeed(hard, { _tag: "killed" })))
        }
        yield* box.changed.open
      }
    })

    const where = (found: Entry): Life.Where => ({
      name: found.name,
      key: found.key,
      pid: pidOf(found),
      program: found.program,
      live: found.status === "live"
    })
    yield* Life.Directory.use((directory) =>
      directory.connect((by) => Effect.map(table.query(find(by)), Option.map(where)))
    )

    // Going on after a stop: first what each process said, then what the table told, then the processes themselves.
    const all = yield* table.query(entries)
    for (const entry of all) boxOf(entry.key)
    for (const entry of all) {
      const program = programs.get(entry.program)
      if (program !== undefined) yield* forward(boxOf(entry.key), (yield* savedOf(program, entry.key)).events)
    }
    const milestones = new Map<string, Milestones>()
    const milestonesOf = (key: string) => {
      const found = milestones.get(key) ?? { ready: Deferred.makeUnsafe(), ended: Deferred.makeUnsafe() }
      milestones.set(key, found)
      return found
    }
    let told = 0
    yield* table.events.pipe(
      Stream.runForEach((event) =>
        Effect.sync(() => {
          const id = `${tableId}/${told++}`
          if (event._tag === "told") post(event.to, { input: event.input, payload: event.payload, id, encoded: true })
          if (event._tag === "ready") Deferred.doneUnsafe(milestonesOf(event.key).ready, Exit.succeed(event.pid))
          if (event._tag === "ended") Deferred.doneUnsafe(milestonesOf(event.key).ended, Exit.succeed(event.reason))
        })
      ),
      Effect.forkScoped
    )
    yield* reconcile

    const failed = Deferred.await(broken)
    const orBroken = <A, E>(effect: Effect.Effect<A, E>) => Effect.raceFirst(effect, Effect.orDie(failed))

    const tree: Tree = {
      failed,
      ps: table.query(entries),
      whereis: (name) => Effect.map(table.query(find({ name })), (found) =>
        Option.filter(Option.map(found, where), ({ live }) => live)),
      saved: (program, key) => Effect.provideContext(Process.saved(program, { id: key }), context),
      signal: (pid, signal) =>
        orBroken(Effect.asVoid(report("asked", { from: app, request: { _tag: "signal", pid, signal } }))),
      start: (program, { id, ...options }) =>
        orBroken(Effect.gen(function*() {
          const request = yield* Life.startRequest(program, options as never)
          const events = yield* report("asked", { from: app, request }, id === undefined ? undefined : `app/${id}`)
          const answer = events.find((event) => event._tag === "accepted")
          if (answer === undefined || answer._tag !== "accepted") return { _tag: "taken" } as const
          const { ended, ready } = milestonesOf(answer.key)
          return yield* Effect.raceFirst(
            Effect.map(Deferred.await(ready), (pid) => ({ _tag: "started", pid }) as const),
            Effect.map(Deferred.await(ended), (reason) => ({ _tag: "not_started", reason }) as const)
          )
        })),
      stop: (name) =>
        orBroken(Effect.gen(function*() {
          const found = Option.getOrUndefined(yield* table.query(find({ name })))
          const events = yield* report("asked", { from: app, request: { _tag: "stop", name } })
          if (found === undefined || events.some((event) => event._tag === "refused")) return yield* new NotChild({ name })
          yield* Deferred.await(milestonesOf(found.key).ended)
        })),
      send: (program, name, input, payload, sendOptions) =>
        orBroken(Effect.gen(function*() {
          const found = Option.getOrUndefined(yield* table.query(find({ name })))
          if (found === undefined || found.program !== program.name) return yield* new Life.NoProcess({ name })
          return yield* Deferred.await(post(found.key, {
            input,
            payload,
            id: `app/${sendOptions?.id ?? crypto.randomUUID()}`,
            encoded: false
          }).settled)
        }))
    }
    return tree
  }) as never
