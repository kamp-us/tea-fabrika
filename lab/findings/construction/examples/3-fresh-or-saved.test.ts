/**
 * Shows: `withConstructorDefault` says what a fresh process starts with, and decoding never uses it. Each test named MIXED
 * puts one default in the other's place, and shows what goes wrong.
 */
import { Effect, Exit, Schema } from "effect"
import { describe, expect, it } from "vitest"

import * as Candidate from "../../../candidates/ledger/kalfa/index.ts"
import * as CandidateSupport from "../../../candidates/ledger/test/support.ts"
import { Program, State } from "../kalfa/index.ts"
import { folder, one, rows } from "../test/support.ts"

const strict = { onExcessProperty: "error" } as const
const One = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))

describe("with Schema alone", () => {
  it("a fresh value is made, and saved data that lacks the field is refused", () => {
    const Ids = Schema.Struct({ next: One })
    expect(Ids.make({})).toEqual({ next: 1 })
    expect(Exit.isFailure(Schema.decodeUnknownExit(Ids)({}))).toBe(true)
  })

  it("MIXED: a decoding default as the fresh value. Damaged data reads as new, and an id is given twice", () => {
    const Ids = Schema.Struct({ next: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))) })
    const fresh = Schema.decodeUnknownSync(Ids)({}) // It seems to work: a new process starts at 1.
    expect(fresh.next).toBe(1)
    const damaged = {} // This process gave out 1 to 7 before, and its saved value lost the field.
    expect(Schema.decodeUnknownSync(Ids)(damaged, strict).next).toBe(1)
  })

  it("MIXED: a constructor default for a field that is new. Fresh processes work, every old one is refused", () => {
    const Note = Schema.Struct({ text: Schema.String, pinned: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))) })
    expect(Note.make({ text: "new" }).pinned).toBe(false)
    expect(Exit.isFailure(Schema.decodeUnknownExit(Note)({ text: "old" }))).toBe(true)
  })

  it("both on one field, each for its own case, and they may differ", () => {
    const Settings = Schema.Struct({
      // Who starts today gets the new look. Who was here before the field keeps the old one.
      look: Schema.Literals(["old", "new"]).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed("old" as const)),
        Schema.withConstructorDefault(Effect.succeed("new" as const))
      )
    })
    expect(Settings.make({}).look).toBe("new")
    expect(Schema.decodeUnknownSync(Settings)({}).look).toBe("old")
  })

  it("MIXED: a decoding default that is not a constant. Each open reads another value", () => {
    let n = 0
    const Key = Schema.Struct({ key: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => `key-${++n}`))) })
    const open = () => Schema.decodeUnknownSync(Key)({}).key
    expect([open(), open()]).toEqual(["key-1", "key-2"])
  })
})

describe("in a process", () => {
  const Counter = Program.make("counter", { inputs: { look: {} }, events: { is: { n: Schema.Int } } })
  const startingAt = (first: number) =>
    Counter.toLayer(Effect.gen(function*() {
      const n = yield* State.make("n", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(first))))
      return { look: () => Effect.flatMap(State.get(n), (n) => Counter.emit("is", { n })) }
    }))

  it("the fresh value is made once, at birth, and saved. New code with another one changes no process that lives", async () => {
    const dir = folder()
    await (await one(dir, Counter, startingAt(1))).kill()
    expect(rows(dir, "steps/p")[0]!.body.changes).toEqual([{ state: "n", patch: { set: 1 } }])
    expect(await (await one(dir, Counter, startingAt(100))).tell("look")).toMatchObject([{ n: 1 }])
  })

  it("MIXED: a fresh value read again at each open, as the ledger candidate does. The living process jumps", async () => {
    const dir = folder()
    const { Program, State } = Candidate
    const Counter = Program.make("counter", { inputs: { look: {} }, events: { is: { n: Schema.Int } } })
    const startingAt = (first: number) => {
      const n = State.make("n", { schema: Schema.Int, defaultValue: () => first })
      return Counter.toLayer({ look: () => Effect.flatMap(State.get(n), (n) => Counter.emit("is", { n })) })
    }
    await (await CandidateSupport.one(dir, Counter, startingAt(1))).kill()
    expect(await (await CandidateSupport.one(dir, Counter, startingAt(100))).tell("look")).toMatchObject([{ n: 100 }])
  })

  it("a schema that does not say its fresh value does not compile, and a decoding default does not count as one", () => {
    const wrong = () => [
      // @ts-expect-error: no fresh value
      State.make("n", Schema.Int),
      // @ts-expect-error: a default for old data is no fresh value
      State.make("n", Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))))
    ]
    expect(wrong).toBeTypeOf("function")
  })
})
