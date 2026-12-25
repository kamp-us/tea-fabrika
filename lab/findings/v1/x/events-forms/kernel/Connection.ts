/**
 * A connection carries one event of one process to one input of another.
 *
 * It reads the event from the sender's saved steps and puts it into the receiver's inbox, under an id made of the event's
 * place. So a receiver that is down loses nothing, and an event carried twice is handled once.
 */
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger"
import { Cause, Effect, Exit, Schedule, Schema, type Scope, Stream } from "effect"
import { codec } from "./Construction.ts"
import type * as Process from "./Process.ts"
import type * as Program from "./Program.ts"

type Json = Schema.Json

/** The inputs of a program that take an event as it is. */
export type InputFor<P extends Program.Any, Event> = {
  [K in keyof Program.Payloads<P> & string]: Event extends Program.Payloads<P>[K] ? K : never
}[keyof Program.Payloads<P> & string]

/** After how many of the sender's steps the connection notes how far it is. A stop reads at most these again. */
const NOTE = 64
const isNote = Schema.is(Schema.Struct({ from: Schema.String, at: Schema.Int }))

/**
 * Connects an event to an input, until the scope closes. `name` is its identity, in letters, digits, `-`, `_` and `.`: under the same name it goes on where it was,
 * also when the event or the input got another name since. A new one starts with the next event, or with the first if asked.
 *
 * An event that the receiver cannot take is refused on the receiver's record, and the next one goes on.
 */
export const make = <From extends Program.Any, const Tag extends keyof From["events"] & string, To extends Program.Any>(
  name: string,
  options: {
    readonly from: Process.Process<From>
    readonly event: Tag
    readonly to: Process.Process<To>
    readonly input: NoInfer<InputFor<To, From["events"][Tag]["Type"]>>
    readonly since?: "now" | "first" | undefined
  }
): Effect.Effect<void, never, Scope.Scope | RemoteLedger> =>
  Effect.gen(function*() {
    const { event, from, input, to } = options
    const ledger = yield* RemoteLedger
    if (!/^[\w.-]+$/.test(name)) return yield* Effect.die(new Error(`a connection cannot be named "${name}": use letters, digits, "-", "_" and "."`))
    const stream = `connections/${to.id}/${name}`
    const out = codec(from.program.events[event]!)
    const into = codec((to.program.inputs as Program.Any["inputs"])[input]!)
    const again = { schedule: Schedule.spaced("1 second") }
    const notes = Stream.runLast(ledger.read(stream, Revision.make(0)))
    const note = (id: string, at: number, options?: { readonly expectedRevision: Revision }) =>
      ledger.append(stream, EntryId.make(id), { type: "at", body: { from: from.id, at } }, options)
    // The place it starts from is kept before it carries anything. The first one kept stands, also after a lost answer.
    const place = Effect.gen(function*() {
      const last = yield* notes
      if (last._tag === "Some") return last.value.body
      const at = options.since === "first" ? 0 : yield* from.store.place
      yield* note("made", at, { expectedRevision: Revision.make(0) }).pipe(
        Effect.catchIf((error) => error._tag === "RevisionConflict" || error._tag === "IdReused", () => Effect.void))
      return { from: from.id, at } as Json
    })
    const first = yield* Effect.orDie(Effect.retry(place, again))
    if (!isNote(first) || first.from !== from.id) return yield* Effect.die(new Error(`the connection "${name}" to ${to.id} carries another process's events: give this one its own name`))

    const carry = Effect.gen(function*() {
      const noted = yield* place
      let after = isNote(noted) ? noted.at : 0
      yield* from.store.said(after).pipe(
        Stream.runForEach(Effect.fnUntraced(function*({ at, events }) {
          for (const [index, said] of events.entries()) {
            if ((from.program.renamed[said.tag] ?? said.tag) !== event) continue
            // What cannot be read or taken here is handed on as it is and marked, so the receiver's record says that it was refused.
            const payload = yield* Schema.decodeUnknownEffect(out)(said.event).pipe(
              Effect.flatMap(Schema.encodeUnknownEffect(into)),
              Effect.tap(Schema.decodeUnknownEffect(into)),
              Effect.map((json) => json as Json),
              Effect.exit
            )
            const id = `event:${name}:${at}.${index}`
            yield* (Exit.isSuccess(payload)
              ? to.store.accept(id, "input", { input, payload: payload.value }, () => true)
              : to.store.accept(id, "unfit", { input, payload: said.event }, () => true)).pipe(
                Effect.catchTag("TooBig", () => to.store.accept(id, "unfit", { input, payload: null }, () => true)))
          }
          if (at - after < NOTE) return
          after = at
          yield* Effect.ignore(note(`at:${at}`, at))
        }))
      )
    })
    yield* carry.pipe(
      Effect.tapError((error) => Effect.logWarning(`${stream} stopped for now`, error)),
      Effect.retry(again),
      Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`${stream} has ended, and carries nothing more`, cause))),
      Effect.forkScoped
    )
  })
