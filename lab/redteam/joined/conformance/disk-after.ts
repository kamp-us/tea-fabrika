// The author's test disk (`candidates/joined/test/disk.ts`), but a kill falls after the call and not before it.
/**
 * The product's SQLite ledger over a file, with a switch that kills it: the same switch as `contenders/today/host/disk.ts`,
 * without the product's admission, which belongs to `@kalfa/program`. Dead, every call throws.
 */
import { DatabaseSync } from "node:sqlite"

import { defaults, type Ledger, type RemoteLedger, type StorageFailed } from "@kalfa/ledger"
import * as SqliteLedger from "@kalfa/ledger/sqlite"
import type { Layer } from "effect"

/** `commit`: one write transaction. `statement`: every statement sent to SQLite, reads included. */
export type Grain = "commit" | "statement"
export const stats = { fired: 0 }

export interface Options {
  readonly grain?: Grain
  readonly bytes?: number
  readonly busy?: number
  readonly synchronous?: "OFF" | "NORMAL" | "FULL"
}

export const open = (file: string, { busy = 0, bytes = defaults.limits.bytes, grain = "commit", synchronous = "OFF" }: Options = {}) => {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA synchronous = ${synchronous}`)
  db.exec(`PRAGMA busy_timeout = ${busy}`)
  let dead = false
  let armed = Number.POSITIVE_INFINITY
  let failing = Number.POSITIVE_INFINITY
  let late = false
  let calls = 0
  let told = () => {}
  const died = new Promise<void>((resolve) => (told = resolve))
  const kill = () => {
    if (dead) return
    dead = true
    db.close() // An open transaction is rolled back, as a crash would leave it.
    told()
  }
  const alive = () => {
    if (dead) throw new Error("this copy was killed")
  }
  /** Cut AFTER the call: what it did is done, and nobody hears of it. */
  const call = <A>(work: () => A): A => {
    alive()
    calls += 1
    armed -= 1
    failing -= 1
    if (armed <= 0) {
      stats.fired += 1
      work()
      kill()
      throw new Error("killed after a storage call")
    }
    return work()
  }
  const killable: SqliteLedger.NodeSqlite = {
    get isTransaction() {
      return !dead && db.isTransaction
    },
    prepare: (query) => {
      alive()
      const statement = db.prepare(query)
      return {
        all: (...params) => {
          const work = () => statement.all(...params) as ReadonlyArray<Readonly<Record<string, unknown>>>
          alive()
          return grain === "statement" ? call(work) : work()
        }
      }
    },
    exec: (query) => {
      if (grain === "statement" || query === "COMMIT") return call(() => db.exec(query))
      alive()
      db.exec(query)
    }
  }
  const layer: Layer.Layer<Ledger | RemoteLedger, StorageFailed> = SqliteLedger.layer(
    SqliteLedger.fromNodeSqlite(killable),
    { limits: { bytes } }
  )
  return { layer, kill, died, dead: () => dead, calls: () => calls, killAt: (n: number) => void (armed = n),
    /** The nth commit from now fails once. `after`: it was kept, and only its answer is lost. */
    failAt: (n: number, after = false) => {
      failing = n
      late = after
    }
  }
}
export type Disk = ReturnType<typeof open>
