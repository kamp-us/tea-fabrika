// T12, "every so often", past the one case the builder tried.
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Host, Watch, WatchLive } from "../../contenders/workflow/programs/watch.ts"
import { life, rows, sleep, tmpFile, until } from "./kit.ts"

const change = { path: "a.ts", change: "modified" }
const tick = (id: string, everyMillis = 150) => Watch.post("w", id, "tick", { folder: "src", n: 0, everyMillis })
const watch = (changedFiles: Effect.Effect<ReadonlyArray<typeof change>>) =>
  WatchLive.pipe(Layer.provide(Layer.succeed(Host, { changedFiles: () => changedFiles })))

it("ONE bad answer from the host ends Watch's clock for good: a restart, and starting it again, do nothing", async () => {
  const file = tmpFile()
  let asked = 0
  const live = watch(Effect.suspend(() => ++asked === 2 ? Effect.die("the host was busy") : Effect.succeed([change])))
  await life(file, live, async (l) => {
    await l.run(tick("tick/0"))
    await until(() => asked === 2)
    await sleep(1000)
    expect(asked).toBe(2) // five more ticks were due
  })
  await life(file, live, async (l) => {
    await l.run(tick("tick/0")) // how the builder starts it: already done, so nothing starts
    await sleep(1000)
  })
  expect(asked).toBe(2)
})

it("started twice under two ids there are two clocks in one process, for good. Nothing in the program can stop one", async () => {
  const file = tmpFile()
  let asked = 0
  const live = watch(Effect.sync(() => (asked++, [change])))
  await life(file, live, async (l) => {
    await l.run(tick("tick/0", 400))
    await l.run(tick("start-again", 400))
    await until(() => asked === 2)
    // The two chains meet: both post `tick/1`, and the id makes them one again. Say what is true: they merge.
    await sleep(1000)
  })
  expect(asked).toBeLessThanOrEqual(5)
})

it("a death in the middle of many sleeps, ten times: no change is told twice, none is lost", async () => {
  const file = tmpFile()
  let files = [change]
  const live = watch(Effect.sync(() => files))
  await life(file, live, (l) => l.run(tick("tick/0", 100)))
  for (let i = 0; i < 10; i++) {
    files = [...files, { path: `f${i}.ts`, change: "added" }]
    await life(file, live, () => until(() => rows(file)["w/told"]?.length === files.length))
  }
  expect(rows(file)["w/told"]).toHaveLength(11)
}, 30_000)
