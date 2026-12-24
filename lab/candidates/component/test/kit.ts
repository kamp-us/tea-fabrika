/** Test tools: a journal that can be killed at any call, a scripted host, and a process that can be cut off. */
import { Effect, Exit, Layer, Scope } from "effect"
import { Journal, Outside, Process } from "../kalfa/index.ts"
import { Look, Worktree, WorktreeError } from "../programs/Watch.ts"

export interface Faults { calls: number; killAt: { readonly call: number; readonly when: "before" | "after" } | undefined; dead: boolean; readonly log: Array<string>; lie: boolean }
export const faults = (): Faults => ({ calls: 0, killAt: undefined, dead: false, log: [], lie: false })
export const journal = (store: Journal.MemoryStore, faulty: Faults = faults()): Journal.Journal["Service"] => {
  const real = Journal.makeMemory(store)
  const guard = <A, E>(name: string, effect: Effect.Effect<A, E>): Effect.Effect<A, E | Journal.JournalError> => Effect.suspend(() => {
    if (faulty.dead) return Effect.never
    faulty.calls++
    faulty.log.push(name)
    // The bytes land, and the store's answer is lost.
    if (faulty.lie && name === "append") { faulty.lie = false; return Effect.andThen(effect, Effect.fail(new Journal.JournalError({ reason: "unavailable", message: "timeout" }))) }
    if (faulty.killAt?.call !== faulty.calls) return effect
    const die = Effect.suspend(() => { faulty.dead = true; return Effect.never })
    return faulty.killAt.when === "before" ? die : Effect.andThen(Effect.exit(effect), die)
  })
  return Journal.Journal.of({
    open: (id) => guard("open", real.open(id)),
    append: (id, rows, snapshot) => guard("append", real.append(id, rows, snapshot)),
    find: (id, ids) => guard("find", real.find(id, ids)),
    read: (id, after) => real.read(id, after)
  })
}

export interface Host { changes: ReadonlyArray<{ readonly path: string; readonly change: string }>; asked: number; during: Effect.Effect<void>; fail: boolean }
export const host = (changes: Host["changes"] = []): Host => ({ changes, asked: 0, during: Effect.void, fail: false })
export const looks = (scripted: Host) => Look.layer.pipe(Layer.provide(Layer.succeed(Worktree, {
  changes: () => Effect.suspend(() => {
    scripted.asked++
    const answer = scripted.changes
    return Effect.andThen(scripted.during, scripted.fail ? Effect.fail(new WorktreeError({ message: "no folder" })) : Effect.succeed(answer))
  })
})))

/** One life: whatever `body` starts is cut off when it ends, with nothing said to the store. */
export const life = <A, E, R>(store: Journal.MemoryStore, body: Effect.Effect<A, E, R>, faulty: Faults = faults()): Effect.Effect<A, E, Exclude<Exclude<R, Journal.Journal>, Scope.Scope>> =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const exit = yield* Effect.exit(body.pipe(Effect.provideService(Journal.Journal, journal(store, faulty)), Effect.provideService(Scope.Scope, scope)))
    // A copy that was killed is not closed: its last storage call never answers.
    const killed = faulty.dead
    faulty.dead = true
    if (!killed) yield* Scope.close(scope, Exit.void)
    return yield* exit
  }) as never

export const entries = (store: Journal.MemoryStore, id: string): ReadonlyArray<Process.Entry> => (store.get(id)?.rows ?? []).map((row) => JSON.parse(row.body))
export const said = (store: Journal.MemoryStore, id: string): ReadonlyArray<any> => entries(store, id).flatMap((entry) => entry.events ?? [])
export const outsides = [["upstream", Outside.upstream], ["owned", Outside.owned]] as const
