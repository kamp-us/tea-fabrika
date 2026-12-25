/** The case the report marks CANNOT, looked at in the saved bytes. */
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { folder, fresh, one, P, none, rows, State } from "../kit.ts"

it("U4b: one save by code with the old shape first in a union cuts the field off a note it did not touch", async () => {
  const Old = Schema.Struct({ text: Schema.String })
  const New = Schema.Struct({ text: Schema.String, color: Schema.String })
  const list = (item: Schema.Codec<any, any>, add: object): any =>
    P.toLayer(Effect.map(State.make("items", fresh(Schema.Array(item), [])), (items) => ({
      ...none, all: () => Effect.void, save: ({ text }: { readonly text: string }) => State.update(items, (all) => [...all, { text, ...add }])
    })) as any)
  const dir = folder()
  const a = await one(dir, P, list(New, { color: "red" }))
  await a.tell("save", { text: "milk" })
  await a.kill()
  const b = await one(dir, P, list(Schema.Union([Old, New]), {}))
  await b.tell("save", { text: "bread" })
  expect(JSON.stringify(rows(dir, "steps/p").at(-1)!.body.changes)).toMatch(/remove[^}]*color/)
})
