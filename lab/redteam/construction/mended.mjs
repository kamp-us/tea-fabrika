/**
 * Runs tests against a copy of the study's kernel with `mends/mends.patch` on it, and takes the copy away. From `lab/`:
 *   node redteam/construction/mended.mjs            the author's tests, then the breaks, then the tests of the mends
 * A break that is closed turns red: that is the point. `REPORT.md` says which and why.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"

const [kernel, tests] = ["redteam/construction-mended", "redteam/construction-mended-breaks"]
const clean = () => [kernel, tests].forEach((folder) => rmSync(folder, { recursive: true, force: true }))
clean()
cpSync("findings/construction", kernel, { recursive: true, verbatimSymlinks: true })
cpSync("redteam/construction", tests, { recursive: true, verbatimSymlinks: true })
execFileSync("patch", ["-p1", "-s", "-d", kernel, "-i", `${process.cwd()}/redteam/construction/mends/mends.patch`])
for (const file of ["kit.ts", "conformance/adapter.ts"]) {
  try {
    writeFileSync(`${tests}/${file}`, readFileSync(`${tests}/${file}`, "utf8").replaceAll("findings/construction/", "redteam/construction-mended/"))
  } catch {}
}
const suites = { "the author's tests": [`${kernel}/examples`, `${kernel}/test/kernel`], "the breaks": [`${tests}/breaks`], "the mends, and the rival": [`${tests}/mends`, `${tests}/rival`, `${tests}/accept`], ...(process.argv.includes("--suite") ? { "the shared suite": [`${tests}/conformance`] } : {}) }
for (const [name, folders] of Object.entries(suites)) {
  const { stdout } = spawnSync("npx", ["vitest", "run", ...folders, "--testTimeout", "240000"], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } })
  console.log(`\n${name}\n${stdout.split("\n").filter((line) => /^\s+(×|Tests)/.test(line)).join("\n")}`)
}
if (!process.argv.includes("--keep")) clean()
