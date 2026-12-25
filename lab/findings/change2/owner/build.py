"""Turns the assembled construction form into way 5 of its report: a state is made through its owner.
usage: build.py <folder> <lab/findings/change2/owner>"""
import re, shutil, sys
from pathlib import Path
to, here = Path(sys.argv[1]), Path(sys.argv[2])
def edit(name, pairs):
    text = (to / name).read_text()
    for old, new in pairs:
        assert text.count(old) >= 1, (name, old)
        text = text.replace(old, new)
    (to / name).write_text(text)
shutil.copy(here / "State.ts", to / "kalfa/State.ts")
edit("kalfa/Names.ts", [
    ("readonly made: WeakSet<Base.Any>;", "readonly made: ReadonlyMap<string, Base.Any>;"),
    ("schema: Schema.Codec<any, any>, annotations: Context.Context<never>) {", "schema: Schema.Codec<any, any>, annotations: Context.Context<never>, made: ReadonlyMap<string, Base.Any>) {"),
    ("const family = { schema, made: new WeakSet<Base.Any>(), annotations }", "const family = { schema, made, annotations }"),
    ("this.#familyOf(state.key)?.made.has(state) === true", "[...(this.#familyOf(state.key)?.made.values() ?? [])].includes(state)"),
    ("was made after its program was constructed: make it there", "was made after its program was started"),
    ("They come from the states made while its program is constructed, and from nowhere else.\n * When construction is over the set is closed, and", "They come from the states made through its program, and from nowhere else.\n * When the process starts the set is closed, and"),
])
names = (to / "kalfa/Names.ts").read_text()
(to / "kalfa/Names.ts").write_text(names[:names.index("/** @internal The set that the construction")].rstrip() + "\n")
edit("kalfa/Names.ts", [("import { Context, Effect, Exit, Schema }", "import { Context, Exit, Schema }")])
edit("kalfa/Process.ts", [
    ('import { Current, Names, strict } from "./Names.ts"\n', 'import { Names, strict } from "./Names.ts"\nimport { claimAll } from "./State.ts"\n'),
    ("            Effect.provideService(Current, names),\n", ""),
    ("        const handlers = yield* build(own, scope, names)\n", "        claimAll(program, names)\n        const handlers = yield* build(own, scope)\n"),
    ('scope: Scope.Scope, names: Names) =>', "scope: Scope.Scope) =>"),
    ("was not made while this process was constructed", "was not made through the program of this process"),
])
for n in ["Program.ts"]:
    edit(f"kalfa/{n}", [(""" * const CounterLayer = Counter.toLayer(Effect.gen(function*() {
 *   const count = yield* State.make("count", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
 *   return Counter.of({
 *     add: Effect.fnUntraced(function*({ by }) {
 *       const now = yield* State.updateAndGet(count, (n) => n + by)
 *       if (now > 10) yield* Counter.emit("passed", { count: now })
 *     })
 *   })
 * }))
""", """ * const count = State.make(Counter, "count", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
 *
 * const CounterLayer = Counter.toLayer({
 *   add: Effect.fnUntraced(function*({ by }) {
 *     const now = yield* State.updateAndGet(count, (n) => n + by)
 *     if (now > 10) yield* Counter.emit("passed", { count: now })
 *   })
 * })
""")])
EMPTY = "Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([])))"
edit("programs/Notes.ts", [
    ('State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })', f'State.make(Notes, "notes", {EMPTY})'),
    ('Sequence.make("note-ids")', 'Sequence.make(Notes, "note-ids")'), ("Undo.layer()", "Undo.layer(Notes)")])
edit("programs/Brief.ts", [
    ('State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })', f'State.make(Brief, "notes", {EMPTY})'),
    ("""State.family((path: string) =>
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
)""", 'State.family(Brief, "told", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))')])
edit("programs/Watch.ts", [
    ("""State.family((path: string) =>
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
)""", 'State.family(Watch, "told", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))')])
seq = (to / "lib/Sequence.ts").read_text()
a = seq.index("export const make = (key")
b = seq.index("/**\n * Takes the next number")
seq = seq[:a] + """export const make = (owner: { readonly name: string }, key: string, { renamedFrom = [] }: { readonly renamedFrom?: ReadonlyArray<string> } = {}): Sequence => ({
  [TypeId]: {
    next: State.make(owner, `${key}/next`, Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))), {
      reversible: false,
      renamedFrom: renamedFrom.map((old) => `${old}/next`)
    })
  }
})

""" + seq[b:]
seq = seq.replace("import { type Effect, Schema }", "import { Effect, Schema }").replace('Sequence.make("', 'Sequence.make(Notes, "')
seq = seq.replace(" * The caller names it. Two names", " * The caller names it, and says which program it belongs to. `renamedFrom` is a name the caller gave it before. Two names")
(to / "lib/Sequence.ts").write_text(seq)
undo = (to / "lib/Undo.ts").read_text()
a, b = undo.index('const stacks = State.make('), undo.index("/**\n * Implements undo.")
undo = undo[:a] + "const Steps = Schema.Array(Changes).pipe(Schema.withConstructorDefault(Effect.succeed([])))\nconst History = Schema.Struct({ done: Steps, undone: Steps }).pipe(Schema.withConstructorDefault(Effect.succeed({})))\n\n" + undo[b:]
undo = undo.replace("export const layer = (options?: {", "export const layer = (owner: { readonly name: string }, options?: {").replace("  const depth = options?.depth ?? 100\n", '  const depth = options?.depth ?? 100\n  const stacks = State.make(owner, "@kalfa/undo/stacks", History, { reversible: false })\n').replace("Undo.layer()", "Undo.layer(Notes)").replace(" * `depth` is how many", " * `owner` is the program whose steps it takes back. `depth` is how many")
(to / "lib/Undo.ts").write_text(undo)
every = (to / "lib/Every.ts").read_text()
a = every.index("export const make = ")
(to / "lib/Every.ts").write_text(every[:a] + """export const make = (owner: { readonly name: string }, key: string) => {
  const nextRun = State.make(owner, `${key}/next-run`, Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))), { reversible: false })
  return {
    run: <E, R>(interval: Duration.Input, work: Effect.Effect<void, E, R>): Effect.Effect<void, never, R | Scope.Scope | State.CurrentProcess | Step.Self> => {
      const millis = Duration.toMillis(Duration.fromInputUnsafe(interval))
      return Effect.gen(function*() {
        const wait = (yield* State.get(nextRun)) - (yield* Clock.currentTimeMillis)
        if (wait > 0) yield* Effect.sleep(wait)
        yield* Effect.catchCause(work, (cause) => Effect.logWarning(`"${key}" failed and runs again next time`, cause))
        yield* Step.run(State.set(nextRun, (yield* Clock.currentTimeMillis) + millis))
      }).pipe(Effect.forever, Effect.forkScoped, Effect.asVoid)
    }
  }
}
""")
edit("programs/Watch.ts", [("export const WatchLayer", 'const scans = Every.make(Watch, "scan")\n\nexport const WatchLayer'), ('Every.make("scan", "5 minutes", ', 'scans.run("5 minutes", ')])
