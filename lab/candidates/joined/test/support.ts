import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import type { Ledger, RemoteLedger } from "@kalfa/ledger"
import { Effect, Exit, Layer, ManagedRuntime, Scope } from "effect"
import { afterEach } from "vitest"

import { Process, type Program } from "../kalfa/index.ts"
import * as Disk from "./disk.ts"

const folders: Array<string> = []
const copies: Array<{ readonly kill: () => Promise<void> }> = []
afterEach(async () => {
  for (const copy of copies.splice(0)) await copy.kill()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
export const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "joined-"))
  folders.push(made)
  return made
}

export interface Options extends Disk.Options {
  readonly id?: string
  readonly args?: unknown
  readonly settings?: object
  /** The host's own part. */
  readonly with?: Effect.Effect<unknown, never, any>
  /** More services for the copy, such as a test clock. */
  readonly extra?: Layer.Layer<never, never, never>
}

/** One copy of one process, named `p` unless told otherwise, over the ledger file of `dir`. */
export const one = async <P extends Program.Any>(
  dir: string,
  program: P,
  layer: Layer.Layer<Program.Implementation<P["name"]>, never, never>,
  { args, extra = Layer.empty, id = "p", settings, with: part, ...options }: Options = {}
) => {
  const disk = Disk.open(join(dir, "ledger.db"), options)
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer).pipe(Layer.provideMerge(extra)))
  const scope = Effect.runSync(Scope.make())
  const stop = async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore))
    disk.kill()
  }
  /** Drops all memory with no clean end: the disk is closed first. */
  const kill = async () => {
    disk.kill()
    await stop()
  }
  copies.push({ kill })
  /** What a killed copy still had to say is of no interest. */
  const run = <A, E>(effect: Effect.Effect<A, E, Ledger | RemoteLedger>): Promise<A> => {
    const work = runtime.runPromise(effect)
    work.catch(() => undefined)
    return work
  }
  const p = (await run(
    Scope.provide(
      Process.make(program, {
        id,
        ...(args === undefined ? {} : { args }),
        ...(part === undefined ? {} : { with: part }),
        settings: { recheck: "20 millis", ...settings }
      } as never) as Effect.Effect<any, any, any>,
      scope
    )
  )) as Process.Process<P>
  let n = 0
  const mine = Math.random().toString(36).slice(2, 8)
  return {
    p,
    disk,
    run,
    scope,
    stop,
    kill,
    /** Sends one input and waits for the end of its step. It answers the exit, so a test can look at a refusal. */
    exit: (tag: string, data: unknown = {}, messageId = `${mine}-${n++}`) =>
      run(Effect.exit(p.send(tag as never, data as never, { id: messageId }) as Effect.Effect<any, any>)),
    tell: (tag: string, data: unknown = {}, messageId = `${mine}-${n++}`) =>
      run(p.send(tag as never, data as never, { id: messageId }) as Effect.Effect<any, any>),
    post: (tag: string, data: unknown = {}, messageId = `${mine}-${n++}`) => run(p.post(tag as never, data as never, { id: messageId }))
  }
}

/** Every row of one kind of stream, read past the bridge, from the file itself. */
export const rows = (dir: string, stream: string) => {
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true })
  try {
    return (db.prepare("SELECT stream, id, type, body FROM ledger_entries WHERE stream LIKE ? ORDER BY position").all(`${stream}%`) as Array<
      { stream: string; id: string; type: string; body: string }
    >).map((row) => ({ ...row, body: JSON.parse(row.body), size: row.body.length }))
  } finally {
    db.close()
  }
}
/** Every event a process has said, from the file. */
export const said = (dir: string, id = "p"): ReadonlyArray<any> =>
  rows(dir, `steps/${id}`).flatMap(({ body }) => (body.events ?? []).map(({ event, tag }: any) => ({ [tag]: event })))

export const until = async (what: () => boolean | Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (await what()) return
  throw new Error("waited too long")
}
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Something a test holds back until it says so. */
export const gate = () => {
  let open!: () => void
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { open, wait: Effect.promise(() => wait) }
}
