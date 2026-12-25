/**
 * A call: a message whose sender gets one typed answer. The page is upstream's own, `Rpc.make` and `RpcGroup.make`: a payload,
 * a success and an error schema. This library joins it to a saved process, and has no idea of its own beyond `ref`.
 *
 * The kernel gives it one thing: a place for the answer in the step's own entry.
 */
import type { RemoteLedger } from "@kalfa/ledger"
import { Cause, Effect, Exit, Schedule, Schema, type Scope, Stream } from "effect"
import { Rpc, type RpcGroup } from "effect/rpc"
import { Reply } from "../kalfa/Names.ts"
import { Process, type Program } from "../kalfa/index.ts"

type Json = Schema.Json
type AnyStruct = Schema.Struct<any>
type Codec = Schema.Codec<any, any>
type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>
const codec = (schema: Schema.Top) => Schema.toCodecJson(schema) as unknown as Codec
const props = (rpc: Rpc.Any) => rpc as unknown as Rpc.AnyWithProps

/** The payloads of a group, as the messages a program takes. */
export const inputs = <R extends Rpc.Any>(group: RpcGroup.RpcGroup<R>) =>
  Object.fromEntries([...group.requests].map(([tag, rpc]) => [tag, props(rpc).payloadSchema])) as unknown as {
    readonly [Tag in R["_tag"]]: In<R, Tag> extends { readonly payloadSchema: infer P extends AnyStruct } ? P : never
  }

type Handlers<R extends Rpc.Any> = {
  readonly [Tag in R["_tag"]]: (payload: Rpc.Payload<In<R, Tag>>) => Effect.Effect<Rpc.Success<In<R, Tag>>, Rpc.Error<In<R, Tag>>, any>
}
type Handled<R extends Rpc.Any, H> = {
  readonly [Tag in R["_tag"]]: Tag extends keyof H
    ? H[Tag] extends (payload: infer P) => Effect.Effect<any, infer E, infer X> ? (payload: P) => Effect.Effect<void, E, X> : never
    : never
}

/** Handlers that return their answer, as the handlers a program needs. One that returns another shape does not compile. */
export const handlers = <R extends Rpc.Any, const H extends Handlers<R>>(group: RpcGroup.RpcGroup<R>, handlers: H): Handled<R, H> =>
  Object.fromEntries(
    Object.entries(handlers as Record<string, (payload: any) => Effect.Effect<any, any, any>>).map(([tag, handler]) => [
      tag,
      (payload: any) =>
        Effect.flatMap(handler(payload), (answer) =>
          Effect.flatMap(Effect.orDie(Schema.encodeUnknownEffect(codec(props(group.requests.get(tag)!).successSchema))(answer)), (json) =>
            Effect.flatMap(Reply, (reply) => reply === undefined ? Effect.die(new Error(`${tag} was answered outside a step`)) : reply(json as Json))))
    ])
  ) as never

type Kept = NonNullable<Effect.Success<ReturnType<Process.Process<Program.Any>["store"]["outcomeOf"]>>>["record"]

/** The answer that is on record, as the caller's types. */
const read = <R extends Rpc.Any>(rpc: R, record: Kept): Effect.Effect<Rpc.Success<R>, Rpc.Error<R> | Process.StepRefused> => {
  const decode = (schema: Schema.Top, json: Json) => Effect.orDie(Schema.decodeUnknownEffect(codec(schema))(json)) as Effect.Effect<any>
  switch (record._tag) {
    case "step":
      return record.reply === undefined ? Effect.die(new Error(`the step of ${rpc._tag} gave no answer`)) : decode(props(rpc).successSchema, record.reply)
    case "failed":
      return Effect.flatMap(decode(props(rpc).errorSchema, record.error), (error) => Effect.fail(error))
    case "refused":
      return Effect.fail(new Process.StepRefused({ reason: record.reason }))
    default:
      return Effect.die(new Error(`no answer in ${record._tag}`))
  }
}

/**
 * Asks one process, and waits for the answer. `ref` names the call. The same `ref` again, from anyone, at once, later or after a
 * restart, gets the answer that is on record and runs nothing.
 */
export const ask = <R extends Rpc.Any>(
  to: Process.Process<any>,
  rpc: R,
  payload: Rpc.PayloadConstructor<R>,
  options: { readonly ref: string }
): Effect.Effect<Rpc.Success<R>, Rpc.Error<R> | Process.Trouble> =>
  Effect.gen(function*() {
    const made = yield* Effect.orDie((props(rpc).payloadSchema as AnyStruct).makeEffect(payload as never))
    const json = yield* Effect.orDie(Schema.encodeUnknownEffect(codec(props(rpc).payloadSchema))(made))
    const at = yield* to.store.accept(options.ref, rpc._tag, json as Json)
    const stopped = Effect.flatMap(to.ended, (why) => (why._tag === "Stopped" ? Effect.fail(why) : Effect.never))
    const { record } = yield* Effect.raceFirst(to.store.waitFor(at), stopped)
    return yield* read(rpc, record)
  })

/** What a program emits to call another, and the message its answer comes back as. The program picks `ref`, and saves what it needs under it. */
export const request = <R extends Rpc.Any>(rpc: R) =>
  Schema.Struct({ ref: Schema.String, payload: props(rpc).payloadSchema as R extends { readonly payloadSchema: infer P extends Schema.Top } ? P : never })
export const answer = <R extends Rpc.Any>(rpc: R) => Schema.Struct({ ref: Schema.String, exit: Rpc.exitSchema(rpc) })

/**
 * Carries one program's calls to another, and the answers back, as mail. The request is an event kept with the step that made it.
 * It goes in under the caller's name and its `ref`, and the answer comes back under the same two, so carrying either twice is once.
 */
export const connect = (options: {
  readonly from: Process.Process<any>
  readonly event: string
  readonly to: Process.Process<any>
  readonly rpc: Rpc.Any
  readonly answer: string
}): Effect.Effect<void, never, Scope.Scope | RemoteLedger> =>
  Effect.gen(function*() {
    const { event, from, rpc, to } = options
    const exits = codec(Rpc.exitSchema(rpc))
    const carry = from.store.said(0).pipe(
      Stream.filter(({ tag }) => tag === event),
      Stream.mapEffect(({ event }) =>
        Effect.gen(function*() {
          const { payload, ref } = event as { readonly ref: string; readonly payload: Json }
          const at = yield* to.store.accept(`call:${from.id}:${ref}`, rpc._tag, payload)
          const { record } = yield* to.store.waitFor(at)
          const exit = yield* Effect.exit(read(rpc, record))
          // A refused step is no typed failure of the call. The caller hears it as a defect.
          const told = Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof Process.StepRefused ? Exit.die(Cause.squash(exit.cause)) : exit
          yield* from.store.accept(`answer:${to.id}:${ref}`, options.answer, { ref, exit: (yield* Effect.orDie(Schema.encodeUnknownEffect(exits)(told))) as Json })
        }), { concurrency: 16, unordered: true }),
      Stream.runDrain
    )
    yield* carry.pipe(Effect.retry(Schedule.spaced("1 second")), Effect.orDie, Effect.forkScoped)
  })
