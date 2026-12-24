/** A journal of real files: one file for each line. A file is made only if it is not there, so the place is checked by the disk. */
import { Effect, Layer } from "effect"
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from "node:fs"
import { join } from "node:path"
import { Journal } from "../kalfa/index.ts"

const place = (n: number) => String(n).padStart(8, "0")
export const read = (dir: string, process: string): ReadonlyArray<string> => {
  const folder = join(dir, encodeURIComponent(process))
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter((name) => !name.startsWith("new")).sort().map((name) => readFileSync(join(folder, name), "utf8"))
}
export const files = (dir: string) =>
  Layer.succeed(Journal.Journal, {
    read: (process) => Effect.sync(() => read(dir, process)),
    append: (process, at, line) =>
      Effect.suspend((): Effect.Effect<void, Journal.JournalError | Journal.TakenOver> => {
        const folder = join(dir, encodeURIComponent(process))
        mkdirSync(folder, { recursive: true })
        // Written and synced under a name of its own, then linked to its place: a cut leaves a whole line or none.
        const fresh = join(folder, `new-${globalThis.process.pid}-${at}`)
        const file = openSync(fresh, "w")
        writeSync(file, line)
        fsyncSync(file)
        closeSync(file)
        try {
          linkSync(fresh, join(folder, place(at)))
          return Effect.void
        } catch (error) {
          return (error as { code?: string }).code === "EEXIST"
            ? Effect.fail(new Journal.TakenOver({ process }))
            : Effect.fail(new Journal.JournalError({ cause: error }))
        } finally {
          rmSync(fresh)
        }
      })
  })
