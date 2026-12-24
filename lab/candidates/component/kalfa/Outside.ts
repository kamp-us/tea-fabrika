/**
 * Runs what an `update` asked for once its step is saved: Commands with their modes and groups, and Subscriptions
 * diffed by key. Two ways to do the same job, and the tests run both:
 *
 * - `upstream`: `effect/ui`'s own runtime, mounted on a host that draws nothing.
 * - `owned`: a few lines on `FiberMap`, with no renderer loaded.
 */
import { Cause, Effect, type Exit, Fiber, FiberMap, Schema, type Scope, Stream } from "effect"
import { Command, Component, Renderer, type Subscription, View } from "effect/ui"

/** One Command that a saved step issued. `key` names it for as long as its answer is not saved. */
export interface Ask { readonly key: string; readonly command: Command.Issued<any, any, never, "Effect"> }
export interface Work {
  readonly asks: ReadonlyArray<Ask>
  readonly interrupts: ReadonlyArray<Command.Interrupt>
  readonly subscriptions: ReadonlyArray<Subscription.Subscription<any, any>>
}
export interface Outside { readonly run: (work: Work) => Effect.Effect<void> }
export interface Answers {
  /** A Command ended by itself. An interrupted one tells nothing. */
  readonly answer: (key: string, exit: Exit.Exit<unknown, unknown>) => Effect.Effect<void>
  /** A Subscription's message. Completes when its step is saved, so a fast Stream waits. */
  readonly message: (message: unknown) => Effect.Effect<void>
  readonly failed: (cause: Cause.Cause<unknown>) => Effect.Effect<void>
}
export type Make = (answers: Answers) => Effect.Effect<Outside, never, Scope.Scope>

const body = ({ command, key }: Ask, answers: Answers): Effect.Effect<void> =>
  Effect.exit(command.effect as Effect.Effect<unknown>).pipe(
    // An outer interrupt ends this fiber too, so what arrives here ended by itself.
    Effect.flatMap((exit) => answers.answer(key, exit)),
    Effect.scoped
  )
const source = (each: Subscription.Subscription<any, any>, answers: Answers) =>
  Stream.runForEach(each.stream as Stream.Stream<unknown>, answers.message)

export const owned: Make = (answers) => Effect.gen(function*() {
  const commands = yield* FiberMap.make<string>()
  const streams = yield* FiberMap.make<string>()
  const groups = new Map<string, Set<string>>()
  const known = new Set<string>()
  const groupOf = (name: string, group: string | undefined) => JSON.stringify([name, group ?? null])
  return {
    run: Effect.fnUntraced(function*({ asks, interrupts, subscriptions }) {
      const stop = (keys: Iterable<string>) => Effect.forEach([...keys], (key) => FiberMap.remove(commands, key), { discard: true })
      for (const { groupKey, name } of interrupts)
        for (const [group, keys] of groups)
          if (groupKey === undefined ? JSON.parse(group)[0] === name : group === groupOf(name, groupKey)) yield* stop(keys)
      for (const ask of asks) {
        const group = groupOf(ask.command.name, ask.command.groupKey)
        const keys = groups.get(group) ?? new Set()
        groups.set(group, keys)
        if (ask.command.mode === "switch") yield* stop(keys)
        const before = ask.command.mode === "queue" ? [...keys].map((key) => FiberMap.getUnsafe(commands, key)) : []
        keys.add(ask.key)
        yield* FiberMap.run(commands, ask.key, Effect.gen(function*() {
          for (const fiber of before) if (fiber._tag === "Some") yield* Fiber.await(fiber.value)
          yield* body(ask, answers)
        }).pipe(Effect.ensuring(Effect.sync(() => { keys.delete(ask.key); if (keys.size === 0) groups.delete(group) }))))
      }
      const wanted = new Map(subscriptions.map((each) => [each.key, each]))
      for (const [key] of streams) if (!wanted.has(key)) yield* FiberMap.remove(streams, key)
      for (const [key, each] of wanted) if (!known.has(key)) yield* FiberMap.run(streams, key, Effect.catchCause(source(each, answers), (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : answers.failed(cause)))
      known.clear()
      for (const key of wanted.keys()) known.add(key)
    })
  }
})

const nowhere: Renderer.Host<object> = {
  createElement: () => ({}), createText: () => ({}), setText: () => {}, setAttr: () => {}, setProp: () => {},
  setEvents: () => {}, insertBefore: () => {}, remove: () => {}, parentOf: () => undefined, nextOf: () => undefined,
  elements: "any", controlled: new Set(), runsMounts: false
}
const outside = Component.define({ name: "Outside", model: Schema.Any, message: Schema.Any })
/** A Command of the same name, mode and group, whose body hands the answer to the process and tells upstream nothing. */
const guarded = (name: string, mode: Command.Mode, run: Effect.Effect<void>) =>
  Command.make(name, { args: { group: Schema.String }, mode, group: ["group"] }, () => Effect.as(run, Component.noop))

export const upstream: Make = (answers) => Effect.gen(function*() {
  const context = yield* Effect.context<never>()
  const root = yield* Renderer.mount(outside.logic({
    init: () => [],
    update: ($, { asks, interrupts, subscriptions }: Work) =>
      $.set(subscriptions.map((each) => ({ ...each, stream: Stream.drain(Stream.mapEffect(each.stream as Stream.Stream<unknown>, answers.message)) }))).run(
        ...interrupts.map(({ groupKey, name }) => {
          const definition = guarded(name, "concurrent", Effect.void)
          return groupKey === undefined ? Command.interrupt(definition) : Command.interrupt(definition, { group: groupKey })
        }),
        ...asks.map((ask) => guarded(ask.command.name, ask.command.mode, body(ask, answers)).make({ group: ask.command.groupKey ?? "" }))
      ),
    subscriptions: ({ model }) => model as Work["subscriptions"]
  }), {}, {}, {
    fallback: (failure) => {
      Effect.runForkWith(context)(answers.failed(failure.cause))
      return View.text("")
    }
  }).pipe(Effect.provide(Renderer.layer(nowhere)))
  return { run: (work) => Effect.sync(() => root.send(work)) }
})
