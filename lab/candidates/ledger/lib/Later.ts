/**
 * Outside work that does not hold the process: the step ends, others run, and the answer is a step of its own.
 *
 * It is an ordinary library: a state for what was asked, a fiber that lives with the process, and `Step.run`. The
 * question is kept with the step that asked it, so a step that fails asks nothing. A stop asks again, with the same
 * key, until an answer is kept. After that it never asks again.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, Queue, Schema, type Scope } from "effect"
import { State, Step } from "../kalfa/index.ts"

export interface Later<A> {
  /** Asks, once the running step is kept. */
  readonly ask: (params: A) => Effect.Effect<void, never, Step.CurrentStep>
}

/**
 * Use it inside the effect that builds a program's handlers.
 *
 * `execute` runs outside any step and gets a key that is the same each time one question is asked. `answered` is the
 * step for the answer. A defect in either is logged, and the question is asked again when the process starts again.
 */
export const make = <P extends Schema.Codec<any, any>, A, R, R2>(
  key: string,
  options: {
    readonly parameters: P
    readonly execute: (params: P["Type"], key: string) => Effect.Effect<A, never, R>
    readonly answered: (answer: A, params: P["Type"]) => Effect.Effect<void, never, R2>
  }
): Effect.Effect<Later<P["Type"]>, never, R | Exclude<R2, Step.CurrentStep> | Step.Self | State.CurrentProcess | Scope.Scope> =>
  Effect.gen(function*() {
    interface Open {
      readonly asked: number
      readonly waiting: { readonly [id: string]: P["Type"] }
    }
    const schema = Schema.Struct({ asked: Schema.Int, waiting: Schema.Record(Schema.String, options.parameters) })
    const open = State.make(`${key}/open`, {
      schema: schema as unknown as Schema.Codec<Open, any>,
      defaultValue: () => ({ asked: 0, waiting: {} })
    }).annotate(State.Reversible, false)
    const { id: process } = yield* State.CurrentProcess
    const wake = yield* Queue.unbounded<void>()
    const running = new Set<string>()
    const work = (id: string, params: P["Type"]) =>
      Effect.gen(function*() {
        const answer = yield* options.execute(params, `${process}.${key}.${id}`)
        yield* Step.run(Effect.gen(function*() {
          yield* options.answered(answer, params)
          yield* State.update(open, ({ asked, waiting: { [id]: _, ...waiting } }) => ({ asked, waiting }))
        }))
      }).pipe(Effect.catchCause((cause) => Effect.logWarning(`"${key}" got no answer and asks again at the next start`, cause)))
    yield* Queue.offer(wake, undefined)
    yield* Effect.gen(function*() {
      yield* Queue.take(wake)
      // A step of its own waits for the one that asked, so it sees what was kept and never what was only tried.
      const { waiting } = yield* Step.run(State.get(open))
      for (const [id, params] of Object.entries(waiting)) {
        if (running.has(id)) continue
        running.add(id)
        yield* Effect.forkScoped(work(id, params))
      }
    }).pipe(Effect.forever, Effect.forkScoped)
    return {
      ask: (params) =>
        Effect.andThen(
          State.update(open, ({ asked, waiting }) => ({ asked: asked + 1, waiting: { ...waiting, [String(asked + 1)]: params } })),
          Queue.offer(wake, undefined)
        )
    }
  })
