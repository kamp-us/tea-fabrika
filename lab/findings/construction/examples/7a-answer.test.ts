/**
 * Shows: one search answer goes to the one who asked. The page is upstream's `Rpc`. A lost answer is given again from the
 * record under the same `ref`, also after a reopen, and nothing runs twice.
 */
import { Cause, Effect, Exit, Stream } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"

import { Process } from "../kalfa/index.ts"
import * as Call from "../lib/Call.ts"
import * as Told from "../programs/Notes.ts"
import { Archive, Calls, Missing, Notes, NotesLayer, Save, Search } from "../programs/NotesWithReplies.ts"
import { folder, one, rows } from "../test/support.ts"

const open = (dir: string) => one(dir, Notes, NotesLayer)
type Copy = Awaited<ReturnType<typeof open>>
const save = (p: Copy, ref: string, text: string) => p.run(Call.ask(p.p, Save, { text }, { ref }))
const search = (p: Copy, ref: string, text: string) => p.run(Call.ask(p.p, Search, { text }, { ref })).then((notes) => notes.map(({ id, text }) => `${id} ${text}`))
const archive = (p: Copy, ref: string, id: number) => p.run(Effect.exit(Call.ask(p.p, Archive, { id }, { ref })))
const steps = (dir: string) => rows(dir, "steps/p").filter(({ type }) => type !== "opened").length

describe("a call with an answer", () => {
  it("two searches at once from one caller: each gets its own answer, with its own type", async () => {
    const p = await open(folder())
    await save(p, "1", "oat milk")
    await save(p, "2", "rye bread")
    expect(await Promise.all([search(p, "s1", "milk"), search(p, "s2", "bread")])).toEqual([["1 oat milk"], ["2 rye bread"]])
    const asked = Call.ask(p.p, Search, { text: "" }, { ref: "s3" })
    expectTypeOf<Effect.Success<typeof asked>>().toEqualTypeOf<ReadonlyArray<Told.Note>>()
    const put = Call.ask(p.p, Archive, { id: 1 }, { ref: "a" })
    expectTypeOf<Effect.Error<typeof put>>().toEqualTypeOf<Missing | Process.Trouble>()
  })

  it("THE LOST ANSWER: the caller goes before it hears. Asked again under its ref, the call is answered from the record, now and after a reopen", async () => {
    const dir = folder()
    const p = await open(dir)
    await save(p, "1", "milk")
    await search(p, "s1", "") // This answer is thrown away, as a caller that died would.
    await save(p, "2", "bread")
    const before = steps(dir)
    expect(await search(p, "s1", "")).toEqual(["1 milk"]) // The answer of its own step, and not of today.
    expect((await save(p, "2", "bread")).id).toBe(2) // For a save it matters more: no second note.
    await p.kill()
    const again = await open(dir)
    expect(await search(again, "s1", "")).toEqual(["1 milk"])
    expect(steps(dir)).toBe(before)
    expect(await search(again, "s2", "")).toEqual(["1 milk", "2 bread"]) // A new ref is a new question.
  })

  it("the stop came before the step was kept: the message is safe, its step runs after the reopen, and the same ref gets that answer", async () => {
    const dir = folder()
    const p = await open(dir)
    await save(p, "1", "milk")
    p.disk.killAt(2) // The first write keeps the message. The second would keep the step.
    void search(p, "s1", "").catch(() => undefined)
    await p.disk.died
    await p.kill()
    const again = await open(dir)
    expect(await search(again, "s1", "")).toEqual(["1 milk"])
    expect(rows(dir, "inbox/p").filter(({ id }) => id === "s1").length).toBe(1)
  })

  it("a typed failure is an answer too, and stays the answer of its ref", async () => {
    const p = await open(folder())
    expect(await archive(p, "a1", 1)).toEqual(Exit.fail(new Missing({ id: 1 })))
    await save(p, "1", "milk")
    expect(await archive(p, "a1", 1)).toEqual(Exit.fail(new Missing({ id: 1 })))
    expect(await archive(p, "a2", 1)).toMatchObject(Exit.succeed({ id: 1, archived: true }))
  })

  it("LIMIT: `ref` is the whole match. Two callers that pick one ref are one call, and with another question the second is a defect", async () => {
    const p = await open(folder())
    await save(p, "1", "milk")
    await search(p, "x", "milk")
    await save(p, "2", "more milk")
    expect(await search(p, "x", "milk")).toEqual(["1 milk"]) // The first caller's old answer.
    const exit = await p.run(Effect.exit(Call.ask(p.p, Search, { text: "other" }, { ref: "x" })))
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toMatch(/was sent before with another content/)
  })

  it("a handler that gives no answer, or another shape, does not compile", () => {
    const wrong = () => {
      const other = { save: () => Effect.succeed(new Told.Note({ id: 1, text: "a", archived: false })), archive: () => Effect.fail(new Missing({ id: 1 })) }
      // @ts-expect-error: a search answers with notes
      Call.handlers(Calls, { ...other, search: () => Effect.void })
      // @ts-expect-error: a search has no typed failure
      Call.handlers(Calls, { ...other, search: () => Effect.fail(new Missing({ id: 1 })) })
    }
    expect(wrong).toBeTypeOf("function")
  })
})

describe("the same with a `found` event (`programs/Notes.ts`)", () => {
  it("who listens hears every search, and two alike look the same: nothing in them says whose they are", async () => {
    const p = await one(folder(), Told.Notes, Told.NotesLayer)
    await p.tell("save", { text: "milk" })
    await Promise.all([p.tell("find", { text: "milk" }, "ann-1"), p.tell("find", { text: "milk" }, "bob-1")])
    const heard = await p.run(p.p.events.pipe(Stream.filter(({ _tag }) => _tag === "found"), Stream.take(2), Stream.runCollect))
    expect(heard[0]).toEqual(heard[1])
  })

  it("FAIR TO IT: `send` in this kernel already gives a sender its own step's events, again under one id. What lacks is the type", async () => {
    const p = await one(folder(), Told.Notes, Told.NotesLayer)
    await p.tell("save", { text: "milk" })
    const first = await p.tell("find", { text: "" }, "s1")
    await p.tell("save", { text: "bread" })
    expect(await p.tell("find", { text: "" }, "s1")).toEqual(first)
    const sent = p.p.send("find", { text: "" })
    // Any number of any event the program has. The caller must look for `found`, and `missing` is no failure.
    expectTypeOf<Effect.Success<typeof sent>[number]["_tag"]>().toEqualTypeOf<
      "saved" | "found" | "archived" | "missing" | "undone" | "redone" | "nothingToUndo" | "nothingToRedo"
    >()
  })
})
