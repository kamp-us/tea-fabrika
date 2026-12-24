/** The libraries, alone and in company, and what depends on what. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { Effect, Exit, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import * as Audit from "../lib/Audit.ts";
import * as RateLimit from "../lib/RateLimit.ts";
import * as Sequence from "../lib/Sequence.ts";
import { Connection, Process, Program } from "../program/index.ts";
import { Note, Notes, NotesImpl, notes } from "../programs/Notes.ts";
import { Journal, State, Step, Store } from "../state/index.ts";
import { life, quiet } from "./kit.ts";

describe("each stands alone", () => {
  it.effect("a script: a sequence, a limit, an all-or-nothing import and a second look, with no program and no process", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const ids = Sequence.make("rows");
      const runs = RateLimit.make("runs", { limit: 2, window: "1 hour" });
      const rows = State.family("rows", { key: Schema.Int, schema: Schema.String });
      const load = (lines: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          yield* RateLimit.take(runs);
          for (const line of lines) {
            if (line === "") return yield* Effect.fail("an empty line");
            yield* State.set(rows(yield* Sequence.next(ids)), line);
          }
        });
      const script = (lines: ReadonlyArray<string>) =>
        life(disk, Effect.gen(function* () {
          const journal = yield* Journal.open("import", { states: [ids, runs, rows] });
          const exit = yield* Effect.exit(journal.step(load(lines)));
          return [Exit.isSuccess(exit), yield* journal.query(State.entries(rows))];
        }));
      expect(yield* script(["a", "b"])).toEqual([true, [[1, "a"], [2, "b"]]]);
      expect(yield* script(["c", ""])).toEqual([false, [[1, "a"], [2, "b"]]]);
      expect(yield* script(["c"])).toEqual([true, [[1, "a"], [2, "b"], [3, "c"]]]);
      expect((yield* script(["d"]))[0]).toBe(false); // the third run in the hour that was kept
      yield* TestClock.adjust("1 hour");
      expect((yield* script(["d"]))[0]).toBe(true);
    }));

  it("the state library knows no program, and no library reaches into the kernel", () => {
    const root = join(import.meta.dirname, "..");
    const imports = (folder: string) =>
      Object.fromEntries(
        readdirSync(join(root, folder)).map((file) => [
          `${folder}/${file.replace(".ts", "")}`,
          [...new Set([...readFileSync(join(root, folder, file), "utf8").matchAll(/from "([^"]+)"/g)].map(([, from]) => from!.replace("/index.ts", "")))]
            .filter((from) => !from.startsWith("effect") && !from.startsWith("./"))
            .toSorted(),
        ]),
      );
    expect(Object.values(imports("state")).flat()).toEqual([]);
    expect(imports("store-sql")).toEqual({ "store-sql/StoreSql": ["../state/Store.ts"] });
    expect(imports("lib")).toEqual({
      "lib/Audit": ["../program", "../state"],
      "lib/Every": ["../program", "../state"],
      "lib/RateLimit": ["../state"],
      "lib/Sequence": ["../state"],
      "lib/Undo": ["../program", "../state"],
    });
    // The one place where the program library sees the inside of a step: a request is a write of the step that asks.
    expect(Object.entries(imports("program")).filter(([, from]) => from.some((each) => each.includes("internal")))).toEqual([["program/Command", ["../state", "../state/internal.ts"]]]);
  });
});

it.effect("L1: a limit is exact at a hundred at once, over a restart, and a refused use is a typed error that keeps nothing", () =>
  Effect.gen(function* () {
    const Limited = Program.make("limited", { inputs: { use: {} }, error: RateLimit.RateLimited });
    const uses = RateLimit.make("uses", { limit: 3, window: "1 minute" });
    const impl = Program.implement(Limited, { uses: [uses], handlers: { use: RateLimit.guard(uses, () => Effect.succeed([])) } });
    const disk = new Store.Disk();
    const start = Process.make(impl, { id: "limited" });
    yield* life(disk, Effect.gen(function* () {
      const process = yield* start;
      const all = yield* Effect.forEach(Array.from({ length: 100 }), () => Effect.exit(process.send("use", {})), { concurrency: "unbounded" });
      expect(all.filter(Exit.isSuccess).length).toBe(3);
      expect(process.journal.head()).toBe(3);
    }));
    yield* life(disk, Effect.gen(function* () {
      const process = yield* start;
      expect(yield* Effect.flip(process.send("use", {}))).toMatchObject({ _tag: "RateLimited", retryAt: 60_000 });
      yield* TestClock.adjust("1 minute");
      yield* process.send("use", {});
    }));
  }));

it.effect("L2: the audit trail tells who asked, what changed and what was said, live, and shows a message that was refused", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    class Said extends Schema.TaggedClass<Said>()("said", { text: Schema.String }) {}
    const Talk = Program.make("talk", { inputs: { say: { text: Schema.String } }, events: [Said] });
    const talk = yield* Process.make(Program.implement(Talk, { uses: [], handlers: { say: ({ text }) => Effect.succeed(new Said({ text })) } }), { id: "talk" });
    const process = yield* Process.make(NotesImpl, { id: "notes" });
    const live: Array<Audit.Line> = [];
    yield* Effect.forkScoped(Stream.runForEach(Audit.follow(process), (line) => Effect.sync(() => void live.push(line))));
    yield* process.send("save", { text: "tea" }, { id: "from-a-person" });
    yield* Connection.make(talk, process, { said: "save" });
    yield* talk.send("say", { text: "" });
    yield* quiet;
    yield* quiet;
    expect(live).toEqual(yield* Stream.runCollect(Audit.trail(process)));
    expect(live).toMatchObject([
      { step: 1, name: "save", id: "from-a-person", changed: ["Sequence/note-ids", "notes(1)"], said: ["saved"], refused: undefined },
      { step: 2, name: "save", changed: [], said: [], refused: { _tag: "InvalidInput" } },
    ]);
  })));

it.effect("workflow: a library function called twice in one input does its work twice", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const log = State.make("log", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const write = (line: string) => State.update(log, (all) => [...all, line]);
    const journal = yield* Journal.open("j", { states: [log] });
    yield* journal.step(Effect.andThen(write("started"), write("finished")));
    expect(yield* journal.query(State.get(log))).toEqual(["started", "finished"]);
  })));

it.effect("service: a part of a step that is tried again keeps only the try that worked", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const journal = yield* Journal.open("j", { states: [count] });
    let tries = 0;
    const part = Effect.andThen(State.update(count, (n) => n + 1), Effect.suspend(() => (++tries < 3 ? Effect.fail("again") : Effect.void)));
    yield* journal.step(Effect.retry(Step.attempt(part), { times: 5 }));
    expect([tries, yield* journal.query(State.get(count))]).toEqual([3, 1]);
  })));

it.effect("sql T3: a handler that interrupts itself fails its own input, and the next one works", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const Odd = Program.make("odd", { inputs: { stop: {}, go: {} } });
    const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const add = State.update(count, (n) => n + 1);
    const process = yield* Process.make(Program.implement(Odd, { uses: [count], handlers: { stop: () => Effect.andThen(add, Effect.interrupt), go: () => Effect.as(add, []) } }), { id: "odd" });
    expect(Exit.isFailure(yield* Effect.exit(process.send("stop", {})))).toBe(true);
    yield* process.send("go", {});
    expect(yield* process.query(State.get(count))).toBe(1);
  })));

it.effect("OPEN, I-m: `{ ...note, archived: true }` compiles for a `Schema.Class`, and is refused aloud when it is saved", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const journal = yield* Journal.open("j", { states: [notes] });
    yield* journal.step(State.set(notes(1), new Note({ id: 1, text: "tea", archived: false })));
    const spread = State.update(notes(1), (note) => note && { ...note, archived: true });
    expect(String(yield* Effect.sandbox(journal.step(spread)).pipe(Effect.flip))).toMatch(/state "?notes"?|does not fit/i);
    // With `Schema.Struct` in place of the class there is nothing to forget.
  })));

it.effect("a page needs only the declaration: it can check a payload before it sends it", () =>
  Effect.gen(function* () {
    expect(Object.keys(Notes.inputs)).toEqual(["save", "find", "archive", "undo", "redo"]);
    expect(Exit.isFailure(Schema.decodeUnknownExit(Notes.inputs.save)({ text: "" }))).toBe(true);
  }));
