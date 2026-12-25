/**
 * Links the product's Ledger and its one copy of Effect into this folder, and into the ledger candidate that the kernel
 * here is built on. Run `pnpm install --frozen-lockfile` at the root and `npm install` in `lab/` first.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, rmSync, symlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const ledger = join(here, "../../../kalfa/ledger")
execFileSync(process.execPath, [join(here, "../../candidates/ledger/setup.mjs")], { stdio: "inherit" })
for (const [name, target] of Object.entries({ "@kalfa/ledger": ledger, effect: join(ledger, "node_modules/effect") })) {
  const link = join(here, "node_modules", name)
  mkdirSync(dirname(link), { recursive: true })
  rmSync(link, { force: true, recursive: true })
  symlinkSync(target, link, "dir")
}
