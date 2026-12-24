import { spawnSync } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const tmpDir = () => mkdtempSync(join(tmpdir(), "wf-"))
export const tmp = () => join(tmpDir(), "db.sqlite")

export interface Life {
  readonly status: number | null
  readonly stderr: string
  readonly out: { results: Array<Array<{ event: string; payload: any }>>; state: Record<string, any>; hostCalls: number } | undefined
}

/** One life of the app in its own Node process. `env.KILL` ends it early with exit code 9. */
export const life = (dir: string, ops: Array<Array<unknown>>, env: Record<string, string> = {}, without = ""): Life => {
  const run = spawnSync(
    process.execPath,
    ["--no-warnings", join(import.meta.dirname, "driver.ts"), dir, JSON.stringify(ops), without],
    { encoding: "utf8", timeout: 30_000, env: { ...process.env, ...env } }
  )
  const line = run.stdout.trim().split("\n").at(-1)
  return { status: run.status, stderr: run.stderr, out: line && line.startsWith("{") ? JSON.parse(line) : undefined }
}
