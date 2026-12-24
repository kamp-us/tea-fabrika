// If recording outside work once is the thing to take, this is how small it can be.
import { NodeCrypto } from "@effect/platform-node"
import { Effect, Option, Schema } from "effect"
import { Activity } from "effect/workflow"
import { expect, it } from "vitest"
import { type Answers, recording } from "./lifted.ts"

class Busy extends Schema.TaggedError<Busy>()("Busy", { why: Schema.String }) {}
const place = (): Answers & { readonly kept: Map<string, string> } => {
  const kept = new Map<string, string>()
  return {
    kept,
    get: (key) => Effect.sync(() => Option.fromNullishOr(kept.get(key))),
    put: (key, text) => Effect.sync(() => void kept.set(key, text))
  }
}
const run = <A, E>(answers: Answers, input: string, effect: Effect.Effect<A, E, any>) =>
  Effect.runPromise(Effect.exit(recording(answers, input)(effect)).pipe(Effect.provide(NodeCrypto.layerDigest)) as any) as Promise<any>

it("upstream's Activity over a plain Map: asked once per input, answers and typed errors come back, a bug is not kept", async () => {
  const answers = place()
  let asked = 0
  const keys: Array<string> = []
  const at = Schema.Date
  const ask = Activity.make({
    name: "host",
    success: at,
    error: Busy,
    execute: Effect.gen(function*() {
      keys.push(yield* Activity.idempotencyKey("host"))
      asked++
      if (asked === 1) return yield* Effect.die("a bug")
      if (asked === 3) return yield* new Busy({ why: "later" })
      return new Date(0)
    })
  })
  expect((await run(answers, "m1", ask))._tag).toBe("Failure") // the bug
  expect((await run(answers, "m1", ask)).value).toEqual(new Date(0)) // asked again
  expect((await run(answers, "m1", ask)).value).toEqual(new Date(0)) // kept
  expect(asked).toBe(2)
  expect(new Set(keys).size).toBe(1) // the same key both times, for the outside system to drop a repeat
  const flipped = Effect.flip(ask)
  expect((await run(answers, "m2", flipped)).value).toMatchObject({ _tag: "Busy", why: "later" })
  expect((await run(answers, "m2", flipped)).value).toMatchObject({ _tag: "Busy", why: "later" })
  expect(asked).toBe(3)
})

it("two of one name in one input are refused, and `Activity.retry` still works, since each attempt has its own key", async () => {
  const answers = place()
  const one = Activity.make({ name: "one", execute: Effect.void })
  expect(JSON.stringify(await run(answers, "m1", Effect.andThen(one, one)))).toContain("two activities are named")
  let tries = 0
  const shaky = Activity.make({ name: "shaky", success: Schema.Number, error: Busy, execute: Effect.suspend(() => ++tries < 3 ? Effect.fail(new Busy({ why: "" })) : Effect.succeed(tries)) })
  expect((await run(answers, "m2", Activity.retry(shaky, { times: 5 }))).value).toBe(3)
  expect([...answers.kept.keys()].filter((k) => k.startsWith("m2"))).toEqual(["m2/shaky/1", "m2/shaky/2", "m2/shaky/3"])
})
