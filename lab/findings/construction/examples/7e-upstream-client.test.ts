/**
 * Shows: upstream's own `RpcGroup` server and client run on top of a saved process, with the same declarations. What they
 * do not bring is a name for a call that outlives the client: without a `ref` of the caller's, a try after a lost answer is a new call.
 */
import { Effect } from "effect"
import { RpcTest } from "effect/rpc"
import { expect, it } from "vitest"

import * as Call from "../lib/Call.ts"
import { Active, Archive, Calls, Missing, Notes, NotesLayer, Save, Search } from "../programs/NotesWithReplies.ts"
import { folder, one } from "../test/support.ts"

it("a typed client over the saved process. The ref goes in a header, and leaving it out makes a second note", async () => {
  const p = await one(folder(), Notes, NotesLayer)
  const server = Calls.toLayer({
    save: (payload, { headers, requestId }) => Effect.orDie(Call.ask(p.p, Save, payload, { ref: headers["ref"] ?? `rpc-${requestId}` })),
    search: (payload, { requestId }) => Effect.orDie(Call.ask(p.p, Search, payload, { ref: `rpc-${requestId}` })),
    archive: (payload, { requestId }) =>
      Call.ask(p.p, Archive, payload, { ref: `rpc-${requestId}` }).pipe(Effect.catch((error) => error instanceof Missing ? Effect.fail(error) : Effect.die(error)))
  })
  await p.run(Effect.gen(function*() {
    const client = yield* RpcTest.makeClient(Calls)
    const named = { headers: { ref: "call-1" } }
    expect((yield* client.save({ text: "milk" }, named)).id).toBe(1)
    expect((yield* client.save({ text: "milk" }, named)).id).toBe(1) // Asked again: the same call.
    expect((yield* client.save({ text: "bread" })).id).toBe(2)
    expect((yield* client.save({ text: "bread" })).id).toBe(3) // Asked again with no name: another note.
    expect(yield* Effect.flip(client.archive({ id: 9 }))).toEqual(new Missing({ id: 9 }))
    expect((yield* client.search({ text: "milk" })).map(({ id }) => id)).toEqual([1])
  }).pipe(Effect.provide(server), Effect.scoped))
  expect((await p.run(Active.read(p.p))).length).toBe(3)
})
