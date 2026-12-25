/**
 * One process on the product's Ledger. Everything here asks for the `RemoteLedger` alone.
 *
 * - `inbox/<id>`: every message, under an id that never changes: an input, an event of another process, an answer from
 *   outside. Once it is there, whoever brought it may go.
 * - `steps/<id>`: one record for each message, and one for each open. Every append names the place it expects, so a second live
 *   copy cannot write. This stream alone decides what happened.
 * - `snapshots/<id>`: a copy of all states at one place. One that is gone or damaged is left aside, and the steps are read.
 */
import { EntryId, type Entry, type Failure, RemoteLedger, Revision } from "@kalfa/ledger"
import { type Duration, Effect, Exit, Option, Result, Schema, Stream } from "effect"
import { type Known, Libraries, strict } from "./Construction.ts"
import * as Patch from "./Patch.ts"

type Json = Schema.Json

/** The store could not answer. What was sent may or may not be kept: asking again under the same id tells. */
export class Unavailable extends Schema.TaggedError<Unavailable>("@kalfa/lab/joined/Unavailable")("Unavailable", {
  cause: Schema.Defect()
}) {}
/** Another copy opened this process since. The newest open owns it, so nothing more is written here. */
export class TakenOver extends Schema.TaggedError<TakenOver>("@kalfa/lab/joined/TakenOver")("TakenOver", {
  process: Schema.String
}) {}
/** One step is more than one entry may hold. */
export class TooBig extends Schema.TaggedError<TooBig>("@kalfa/lab/joined/TooBig")("TooBig", {}) {}
/** What is saved is not of this program, or of a later kernel. */
export class Unreadable extends Schema.TaggedError<Unreadable>("@kalfa/lab/joined/Unreadable")("Unreadable", { reason: Schema.String }) {}

/** Where the newest snapshot is: it holds all up to step entry `at`, in `chunks` entries from revision `from`. */
const Base = Schema.Struct({ at: Schema.Int, from: Schema.Int, chunks: Schema.Int })
type Base = typeof Base.Type
/** `cursor` is the last inbox entry that was handled, once this one is kept. */
const always = { cursor: Schema.Int, base: Schema.optionalKey(Base) }
const Changes = Schema.Array(Schema.Struct({ state: Schema.String, patch: Patch.Patch }))
export type Changes = typeof Changes.Type
const Said = Schema.Struct({ tag: Schema.String, event: Schema.Json })
const known = { renamed: Schema.Record(Schema.String, Schema.String), versions: Schema.Record(Schema.String, Schema.Int), libraries: Libraries }
const Record = Schema.Union([
  /** A copy took the process over. `changes` are renames and migrations: with them they are done once. */
  Schema.TaggedStruct("opened", { ...always, ...known, owner: Schema.String, program: Schema.String, args: Schema.Json, changes: Changes }),
  /** One message, handled. */
  Schema.TaggedStruct("step", { ...always, changes: Changes, events: Schema.optionalKey(Schema.Array(Said)), reply: Schema.optionalKey(Schema.Json) }),
  /** A message whose handler failed with a typed error. */
  Schema.TaggedStruct("failed", { ...always, error: Schema.Json }),
  /** A message whose step was refused, not by its own code. A refused answer is kept with its request. */
  Schema.TaggedStruct("refused", { ...always, reason: Schema.String, changes: Schema.optionalKey(Changes) })
])
export type Record = typeof Record.Type
type Without<R> = R extends unknown ? Omit<R, "base"> : never
export type NewRecord = Without<Record>

const Snapshot = Schema.fromJsonString(Schema.Struct({ ...known, born: Schema.String, owner: Schema.String, states: Schema.Record(Schema.String, Schema.Json) }))
const readRecord = Schema.decodeUnknownExit(Record, strict)
const isChunk = Schema.is(Schema.Struct({ text: Schema.String, print: Schema.Int }))

const revision = (n: number) => Revision.make(n)
/** No stream gets there, so an append that expects it is refused, and the refusal says where the head is. */
const nowhere = revision(Number.MAX_SAFE_INTEGER)

const recordOf = (entry: Entry): Effect.Effect<Record, Unreadable> => {
  const exit = readRecord({ ...(entry.body as object), _tag: entry.type })
  return Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.fail(new Unreadable({ reason: `${entry.stream} holds a record this code cannot read, at ${entry.revision}. Was it written by a later one?` }))
}

export interface Settings {
  /** How long a reader goes with no word from the store before it looks again: another program may have written. */
  readonly recheck: Duration.Input
  /** A snapshot is taken when the steps since the last one weigh more than it, and at least this many characters. */
  readonly snapshot: number
}
export const defaults: Settings = { recheck: "1 second", snapshot: 65_536 }
const CHUNK = 400_000

export const make = Effect.fnUntraced(function*(id: string, settings: Settings) {
  const ledger = yield* RemoteLedger
  const [inbox, steps, snapshots] = [`inbox/${id}`, `steps/${id}`, `snapshots/${id}`]
  const failed = (cause: Failure | { readonly _tag: string }) => new Unavailable({ cause })

  const headOf = (stream: string) =>
    ledger.append(stream, EntryId.make("head"), { type: "head", body: null }, { expectedRevision: nowhere }).pipe(
      Effect.matchEffect({
        onFailure: (error) => error._tag === "RevisionConflict" ? Effect.succeed(error.actual as number) : Effect.fail(failed(error)),
        onSuccess: () => Effect.die(new Error("a question to the store was kept as an entry"))
      })
    )
  const recordAt = (at: number) =>
    Stream.runHead(ledger.read(steps, revision(at - 1))).pipe(Effect.mapError(failed), Effect.map(Option.getOrThrow), Effect.flatMap(recordOf))
  /** What is in a stream after a place, up to so many entries. */
  const some = (stream: string, after: number, limit = 256) =>
    Stream.runCollect(Stream.take(ledger.read(stream, revision(after)), limit)).pipe(Effect.mapError(failed))
  /** Waits until a stream is past a place, or for as long as nobody should trust the silence. */
  const moved = (stream: string, after: number) =>
    Effect.asVoid(Effect.timeoutOption(ledger.wait(stream, revision(after)), settings.recheck)).pipe(Effect.mapError(failed))
  /** Every entry after `after`, then each new one, also those that another program writes. */
  const tail = (stream: string, after: number): Stream.Stream<Entry, Unavailable> =>
    Stream.paginate(after, (from) =>
      Effect.gen(function*() {
        const found = yield* some(stream, from)
        if (found.length === 0) yield* moved(stream, from)
        return [found, Option.some((found.at(-1)?.revision as number | undefined) ?? from)] as const
      }))

  /** How the message at inbox place `at` ended. The cursor only grows, so this looks at a few entries only. */
  const outcomeOf = (at: number) =>
    Effect.gen(function*() {
      let [low, high] = [1, yield* headOf(steps)]
      if (high === 0 || (yield* recordAt(high)).cursor < at) return undefined
      while (low < high) {
        const middle = Math.floor((low + high) / 2)
        if ((yield* recordAt(middle)).cursor < at) low = middle + 1
        else high = middle
      }
      return yield* recordAt(low)
    })
  /** Waits for the outcome, whichever copy brings it. */
  const waitFor = (at: number) =>
    Effect.gen(function*() {
      while (true) {
        const outcome = yield* outcomeOf(at)
        if (outcome !== undefined) return outcome
        yield* moved(steps, yield* headOf(steps))
      }
    })

  /**
   * Takes a message in under its id, and gives its place. The same id again gives the same place and keeps nothing. With other
   * content, `same` decides whether it is the same message in an older form.
   */
  const accept = (messageId: string, type: string, body: Json, same: (earlier: Entry) => boolean): Effect.Effect<number, Unavailable | TooBig> =>
    ledger.append(inbox, EntryId.make(messageId), { type, body }).pipe(
      Effect.map((placed) => placed.revision as number),
      Effect.catch((error): Effect.Effect<number, Unavailable | TooBig> => {
        if (error._tag === "TooBig") return Effect.fail(new TooBig())
        if (error._tag !== "IdReused") return Effect.fail(failed(error))
        return Stream.runHead(Stream.filter(ledger.read(inbox, revision(0)), (entry) => entry.id === messageId)).pipe(
          Effect.mapError(failed),
          Effect.map(Option.getOrThrow),
          Effect.flatMap((earlier) =>
            same(earlier) ? Effect.succeed(earlier.revision as number) : Effect.die(new Error(`the message ${messageId} to ${id} was sent before with another content`)))
        )
      })
    )

  /** THE MEND (`x/replayed`): the place of a message that was taken in under this id, if any. It reads the inbox, and keeps nothing. */
  const placeOf = (messageId: string): Effect.Effect<number | undefined, Unavailable> =>
    Stream.runHead(Stream.filter(ledger.read(inbox, revision(0)), (entry) => entry.id === messageId)).pipe(
      Effect.mapError(failed),
      Effect.map((found) => (Option.isSome(found) ? (found.value.revision as number) : undefined))
    )

  /** What this copy holds of the steps. It reads on, and it writes only at the place it has read up to. */
  const open = (names: ReadonlyArray<string>, args: Json, onKept: (record: Record) => void) =>
    Effect.gen(function*() {
      const me: string = crypto.randomUUID()
      const states = new Map<string, Json>()
      let [head, cursor, owner, born, weight, snapshotSize] = [0, 0, "", me, 0, 0]
      let about: Known = { renamed: {}, versions: {}, libraries: {} }
      let base: Base | undefined

      const take = (record: Record) => {
        head += 1
        cursor = record.cursor
        if (record._tag === "opened") {
          if (owner === "") born = record.owner
          owner = record.owner
          about = { renamed: record.renamed, versions: record.versions, libraries: record.libraries }
        }
        if (record._tag !== "failed") {
          for (const { patch, state } of record.changes ?? []) {
            const value = Patch.apply(patch, states.get(state))
            if (value === undefined) states.delete(state)
            else states.set(state, value)
          }
        }
        onKept(record)
      }

      const last = yield* headOf(steps)
      if (last > 0) {
        const birth = yield* recordAt(1)
        if (birth._tag !== "opened" || !names.includes(birth.program)) return yield* new Unreadable({ reason: `${id} is a process of "${(birth as { readonly program?: string }).program}", and not of "${names[0]}"` })
        if (!Patch.same(birth.args, args)) return yield* new Unreadable({ reason: `${id} was started with other arguments, and they stand for its whole life` })
        base = (yield* recordAt(last)).base
        if (base !== undefined) {
          const chunks = yield* ledger.read(snapshots, revision(base.from - 1)).pipe(
            Stream.take(base.chunks),
            Stream.filterMap(({ body }) => isChunk(body) && Patch.print(body.text) === body.print ? Result.succeed(body.text) : Result.failVoid),
            Stream.runCollect,
            Effect.mapError(failed)
          )
          if (chunks.length === base.chunks) {
            const text = chunks.join("")
            const held = yield* Effect.mapError(Schema.decodeUnknownEffect(Snapshot)(text), (error) => new Unreadable({ reason: `the snapshot of ${id}: ${error.message}` }))
            for (const [state, value] of Object.entries(held.states)) states.set(state, value)
            about = { renamed: held.renamed, versions: held.versions, libraries: held.libraries }
            ;({ born, owner } = held)
            head = base.at
            snapshotSize = text.length
          } else {
            yield* Effect.logWarning(`${id}: the snapshot is not what was written, so every step is read`)
            base = undefined
          }
        }
      }

      /** Reads what is new. A copy that owned the process, and finds another owner, has lost it. */
      const readOn: Effect.Effect<void, Unavailable | TakenOver | Unreadable> = Effect.gen(function*() {
        while (true) {
          const found = yield* some(steps, head)
          if (found.length === 0) return
          for (const entry of found) {
            const record = yield* recordOf(entry)
            if (record._tag === "opened" && record.owner !== me && owner === me) return yield* new TakenOver({ process: id })
            weight += JSON.stringify(entry.body).length
            take(record)
          }
        }
      })
      yield* readOn

      /** One record at the next place. Memory changes after it is kept. It gives `false` when something else is there: read on first. */
      const append = (name: string, record: NewRecord): Effect.Effect<boolean, Unavailable | TooBig> => {
        const { _tag: type, ...rest } = record
        const body = { ...rest, ...(base === undefined ? {} : { base }) } as unknown as Json
        return ledger.append(steps, EntryId.make(name), { type, body }, { expectedRevision: revision(head) }).pipe(
          Effect.catch((error): Effect.Effect<undefined, Unavailable | TooBig> => {
            if (error._tag === "TooBig") return Effect.fail(new TooBig())
            // The same step was kept under the same id by a newer owner, or by this copy when its answer was lost.
            if (error._tag === "RevisionConflict" || error._tag === "IdReused") return Effect.succeed(undefined)
            return Effect.fail(failed(error))
          }),
          Effect.map((placed) => {
            if (placed === undefined || placed.revision !== head + 1) return false
            weight += JSON.stringify(body).length
            take(record as Record)
            return true
          }),
          Effect.uninterruptible
        )
      }

      /** Keeps all states in one place when the steps since the last time weigh more. A failure only delays it. */
      const snapshot = Effect.suspend(() => {
        if (weight <= Math.max(settings.snapshot, snapshotSize)) return Effect.void
        const [text, at] = [JSON.stringify({ ...about, born, owner, states: Object.fromEntries(states) }), head]
        weight = 0
        return Effect.gen(function*() {
          const from = yield* headOf(snapshots)
          const chunks = Math.ceil(text.length / CHUNK)
          for (let i = 0; i < chunks; i++) {
            const part = text.slice(i * CHUNK, (i + 1) * CHUNK)
            yield* ledger.append(snapshots, EntryId.make(`${me}:${at}.${i}`), { type: "chunk", body: { text: part, print: Patch.print(part) } }, { expectedRevision: revision(from + i) })
          }
          base = { at, from: from + 1, chunks }
          snapshotSize = text.length
        }).pipe(Effect.catch((error) => Effect.logWarning(`${id}: no snapshot was taken`, error)))
      })

      return {
        states: states as ReadonlyMap<string, Json>,
        cursor: () => cursor,
        /** A mark that tells this process from any other that had its id. */
        born: () => born,
        about: () => about,
        readOn,
        append,
        snapshot,
        /** Whether nothing was written since this copy read last. */
        isNewest: Effect.map(headOf(steps), (at) => at === head),
        /** The first write. From here on no older copy can write. */
        claim: (changes: Changes, next: Known) =>
          append(`open:${me}`, { _tag: "opened", cursor, ...next, owner: me, program: names[0]!, args, changes })
      }
    })

  return {
    accept,
    placeOf,
    open,
    outcomeOf,
    waitFor,
    /** Messages after a place, some at a time. None: there are none now. */
    messages: (after: number) => some(inbox, after, 64),
    message: moved.bind(undefined, inbox) as (after: number) => Effect.Effect<void, Unavailable>,
    /** The place of the newest step. */
    place: headOf(steps),
    /** The events of each step, with the place it has for good. A step that said nothing is there too, with none. */
    said: (after: number) =>
      Stream.map(tail(steps, after), ({ body, revision, type }) => ({
        at: revision as number,
        events: (type === "step" ? (body as { readonly events?: ReadonlyArray<typeof Said.Type> }).events : undefined) ?? []
      }))
  }
})
export type Store = Effect.Success<ReturnType<typeof make>>
