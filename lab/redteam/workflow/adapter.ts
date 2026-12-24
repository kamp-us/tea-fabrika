// The adapter from the shared suite to this model. The model has no read of "every event a process said": events live
// inside the stored results of activities, in the engine's own tables. So `said` reads upstream's private tables.
import "./tap.ts"
import { Context, Effect, Exit, Layer, Logger, Scheduler, Scope } from "effect"
import { join } from "node:path"
import type { Driver, Host as SuiteHost, Running, Said } from "../../conformance/driver.ts"
import { engine } from "../../contenders/workflow/kernel.ts"
import { byProcess, Host, programs } from "./port.ts"
import { cut, reader, type Tap, tap } from "./tap.ts"

export interface World {
  readonly programs: Layer.Layer<never, never, any>
  readonly send: (process: string, input: { id: string; tag: string; data: unknown }) => Effect.Effect<unknown, any, any>
  /** Turns one stored event into a canonical one, or drops it. `input` is the message that caused it. */
  readonly canonical: (process: string, event: { event: string; payload: any }, input: any) => Said | undefined
}

export const readEvents = (file: string, process: string) => {
  const db = reader(file)
  try {
    const rows = db.prepare(`
      SELECT r.payload AS reply, run.payload AS run
      FROM cluster_replies r
      JOIN cluster_messages m ON m.request_id = r.request_id AND m.kind = 0 AND m.tag = 'activity'
      JOIN cluster_messages run ON run.entity_id = m.entity_id AND run.entity_type = m.entity_type AND run.tag = 'run'
      WHERE json_extract(run.payload, '$.process') = ? ORDER BY r.id`).all(process) as Array<{ reply: string; run: string }>
    return rows.flatMap(({ reply, run }) => {
      const value = findSaid(JSON.parse(reply))
      const input = JSON.parse(run)
      return (value ?? []).map((event) => ({ event, input }))
    })
  } finally {
    db.close()
  }
}
const findSaid = (x: any): Array<{ event: string; payload: any }> | undefined => {
  if (x === null || typeof x !== "object") return undefined
  if (Array.isArray(x.said)) return x.said
  for (const v of Object.values(x)) {
    const found = findSaid(v)
    if (found) return found
  }
  return undefined
}
const unprocessed = (file: string): number => {
  const db = reader(file)
  try {
    return (db.prepare("SELECT count(*) AS n FROM cluster_messages WHERE processed = 0").get() as any).n
  } finally {
    db.close()
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const ported: World = {
  programs: programs as any,
  send: (process, input) => byProcess[process]!.send(process, input.id, input.tag, input.data),
  canonical: (_, e) => ({ tag: e.event, data: e.payload })
}

/** After a cut no fiber of this world runs again: each one stops at its next operation, as in a dead process. */
class Mortal extends Scheduler.MixedScheduler {
  readonly tap: Tap
  constructor(tap: Tap) {
    super("async", (f) => {
      const timer = setImmediate(() => tap.dead || f())
      return () => clearImmediate(timer)
    })
    this.tap = tap
  }
  override shouldYield(fiber: any) {
    return this.tap.dead || super.shouldYield(fiber)
  }
}

/** Builds a layer into a world that `cut` can end. Logging is off: a dying world has much to say. */
export const boot = async (app: Layer.Layer<any, any, never>, t: Tap) => {
  const base = Context.make(Scheduler.Scheduler, new Mortal(t) as Scheduler.Scheduler)
  const scope = Scope.makeUnsafe()
  const context = await Effect.runPromiseWith(base)(
    Layer.buildWithScope(Layer.provideMerge(app, Logger.layer([])), scope) as Effect.Effect<Context.Context<any>>
  )
  const all = Context.merge(base, context)
  return {
    run: <A>(effect: Effect.Effect<A, any, any>): Promise<A> => Effect.runPromiseWith(all)(effect as any) as Promise<A>,
    /** A clean stop: every finalizer runs. After a cut it does nothing. */
    stop: () => (Effect.runPromiseWith(base) as any)(Scope.close(scope, Exit.void)) as Promise<void>,
    end: () => {}
  }
}

export const make = (name: string, world: World, can: Driver["can"]): Driver => ({
  name,
  can,
  start: async (dir, host: SuiteHost): Promise<Running> => {
    const file = join(dir, "db.sqlite")
    const t = tap(file)
    let die!: (e: Error) => void
    const death = new Promise<never>((_, reject) => (die = reject))
    death.catch(() => {})
    t.onDeath = () => die(new Error("killed"))
    const app = world.programs.pipe(
      Layer.provide(Layer.succeed(Host, { changes: (folder) => Effect.promise(() => host.changes(folder)) })),
      Layer.provideMerge(engine(file, 50))
    ) as Layer.Layer<any>
    const { run, end } = await boot(app, t)
    const alive = <A>(p: Promise<A>): Promise<A> => {
      p.catch(() => {})
      return t.dead ? Promise.reject(new Error("killed")) : Promise.race([p, death])
    }
    return {
      send: (process, input) => alive(run(world.send(process, input as any))).then(() => {}),
      settle: () =>
        alive((async () => {
          const until = Date.now() + 8000
          for (;;) {
            if (unprocessed(file) === 0) return
            if (t.dead) return
            if (Date.now() > until) throw new Error("does not settle")
            await sleep(3)
          }
        })()),
      said: async (process) => {
        if (t.dead) throw new Error("killed")
        return readEvents(file, process).flatMap(({ event, input }) => world.canonical(process, event, input) ?? [])
      },
      kill: async () => {
        cut(t) // nothing is written from here on, so ending the fibers afterwards is not a clean shutdown
        end()
      },
      killAtStorageCall: (n) => {
        t.armed = n
      }
    }
  }
})
