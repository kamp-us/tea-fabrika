// The one piece worth taking, lifted out: upstream's `Activity` (name, schemas, typed errors, attempts, idempotency
// key) with NO cluster, NO sharding, NO SQL and NO replay. Upstream leaves a seam for it: `WorkflowEngine.makeUnsafe`.
// `answers` is any durable place for a text under a key: a line in a process's journal would do.
import { Cause, Effect, Exit, Option, Schema } from "effect"
import { type Activity, Workflow, WorkflowEngine } from "effect/workflow"

export interface Answers {
  readonly get: (key: string) => Effect.Effect<Option.Option<string>>
  readonly put: (key: string, text: string) => Effect.Effect<void>
}
const Kept = Schema.fromJsonString(Schema.Struct({ ok: Schema.Boolean, value: Schema.Unknown }))
const none = Workflow.make("kalfa/step", { payload: {}, idempotencyKey: () => "" })
const never = () => Effect.die("only activities are supported here")

/** Runs one input. Each Activity in it is asked once: its answer is kept before the input goes on. */
export const recording = (answers: Answers, input: string) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const used = new Set<string>()
    const engine = WorkflowEngine.makeUnsafe({
      register: never, execute: never, poll: never, interrupt: never, interruptUnsafe: never,
      resume: never, deferredResult: never, deferredDone: never, scheduleClock: never,
      activityExecute: Effect.fnUntraced(function*(activity: Activity.Any, attempt: number) {
        const key = `${input}/${activity.name}/${attempt}`
        if (used.has(key)) return yield* Effect.die(`two activities are named "${activity.name}" in input "${input}"`)
        used.add(key)
        const complete = (kept: typeof Kept.Type) =>
          new Workflow.Complete({ exit: kept.ok ? Exit.succeed(kept.value) : Exit.fail(kept.value) })
        const old = yield* answers.get(key)
        if (Option.isSome(old)) return complete(yield* Effect.orDie(Schema.decodeEffect(Kept)(old.value)))
        const exit = yield* Effect.exit(activity.executeEncoded as Effect.Effect<unknown, unknown>)
        const failed = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none()
        // A bug or an interrupt is not an answer, so it is not kept: the next try asks again.
        if (Exit.isFailure(exit) && Option.isNone(failed)) return yield* Effect.failCause(exit.cause as Cause.Cause<never>)
        const kept = Exit.isSuccess(exit) ? { ok: true, value: exit.value } : { ok: false, value: Option.getOrNull(failed) }
        yield* Effect.uninterruptible(Effect.flatMap(Effect.orDie(Schema.encodeEffect(Kept)(kept)), (text) => answers.put(key, text)))
        return complete(kept)
      }) as any
    })
    return effect.pipe(
      Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      Effect.provideService(WorkflowEngine.WorkflowInstance, WorkflowEngine.WorkflowInstance.initial(none, input))
    )
  })
