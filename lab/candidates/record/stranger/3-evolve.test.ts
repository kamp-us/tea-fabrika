import { Effect, Stream } from "effect";
import { expect, test } from "vitest";
import { Process } from "../program/index.ts";
import { State } from "../state/index.ts";
import { lab, mailHost, pass, tags } from "./host.ts";
import { Mailer, RemindersImpl } from "./Reminders.ts";
import * as V2 from "./Reminders2.ts";

const one = Process.make(RemindersImpl({ every: "1 second" }), { id: "reminders" });
const two = Process.make(V2.RemindersImpl({ every: "1 second", noteAfter: "1 hour" }), { id: "reminders" });

test("version 2 reads what version 1 wrote: values, events, ids, undo and redo", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.gen(function* () {
      const v1 = yield* one;
      yield* v1.send("remind", { text: "tea", at: 5_000 });
      yield* v1.send("remind", { text: "cake", at: 5_000 });
      yield* v1.send("remind", { text: "taken back", at: 5_000 });
      yield* v1.send("undo", {});
    }));
    const v2 = yield* two;
    expect(yield* v2.query(State.entries(V2.agenda))).toMatchObject([
      [1, { text: "tea", priority: 0 }],
      [2, { text: "cake", priority: 0 }],
    ]);
    expect(yield* tags(v2)).toEqual(["scheduled", "scheduled", "scheduled", "undone"]);
    const [first] = yield* Stream.runCollect(v2.events());
    expect(first?.event).toMatchObject({ reminder: { priority: 0 } });
    // Redo and undo go over what version 1 did.
    expect(yield* v2.send("redo", {})).toMatchObject([{ _tag: "redone", input: "remind" }]);
    expect(yield* v2.send("undo", {})).toMatchObject([{ _tag: "undone", input: "remind" }]);
    expect(yield* v2.send("undo", {})).toMatchObject([{ _tag: "undone", input: "remind" }]);
    expect(yield* v2.query(State.entries(V2.agenda))).toMatchObject([[1, { text: "tea" }]]);
    expect(yield* v2.send("remind", { text: "first", at: 5_000, priority: 9 })).toMatchObject([{ reminder: { id: 4 } }]);
    yield* pass("6 seconds");
    expect(host.texts()).toEqual(["first", "tea"]);
  }), host);
});

test("a mail that version 1 asked for and did not hear back from is finished by version 2, with the same key", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    let hung = "";
    const hangs = Mailer.of({ send: ({ key }) => Effect.andThen(Effect.sync(() => { hung = key; }), Effect.never) });
    yield* Effect.scoped(Effect.gen(function* () {
      const v1 = yield* one;
      yield* v1.send("remind", { text: "tea", at: 1_000 });
      yield* pass("2 seconds");
    })).pipe(Effect.provideService(Mailer, hangs));
    const v2 = yield* two;
    yield* pass("1 second");
    expect([...host.sent.keys()]).toEqual([hung]);
    expect(yield* tags(v2)).toEqual(["scheduled", "reminded"]);
  }), host);
});

test("version 1 refuses version 2's data, and changes nothing", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(two, (v2) => v2.send("remind", { text: "tea", at: 5_000, priority: 3 })));
    const refused = yield* Effect.flip(Effect.scoped(one));
    expect(refused).toMatchObject({ _tag: "Refused", name: "agenda", reason: "unknown" });
    const v2 = yield* two;
    expect(yield* v2.query(State.entries(V2.agenda))).toMatchObject([[1, { priority: 3 }]]);
  }), host);
});

test("version 1 on data that version 1 wrote and version 2 only opened still works", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(one, (v1) => v1.send("remind", { text: "tea", at: 5_000 })));
    yield* Effect.scoped(two);
    const back = yield* Effect.scoped(Effect.flatMap(one, (v1) => v1.send("list", {}))).pipe(Effect.result);
    expect(back).toMatchObject({ success: [{ _tag: "listed", reminders: [{ text: "tea" }] }] });
  }), host);
});

test("version 1 that is still running when version 2 takes its first step is stopped, and nothing is sent twice", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const v1 = yield* one;
    yield* v1.send("remind", { text: "tea", at: 5_000 });
    const v2 = yield* two;
    yield* v2.send("remind", { text: "cake", at: 5_000 });
    expect(yield* Effect.flip(v1.send("remind", { text: "late", at: 5_000 }))).toMatchObject({ _tag: "Refused" });
    yield* pass("10 seconds");
    expect(host.texts()).toEqual(["tea", "cake"]);
  }), host);
});

test("the same message, sent to version 1 and again to version 2, is one step", () =>
  lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(one, (v1) => v1.send("remind", { text: "tea", at: 5_000 }, { id: "m1" })));
    const v2 = yield* two;
    expect(yield* v2.send("remind", { text: "tea", at: 5_000 }, { id: "m1" })).toMatchObject([{ _tag: "scheduled" }]);
    expect(yield* tags(v2)).toEqual(["scheduled"]);
  }), mailHost()));
