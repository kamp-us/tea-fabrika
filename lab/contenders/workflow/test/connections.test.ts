// Connections: how one is written, what delivers, and what happens when the receiver is down.
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { expect } from "vitest"
import { connect, engine } from "../kernel.ts"
import { Brief, BriefLive } from "../programs/brief.ts"
import { Notes, NotesLive } from "../programs/notes.ts"
import { Host, Watch, WatchLive } from "../programs/watch.ts"
import { tmp } from "./harness.ts"

const host = Layer.succeed(Host, { changedFiles: () => Effect.succeed([{ path: "a.ts", change: "modified" }]) })
const wires = Layer.mergeAll(
  connect({ program: Notes, process: "n1", event: "found" }, { program: Brief, process: "b1", input: "heard" }),
  connect({ program: Watch, process: "w1", event: "changed" }, { program: Brief, process: "b1", input: "changed" })
)
const rows = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const all = yield* sql<{ process: string; name: string; value: string }>`SELECT process, name, value FROM kalfa_state`
  return Object.fromEntries(all.map((r) => [`${r.process}/${r.name}`, JSON.parse(r.value)]))
}).pipe(Effect.orDie)

it.live("Brief hears Notes and Watch through two connections: matched, repeated, unmatched", () =>
  Effect.gen(function*() {
    yield* Notes.send("n1", "m1", "save", { text: "look at a.ts again" })
    yield* Notes.send("n1", "m2", "find", { text: "" }) // `found` goes to Brief
    yield* Effect.sleep(300)
    // Asked directly, so the test can read what Brief says. The connection uses the very same call.
    expect((yield* Brief.send("b1", "c1", "changed", { path: "a.ts", change: "modified" }))[0]!.event).toBe("matched")
    expect((yield* Brief.send("b1", "c2", "changed", { path: "a.ts", change: "modified" }))[0]!.event).toBe("repeated")
    expect((yield* Brief.send("b1", "c3", "changed", { path: "zzz.ts", change: "added" }))[0]!.event).toBe("unmatched")
    // And through the wire: Watch's tick says `changed a.ts`, Brief gets it.
    yield* Watch.post("w1", "tick/0", "tick", { folder: "src", n: 0, everyMillis: 60_000 })
    yield* Effect.sleep(400)
    expect((yield* rows)["w1/told"]).toEqual(["modified a.ts"])
  }).pipe(Effect.provide(
    Layer.mergeAll(NotesLive, WatchLive, BriefLive, wires).pipe(Layer.provide(host), Layer.provideMerge(engine(tmp())))
  )))

it.live("receiver down (its program is not loaded): the message is kept and delivered once later, but the SENDER's own input hangs until then (BREAKS)", () =>
  Effect.gen(function*() {
    const file = tmp()
    // Life 1: Notes and the wires, no Brief.
    const life1 = yield* Effect.gen(function*() {
      yield* Notes.send("n1", "m1", "save", { text: "a.ts" })
      // `find` commits its step, then its workflow body tries to hand `found` to Brief. Inside a workflow the
      // engine retries a send that cannot be accepted, so the `find` input never finishes in this life.
      const find = yield* Effect.exit(Notes.send("n1", "m2", "find", { text: "" }).pipe(Effect.timeout(2000)))
      // Inputs that do not talk to Brief are not held up.
      const other = yield* Effect.exit(Notes.send("n1", "m3", "save", { text: "unrelated" }).pipe(Effect.timeout(2000)))
      return [find._tag, other._tag]
    }).pipe(Effect.provide(Layer.mergeAll(NotesLive, wires).pipe(Layer.provideMerge(engine(file)))))
    expect(life1).toEqual(["Failure", "Success"])
    // Life 2: Brief is back. Nothing is sent again. Brief hears `found` exactly once and `find` finishes.
    const life2 = yield* Effect.gen(function*() {
      yield* Effect.sleep(1500)
      const said = yield* Notes.send("n1", "m2", "find", { text: "" }).pipe(Effect.timeout(2000))
      return [yield* rows, said[0]!.event] as const
    }).pipe(Effect.provide(Layer.mergeAll(NotesLive, BriefLive, wires).pipe(Layer.provideMerge(engine(file)))))
    expect(life2[0]["b1/heard-count"]).toBe(1)
    expect(life2[1]).toBe("found")
  }), 60_000)
