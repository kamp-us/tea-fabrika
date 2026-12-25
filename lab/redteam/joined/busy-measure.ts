/** How long a new copy needs beside a busy old one: node redteam/joined/busy-measure.ts <members> <seconds> <1: with a rival> <busy timeout>. */
import { spawn } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { Process } from "../../candidates/joined/kalfa/index.ts"
import * as Disk from "../../candidates/joined/test/disk.ts"
import { RemoteLedger } from "@kalfa/ledger"
import { Many, ManyLayer } from "./busy.ts"
const [members, seconds, rival, busy] = process.argv.slice(2).map(Number) as [number, number, number, number]
const file = join(mkdtempSync(join(tmpdir(), "probe-")), "ledger.db")
const child = spawn(process.execPath, ["redteam/joined/busy.ts", file, String(members), String(seconds)], { stdio: ["ignore", "pipe", "ignore"] })
let out = ""
child.stdout.on("data", (t) => (out += t))
const over = new Promise((r) => child.on("close", r))
while (!out.includes("open")) await new Promise((r) => setTimeout(r, 5))
if (rival) {
  let claims = 0
  const disk = Disk.open(file, { busy })
  const from = performance.now()
  await Effect.runPromise(Effect.gen(function*() {
    const real = yield* RemoteLedger
    const counting = RemoteLedger.of({ ...real, append: ((s: any, i: any, e: any, o: any) => { if (e.type === "opened") claims++; return real.append(s, i, e, o) }) as any })
    yield* Process.make(Many, { id: "p" }).pipe(Effect.provideService(RemoteLedger, counting))
    console.log("opened after", Math.round(performance.now() - from), "ms, claims", claims, "| old so far:", out.trim().split("\n").at(-1))
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(ManyLayer, disk.layer))) as any).catch((e) => console.log("failed", String(e).slice(0, 200), "claims", claims))
}
await over
console.log({ members, rival, busy }, out.trim().split("\n").at(-1)!.slice(0, 120))
process.exit(0)
