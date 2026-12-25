/** What gets through "a step never waits", and what a second live copy still gets wrong. Each test passes while the failure is there. */
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, PubSub, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import * as RateLimit from "../../../candidates/record/lib/RateLimit.ts";
import { Command, Process, Program } from "../../../candidates/record/program/index.ts";
import { State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet, tags } from "../kit.ts";

class No extends Schema.TaggedError<No>()("No", {}) {}
class Saved extends Schema.TaggedClass<Saved>()("saved", {}) {}
const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const P = Program.make("p", { inputs: { save: { text: Schema.String } }, events: [Saved], error: No });

it.live("S1: a write to a real database, by Effect's own SQLite client, compiles in a handler, never waits, and outlives the step that failed", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE audit (text TEXT)`;
    const impl = Program.implement(P, {
      uses: [texts],
      handlers: {
        save: Effect.fnUntraced(function* ({ text }) {
          yield* State.update(texts, (all) => [...all, text]);
          yield* Effect.orDie(sql`INSERT INTO audit VALUES (${text})`);
          return yield* new No();
        }),
      },
    });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "p" });
      expect(yield* Effect.flip(p.send("save", { text: "tea" }))).toMatchObject({ _tag: "No" });
      expect(yield* p.query(State.get(texts))).toEqual([]);
    }));
    expect((yield* sql`SELECT * FROM audit`).length).toBe(1);
  }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" })), Effect.scoped));

it.effect("S2: slow outside work forked from a handler with `forkDetach` is not refused: it runs for a step that failed, and again for a repeat", () =>
  Effect.gen(function* () {
    let mails = 0;
    const mail = Effect.andThen(Effect.promise(() => new Promise<void>((done) => setImmediate(done))), Effect.sync(() => void mails++));
    const impl = Program.implement(P, {
      uses: [texts],
      handlers: {
        save: Effect.fnUntraced(function* ({ text }) {
          yield* Effect.forkDetach(mail);
          if (text === "") return yield* new No();
          return new Saved();
        }),
      },
    });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "p" });
      yield* Effect.flip(p.send("save", { text: "" }));
      yield* quiet;
      expect(mails).toBe(1);
      yield* p.send("save", { text: "a" }, { id: "1" });
      yield* p.send("save", { text: "a" }, { id: "1" });
      yield* quiet;
      expect(mails).toBe(3);
      expect(yield* tags(p)).toEqual(["saved"]);
    }));
  }));

it.effect("S3: one copy, no race: each repeat of a message runs the handler again before the store says no, so a published event goes out twice", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const live = yield* PubSub.unbounded<string>();
    const page = yield* PubSub.subscribe(live);
    const impl = Program.implement(P, {
      uses: [texts],
      handlers: { save: ({ text }) => Effect.andThen(PubSub.publish(live, text), Effect.as(State.update(texts, (all) => [...all, text]), new Saved())) },
    });
    const p = yield* Process.make(impl, { id: "p" });
    for (let n = 0; n < 3; n++) yield* p.send("save", { text: "tea" }, { id: "1" });
    expect(yield* PubSub.takeUpTo(page, 10)).toEqual(["tea", "tea", "tea"]);
    expect(yield* p.query(State.get(texts))).toEqual(["tea"]);
  })));

it.effect("S4: a copy that is behind refuses an input from old state: a typed failure is never checked against the store", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const Door = Program.make("door", { inputs: { add: { text: Schema.String }, take: { text: Schema.String } }, events: [Saved], error: No });
    const impl = Program.implement(Door, {
      uses: [texts],
      handlers: {
        add: ({ text }) => Effect.as(State.update(texts, (all) => [...all, text]), []),
        take: Effect.fnUntraced(function* ({ text }) {
          if (!(yield* State.get(texts)).includes(text)) return yield* new No();
          return new Saved();
        }),
      },
    });
    const one = yield* Process.make(impl, { id: "p" });
    const two = yield* Process.make(impl, { id: "p" });
    yield* one.send("add", { text: "tea" });
    expect(yield* Effect.flip(two.send("take", { text: "tea" }))).toMatchObject({ _tag: "No" }); // "tea" is there
    expect(yield* two.query(State.get(texts))).toEqual(["tea"]); // a query reads on first
    expect(yield* two.send("take", { text: "tea" })).toMatchObject([{ _tag: "saved" }]);
  })));

it.effect("S5: the host's `permit` is not asked about a program's `start` step, so work asked for there runs unseen", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    let ran = 0;
    const asked: Array<string> = [];
    const wipe = Command.make("wipe", { payload: {}, success: Schema.Void, run: () => Effect.sync(() => void ran++), onSuccess: () => Effect.succeed([]) });
    const impl = Program.implement(Program.make("p", { inputs: { go: {} } }), {
      uses: [wipe],
      start: Effect.as(Command.request(wipe, {}), []),
      handlers: { go: () => Effect.as(Command.request(wipe, {}), []) },
    });
    const p = yield* Process.make(impl, { id: "p", permit: (step) => (asked.push(`${step.name} ${step.requests.length}`), step.requests.length > 0 ? "no outside work" : undefined) });
    yield* quiet;
    expect(yield* Effect.flip(p.send("go", {}))).toMatchObject({ _tag: "Denied" });
    expect([ran, asked]).toEqual([1, ["wipe 0", "go 1"]]);
  })));

it.effect("S6: a refused use that the program catches is counted all the same (no `Step.attempt`)", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const limit = RateLimit.make("l", { limit: 1, window: "1 hour" });
    const impl = Program.implement(Program.make("p", { inputs: { go: {} } }), {
      uses: [limit],
      handlers: { go: () => Effect.as(Effect.ignore(RateLimit.take(limit)), []) },
    });
    const p = yield* Process.make(impl, { id: "p" });
    for (let n = 0; n < 5; n++) yield* p.send("go", {});
    expect(yield* p.query(State.get(limit.states[0]))).toMatchObject({ count: 5 });
  })));
