// Identity by name: who shares a name without knowing it, and whether the kernel can refuse.
import { Effect, Layer, Schema } from "effect"
import { Activity, WorkflowEngine } from "effect/workflow"
import { expect, it } from "vitest"
import { connect, program, state, step } from "../../contenders/workflow/kernel.ts"
import { Brief, BriefLive } from "../../contenders/workflow/programs/brief.ts"
import { Notes, NotesLive } from "../../contenders/workflow/programs/notes.ts"
import { Host, Watch, WatchLive } from "../../contenders/workflow/programs/watch.ts"
import { life, outcome, rows, tmpFile, until } from "./kit.ts"

const none = Schema.Struct({})

// A library, written against the public surface. Its author cannot know how often a program calls it.
const lines = state("log/lines", Schema.Array(Schema.String), () => [])
const Log = { write: (line: string) => step("log/write", Effect.asVoid(lines.update((all) => [...all, line]))) }

it("a library function that is itself a step works once per input: the second call is dropped in silence", async () => {
  const P = program("two-lines", { inputs: { go: none }, events: {} })
  const Live = P.toLayer({ go: () => Effect.andThen(Log.write("started"), Log.write("finished")) })
  const file = tmpFile()
  await life(file, Live, (l) => l.run(P.send("p", "m1", "go", {})))
  expect(rows(file)["p/log/lines"]).toEqual(["started"])
})

it("a step and a library's Activity share one name space: with one name and two result shapes the input fails for good", async () => {
  const P = program("host-and-step", { inputs: { go: none }, events: {} })
  const Live = P.toLayer({
    go: () =>
      Effect.andThen(
        Activity.make({ name: "fetch", success: Schema.Number, execute: Effect.succeed(1) }),
        step("fetch", Effect.void)
      )
  })
  await life(tmpFile(), Live, async (l) => {
    expect(await outcome(l.run(P.send("p", "m1", "go", {})))).toMatch(/^failed/)
  })
})

// ---- the fix: ten lines around upstream's engine, below both `step` and a bare Activity
const strict = Layer.effect(
  WorkflowEngine.WorkflowEngine,
  Effect.gen(function*() {
    const engine = yield* WorkflowEngine.WorkflowEngine
    const seen = new WeakMap<object, Map<string, object>>() // one WorkflowInstance per run of the body
    const wrapped = Object.create(engine)
    wrapped.activityExecute = (activity: Activity.Any, attempt: number) =>
      Effect.flatMap(WorkflowEngine.WorkflowInstance, (instance) => {
        const names = seen.get(instance) ?? new Map()
        seen.set(instance, names)
        const key = `${activity.name}/${attempt}`
        if (names.has(key)) return Effect.die(`two steps are named "${activity.name}" in one run`)
        names.set(key, activity)
        return (engine as any).activityExecute(activity, attempt)
      })
    return wrapped
  })
)
it("the kernel CAN refuse a second step of one name: a wrapper around the engine makes it an error, and a replay still works", async () => {
  const P = program("strict", { inputs: { twice: none, once: none }, events: {} })
  const Live = P.toLayer({
    twice: () => Effect.andThen(Log.write("started"), Log.write("finished")),
    once: () => Log.write("only")
  }).pipe(Layer.provide(strict))
  const file = tmpFile()
  await life(file, Live, async (l) => {
    expect(await outcome(l.run(P.send("p", "m1", "twice", {})))).toMatch(/two steps are named "log\/write"/)
    expect(await outcome(l.run(P.send("p", "m2", "once", {})))).toMatch(/^ok/)
  })
  // but the first of the two is already committed: the refusal comes too late to be all or nothing
  expect(rows(file)["p/log/lines"]).toEqual(["started", "only"])
})

it("process `a/b` with message `c` and process `a` with message `b/c` are one input: the second is dropped in silence", async () => {
  const file = tmpFile()
  await life(file, NotesLive, async (l) => {
    await l.run(Notes.send("team/ada", "1", "save", { text: "first" }))
    expect(await l.run(Notes.send("team", "ada/1", "save", { text: "second" }))).toEqual([{ event: "saved", payload: { id: 1 } }])
  })
  expect(rows(file)["team/notes"]).toBeUndefined()
})

it("the builder's own Watch and Brief cannot run as one process id: both keep a state named `told`", async () => {
  const file = tmpFile()
  const host = Layer.succeed(Host, { changedFiles: () => Effect.succeed([{ path: "a.ts", change: "modified" }]) })
  await life(file, Layer.mergeAll(WatchLive.pipe(Layer.provide(host)), BriefLive), async (l) => {
    await l.run(Watch.post("repo", "t0", "tick", { folder: "src", n: 0, everyMillis: 60_000 }))
    await until(() => rows(file)["repo/told"] !== undefined)
    expect(await outcome(l.run(Brief.send("repo", "c1", "changed", { path: "a.ts", change: "modified" })))).toMatch(/^failed/)
  })
})

it("one event wired to two inputs of one process: only the first wire is delivered, the second is dropped in silence", async () => {
  const seen = state("seen", Schema.Array(Schema.String), () => [])
  const From = program("from", { inputs: { go: none }, events: { out: none } })
  const To = program("to", { inputs: { left: none, right: none }, events: {} })
  const live = Layer.mergeAll(
    From.toLayer({ go: () => step("go", From.say("out", {})) }),
    To.toLayer({
      left: () => step("left", Effect.asVoid(seen.update((all) => [...all, "left"]))),
      right: () => step("right", Effect.asVoid(seen.update((all) => [...all, "right"])))
    }),
    connect({ program: From, process: "f", event: "out" }, { program: To, process: "t", input: "left" }),
    connect({ program: From, process: "f", event: "out" }, { program: To, process: "t", input: "right" })
  )
  const file = tmpFile()
  await life(file, live, async (l) => {
    await l.run(From.send("f", "m1", "go", {}))
    await until(() => rows(file)["t/seen"]?.length === 2, 1000)
  })
  expect(rows(file)["t/seen"]).toHaveLength(1)
})
