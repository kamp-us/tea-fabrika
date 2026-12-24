/**
 * A disk that outlives its hosts, and a host that can be cut at any storage call.
 *
 * `cut: n` stops the host at its n-th append. `after` says whether that line reached the disk: both happen for real,
 * since a host can die before a write or before it hears that the write is done. A cut host writes nothing more.
 */
import { Deferred, Effect, Exit, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Journal } from "../kalfa/index.ts"

export class Disk {
  readonly files = new Map<string, Array<string>>()
  appends = 0
  lines(process: string): ReadonlyArray<any> {
    return (this.files.get(process) ?? []).map((line) => JSON.parse(line))
  }
  states(process: string): Record<string, any> {
    const states: Record<string, any> = {}
    for (const { changes } of this.lines(process)) for (const { after, state } of changes) states[state] = after
    return states
  }
}

export interface Cut { readonly at: number; readonly after: boolean }

/** `landed` runs after a line is on the disk and before its writer hears of it, as a slow disk would. */
export const makeHost = (disk: Disk, cut?: Cut, landed: (process: string, line: string) => Effect.Effect<void, Journal.JournalError> = () => Effect.void) => {
  const died = Deferred.makeUnsafe<void>()
  let dead = false
  let count = 0
  const gone = Effect.fail(new Journal.JournalError({ cause: "the host is gone" }))
  const journal = Layer.succeed(Journal.Journal, {
    read: (process) => Effect.suspend(() => dead ? gone : Effect.succeed([...(disk.files.get(process) ?? [])])),
    append: (process, at, line) =>
      Effect.suspend((): Effect.Effect<void, Journal.JournalError | Journal.TakenOver> => {
        if (dead) return gone
        disk.appends++
        const last = ++count === cut?.at
        const lines = disk.files.get(process) ?? []
        if (lines.length !== at) return Effect.fail(new Journal.TakenOver({ process }))
        if (!last || cut?.after) disk.files.set(process, [...lines, line])
        if (!last) return landed(process, line)
        dead = true
        Deferred.doneUnsafe(died, Exit.void)
        return gone
      })
  })
  return { journal, died: Deferred.await(died), isDead: () => dead, kill: () => void (dead = true) }
}

/** Lets every fiber run until nothing more happens, without moving the clock. */
export const settle = Effect.gen(function*() {
  for (let i = 0; i < 400; i++) yield* Effect.yieldNow
})

/** Moves whose sender did not wait for an answer. Nobody but the sender keeps such a message, so it is sent again. */
export const again = new WeakSet<object>()

/**
 * Runs `script` against host after host. A script is a list of moves of the outside world, each safe to do again. The
 * host is cut once. The move that was cut is done again on the next host, and the rest go on there.
 */
export const world = <T, R>(options: {
  readonly disk: Disk
  readonly open: Effect.Effect<T, unknown, R | Scope.Scope | Journal.Journal>
  readonly layer: Layer.Layer<R, never, Journal.Journal>
  readonly moves: ReadonlyArray<(tree: T) => Effect.Effect<unknown, unknown>>
  readonly cut?: Cut | undefined
}) =>
  Effect.gen(function*() {
    let next = 0
    let cut = options.cut
    while (next < options.moves.length) {
      const host = makeHost(options.disk, cut)
      cut = undefined
      yield* Effect.raceFirst(
        Effect.scoped(Effect.gen(function*() {
          const tree = yield* options.open
          yield* settle
          for (const move of options.moves.slice(0, next)) if (again.has(move)) yield* move(tree)
          while (next < options.moves.length) {
            yield* options.moves[next]!(tree)
            yield* settle
            next++
          }
        })).pipe(
          Effect.provide(options.layer.pipe(Layer.provideMerge(host.journal)), { local: true }),
          // A host that dies takes its callers with it. They learn nothing.
          Effect.catchCause((cause) => host.isDead() ? Effect.never : Effect.failCause(cause))
        ),
        host.died
      ).pipe(Effect.timeoutOrElse({
        duration: "30 days",
        orElse: () => Effect.die(new Error(`stuck at move ${next}`))
      }))
      host.kill()
    }
  })

export const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(TestClock.layer())) as Effect.Effect<A, E>)

/** Every place a host can be cut while it does this work. */
export const cuts = (appends: number): ReadonlyArray<Cut> =>
  Array.from({ length: appends }, (_, i) => [{ at: i + 1, after: false }, { at: i + 1, after: true }]).flat()
