/** The same question to the owner form: it can look with no construction, so nothing of the program runs. */
import { join } from "node:path"
import { Effect, ManagedRuntime, Schema } from "effect"
import { expect, it } from "vitest"
import * as Disk from "../../../candidates/ledger/test/disk.ts"
import { Current, Names } from "../../../findings/construction/kalfa/Names.ts"
import * as Store from "../../../findings/construction/kalfa/Store.ts"
import { folder, none, one, Program, rows } from "../kit.ts"
import * as Owned from "../rival/Owned.ts"

const version = (name: string, renamedFrom: ReadonlyArray<string> = []) => {
  const Notes = Program.make("p", { inputs: { save: { text: Schema.String }, all: {}, undo: {}, redo: {} } })
  Owned.state(Notes, name, { schema: Schema.Array(Schema.String), defaultValue: () => [], renamedFrom })
  return Notes
}
it("the owner form is looked at from its declarations alone: a refusal, or what would change, with no layer, no handler and no write", async () => {
  const dir = folder()
  const Old = version("notes")
  await (await one(dir, Old, Owned.implement(Old, { ...none, all: () => Effect.void, save: () => Effect.void }))).kill()
  const before = rows(dir, "")
  const disk = Disk.open(join(dir, "ledger.db"))
  const runtime = ManagedRuntime.make(disk.layer)
  const look = (program: any) => runtime.runPromise(Effect.gen(function*() {
    const store = yield* Store.make("p", Store.defaults)
    const log = yield* store.look(program.name, {})
    const names = new Names()
    yield* Effect.provideService(Owned.claimAll(program), Current, names)
    return names.check(log.states, log.renamed)
  }) as Effect.Effect<any>)
  expect(await look(version("cards"))).toEqual({ problems: [`no state is named "notes", and one is saved`] })
  expect(await look(version("cards", ["notes"]))).toMatchObject({ problems: undefined, renamed: { notes: "cards" }, born: [] })
  disk.kill()
  expect(rows(dir, "")).toEqual(before)
})
