/** What the table costs as it grows. From lab/: node candidates/tree/real/size.ts */
import { Effect, Layer } from "effect"
import * as Life from "../lib/Life.ts"
import * as Tree from "../lib/Tree.ts"
import { Watcher, WatcherLayer, Worker, WorkerLayer } from "../test/actors.ts"
import { Disk, makeHost } from "../test/host.ts"

const bytes = (disk: Disk, key: string) => (disk.files.get(key) ?? []).reduce((sum, line) => sum + line.length, 0)
for (const count of [10, 100, 400]) {
  const disk = new Disk()
  const on = <A>(f: (tree: Tree.Tree) => Effect.Effect<A, unknown>) =>
    Effect.runPromise(Effect.flatMap(Tree.make({ programs: [Watcher, Worker] }), f).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(WatcherLayer, WorkerLayer).pipe(
        Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer), Layer.provideMerge(makeHost(disk).journal)))
    ) as Effect.Effect<A>)
  const time = async (f: () => Promise<unknown>) => {
    const from = performance.now()
    await f()
    return performance.now() - from
  }
  let last = 0
  let lines = 0
  const first = await time(() => on((tree) => Effect.gen(function*() {
    for (let i = 0; i < count; i++) {
      const from = performance.now()
      lines = disk.appends
      yield* tree.start(Worker, { name: `w${i}` })
      last = performance.now() - from
      lines = disk.appends - lines
    }
  })))
  const again = await time(() => on(() => Effect.void))
  console.log(`${count} processes: ${(first / count).toFixed(1)} ms a start, ${last.toFixed(1)} ms the last one, ${lines} lines each, table ${Math.round(bytes(disk, "table") / 1024)} KB, a new host opens in ${again.toFixed(0)} ms`)
}
