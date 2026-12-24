/**
 * The composition test: libraries that know nothing of each other, of Notes or of the kernel's insides.
 */
import { assert, describe, it } from "@effect/vitest"
import { Array, Context, Duration, Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Journal, Process, Program, State, Step } from "../kalfa/index.ts"
import * as Audit from "../lib/Audit.ts"
import * as Every from "../lib/Every.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { Watch, WatchLayer, Worktree, type Change } from "../programs/Watch.ts"

const tags = (events: ReadonlyArray<{ readonly _tag: string }>) => events.map((event) => event._tag)

describe("a program with every library", () => {
  const items = State.make("items", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
  const ids = Sequence.make("item-ids")
  const Todo = Program.make("todo", {
    inputs: { add: { title: Schema.String } },
    events: { added: { id: Schema.Int } }
  }).pipe(Undo.undoable, Audit.audited, RateLimit.limited)
  const TodoLayer = Todo.toLayer({
    add: Effect.fnUntraced(function*({ title }) {
      yield* State.update(items, Array.append(title))
      yield* Todo.emit("added", { id: yield* Sequence.next(ids) })
    })
  }).pipe(
    Layer.provide([Undo.layer(), Audit.layer, RateLimit.layer({ limit: 3, window: "1 minute" })]),
    Layer.provideMerge(Journal.layerMemory)
  )

  it.effect("undo leaves the trail, the limit and the sequence alone, with no word from the program", () =>
    Effect.gen(function*() {
      const todo = yield* Process.make(Todo, { id: "one" })
      yield* todo.send("add", { title: "a" })
      yield* todo.send("add", { title: "b" })
      const undone = yield* todo.send("undo", {})
      assert.deepStrictEqual(undone, [{ _tag: "undone", states: ["items"] }])
      assert.deepStrictEqual(yield* todo.query(State.get(items)), ["a"])
      const again = yield* todo.send("add", { title: "c" })
      assert.deepStrictEqual(again, [{ _tag: "added", id: 3 }])
      const trail = yield* todo.query(Audit.entries)
      assert.deepStrictEqual(trail.map((entry) => entry.input), ["add", "add", "undo", "add"])
    }).pipe(Effect.scoped, Effect.provide(TodoLayer)))

  it.effect("a refused message keeps nothing, and its typed error reaches the sender", () =>
    Effect.gen(function*() {
      const todo = yield* Process.make(Todo, { id: "one" })
      yield* Effect.forEach(["a", "b", "c"], (title) => todo.send("add", { title }))
      const error = yield* Effect.flip(todo.send("add", { title: "d" }))
      assert.strictEqual(error._tag, "RateLimited")
      if (error._tag === "RateLimited") assert.strictEqual(Duration.toSeconds(error.retryAfter), 60)
      assert.lengthOf(yield* todo.query(State.get(items)), 3)
      assert.lengthOf(yield* todo.query(Audit.entries), 3)
      yield* TestClock.adjust("1 minute")
      yield* todo.send("add", { title: "d" })
    }).pipe(Effect.scoped, Effect.provide(TodoLayer)))
})

describe("Notes", () => {
  const live = Layer.provideMerge(NotesLayer, Journal.layerMemory)

  it.effect("undo and redo survive a restart, and undo twice walks back two steps", () =>
    Effect.gen(function*() {
      yield* Effect.scoped(Effect.gen(function*() {
        const notes = yield* Process.make(Notes, { id: "mine" })
        yield* notes.send("save", { text: "one" })
        yield* notes.send("archive", { id: 1 })
        yield* notes.send("undo", {})
      }))
      const notes = yield* Process.make(Notes, { id: "mine" })
      const texts = Effect.map(notes.send("find", { text: "" }), (events) => {
        const [found] = events
        return found?._tag === "found" ? found.notes.map((note) => note.text) : undefined
      })
      assert.deepStrictEqual(yield* texts, ["one"])
      yield* notes.send("redo", {})
      assert.deepStrictEqual(yield* texts, [])
      yield* notes.send("undo", {})
      yield* notes.send("undo", {})
      assert.deepStrictEqual(yield* texts, [])
      assert.deepStrictEqual(tags(yield* notes.send("undo", {})), ["nothingToUndo"])
    }).pipe(Effect.scoped, Effect.provide(live)))
})

describe("a step", () => {
  class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}
  const a = State.make("a", { schema: Schema.Int, defaultValue: () => 0 })
  const b = State.make("b", { schema: Schema.Int, defaultValue: () => 0 })
  const Pair = Program.make("pair", {
    inputs: { both: { fail: Schema.Boolean } },
    events: { did: {} },
    error: Broken
  })
  const PairLayer = Pair.toLayer({
    both: Effect.fnUntraced(function*({ fail }) {
      yield* State.set(a, 1)
      yield* Pair.emit("did", {})
      yield* State.set(b, 1)
      if (fail) return yield* new Broken()
    })
  })

  it.effect("that fails keeps no write and no event, and the same id can be sent again", () =>
    Effect.gen(function*() {
      const pair = yield* Process.make(Pair, { id: "p" })
      const error = yield* Effect.flip(pair.send("both", { fail: true }, { id: "m" }))
      assert.strictEqual(error._tag, "Broken")
      assert.deepStrictEqual(yield* pair.query(Effect.all([State.get(a), State.get(b)])), [0, 0])
      assert.deepStrictEqual(yield* (yield* Journal.Journal).read("p"), [])
      assert.deepStrictEqual(tags(yield* pair.send("both", { fail: false }, { id: "m" })), ["did"])
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(PairLayer, Journal.layerMemory))))

  it.effect("two declarations of one key are a defect that says so", () =>
    Effect.gen(function*() {
      const twin = State.make("a", { schema: Schema.String, defaultValue: () => "" })
      const pair = yield* Process.make(Pair, { id: "p" })
      yield* pair.query(State.get(a))
      const exit = yield* Effect.exit(pair.query(State.get(twin)))
      assert.include(String(exit), `two states have the key`)
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(PairLayer, Journal.layerMemory))))

  it("a change turned around twice is the same change", () => {
    const change = { state: "a", after: 1 }
    assert.deepStrictEqual(Step.invert(change), { state: "a", before: 1 })
    assert.deepStrictEqual(Step.invert(Step.invert(change)), change)
  })
})

describe("a state that changed", () => {
  const Keep = Program.make("keep", { inputs: { add: { n: Schema.Int } } })
  const before = State.make("numbers", { schema: Schema.Array(Schema.Int), defaultValue: () => [] })
  const layer = (state: State.State<ReadonlyArray<number>>) =>
    Keep.toLayer({ add: ({ n }) => State.update(state, Array.append(n)) })
  const story = (after: State.State<ReadonlyArray<number>>) =>
    Effect.gen(function*() {
      yield* Effect.scoped(Effect.gen(function*() {
        yield* (yield* Process.make(Keep, { id: "k" })).send("add", { n: 1 })
      })).pipe(Effect.provide(layer(before)))
      return yield* Effect.scoped(Effect.gen(function*() {
        const keep = yield* Process.make(Keep, { id: "k" })
        yield* keep.send("add", { n: 2 })
        return yield* keep.query(State.get(after))
      })).pipe(Effect.provide(layer(after)))
    }).pipe(Effect.provide(Journal.layerMemory))

  it.effect("keeps its value under a new key when `renamedFrom` names the old one", () =>
    Effect.gen(function*() {
      const options = { schema: Schema.Array(Schema.Int), defaultValue: () => [] }
      assert.deepStrictEqual(yield* story(State.make("cards", { ...options, renamedFrom: ["numbers"] })), [1, 2])
    }))

  it.effect("undo and redo walk back and forth across the change of name", () =>
    Effect.gen(function*() {
      const Kept = Program.make("kept", { inputs: { add: { n: Schema.Int } } }).pipe(Undo.undoable)
      const after = State.make("cards", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
        renamedFrom: ["numbers"]
      })
      const kept = (state: State.State<ReadonlyArray<number>>) =>
        Kept.toLayer({ add: ({ n }) => State.update(state, Array.append(n)) }).pipe(Layer.provide(Undo.layer()))
      yield* Effect.scoped(Effect.gen(function*() {
        const old = yield* Process.make(Kept, { id: "k" })
        yield* old.send("add", { n: 1 })
        yield* old.send("add", { n: 2 })
      })).pipe(Effect.provide(kept(before)))
      yield* Effect.scoped(Effect.gen(function*() {
        const now = yield* Process.make(Kept, { id: "k" })
        const then = (input: "undo" | "redo") => Effect.andThen(now.send(input, {}), now.query(State.get(after)))
        yield* now.send("add", { n: 3 })
        assert.deepStrictEqual(yield* now.query(State.get(after)), [1, 2, 3])
        assert.deepStrictEqual(yield* then("undo"), [1, 2]) // the step after the change of name
        assert.deepStrictEqual(yield* then("undo"), [1]) // a step from before it
        assert.deepStrictEqual(yield* then("redo"), [1, 2])
        assert.deepStrictEqual(yield* then("redo"), [1, 2, 3])
        yield* then("undo")
        yield* then("undo")
        yield* now.send("add", { n: 4 })
        assert.deepStrictEqual(yield* now.query(State.get(after)), [1, 4])
        assert.deepStrictEqual(yield* then("undo"), [1])
      })).pipe(Effect.provide(kept(after)))
    }).pipe(Effect.provide(Journal.layerMemory)))

  it.effect("BREAKS in silence when nobody says so: the renamed state is empty", () =>
    Effect.gen(function*() {
      const options = { schema: Schema.Array(Schema.Int), defaultValue: () => [] }
      assert.deepStrictEqual(yield* story(State.make("cards", options)), [2])
    }))

  it.effect("BREAKS in silence when old code writes after new code: the field it does not know is gone", () =>
    Effect.gen(function*() {
      const Old = Schema.Struct({ text: Schema.String })
      const New = Schema.Struct({ text: Schema.String, color: Schema.optionalKey(Schema.String) })
      const Card = Program.make("card", { inputs: { edit: { text: Schema.String } } })
      const old = State.make("card", { schema: Old, defaultValue: () => ({ text: "" }) })
      const now = State.make("card", { schema: New, defaultValue: () => ({ text: "" }) })
      const newer = Card.toLayer({ edit: ({ text }) => State.set(now, { text, color: "red" }) })
      const older = Card.toLayer({ edit: ({ text }) => State.update(old, (card) => ({ ...card, text })) })
      const start = Process.make(Card, { id: "c" })
      const edit = (text: string) => Effect.scoped(Effect.flatMap(start, (card) => card.send("edit", { text })))
      const look = Effect.scoped(Effect.flatMap(start, (card) => card.query(State.get(now)))).pipe(Effect.provide(newer))
      yield* edit("tea").pipe(Effect.provide(newer))
      assert.deepStrictEqual(yield* look, { text: "tea", color: "red" })
      yield* edit("milk").pipe(Effect.provide(older))
      assert.deepStrictEqual(yield* look, { text: "milk" })
    }).pipe(Effect.provide(Journal.layerMemory)))
})

describe("one library twice in one program", () => {
  it.effect("two sequences count apart, because the program names each", () =>
    Effect.gen(function*() {
      const [notes, receipts] = [Sequence.make("note-ids"), Sequence.make("receipts")]
      const Desk = Program.make("desk", {
        inputs: { note: {}, receipt: {} },
        events: { gave: { n: Schema.Int } }
      })
      const DeskLayer = Desk.toLayer({
        note: () => Effect.flatMap(Sequence.next(notes), (n) => Desk.emit("gave", { n })),
        receipt: () => Effect.flatMap(Sequence.next(receipts), (n) => Desk.emit("gave", { n }))
      })
      const given = yield* Effect.gen(function*() {
        const desk = yield* Process.make(Desk, { id: "d" })
        return [yield* desk.send("note", {}), yield* desk.send("note", {}), yield* desk.send("receipt", {})]
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(DeskLayer, Journal.layerMemory)))
      assert.deepStrictEqual(given.flat().map((event) => event.n), [1, 2, 1])
    }))
})

describe("Watch by itself", () => {
  it.effect("tells each new change once, across a restart, and keeps its rhythm", () =>
    Effect.gen(function*() {
      const disk: { changes: ReadonlyArray<Change>; asked: number } = { changes: [], asked: 0 }
      const Host = Layer.succeed(Worktree, {
        changes: () => Effect.sync(() => (disk.asked++, disk.changes))
      })
      yield* Effect.gen(function*() {
        const live = Effect.gen(function*() {
          const watch = yield* Process.make(Watch, { id: "w", args: { folder: "src" } })
          yield* Effect.yieldNow
          return watch
        })
        disk.changes = [{ path: "a", change: "1" }]
        yield* Effect.scoped(Effect.andThen(live, TestClock.adjust("1 minute")))
        assert.strictEqual(disk.asked, 1)
        yield* live
        yield* TestClock.adjust("1 minute")
        assert.strictEqual(disk.asked, 1)
        disk.changes = [{ path: "a", change: "1" }, { path: "b", change: "2" }]
        yield* TestClock.adjust("4 minutes")
        assert.strictEqual(disk.asked, 2)
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(Layer.provide(WatchLayer, Host), memory)))
      const lines = yield* memoryRead("w")
      assert.deepStrictEqual(
        lines.flatMap((line) => JSON.parse(line).events).map(({ event, tag }: any) => [tag, event.path]),
        [["changed", "a"], ["changed", "b"]]
      )
    }))

  const kept = new Map<string, Array<string>>()
  const memoryRead = (id: string) => Effect.sync(() => kept.get(id) ?? [])
  const memory = Layer.succeed(Journal.Journal, {
    read: memoryRead,
    append: (id, line) => Effect.sync(() => void kept.set(id, [...(kept.get(id) ?? []), line]))
  })

  it.effect("a slow host does not hold up other messages while the timer waits for it", () =>
    Effect.gen(function*() {
      const Slow = Program.make("slow", { inputs: { ping: {} }, events: { pong: {} } })
      const SlowLayer = Slow.toLayer(Effect.gen(function*() {
        yield* Every.make("tick", "1 hour", Effect.never)
        return Slow.of({ ping: () => Slow.emit("pong", {}) })
      }))
      yield* Effect.gen(function*() {
        const slow = yield* Process.make(Slow, { id: "s" })
        const fiber = yield* Effect.forkChild(slow.send("ping", {}))
        assert.deepStrictEqual(tags(yield* Fiber.join(fiber)), ["pong"])
      }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(SlowLayer, Journal.layerMemory)))
    }))
})

it("a declaration is a value with no handlers in it", () => {
  assert.deepStrictEqual(Object.keys({ ...Notes.inputs, ...Notes.merged }), ["save", "find", "archive", "undo", "redo"])
  assert.isTrue(Context.get(State.make("x", { schema: Schema.Int, defaultValue: () => 0 }).annotations, State.Reversible))
})
