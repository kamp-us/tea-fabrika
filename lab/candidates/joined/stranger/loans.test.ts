import { Cause, Effect, Exit, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, test } from "vitest"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { folder, gate, one, said, until } from "../test/support.ts"
import { Loans, LoansLayer, Mail, MailError } from "./Loans.ts"

const mail = (send: Mail["Service"]["send"] = () => Effect.void) => Layer.provide(LoansLayer, Layer.succeed(Mail, { send }))
const has = (dir: string, tag: string) => said(dir).filter((event) => tag in event).map((event) => event[tag])
const error = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined)

test("lend replies with a number never given twice, and a receipt goes out", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail())
  expect(await desk.tell("lend", { book: "Emma", person: "ana" })).toBe(1)
  await desk.tell("undo")
  expect(await desk.tell("lend", { book: "Emma", person: "ana" })).toBe(2)
  await until(() => has(dir, "receiptSent").some(({ loan }) => loan === 2))
})

test("a book that is out fails with the typed error, and nothing is kept", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail())
  await desk.tell("lend", { book: "Emma", person: "ana" })
  expect(error(await desk.exit("lend", { book: "Emma", person: "ben" }))).toMatchObject({ _tag: "AlreadyOut", book: "Emma", person: "ana" })
  expect(await desk.run(desk.p.view("out"))).toHaveLength(1)
  expect(has(dir, "lent")).toHaveLength(1)
})

test("a mail that fails says receiptFailed", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail(() => Effect.fail(new MailError({ message: "no post" }))))
  await desk.tell("lend", { book: "Emma", person: "ana" })
  await until(() => has(dir, "receiptFailed").length === 1)
  expect(has(dir, "receiptFailed")).toEqual([{ loan: 1, message: "no post" }])
})

test("undo takes back a loan, redo gives it again", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail())
  await desk.tell("lend", { book: "Emma", person: "ana" })
  await until(() => has(dir, "receiptSent").length === 1)
  await desk.tell("undo")
  expect(await desk.run(desk.p.view("out"))).toEqual([])
  await desk.tell("redo")
  expect(await desk.run(desk.p.view("out"))).toMatchObject([{ loan: 1, book: "Emma" }])
})

test("Quota refuses a fourth loan, and giving one back makes room", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail())
  for (const book of ["A", "B", "C"]) await desk.tell("lend", { book, person: "ana" })
  expect(error(await desk.exit("lend", { book: "D", person: "ana" }))).toMatchObject({ _tag: "StepRefused", reason: "ana may hold 3, not 4" })
  expect(await desk.run(desk.p.view("out"))).toHaveLength(3)
  await desk.tell("lend", { book: "D", person: "ben" })
  await desk.tell("giveBack", { book: "A" })
  await desk.tell("lend", { book: "E", person: "ana" })
  expect(await desk.run(desk.p.view("out"))).toHaveLength(4)
})

test("a kill between the request and the answer: the mail is asked again under the same id", async () => {
  const dir = folder()
  const asked: Array<string> = []
  const held = gate()
  const first = await one(dir, Loans, mail((_, id) => Effect.andThen(Effect.sync(() => asked.push(id)), held.wait)))
  await first.tell("lend", { book: "Emma", person: "ana" })
  await until(() => asked.length === 1)
  await first.kill()
  expect(has(dir, "receiptSent")).toEqual([])
  const second = await one(dir, Loans, mail((_, id) => Effect.sync(() => void asked.push(id))))
  await until(() => has(dir, "receiptSent").length === 1)
  expect(asked).toEqual([asked[0], asked[0]])
  expect(await second.run(second.p.view("out"))).toHaveLength(1)
})

test("the same message id runs once and gives the same reply, a failure too", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail())
  expect(await desk.tell("lend", { book: "Emma", person: "ana" }, "m1")).toBe(1)
  expect(await desk.tell("lend", { book: "Emma", person: "ana" }, "m1")).toBe(1)
  expect(has(dir, "lent")).toHaveLength(1)
  const refused = await desk.exit("lend", { book: "Emma", person: "ben" }, "m2")
  await desk.tell("giveBack", { book: "Emma" })
  expect(error(await desk.exit("lend", { book: "Emma", person: "ben" }, "m2"))).toEqual(error(refused))
})

test("a book out over 14 days is told once, over days and an undo", async () => {
  const dir = folder()
  const desk = await one(dir, Loans, mail(), { extra: TestClock.layer(), settings: { recheck: "1 day" } })
  await desk.tell("lend", { book: "Emma", person: "ana" })
  await desk.run(TestClock.adjust("14 days"))
  expect(has(dir, "overdue")).toEqual([])
  await desk.run(TestClock.adjust("1 day"))
  await until(() => has(dir, "overdue").length === 1)
  await desk.run(TestClock.adjust("3 days"))
  await desk.tell("giveBack", { book: "Emma" })
  await desk.tell("undo")
  await desk.run(TestClock.adjust("2 days"))
  expect(has(dir, "overdue")).toHaveLength(1)
})

// The next version: `out` is called `loans`, and each loan has a branch.
const Loan2 = Schema.Struct({
  loan: Schema.Int,
  book: Schema.String,
  person: Schema.String,
  since: Schema.Number,
  branch: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("main")))
})
const Next = Program.make("loans", {
  inputs: { giveBack: { book: Schema.String }, ...Undo.inputs },
  events: { ...Undo.events },
  views: { out: Schema.Array(Loan2) }
})
const NextLayer = Next.toLayer(Effect.gen(function*() {
  const loans = yield* State.make("loans", { schema: Schema.Array(Loan2), defaultValue: () => [], renamedFrom: ["out"] })
  yield* State.family("told", { schema: Schema.Boolean, defaultValue: () => false, reversible: false })
  yield* Sequence.make("loan-ids")
  yield* State.retire("late")
  const undo = yield* Undo.make()
  yield* Next.view("out", State.get(loans))
  return Next.of({ giveBack: ({ book }) => State.update(loans, (all) => all.filter((one) => one.book !== book)), ...undo })
}))

test("an upgrade renames a state and adds a field, and undo goes over it", async () => {
  const dir = folder()
  const old = await one(dir, Loans, mail())
  await old.tell("lend", { book: "Emma", person: "ana" })
  await old.tell("lend", { book: "Ulysses", person: "ben" })
  await until(() => has(dir, "receiptSent").length === 2)
  await old.stop()
  const next = await one(dir, Next, NextLayer)
  expect(await next.run(next.p.view("out"))).toMatchObject([{ book: "Emma", branch: "main" }, { book: "Ulysses", branch: "main" }])
  await next.tell("undo")
  expect(await next.run(next.p.view("out"))).toMatchObject([{ loan: 1, book: "Emma", branch: "main" }])
})
