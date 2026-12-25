/**
 * One process on the Ledger: which streams it has, what one entry holds, and who owns it. Everything here asks for the
 * `RemoteLedger` alone, so it runs wherever the product's own journal runs.
 *
 * - `inbox/<id>`: one entry for each message, under the message's id. Once it is there, the sender may go.
 * - `steps/<id>`: one entry for each step. Every append names the revision it expects, so a second live copy cannot write.
 * - `snapshots/<id>`: all states at one step, in chunks. The newest step entry says where the newest snapshot is,
 *   and each chunk has its print. A snapshot that is gone or does not fit its prints is left aside, and the steps are read
 *   from the first.
 *
 * It differs from the ledger candidate in how it opens: `look` only reads, and `claim` makes the first write.
 */
import { EntryId, type Entry, type Failure, RemoteLedger, Revision } from "@kalfa/ledger"
import { type Duration, Effect, Option, Result, Schema, Semaphore, Stream } from "effect"
import * as Patch from "../../../candidates/ledger/kalfa/Patch.ts"
import { Answer } from "../../../candidates/ledger/kalfa/Tool.ts"

type Json = Schema.Json

/** The store could not answer. What was sent may or may not be kept: opening again reads the truth. */
export class Unavailable extends Schema.TaggedError<Unavailable>("@kalfa/program/Store/Unavailable")("Unavailable", {
  cause: Schema.Defect()
}) {}

/** Another copy opened this process since. The newest open owns it, so nothing of this write was kept. */
export class TakenOver extends Schema.TaggedError<TakenOver>("@kalfa/program/Store/TakenOver")("TakenOver", {
  process: Schema.String
}) {}

/** Where the newest snapshot is: it holds all up to step entry `at`, in `chunks` entries from revision `from`. */
const Base = Schema.Struct({ at: Schema.Int, from: Schema.Int, chunks: Schema.Int })
type Base = typeof Base.Type

/** `cursor` is the last inbox entry that was handled, once this entry is kept. */
const Renamed = Schema.Record(Schema.String, Schema.String)
type Renamed = typeof Renamed.Type
/** `renamed` is every old name of a state and its name now. */
const always = { cursor: Schema.Int, base: Schema.optionalKey(Base), renamed: Schema.optionalKey(Renamed) }
const Changes = Schema.Array(Schema.Struct({ state: Schema.String, patch: Patch.Patch }))
export type Changes = typeof Changes.Type
const Said = Schema.Struct({ tag: Schema.String, event: Schema.Json })
const wrote = {
  ...always,
  changes: Changes,
  events: Schema.Array(Said),
  /** What the step answered to the one who sent its message. Nobody who listens to events hears it. */
  reply: Schema.optionalKey(Schema.Json)
}
const Record = Schema.Union([
  /** `changes` are the first values of states that are new to this process. */
  Schema.TaggedStruct("opened", { ...always, changes: Changes, program: Schema.String, args: Schema.Json }),
  /** One message, handled. */
  Schema.TaggedStruct("step", wrote),
  /** A step from background work: no message is used up. */
  Schema.TaggedStruct("own", wrote),
  /** A message whose step failed with a typed error. */
  Schema.TaggedStruct("failed", { ...always, error: Schema.Json }),
  /** A message whose step was refused, not by its own code. */
  Schema.TaggedStruct("refused", { ...always, reason: Schema.String }),
  /** The answer to outside work of the step for the message after `cursor`. */
  Schema.TaggedStruct("answer", { ...always, use: Schema.String, answer: Answer })
])
export type Record = typeof Record.Type
type Without<R> = R extends unknown ? Omit<R, "base" | "renamed"> : never
export type NewRecord = Without<Record>

const Snapshot = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))
const isRecord = Schema.is(Record)
const isChunk = Schema.is(Schema.Struct({ text: Schema.String, print: Schema.Int }))

const revision = (n: number) => Revision.make(n)
const zero = revision(0)
/** No stream gets there, so an append that expects it is refused, and the refusal says where the head is. */
const nowhere = revision(Number.MAX_SAFE_INTEGER)

const recordOf = (entry: Entry): Record => {
  const body = { ...(entry.body as object), _tag: entry.type }
  if (!isRecord(body)) throw new Error(`${entry.stream} holds an entry that is no step, at ${entry.revision}`)
  return body
}

export interface Settings {
  /** How long a reader goes with no word from the store before it looks again: another program may have written. */
  readonly recheck: Duration.Input
  /** A snapshot is taken when the steps since the last one weigh more than it, and at least this many characters. */
  readonly snapshot: number
}
export const defaults: Settings = { recheck: "1 second", snapshot: 65_536 }

const CHUNK = 400_000

export const make = (id: string, settings: Settings) =>
  Effect.gen(function*() {
    const ledger = yield* RemoteLedger
    const [inbox, steps, snapshots] = [`inbox/${id}`, `steps/${id}`, `snapshots/${id}`]
    const failed = (cause: Failure | { readonly _tag: string }) => new Unavailable({ cause })

    const headOf = (stream: string) =>
      ledger.append(stream, EntryId.make("head"), { type: "head", body: null }, { expectedRevision: nowhere }).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            error._tag === "RevisionConflict" ? Effect.succeed(error.actual as number) : Effect.fail(failed(error)),
          onSuccess: () => Effect.die(new Error("a question to the store was kept as an entry"))
        })
      )
    const entryAt = (stream: string, at: number) =>
      Stream.runHead(ledger.read(stream, revision(at - 1))).pipe(
        Effect.mapError(failed),
        Effect.map(Option.getOrThrow)
      )

    /** Every entry after `after`, then each new one, also those that another program writes. */
    const tail = (stream: string, after: number): Stream.Stream<Entry, Unavailable> =>
      Stream.paginate(revision(after), (from) =>
        Effect.gen(function*() {
          const found = yield* Stream.runCollect(Stream.take(ledger.read(stream, from), 256))
          const last = found.at(-1)
          if (last !== undefined) return [found, Option.some(last.revision)] as const
          yield* Effect.timeoutOption(ledger.wait(stream, from), settings.recheck)
          return [found, Option.some(from)] as const
        }).pipe(Effect.mapError(failed)))

    /** How the message at inbox revision `at` ended. The cursor only grows, so this looks at a few entries only. */
    const outcomeOf = (at: number) =>
      Effect.gen(function*() {
        let [low, high] = [1, yield* headOf(steps)]
        if (high === 0 || recordOf(yield* entryAt(steps, high)).cursor < at) return undefined
        while (low < high) {
          const middle = Math.floor((low + high) / 2)
          if (recordOf(yield* entryAt(steps, middle)).cursor < at) low = middle + 1
          else high = middle
        }
        return { record: recordOf(yield* entryAt(steps, low)), at: low }
      })

    /** Waits for the outcome, whichever copy brings it. */
    const waitFor = (at: number) =>
      Effect.gen(function*() {
        while (true) {
          const outcome = yield* outcomeOf(at)
          if (outcome !== undefined) return outcome
          const head = yield* headOf(steps)
          yield* Effect.timeoutOption(ledger.wait(steps, revision(head)), settings.recheck).pipe(Effect.mapError(failed))
        }
      })

    const accept = (messageId: string, input: string, payload: Json) =>
      ledger.append(inbox, EntryId.make(messageId), { type: input, body: payload }).pipe(
        Effect.catch((error) =>
          error._tag === "IdReused"
            ? Effect.die(new Error(`the message ${messageId} to ${id} was sent before with another content`))
            : Effect.fail(failed(error))
        ),
        Effect.map((placed) => placed.revision as number)
      )

    /** Reads what the process holds, and writes nothing: an older copy that runs goes on. */
    const look = (program: string, args: Json) =>
      Effect.gen(function*() {
        const owner = crypto.randomUUID()
        let head = yield* headOf(steps)
        const last = head === 0 ? undefined : recordOf(yield* entryAt(steps, head))
        const birth = head === 0 ? undefined : recordOf(yield* entryAt(steps, 1))
        if (birth !== undefined && (birth._tag !== "opened" || birth.program !== program)) {
          return yield* Effect.die(new Error(`${id} is not a process of ${program}`))
        }
        if (birth !== undefined && !Patch.same((birth as { readonly args: Json }).args, args)) {
          return yield* Effect.die(new Error(`${id} was started with other arguments, and they stand for its whole life`))
        }

        let base = last?.base
        let renamed: Renamed = last?.renamed ?? {}
        const states = new Map<string, Json>()
        let snapshotSize = 0
        if (base !== undefined) {
          const chunks = yield* ledger.read(snapshots, revision(base.from - 1)).pipe(
            Stream.take(base.chunks),
            Stream.filterMap(({ body }) => isChunk(body) && Patch.print(body.text) === body.print ? Result.succeed(body.text) : Result.failVoid),
            Stream.runCollect,
            Effect.mapError(failed)
          )
          const text = chunks.join("")
          // A snapshot is a copy, and the steps decide. One that is not what was written is left aside.
          if (chunks.length === base.chunks) {
            snapshotSize = text.length
            const held = yield* Effect.orDie(Schema.decodeUnknownEffect(Snapshot)(text))
            for (const [state, value] of Object.entries(held)) states.set(state, value)
          } else {
            yield* Effect.logWarning(`${id}: the snapshot is not what was written, so every step is read`)
            base = undefined
          }
        }
        const answers = new Map<string, Answer>()
        let since = 0
        const take = (record: NewRecord) => {
          if (record._tag === "answer") answers.set(record.use, record.answer)
          if (record._tag === "step" || record._tag === "failed" || record._tag === "refused") answers.clear()
          if (record._tag === "opened") {
            for (const [old, now] of Object.entries((record as { readonly renamed?: Renamed }).renamed ?? {})) {
              const value = states.get(old)
              if (value === undefined) continue
              states.delete(old)
              states.set(now, value)
            }
          }
          if (record._tag !== "step" && record._tag !== "own" && record._tag !== "opened") return
          for (const { patch, state } of record.changes) {
            const value = Patch.apply(patch, states.get(state))
            if (value === undefined) states.delete(state)
            else states.set(state, value)
          }
        }
        if (head > 0) {
          yield* ledger.read(steps, revision(base?.at ?? 0)).pipe(
            Stream.takeWhile((entry) => entry.revision <= head),
            Stream.runForEach((entry) =>
              Effect.sync(() => {
                since += JSON.stringify(entry.body).length
                take(recordOf(entry))
              })
            ),
            Effect.mapError(failed)
          )
        }

        const turn = yield* Semaphore.make(1)
        /** After one failed write nobody knows where the head is, so this life writes nothing more. */
        let lost: Unavailable | TakenOver | undefined
        const lose = <E extends Unavailable | TakenOver>(error: E): Effect.Effect<never, E> => {
          lost = error
          return Effect.fail(error)
        }
        /** One entry, kept only if no other copy opened the process. Memory changes after it is kept. */
        const append = (name: string, record: NewRecord): Effect.Effect<number, Unavailable | TakenOver | TooBig> =>
          Effect.suspend(() => {
            if (lost !== undefined) return Effect.fail(lost)
            const { _tag: type, ...rest } = record
            const names = Object.keys(renamed).length === 0 ? {} : { renamed }
            const body = { ...rest, ...(base === undefined ? {} : { base }), ...names } as unknown as Json
            return ledger.append(steps, EntryId.make(name), { type, body }, { expectedRevision: revision(head) }).pipe(
              Effect.catch((error): Effect.Effect<never, Unavailable | TakenOver | TooBig> => {
                if (error._tag === "TooBig") return Effect.fail(new TooBig())
                // A newer owner that did the same step has kept it under the same id.
                if (error._tag === "RevisionConflict" || error._tag === "IdReused") return lose(new TakenOver({ process: id }))
                return lose(failed(error))
              }),
              Effect.flatMap((placed): Effect.Effect<number, TakenOver> => {
                // The same id with the same body: the newer owner's entry, not ours.
                if (placed.revision !== head + 1) return lose(new TakenOver({ process: id }))
                head += 1
                since += JSON.stringify(body).length
                take({ ...record, ...names } as NewRecord)
                return Effect.succeed(head)
              })
            )
          }).pipe(turn.withPermit, Effect.uninterruptible)

        /** Keeps all states in one place when the steps since the last time weigh more. A failure only delays it. */
        const snapshot = Effect.gen(function*() {
          if (since <= Math.max(settings.snapshot, snapshotSize)) return
          const [text, at] = [JSON.stringify(Object.fromEntries(states)), head]
          since = 0
          const from = yield* headOf(snapshots)
          const chunks = Math.ceil(text.length / CHUNK)
          for (let i = 0; i < chunks; i++) {
            const part = text.slice(i * CHUNK, (i + 1) * CHUNK)
            yield* ledger.append(
              snapshots,
              EntryId.make(`${owner}:${at}.${i}`),
              { type: "chunk", body: { text: part, print: Patch.print(part) } },
              { expectedRevision: revision(from + i) }
            )
          }
          base = { at, from: from + 1, chunks }
          snapshotSize = text.length
        }).pipe(Effect.catch((error) => Effect.logWarning(`${id}: no snapshot was taken`, error)))

        return {
          cursor: last?.cursor ?? 0,
          states: states as ReadonlyMap<string, Json>,
          answers: answers as ReadonlyMap<string, Answer>,
          renamed,
          append,
          /** The first write. From here on no older copy can write. It fails when another copy wrote since the look. */
          claim: (changes: Changes, names: Renamed) =>
            Effect.suspend(() => {
              renamed = names
              return append(`open:${owner}`, { _tag: "opened", cursor: last?.cursor ?? 0, program, args, changes })
            }),
          snapshot
        }
      })

    return {
      accept,
      look,
      outcomeOf,
      waitFor,
      messages: (after: number) => tail(inbox, after),
      /** Every event with the place it has for good. */
      said: (after: number) =>
        Stream.flatMap(tail(steps, after), (entry) => {
          const record = recordOf(entry)
          const events = record._tag === "step" || record._tag === "own" ? record.events : []
          return Stream.fromIterable(events.map((said, index) => ({ ...said, revision: entry.revision as number, index })))
        })
    }
  })

/** One step is more than one entry may hold. */
export class TooBig extends Schema.TaggedError<TooBig>("@kalfa/program/Store/TooBig")("TooBig", {}) {}
