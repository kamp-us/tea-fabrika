/**
 * Outside work whose answer is kept: a step that runs again after a stop gets the answer and does not ask again.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Schema } from "effect"
import type { CurrentStep } from "./Step.ts"

type Saving = Schema.Codec<any, any>
type Json = Schema.Json

export const Answer = Schema.Union([Schema.Struct({ ok: Schema.Json }), Schema.Struct({ error: Schema.Json })])
export type Answer = typeof Answer.Type

/** @internal The answers of the running step. A use is known by its tool and what it asked, never by its place. */
export const Uses = Context.Reference<
  | ((tool: string, params: Json, run: (key: string) => Effect.Effect<Answer>) => Effect.Effect<Answer>)
  | undefined
>("@kalfa/program/Tool/Uses", { defaultValue: () => undefined })

/**
 * Declares a tool. `execute` gets the parameters and a key that is the same each time this use runs.
 *
 * A stop between the outside work and the moment its answer is kept runs `execute` again, with the same key. A defect
 * keeps no answer.
 */
export const make = <P extends Saving, R = never, S extends Saving = typeof Schema.Void, E extends Saving = typeof Schema.Never>(
  name: string,
  options: {
    readonly parameters: P
    readonly success?: S
    readonly error?: E
    readonly execute: (params: P["Type"], key: string) => Effect.Effect<S["Type"], E["Type"], R>
  }
) => {
  const params = Schema.toCodecJson(options.parameters)
  const success = Schema.toCodecJson(options.success ?? Schema.Void)
  const failure = Schema.toCodecJson(options.error ?? Schema.Never)
  const encode = (schema: Schema.Codec<any, any>, value: unknown) =>
    Effect.orDie(Schema.encodeUnknownEffect(schema)(value)) as Effect.Effect<Json>
  return (input: P["Type"]): Effect.Effect<S["Type"], E["Type"], R | CurrentStep> =>
    Effect.gen(function*() {
      const uses = yield* Uses
      if (uses === undefined) return yield* Effect.die(new Error(`tool ${name} was used outside a step`))
      const context = yield* Effect.context<R>()
      const answer = yield* uses(name, yield* encode(params, input), (key) =>
        Effect.matchEffect(options.execute(input, key), {
          onSuccess: (value) => Effect.map(encode(success, value), (ok): Answer => ({ ok })),
          onFailure: (error) => Effect.map(encode(failure, error), (error): Answer => ({ error }))
        }).pipe(Effect.provideContext(context)))
      if ("ok" in answer) return (yield* Effect.orDie(Schema.decodeUnknownEffect(success)(answer.ok))) as S["Type"]
      return yield* Effect.flatMap(
        Effect.orDie(Schema.decodeUnknownEffect(failure)(answer.error)),
        (error) => Effect.fail(error as E["Type"])
      )
    }) as never
}
