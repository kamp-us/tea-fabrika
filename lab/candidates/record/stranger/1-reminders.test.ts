import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, type Scope, Stream } from "effect";
import { expect, test } from "vitest";
import { Process } from "../program/index.ts";
import { State, type Store } from "../state/index.ts";
import * as StoreSql from "../store-sql/StoreSql.ts";
import { lab, mailHost, pass, settle, tags } from "./host.ts";
import { Mailer, MailError, reminders, RemindersImpl } from "./Reminders.ts";

const open = Process.make(RemindersImpl({ every: "1 second" }), { id: "reminders" });

test("a due reminder is mailed once, and says so", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "tea", at: 5_000 });
    yield* pass("4 seconds");
    expect(host.texts()).toEqual([]);
    yield* pass("2 seconds");
    expect(host.texts()).toEqual(["tea"]);
    yield* pass("10 seconds");
    expect(host.calls).toBe(1);
    expect(yield* tags(process)).toEqual(["planned", "reminded"]);
  }), host);
});

test("a mail that fails says so, with the typed message", () => {
  const host = mailHost();
  host.down = true;
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "tea", at: 1_000 });
    yield* pass("2 seconds");
    const all = [...(yield* Stream.runCollect(process.events()))];
    expect(all.at(-1)?.event).toMatchObject({ _tag: "not-sent", message: "mail host is down" });
  }), host);
});

test("cancel, and cancel of what is not there", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "tea", at: 5_000 });
    yield* process.send("remind", { text: "cake", at: 3_000 });
    const [listed] = yield* process.send("list", {});
    expect(listed).toMatchObject({ reminders: [{ text: "cake" }, { text: "tea" }] });
    expect(yield* process.send("cancel", { id: 1 })).toMatchObject([{ _tag: "canceled" }]);
    expect(yield* process.send("cancel", { id: 9 })).toMatchObject([{ _tag: "unknown" }]);
    yield* pass("10 seconds");
    expect(host.texts()).toEqual(["cake"]);
  }), host);
});

test("it survives a restart, also when it was due while it was down", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(open, (process) => process.send("remind", { text: "tea", at: 5_000 })));
    yield* pass("1 hour");
    expect(host.texts()).toEqual([]);
    const process = yield* open;
    yield* pass("1 second");
    expect(host.texts()).toEqual(["tea"]);
    expect(yield* tags(process)).toEqual(["planned", "reminded"]);
  }), host);
});

test("killed after the mail went out and before the answer was kept: the host sees the same key", () => {
  const host = mailHost();
  const keys: Array<string> = [];
  const hangs = Mailer.of({ send: ({ key }) => Effect.andThen(Effect.sync(() => keys.push(key)), Effect.never) });
  const works = Mailer.of({ send: ({ key }) => key === "" ? Effect.fail(new MailError({ message: "" })) : Effect.sync(() => { keys.push(key); }) });
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.gen(function* () {
      const process = yield* open;
      yield* process.send("remind", { text: "tea", at: 1_000 });
      yield* pass("2 seconds");
      expect(keys).toHaveLength(1);
    })).pipe(Effect.provideService(Mailer, hangs));
    const process = yield* open.pipe(Effect.provideService(Mailer, works));
    yield* settle;
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(yield* tags(process)).toEqual(["planned", "reminded"]);
  }), host);
});

test("undo of a waiting reminder takes it away, redo brings it back and it is mailed", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "tea", at: 5_000 });
    yield* pass("2 seconds"); // two quiet polls in between
    expect(yield* process.send("undo", {})).toMatchObject([{ _tag: "undone", input: "remind" }]);
    yield* pass("10 seconds");
    expect(host.texts()).toEqual([]);
    expect(yield* process.send("redo", {})).toMatchObject([{ _tag: "redone", input: "remind" }]);
    yield* pass("1 second");
    expect(host.texts()).toEqual(["tea"]);
  }), host);
});

test("undo of a cancel brings the reminder back", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "tea", at: 5_000 });
    yield* process.send("cancel", { id: 1 });
    yield* process.send("undo", {});
    yield* pass("10 seconds");
    expect(host.texts()).toEqual(["tea"]);
  }), host);
});

test("undo after the mail went out is refused, and the next undo goes on to the older reminder (it was stuck before)", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const process = yield* open;
    yield* process.send("remind", { text: "far", at: 1_000_000 });
    yield* process.send("remind", { text: "near", at: 1_000 });
    yield* pass("5 seconds");
    const refused = { _tag: "cannot-undo", state: "reminders", reason: "overtaken" };
    expect(yield* process.send("undo", {})).toMatchObject([refused]);
    expect(yield* process.send("undo", {})).toMatchObject([{ _tag: "undone", input: "remind" }]);
    expect(yield* process.query(State.entries(reminders))).toMatchObject([[2, { phase: "done" }]]);
    expect(host.texts()).toEqual(["near"]);
  }), host);
});

test("on a SQLite file, opened, closed and opened again", () => {
  const host = mailHost();
  const folder = mkdtempSync(join(tmpdir(), "stranger-"));
  const life = <A, E>(work: Effect.Effect<A, E, Store.Store | Mailer | Scope.Scope>) =>
    Effect.runPromise(Effect.scoped(Effect.provide(work, [
      StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: join(folder, "a.db") }))),
      host.layer,
    ])));
  return (async () => {
    await life(Effect.flatMap(open, (process) => process.send("remind", { text: "tea", at: Date.now() + 200 })));
    await life(Effect.andThen(open, Effect.sleep("1500 millis")));
    await life(Effect.gen(function* () {
      expect(yield* tags(yield* open)).toEqual(["planned", "reminded"]);
    }));
    expect(host.calls).toBe(1);
  })().finally(() => rmSync(folder, { recursive: true }));
});
