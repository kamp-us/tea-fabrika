/** The same questions put to the candidate with a list of names (`record`, `uses: [...]`). It has its own copy of Effect, so nothing is shared with the other tests. */
import { Effect, Schema } from "../../../node_modules/effect/dist/index.js"
import { expect, it } from "vitest"
import * as Sequence from "../../../candidates/record/lib/Sequence.ts"
import { Process, Program } from "../../../candidates/record/program/index.ts"
import { State, Store } from "../../../candidates/record/state/index.ts"
import { life } from "../../../candidates/record/test/kit.ts"

const P = Program.make("p", { inputs: { save: { text: Schema.String } } })
const Texts = { schema: Schema.Array(Schema.String), defaultValue: (): ReadonlyArray<string> => [] }
const impl = (name: string, more: ReadonlyArray<any> = [], options: object = {}, touch: Effect.Effect<any, any, any> = Effect.void): any => {
  const texts = State.make(name, Texts)
  return (Program.implement as any)(P, { uses: [texts, ...more], ...options, handlers: { save: ({ text }: any) => Effect.as(Effect.andThen(touch, State.update(texts, (all: any) => [...all, text])), []) } })
}
const open = (disk: Store.Disk, make: () => any, send = true): Promise<string> =>
  Effect.runPromise(Effect.exit(Effect.suspend(() => life(disk, Effect.gen(function*() {
    const p: any = yield* Process.make(make(), { id: "p" } as never) as Effect.Effect<any, any, any>
    if (send) yield* p.send("save", { text: "x" })
    return "opened"
  }) as any))) as any).then((exit: any) => (exit._tag === "Success" ? "opened" : JSON.stringify(exit)))

it("a rename with nothing said is refused, as in construction", async () => {
  const disk = new Store.Disk()
  expect(await open(disk, () => impl("texts"))).toBe("opened")
  expect(await open(disk, () => impl("cards"))).toMatch(/texts/)
})
it("L1 holds here too: two libraries that use Sequence under one name are refused", async () => {
  expect(await open(new Store.Disk(), () => impl("texts", [Sequence.make("ids"), Sequence.make("ids")]))).not.toBe("opened")
})
it("U6 does NOT happen until the new state is written: opening saves nothing, so the old code still opens", async () => {
  const disk = new Store.Disk()
  const tags = State.make("tags", Texts)
  expect(await open(disk, () => impl("texts"))).toBe("opened")
  expect(await open(disk, () => impl("texts", [tags]))).toBe("opened") // new code, and even a step that does not touch `tags`
  expect(await open(disk, () => impl("texts"))).toBe("opened")
  // Once written, the old code is refused as in construction.
  expect(await open(disk, () => impl("texts", [tags], {}, State.update(tags, (all) => [...all, "t"])))).toBe("opened")
  expect(await open(disk, () => impl("texts"))).toMatch(/tags/)
})
it("a list entry behind a flag is refused in the same way as a state made behind one, once it was written", async () => {
  const disk = new Store.Disk()
  const beta = State.make("beta", Texts)
  const flagged = (on: boolean) => () => impl("texts", on ? [beta] : [], {}, on ? State.update(beta, (all) => [...all, "b"]) : Effect.void)
  expect(await open(disk, flagged(true))).toBe("opened")
  expect(await open(disk, flagged(false))).toMatch(/beta/)
})
it("a state that is used and not listed: a defect at the first touch, where construction has nothing to forget", async () => {
  const tags = State.make("tags", Texts)
  expect(await open(new Store.Disk(), () => impl("texts", [], {}, State.update(tags, (all) => all)))).not.toBe("opened")
})
it("an open that is given no message writes nothing at all, so trying new code and stopping is free", async () => {
  const disk = new Store.Disk()
  expect(await open(disk, () => impl("texts"))).toBe("opened")
  const held = () => JSON.stringify(disk, (_, value) => (value instanceof Map ? [...value] : value instanceof Set ? [...value] : value))
  const before = held()
  expect(before).toContain("texts")
  expect(await open(disk, () => impl("texts", [State.make("tags", Texts)]), false)).toBe("opened")
  expect(await open(disk, () => impl("cards", [], { renamed: { texts: "cards" } }), false)).toBe("opened")
  expect(held()).toBe(before)
  expect(await open(disk, () => impl("texts"))).toBe("opened")
  expect(held()).not.toBe(before)
})
