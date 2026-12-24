// T12, "every so often", past the one case the builder tried.
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Host, Watch, WatchLive } from "../../contenders/workflow/programs/watch.ts"
import { life, rows, sleep, sql, tmpFile, until } from "./kit.ts"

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

it("started twice under two ids, the two clocks meet at `tick/1` and become one (holds)", async () => {
  const file = tmpFile()
  let asked = 0
  const live = watch(Effect.sync(() => (asked++, [change])))
  await life(file, live, async (l) => {
    await l.run(tick("tick/0", 400))
    await l.run(tick("start-again", 400))
    await sleep(1100)
  })
  expect(asked).toBeLessThanOrEqual(4) // 2 starts, then tick/1 and tick/2 once each. Two clocks would make 6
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

it("a clock leaves its whole history behind: seven or more engine rows per tick, and upstream says not to clean them", async () => {
  // `MessageRetention` (upstream, cluster/MessageRetention.ts, Gotchas): "Do not use it for workflow [...] entities".
  const file = tmpFile()
  const size = () => sql(file, "SELECT (SELECT count(*) FROM cluster_messages) + (SELECT count(*) FROM cluster_replies) AS n")[0].n as number
  let asked = 0
  await life(file, watch(Effect.sync(() => (asked++, []))), async (l) => {
    await l.run(tick("tick/0", 20))
    await until(() => asked > 20, 20_000)
  })
  const perTick = size() / asked
  console.log("engine rows per tick", perTick)
  expect(perTick).toBeGreaterThan(7)
}, 30_000)
