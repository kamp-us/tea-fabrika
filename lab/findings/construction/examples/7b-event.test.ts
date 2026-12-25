/** Shows: an event is news with no caller. It is said once for each step that was kept, whoever asked for that step, and a late listener hears it too. */
import { Effect, Stream } from "effect"
import { expect, it } from "vitest"

import * as Call from "../lib/Call.ts"
import { Archive, Notes, NotesLayer, Save, Search } from "../programs/NotesWithReplies.ts"
import { folder, one, said } from "../test/support.ts"

it("an archive is told to all who listen, now and late. A failed one, one asked again and a search tell nothing", async () => {
  const dir = folder()
  const p = await one(dir, Notes, NotesLayer)
  const first = () => p.run(p.p.events.pipe(Stream.take(1), Stream.runCollect))
  const early = [first(), first()] // Two listeners. Neither asked for anything.
  await p.run(Call.ask(p.p, Save, { text: "milk" }, { ref: "1" }))
  await p.run(Call.ask(p.p, Search, { text: "" }, { ref: "s" }))
  await p.run(Effect.exit(Call.ask(p.p, Archive, { id: 9 }, { ref: "a0" })))
  for (let i = 0; i < 2; i++) await p.run(Call.ask(p.p, Archive, { id: 1 }, { ref: "a1" }))
  const news = [{ _tag: "archived", note: { id: 1, text: "milk", archived: true } }]
  expect(await Promise.all(early)).toMatchObject([news, news])
  expect(await first()).toMatchObject(news)
  expect(said(dir).length).toBe(1)
})

it("the answer and the news are of one step: a caller that is gone takes nothing from those who listen", async () => {
  const dir = folder()
  const p = await one(dir, Notes, NotesLayer)
  await p.run(Call.ask(p.p, Save, { text: "milk" }, { ref: "1" }))
  await p.post("archive", { id: 1 }, "a1") // Nobody waits for an answer.
  expect(await p.run(p.p.events.pipe(Stream.take(1), Stream.runCollect))).toMatchObject([{ _tag: "archived" }])
  expect(await p.run(Call.ask(p.p, Archive, { id: 1 }, { ref: "a1" }))).toMatchObject({ id: 1 }) // It is there for who asks later.
})
