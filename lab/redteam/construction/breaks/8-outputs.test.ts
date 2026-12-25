/** The newest part of the kernel, outputs (`lib/Output.ts`, `028507c`): the names that check 1 forgot. */
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import * as Output from "../../../findings/construction/lib/Output.ts"
import { folder, one, P, plain } from "../kit.ts"

it("O1: two libraries that name one output the same are not refused. The later one answers for both, in silence", async () => {
  const [mine, theirs] = [Output.make("size", Schema.Int), Output.make("size", Schema.Int)]
  const copy = await one(folder(), P, plain(Effect.andThen(mine.from(Effect.succeed(1)), theirs.from(Effect.succeed(2)))))
  expect(await copy.run(mine.read(copy.p))).toBe(2)
})
