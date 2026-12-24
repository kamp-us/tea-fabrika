/** What today's product keeps, row by row, on the bridge. The names of these tests are the rows of the report's table. */
import { Cause, Effect, Exit, Schema } from "effect"
import { describe, expect, it } from "vitest"

import { Host, Process, Program, State, Tool } from "../kalfa/index.ts"
import * as Later from "../lib/Later.ts"
import { folder, gate, one, rows, said, sleep, until } from "./support.ts"

const Num = { schema: Schema.Int, defaultValue: () => 0 }
const n = State.make("n", Num)
class No extends Schema.TaggedError<No>()("No", { why: Schema.String }) {}

/** A program with one input that does what the test says, and one that looks. */
const P = Program.make("p", {
  inputs: { go: {}, look: {}, other: {} },
  events: { did: { n: Schema.Int }, seen: { n: Schema.Int } },
  error: No
})
const look = () => Effect.flatMap(State.get(n), (value) => P.emit("seen", { n: value }))
const bump = Effect.gen(function*() {
  yield* P.emit("did", { n: yield* State.updateAndGet(n, (x) => x + 1) })
})
const layer = (go: Effect.Effect<void, No, any>, other: Effect.Effect<void, No, any> = Effect.void) =>
  P.toLayer({ go: () => go, look, other: () => other }) as any
const failure = (exit: Exit.Exit<unknown, any>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) as any : undefined)

describe("a step", () => {
  it("a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too", async () => {
    const dir = folder()
    let runs = 0
    const go = Effect.andThen(Effect.sync(() => runs++), Effect.andThen(bump, new No({ why: "not today" })))
    const a = await one(dir, P, layer(go))
    expect(failure(await a.exit("go", {}, "g1"))).toMatchObject({ _tag: "No", why: "not today" })
    expect(await a.tell("look")).toEqual([{ _tag: "seen", n: 0 }])
    await a.kill()
    const b = await one(dir, P, layer(go))
    expect(failure(await b.exit("go", {}, "g1"))).toMatchObject({ _tag: "No", why: "not today" })
    expect(runs).toBe(1)
  })

  it("a defect keeps nothing and ends the life; the same step runs again in the next one, and what waited is done after it", async () => {
    const dir = folder()
    let left = 2
    const p = await one(dir, P, layer(Effect.andThen(bump, Effect.suspend(() => (left-- > 0 ? Effect.die("a bug") : Effect.void)))))
    const [did, seen] = await Promise.all([p.tell("go"), p.tell("look")])
    expect([did, seen]).toEqual([[{ _tag: "did", n: 1 }], [{ _tag: "seen", n: 1 }]])
    expect(rows(dir, "steps/p").filter((row) => row.type === "opened").length).toBe(3)
  })

  it("a step that interrupts itself is a defect, not a quiet drop", async () => {
    const dir = folder()
    const p = await one(dir, P, layer(Effect.interrupt))
    expect(failure(await p.exit("go"))).toMatchObject({ _tag: "Stopped", cause: { message: "p: a step interrupted itself" } })
    expect(said(dir)).toEqual([])
  })

  it.each(["before", "between", "in the host call", "after"])("a copy closed %s its writes keeps nothing, and the next copy does the step once, with no sender", async (where) => {
    const dir = folder()
    let stuck = true
    let reached = false
    const stop = (at: string) => Effect.suspend(() => (stuck && at === where ? ((reached = true), Effect.never) : Effect.void))
    const go = Effect.gen(function*() {
      yield* stop("before")
      yield* State.update(n, (x) => x + 1)
      yield* stop("between")
      yield* Effect.andThen(Effect.promise(() => Promise.resolve()), stop("in the host call"))
      yield* P.emit("did", { n: yield* State.get(n) })
      yield* stop("after")
    })
    const a = await one(dir, P, layer(go))
    await a.post("go")
    await until(() => reached)
    await a.stop()
    expect(said(dir)).toEqual([])
    stuck = false
    await one(dir, P, layer(go))
    await until(() => said(dir).length > 0)
    await sleep(30)
    expect(said(dir)).toEqual([{ did: { n: 1 } }])
  })

  it("a fiber that outlives its step cannot write: the write dies and says so, where today it answers well and is lost", async () => {
    const dir = folder()
    let late: Exit.Exit<void, never> | undefined
    const go = Effect.sleep("20 millis").pipe(
      Effect.andThen(State.update(n, (x) => x + 100)),
      Effect.exit,
      Effect.tap((exit) => Effect.sync(() => (late = exit))),
      Effect.forkDetach,
      Effect.asVoid
    )
    const p = await one(dir, P, layer(go))
    await p.tell("go")
    await until(() => late !== undefined)
    expect(failure(late!).message).toBe("p: a write after its step was over")
    expect(await p.tell("look")).toEqual([{ _tag: "seen", n: 0 }])
  })
})

describe("the inbox", () => {
  it("an input that was accepted needs no sender: the copy dies at any commit after it, and the next one does it by itself", async () => {
    for (const at of [1, 2]) {
      const dir = folder()
      const a = await one(dir, P, layer(bump))
      a.disk.killAt(at + 1)
      await a.p.id
      void a.exit("go", {}, "m").catch(() => undefined)
      await a.disk.died.then(() => undefined, () => undefined)
      await a.kill()
      expect(rows(dir, "inbox/p").length).toBe(1)
      await one(dir, P, layer(bump))
      await until(() => said(dir).length === 1)
      if (at === 1) break // One step is two commits: the message, and the step.
    }
  })

  it("one id is one step, at once, later and after a restart, and each sender gets the first one's events", async () => {
    const dir = folder()
    const a = await one(dir, P, layer(bump))
    const first = await Promise.all([a.tell("go", {}, "m"), a.tell("go", {}, "m")])
    await a.tell("go", {}, "m2")
    first.push(await a.tell("go", {}, "m"))
    await a.kill()
    const b = await one(dir, P, layer(bump))
    first.push(await b.tell("go", {}, "m"))
    expect(first).toEqual(Array.from({ length: 4 }, () => [{ _tag: "did", n: 1 }]))
    expect(said(dir).length).toBe(2)
  })

  it("one id with another message is an error at the sender", async () => {
    const p = await one(folder(), P, layer(bump))
    await p.tell("go", {}, "m")
    expect(failure(await p.exit("look", {}, "m")).message).toMatch(/was sent before with another content/)
  })

  it("a message this code cannot read is refused on record, its sender is told, and the next one is handled", async () => {
    const dir = folder()
    const p = await one(dir, P, layer(bump))
    const at = await p.run(p.p.store.accept("odd", "gone-input", { x: 1 }))
    expect(await p.tell("go")).toEqual([{ _tag: "did", n: 1 }])
    expect((await p.run(p.p.store.outcomeOf(at)))?.record).toMatchObject({ _tag: "refused", reason: "misfit" })
  })
})

describe("the newest open owns the process", () => {
  it("a copy frozen in the middle of a step wakes after its replacement did that step: it writes nothing, and still answers its sender truly", async () => {
    const dir = folder()
    const hold = gate()
    let reached = false
    const old = await one(dir, P, layer(Effect.andThen(Effect.andThen(Effect.sync(() => (reached = true)), hold.wait), bump)))
    const asked = old.exit("go", {}, "g1")
    await until(() => reached)
    const next = await one(dir, P, layer(bump))
    await next.tell("go", {}, "g1")
    const before = rows(dir, "steps/p").length
    hold.open()
    expect(await asked).toEqual(Exit.succeed([{ _tag: "did", n: 1 }]))
    expect(await old.run(old.p.ended)).toMatchObject({ _tag: "TakenOver" })
    expect(rows(dir, "steps/p").length).toBe(before)
    // The old copy goes on taking messages for the new owner, and tells the truth about them.
    expect(await old.tell("go", {}, "g2")).toEqual([{ _tag: "did", n: 2 }])
    expect(await next.tell("look")).toEqual([{ _tag: "seen", n: 2 }])
  })

  it("two copies that open in turn, many times, on one file: every confirmed message is one step", async () => {
    const dir = folder()
    const confirmed: Array<string> = []
    const lives = []
    for (let i = 0; i < 12; i++) {
      const copy = await one(dir, P, layer(bump))
      lives.push(...Array.from({ length: 5 }, (_, j) => copy.tell("go", {}, `${i}-${j}`).then(() => confirmed.push(`${i}-${j}`))))
      await sleep(i % 3)
    }
    await Promise.all(lives)
    expect(confirmed.length).toBe(60)
    expect(said(dir).map((event) => event.did.n)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1))
  })

  it("background work of an old copy cannot write either, and that ends the copy", async () => {
    const dir = folder()
    const tick = gate()
    const Ticking = (from: typeof tick) =>
      P.toLayer(Effect.gen(function*() {
        const { run } = yield* Step_.Self
        yield* Effect.forkScoped(Effect.andThen(from.wait, run(State.update(n, () => 1000))))
        return P.of({ go: () => bump, look, other: () => Effect.void })
      })) as any
    const old = await one(dir, P, Ticking(tick))
    const next = await one(dir, P, layer(bump))
    const before = rows(dir, "steps/p").length
    tick.open()
    expect(await old.run(old.p.ended)).toMatchObject({ _tag: "TakenOver" })
    expect(rows(dir, "steps/p").length).toBe(before)
    expect(await next.tell("go")).toEqual([{ _tag: "did", n: 1 }])
    expect(await Promise.race([next.run(next.p.ended), sleep(30).then(() => "still the owner")])).toBe("still the owner")
  })
})
import * as Step_ from "../kalfa/Step.ts"

describe("a host refuses a whole step from inside a request the step made", () => {
  it.each(["plain", "uninterruptible"])("nothing is kept, no catch or retry in the program sees it, and the next input is taken (%s)", async (kind) => {
    const dir = folder()
    const seen: Array<string> = []
    let refuse = true
    let asked = 0
    const request = Effect.suspend((): Effect.Effect<void> => (asked++, refuse ? Host.deny : Effect.void))
    const body = Effect.gen(function*() {
      yield* bump
      yield* request.pipe(
        Effect.catchCause(() => Effect.sync(() => void seen.push("caught"))),
        Effect.retry({ times: 3 }),
        Effect.exit
      )
      if (refuse && kind === "plain") seen.push("went on")
    })
    const p = await one(dir, P, layer(kind === "plain" ? body : Effect.uninterruptible(body)))
    expect(failure(await p.exit("go", {}, "g"))).toMatchObject({ _tag: "StepRefused", reason: "denied" })
    if (kind === "plain") expect(seen).toEqual([])
    expect([said(dir), asked]).toEqual([[], 1])
    refuse = false
    expect(await p.tell("go")).toEqual([{ _tag: "did", n: 1 }])
    await p.kill() // The refusal is the answer for that id, for good.
    const again = await one(dir, P, layer(body))
    expect(failure(await again.exit("go", {}, "g"))).toMatchObject({ _tag: "StepRefused", reason: "denied" })
  })

  it("a request made from a fiber of the step, or inside a tool, refuses the whole step too", async () => {
    const dir = folder()
    const ask = Tool.make("ask", { parameters: Schema.Struct({}), execute: () => Host.deny })
    const p = await one(dir, P, layer(Effect.andThen(bump, Effect.forkChild(Host.deny).pipe(Effect.andThen(Effect.never))), Effect.andThen(bump, ask({}))))
    expect(failure(await p.exit("go"))).toMatchObject({ reason: "denied" })
    expect(failure(await p.exit("other"))).toMatchObject({ reason: "denied" })
    expect(await p.tell("look")).toEqual([{ _tag: "seen", n: 0 }])
  })
})

describe("outside work asked once", () => {
  const Asked = Schema.Struct({ text: Schema.String })
  it("a step cut after the answer gets the kept answer: success or typed error, known by what was asked and not by its place", async () => {
    const dir = folder()
    const calls: Array<string> = []
    const post = Tool.make("post", {
      parameters: Asked,
      success: Schema.Int,
      error: Schema.String,
      execute: ({ text }, key) => Effect.suspend(() => (calls.push(`${text} ${key}`), text === "bad" ? Effect.fail("no") : Effect.succeed(calls.length)))
    })
    let life = 0
    const go = Effect.gen(function*() {
      // The second life asks in another order. An answer goes to its own question.
      const order = life++ === 0 ? ["a", "bad"] : ["bad", "a"]
      const got: { [text: string]: unknown } = {}
      for (const text of order) got[text] = yield* post({ text }).pipe(Effect.catch((error) => Effect.succeed(`failed: ${error}`)))
      if (life === 1) return yield* Effect.never
      expect(got).toEqual({ a: 1, bad: "failed: no" })
      yield* bump
    })
    const a = await one(dir, P, layer(go as any))
    await a.post("go")
    await until(() => rows(dir, "steps/p").filter((row) => row.type === "answer").length === 2)
    await a.kill()
    await one(dir, P, layer(go as any))
    await until(() => said(dir).length === 1)
    expect(calls.length).toBe(2)
    expect(new Set(calls.map((call) => call.split(" ")[1])).size).toBe(2)
  })

  it("a stop before the answer is kept asks again with the same key, and a tool used outside a step dies", async () => {
    const dir = folder()
    const keys: Array<string> = []
    const post = Tool.make("post", {
      parameters: Asked,
      execute: (_, key) => Effect.suspend(() => (keys.push(key), keys.length === 1 ? Effect.never : Effect.void))
    })
    const a = await one(dir, P, layer(post({ text: "x" })))
    await a.post("go")
    await until(() => keys.length === 1)
    await a.kill()
    await one(dir, P, layer(Effect.andThen(post({ text: "x" }), bump)))
    await until(() => said(dir).length === 1)
    expect(keys[1]).toBe(keys[0])
    expect(failure(await a.run(Effect.exit(post({ text: "x" }) as Effect.Effect<void>))).message).toBe("tool post was used outside a step")
  })

  const Asker = Program.make("asker", {
    inputs: { ask: { text: Schema.String, fail: Schema.Boolean }, ping: {} },
    events: { answered: { text: Schema.String }, pong: {} },
    error: No
  })
  const asker = (execute: (key: string) => Effect.Effect<string>) =>
    Asker.toLayer(Effect.gen(function*() {
      const review = yield* Later.make("review", {
        parameters: Asked,
        execute: (_, key) => execute(key),
        answered: (answer, { text }) => Asker.emit("answered", { text: `${text}: ${answer}` })
      })
      return Asker.of({
        ask: Effect.fnUntraced(function*({ fail, text }) {
          yield* review.ask({ text })
          if (fail) return yield* new No({ why: "" })
        }),
        ping: () => Asker.emit("pong", {})
      })
    }))

  it("work that does not hold the process: others run meanwhile, a restart asks again with the same key, and the answer is one step", async () => {
    const dir = folder()
    const keys: Array<string> = []
    const a = await one(dir, Asker, asker((key) => Effect.suspend(() => (keys.push(key), Effect.never))))
    await a.tell("ask", { text: "x", fail: false })
    await a.exit("ask", { text: "never asked", fail: true })
    await until(() => keys.length === 1)
    await a.tell("ping")
    expect(said(dir)).toEqual([{ pong: {} }])
    await a.kill()
    const b = await one(dir, Asker, asker((key) => Effect.sync(() => (keys.push(key), "yes"))))
    await until(() => said(dir).length === 2)
    await b.kill()
    await one(dir, Asker, asker((key) => Effect.sync(() => (keys.push(key), "again"))))
    await sleep(60)
    expect(said(dir)).toEqual([{ pong: {} }, { answered: { text: "x: yes" } }])
    expect(keys).toEqual([keys[0], keys[0]])
  })

  it("a timer is kept with the step that set it, comes once at its time, also after a restart, and a failed step sets none", async () => {
    const dir = folder()
    const at = Date.now() + 250
    let early = false
    const timer = asker(() => Effect.gen(function*() {
      yield* Effect.sleep(Math.max(0, at - Date.now()))
      early ||= Date.now() < at - 2
      return "due"
    }))
    const a = await one(dir, Asker, timer)
    await a.tell("ask", { text: "t", fail: false })
    await a.exit("ask", { text: "none", fail: true })
    await a.kill()
    await one(dir, Asker, timer)
    await until(() => said(dir).length === 1)
    await sleep(50)
    expect([said(dir), early]).toEqual([[{ answered: { text: "t: due" } }], false])
  })
})

describe("a bad deploy can be taken back", () => {
  it("new code that dies stops the process and loses no input: the old code opens it and answers the very message the new code choked on", async () => {
    const dir = folder()
    const good = await one(dir, P, layer(bump))
    await good.tell("go")
    await good.stop()
    const bad = await one(dir, P, layer(Effect.die("a bug")))
    expect(failure(await bad.exit("go", {}, "choked"))).toMatchObject({ _tag: "Stopped", process: "p", cause: "a bug" })
    await bad.post("look", {}, "late") // Kept, though nobody works on it now.
    await bad.kill()
    const back = await one(dir, P, layer(bump))
    expect(await back.tell("go", {}, "choked")).toEqual([{ _tag: "did", n: 2 }])
    expect(await back.tell("look", {}, "late")).toEqual([{ _tag: "seen", n: 2 }])
  })

  it("the restarts are counted from the last step that was kept", async () => {
    const dir = folder()
    let dies = 0
    // Each message dies twice and then goes: six deaths in all, more than the three restarts.
    const p = await one(dir, P, layer(Effect.suspend(() => (dies++ % 3 < 2 ? Effect.die("again") : bump))))
    for (let i = 0; i < 3; i++) await p.tell("go")
    expect(said(dir).length).toBe(3)
  })
})

describe("the store", () => {
  it.each([[1, false], [2, false], [1, true], [2, true]] as const)("a commit that fails once (commit %i, kept anyway: %s) costs a restart of the life and no message", async (at, kept) => {
    const dir = folder()
    const p = await one(dir, P, layer(bump))
    await p.tell("go")
    p.disk.failAt(at, kept)
    const exit = await p.exit("go", {}, "m")
    if (at === 1) expect(failure(exit)).toMatchObject({ _tag: "Unavailable" })
    expect(await p.tell("go", {}, "m")).toEqual([{ _tag: "did", n: 2 }])
    expect(said(dir).length).toBe(2)
  })

  it("a tool's answer that was kept while its confirmation was lost: the program cannot go on past it, and the outside work is done once", async () => {
    const dir = folder()
    let done = 0
    const work = Tool.make("work", { parameters: Schema.Struct({}), execute: () => Effect.sync(() => void done++) })
    const p = await one(dir, P, layer(Effect.andThen(Effect.catchCause(work({}), () => Effect.void), bump)))
    p.disk.failAt(2, true) // Commit 1 is the message, commit 2 the answer.
    expect(await p.tell("go")).toEqual([{ _tag: "did", n: 1 }])
    expect(done).toBe(1)
    expect(await Promise.race([p.run(p.p.ended), sleep(30).then(() => "still the owner")])).toBe("still the owner")
  })

  const Text = Program.make("text", { inputs: { add: { size: Schema.Int } }, events: { size: { size: Schema.Int } } })
  const text = State.make("text", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
  const TextLayer = Text.toLayer({
    add: Effect.fnUntraced(function*({ size }) {
      const all = yield* State.updateAndGet(text, (all) => [...all, "x".repeat(size)])
      yield* Text.emit("size", { size: all.join("").length })
    })
  })

  it("a step too big for one entry is refused, its sender is told, and the process goes on. Today it ends the job for good", async () => {
    const dir = folder()
    const p = await one(dir, Text, TextLayer, { bytes: 10_000 })
    await p.tell("add", { size: 5_000 })
    expect(failure(await p.exit("add", { size: 20_000 }))).toMatchObject({ _tag: "StepRefused", reason: "too big" })
    expect(await p.tell("add", { size: 5 })).toEqual([{ _tag: "size", size: 5_005 }])
  })

  it("states may weigh more than one entry: 6 MB of them, saved in steps of 500 KB, open again whole", async () => {
    const dir = folder()
    const p = await one(dir, Text, TextLayer)
    for (let i = 0; i < 12; i++) await p.tell("add", { size: 500_000 })
    expect(rows(dir, "snapshots/p").length).toBeGreaterThan(3)
    await p.kill()
    const again = await one(dir, Text, TextLayer)
    expect(await again.tell("add", { size: 1 })).toEqual([{ _tag: "size", size: 6_000_001 }])
  })

  it("a stop between any two writes of a snapshot changes nothing", async () => {
    const dir = folder()
    const settings = { snapshot: 300 }
    let sum = 0
    for (let life = 0; life < 40; life++) {
      const p = await one(dir, Text, TextLayer, { settings })
      p.disk.killAt(1 + (life % 9))
      for (let i = 0; i < 5; i++) {
        const id = `${life}-${i}`
        const size = 50 + i
        const [event] = await Promise.race([p.tell("add", { size }, id), p.disk.died.then(() => [])]).catch(() => [])
        if (event === undefined) break
      }
      await p.kill()
      const check = await one(dir, Text, TextLayer, { settings })
      for (let i = 0; i < 5; i++) {
        sum += 50 + i
        expect(await check.tell("add", { size: 50 + i }, `${life}-${i}`)).toEqual([{ _tag: "size", size: sum }])
      }
      await check.kill()
    }
    expect(rows(dir, "snapshots/text").length + rows(dir, "snapshots/p").length).toBeGreaterThan(3)
  }, 60_000)

  it("an entry that is no step is loud when the process opens, and nothing runs", async () => {
    const dir = folder()
    const a = await one(dir, P, layer(bump))
    await a.tell("go")
    const { EntryId, Ledger } = await import("@kalfa/ledger")
    await a.run(Effect.flatMap(Ledger, (ledger) => ledger.append("steps/p", EntryId.make("forged"), { type: "step", body: { cursor: 9 } })))
    await a.kill()
    await expect(one(dir, P, layer(bump))).rejects.toThrow(/holds an entry that is no step/)
  })

  it("the arguments and the program a process was born with stand for its whole life", async () => {
    const dir = folder()
    const Args = Program.make("p", { args: { folder: Schema.String }, inputs: { go: {} } })
    const Other = Program.make("other", { args: { folder: Schema.String }, inputs: { go: {} } })
    await (await one(dir, Args, Args.toLayer({ go: () => Effect.void }), { args: { folder: "a" } })).kill()
    await expect(one(dir, Args, Args.toLayer({ go: () => Effect.void }), { args: { folder: "b" } })).rejects.toThrow(/other arguments/)
    await expect(one(dir, Other, Other.toLayer({ go: () => Effect.void }), { args: { folder: "a" } })).rejects.toThrow(/is not a process of other/)
  })
})
void Process
