// Counts and cuts at the lowest line there is: every statement that node:sqlite runs, BEGIN and COMMIT included.
// So the engine's own writes are counted too, not only the kernel's `Store` calls the builder counted.
import { DatabaseSync, StatementSync } from "node:sqlite"

export interface Tap {
  count: number
  /** Fires just before the nth statement from now. */
  armed: number
  dead: boolean
  onDeath: () => void
  log: Array<string> | undefined
}

const taps = new Map<string, Tap>() // by file name
const dbs = new WeakMap<object, Tap>()
const statements = new WeakMap<object, { tap: Tap; sql: string; db: DatabaseSync }>()

export const tap = (file: string): Tap => {
  const fresh: Tap = { count: 0, armed: Infinity, dead: false, onDeath: () => {}, log: undefined }
  taps.set(file, fresh)
  return fresh
}

const readers = new WeakSet<object>()
/** A connection of the test's own: never counted, never cut. */
export const reader = (file: string, readOnly = true): DatabaseSync => {
  const db = new DatabaseSync(file, { readOnly })
  readers.add(db)
  return db
}

const open = new WeakMap<Tap, DatabaseSync>()
const reallyClose = DatabaseSync.prototype.close

/** The process is gone: an open transaction is rolled back by the file's next reader, nothing more is ever written. */
export const cut = (t: Tap) => {
  if (t.dead) return
  t.dead = true
  const db = open.get(t)
  if (db) reallyClose.call(db)
  t.onDeath()
}

const before = (t: Tap, sql: string) => {
  if (t.dead) throw new Error("dead")
  t.count++
  t.log?.push(sql.replace(/\s+/g, " ").trim())
  if (t.armed !== Infinity && --t.armed <= 0) {
    cut(t)
    throw new Error("dead")
  }
}

const P = DatabaseSync.prototype as any
const S = StatementSync.prototype as any
const { exec, prepare } = P
P.prepare = function(sql: string, ...rest: Array<unknown>) {
  const t = this.location ? taps.get(this.location()) : undefined
  if (t && !dbs.has(this) && !readers.has(this)) {
    dbs.set(this, t)
    open.set(t, this)
  }
  const mine = dbs.get(this)
  if (mine?.dead) throw new Error("dead")
  const s = prepare.call(this, sql, ...rest)
  if (mine) statements.set(s, { tap: mine, sql, db: this })
  return s
}
P.exec = function(sql: string) {
  const t = dbs.get(this)
  if (t) before(t, sql)
  return exec.call(this, sql)
}
P.close = function() {
  if (dbs.get(this)?.dead) return
  return reallyClose.call(this)
}
for (const name of ["all", "run", "get"]) {
  const real = S[name]
  S[name] = function(...args: Array<unknown>) {
    const s = statements.get(this)
    if (s) before(s.tap, s.sql)
    return real.apply(this, args)
  }
}
