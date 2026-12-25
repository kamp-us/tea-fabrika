/**
 * A connection carries one event of one process to one input of another.
 *
 * It reads the event from the sender's saved steps and puts it into the receiver's inbox, under an id made of the
 * event's place. So a receiver that is down loses nothing, and an event carried twice is handled once.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger"
import { Effect, Option, Schedule, Schema, type Scope, Stream } from "effect"
import type * as Process from "./Process.ts"
import type * as Program from "../../../candidates/ledger/kalfa/Program.ts"

/**
 * The inputs of a program that take an event as it is.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type InputFor<P extends Program.Any, Event> = {
  [K in keyof Program.Payloads<P> & string]: Event extends Program.Payloads<P>[K] ? K : never
}[keyof Program.Payloads<P> & string]

/** After how many events the connection notes how far it is. A stop carries at most these again. */
const NOTE = 64

/**
 * Connects an event to an input, until the scope closes. Every event is delivered once, from the first one the sender
 * ever emitted. An event the receiver's code cannot take is refused on the receiver's record, and the next one goes on.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  From extends Program.Any,
  const Tag extends keyof From["events"] & string,
  To extends Program.Any
>(options: {
  readonly from: Process.Process<From>
  readonly event: Tag
  readonly to: Process.Process<To>
  readonly input: NoInfer<InputFor<To, Program.Event<From, Tag>>>
}): Effect.Effect<void, never, Scope.Scope | RemoteLedger> =>
  Effect.gen(function*() {
    const { event, from, input, to } = options
    const ledger = yield* RemoteLedger
    const stream = `connections/${from.id}.${event}/${to.id}.${input}`
    const inputs: Program.Any["inputs"] = { ...to.program.inputs, ...to.program.merged }
    const out = Schema.toCodecJson(from.program.events[event]!) as unknown as Schema.Codec<any, any>
    const into = Schema.toCodecJson(inputs[input]!) as unknown as Schema.Codec<any, any>
    const carry = Effect.gen(function*() {
      const noted = yield* Stream.runLast(ledger.read(stream, Revision.make(0)))
      let after = Option.match(noted, { onNone: () => 0, onSome: (entry) => entry.body as number })
      let carried = 0
      yield* from.store.said(after).pipe(
        Stream.filter((said) => said.tag === event),
        Stream.runForEach(Effect.fnUntraced(function*(said) {
          // What cannot be read here is handed on as it is: the receiver refuses it, and that is on record.
          const payload = yield* Schema.decodeUnknownEffect(out)(said.event).pipe(
            Effect.flatMap(Schema.encodeUnknownEffect(into)),
            Effect.orElseSucceed(() => said.event)
          )
          yield* to.store.accept(`event:${from.id}.${said.revision}.${said.index}:${input}`, input, payload as Schema.Json)
          if (++carried % NOTE === 0) {
            // All events of the steps before this one are carried for sure.
            after = said.revision - 1
            yield* Effect.ignore(ledger.append(stream, EntryId.make(`at:${after}`), { type: "at", body: after }))
          }
        }))
      )
    })
    yield* carry.pipe(
      Effect.tapError((error) => Effect.logWarning(`${stream} stopped for now`, error)),
      Effect.retry(Schedule.spaced("1 second")),
      Effect.orDie,
      Effect.forkScoped
    )
  })
