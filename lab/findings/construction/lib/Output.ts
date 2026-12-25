/** An output: a named value anyone can read from what is saved. Reading it is no message and no step, and leaves nothing on record. */
import { Effect, Schema } from "effect"
import { claiming } from "../kalfa/Names.ts"
import { type Process, type State, Step } from "../kalfa/index.ts"

export const make = <S extends Schema.Codec<any, any>>(name: string, schema: S) => ({
  /** Says, while the program is constructed, how the value is read from its states. An effect that writes does not compile here. */
  from: (read: Effect.Effect<S["Type"], never, State.CurrentProcess>): Effect.Effect<void, never, Step.Self> =>
    Step.Self.use(() =>
      claiming((names) => void names.outputs.set(name, Effect.flatMap(read, (value) => Effect.orDie(Schema.encodeUnknownEffect(Schema.toCodecJson(schema) as Schema.Codec<any, any>)(value))))) 
    ),
  read: (process: Process.Process<any>): Effect.Effect<S["Type"]> =>
    Effect.flatMap(process.output(name), (json) => Effect.orDie(Schema.decodeUnknownEffect(Schema.toCodecJson(schema) as Schema.Codec<any, any>)(json)))
})
