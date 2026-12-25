/** States that are not known when construction is over, and libraries that never heard of each other. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, handlers, none, one, opening, P, plain, rows, Sequence, State, Texts, Undo, Zero } from "../kit.ts"

/** One list for each word before a colon. `key` says what it is saved under. */
const keyed = (key: (word: string) => string): any =>
  P.toLayer(Effect.map(State.family("list", Texts), (list) => ({
    ...none,
    save: ({ text }: { readonly text: string }) => State.update(list(key(text.split(":")[0]!)), (all) => [...all, text]),
    all: () => Effect.flatMap(State.get(list(key("shop"))), (texts) => P.emit("all", { texts }))
  })) as any)

describe("a family", () => {
  it("F1: new code that builds its keys another way opens, reads every list as fresh, and nothing says so. This is check 2's own fault", async () => {
    const dir = folder()
    const a = await one(dir, P, keyed((word) => word))
    await a.tell("save", { text: "shop:milk" })
    await a.kill()
    const b = await one(dir, P, keyed((word) => `v2:${word}`))
    expect(await all(b)).toEqual([])
    await b.tell("save", { text: "shop:bread" })
    expect(await all(b)).toEqual(["shop:bread"])
  })
  it("F2: two things whose keys meet share one value. Check 1 sees the family's name and no key", async () => {
    const seen: Array<unknown> = []
    const layer = P.toLayer(Effect.map(State.family("room", Texts), (room) => {
      const of = (user: string, name: string) => room(`${user}/${name}`)
      return { ...none, all: () => Effect.map(State.get(of("a", "b/c")), (texts) => void seen.push(texts)), save: () => State.set(of("a/b", "c"), ["private"]) }
    }) as any) as any
    const copy = await one(folder(), P, layer)
    await copy.tell("save", { text: "" })
    await copy.tell("all")
    expect(seen).toEqual([["private"]])
  })
  it("F3: taken out, it can only be retired key by key, and the author has to know every key of every process", async () => {
    const dir = folder()
    const a = await one(dir, P, keyed((word) => word))
    for (const word of ["shop", "work"]) await a.tell("save", { text: `${word}:x` })
    await a.kill()
    expect(await opening(dir, plain(State.retire("list")))).toHaveLength(2)
    expect(await opening(dir, plain(State.retire("list/")))).toHaveLength(2)
    expect(await opening(dir, plain(Effect.andThen(State.retire("list/shop"), State.retire("list/work"))))).toBe("opened")
  })
})

describe("libraries", () => {
  /** Two libraries, each with a private use of one third library. Neither is at fault. */
  const Invoices = { make: () => Sequence.make("ids") }
  const Tickets = { make: () => Sequence.make("ids") }
  it("L1: two libraries that use a third in private are refused together, and the program's author has no way to part them", async () => {
    expect(await opening(folder(), plain(Effect.andThen(Invoices.make(), Tickets.make())))).toEqual([`two states are named "ids/next"`])
    const Drafts = { make: () => Undo.make() }
    expect(await opening(folder(), plain(Effect.andThen(Drafts.make(), Undo.make())))).toEqual([`two states are named "@kalfa/undo/stacks"`])
  })
  it("L2: a library that renames its own private state strands every process unless it carries the old name for good", async () => {
    const lib = (name: string, renamedFrom: ReadonlyArray<string> = []) => plain(State.make(name, Zero, { renamedFrom }))
    const dir = folder()
    expect(await opening(dir, lib("lib/count"))).toBe("opened")
    expect(await opening(dir, lib("lib/total"))).toEqual([`no state is named "lib/count", and one is saved`])
    // HOLDS: with the old name inside the library, the program says nothing and nothing is lost.
    expect(await opening(dir, lib("lib/total", ["lib/count"]))).toBe("opened")
  })
  it("L3: a library that makes its state only when it is asked is refused at each start that does not ask", async () => {
    const cache = (used: boolean) => plain(used ? State.make("cache/entries", Texts) : Effect.void)
    const dir = folder()
    expect(await opening(dir, cache(true))).toBe("opened")
    expect(await opening(dir, cache(false))).toEqual([`no state is named "cache/entries", and one is saved`])
  })
})
void [handlers, rows]
