/** What carries an event from one process to another, when either side is down, twice, or of another mind. */
import { join } from "node:path"

import { Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect"
import { describe, expect, it } from "vitest"

import { Connection, Process, Program, State } from "../kalfa/index.ts"
import * as Disk from "./disk.ts"
import { folder, rows, until } from "./support.ts"

const Say = Program.make("say", { inputs: { say: { text: Schema.String } }, events: { said: { text: Schema.String } } })
const SayLayer = Say.toLayer({ say: ({ text }) => Say.emit("said", { text }) })
const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const Hear = Program.make("hear", { inputs: { heard: { text: Schema.String }, copy: { text: Schema.String } }, error: Schema.String })
const HearLayer = Hear.toLayer({
  heard: ({ text }) => (text === "bad" ? Effect.fail("I will not hear it") : State.update(texts, (all) => [...all, text])),
  copy: ({ text }) => State.update(texts, (all) => [...all, `copy of ${text}`])
})

const world = async (dir: string, senders: ReadonlyArray<string>, receiver: boolean, inputs: ReadonlyArray<"heard" | "copy"> = ["heard"], listen: any = HearLayer, since?: "first") => {
  const disk = Disk.open(join(dir, "ledger.db"), { busy: 2000 })
  const runtime = ManagedRuntime.make(Layer.mergeAll(SayLayer, listen as typeof HearLayer).pipe(Layer.provideMerge(disk.layer)))
  const scope = Effect.runSync(Scope.make())
  const made = await runtime.runPromise(Scope.provide(Effect.gen(function*() {
    const from = yield* Effect.forEach(senders, (id) => Process.make(Say, { id }))
    if (!receiver) return { from, hear: undefined }
    const hear = yield* Process.make(Hear, { id: "hear" })
    for (const one of from) for (const input of inputs) yield* Connection.make({ from: one, event: "said", to: hear, input, since })
    return { from, hear }
  }), scope))
  return {
    say: (at: number, text: string) => runtime.runPromise(made.from[at]!.send("say", { text })),
    heard: () => runtime.runPromise(made.hear!.query(State.get(texts))),
    kill: async () => {
      disk.kill()
      await Effect.runPromise(Scope.close(scope, Exit.void).pipe(Effect.timeout("300 millis"), Effect.ignore))
    }
  }
}

describe("a connection", () => {
  it("what was said while the receiver was down is heard when it is back, in order, once", async () => {
    const dir = folder()
    await (await world(dir, ["a"], true)).kill()
    const alone = await world(dir, ["a"], false)
    for (const text of ["1", "2", "3"]) await alone.say(0, text)
    await alone.kill()
    for (let life = 0; life < 3; life++) {
      const both = await world(dir, ["a"], true)
      await until(async () => (await both.heard()).length >= 3)
      expect(await both.heard()).toEqual(["1", "2", "3"])
      await both.kill()
    }
    expect(rows(dir, "inbox/hear").length).toBe(3)
  })

  it("a new one starts with the next event, also after a restart. What was said before is carried only when asked for", async () => {
    const dir = folder()
    const alone = await world(dir, ["a"], false)
    for (const text of ["1", "2"]) await alone.say(0, text)
    await alone.kill()
    const first = await world(dir, ["a"], true)
    await first.say(0, "3")
    await until(async () => (await first.heard()).length > 0)
    expect(await first.heard()).toEqual(["3"])
    await first.kill()
    // It is an old one now. A second connection, of the same event into another input, asks for all.
    const second = await world(dir, ["a"], true, ["heard", "copy"], HearLayer, "first")
    await until(async () => (await second.heard()).length === 4)
    expect(await second.heard()).toEqual(["3", "copy of 1", "copy of 2", "copy of 3"])
    await second.kill()
  })

  it("two senders of one program, and one event into two inputs, are kept apart", async () => {
    const dir = folder()
    const both = await world(dir, ["a", "b"], true, ["heard", "copy"])
    await both.say(0, "x")
    await both.say(1, "x")
    await until(async () => (await both.heard()).length === 4)
    expect((await both.heard()).toSorted()).toEqual(["copy of x", "copy of x", "x", "x"])
    await both.kill()
  })

  it("an event the receiver will not take, and one its code cannot read, are on its record, and the next one is heard", async () => {
    const dir = folder()
    const both = await world(dir, ["a"], true)
    for (const text of ["1", "bad", "2"]) await both.say(0, text)
    await until(async () => (await both.heard()).length === 2)
    await both.kill()
    expect(rows(dir, "steps/hear").map((row) => row.type)).toEqual(["opened", "step", "failed", "step"])
  })

  it("it notes how far it is, so a restart does not carry a long past again", async () => {
    const dir = folder()
    const first = await world(dir, ["a"], true)
    for (let i = 0; i < 150; i++) await first.say(0, String(i))
    await until(async () => (await first.heard()).length === 150)
    await first.kill()
    expect(rows(dir, "connections/").map((row) => row.body)).toEqual([1, 64, 128])
    const second = await world(dir, ["a"], true)
    await second.say(0, "last")
    await until(async () => (await second.heard()).length === 151)
    expect((await second.heard()).at(-1)).toBe("last")
    await second.kill()
  })
})
