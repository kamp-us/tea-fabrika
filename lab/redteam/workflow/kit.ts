// One "life" of any program on the builder's kernel: build it over a file, use it, then stop it cleanly or cut it.
import { Effect, type Layer } from "effect"
import * as L from "effect/Layer"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { engine } from "../../contenders/workflow/kernel.ts"
import { boot } from "./adapter.ts"
import { cut, reader, type Tap, tap } from "./tap.ts"

export const tmpFile = () => join(mkdtempSync(join(tmpdir(), "redteam-wf-")), "db.sqlite")
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export interface Life {
  readonly run: <A>(effect: Effect.Effect<A, any, any>) => Promise<A>
  readonly stop: () => Promise<void>
  readonly cut: () => void
  readonly tap: Tap
}
export const start = async (file: string, programs: Layer.Layer<any, any, any>, poll = 50): Promise<Life> => {
  const t = tap(file)
  const world = await boot(programs.pipe(L.provideMerge(engine(file, poll))) as Layer.Layer<any>, t)
  return { run: world.run, stop: world.stop, cut: () => cut(t), tap: t }
}
/** One life, ended by a cut. */
export const life = async <A>(file: string, programs: Layer.Layer<any, any, any>, f: (l: Life) => Promise<A>): Promise<A> => {
  const l = await start(file, programs)
  try {
    return await f(l)
  } finally {
    l.cut()
  }
}
/** Every state row, as a reader from outside sees it. */
export const rows = (file: string): Record<string, any> => {
  const db = reader(file)
  try {
    const all = db.prepare("SELECT process, name, value FROM kalfa_state").all() as Array<any>
    return Object.fromEntries(all.map((r) => [`${r.process}/${r.name}`, JSON.parse(r.value)]))
  } finally {
    db.close()
  }
}
export const sql = (file: string, statement: string) => {
  const db = reader(file, false)
  try {
    return db.prepare(statement).all() as Array<any>
  } finally {
    db.close()
  }
}
export const until = async (what: () => boolean, millis = 5000): Promise<boolean> => {
  const end = Date.now() + millis
  while (Date.now() < end) {
    if (what()) return true
    await sleep(10)
  }
  return false
}
/** "ok: ...", "failed: ..." or "hangs", in plain words. */
export const outcome = async (p: Promise<unknown>, millis = 2500): Promise<string> =>
  Promise.race([
    p.then((v) => `ok: ${JSON.stringify(v)}`, (e) => `failed: ${String(e?.message ?? e).slice(0, 400)}`),
    sleep(millis).then(() => "hangs")
  ])
