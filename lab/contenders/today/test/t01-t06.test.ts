import { Program, State, Tool } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as NotesFull from "../programs/notes-undo.fab.ts";
import * as Watch from "../programs/watch-full.fab.ts";
import { folder, one, program, rows, saved, services, sleep, until } from "./support.ts";

const Empty = Schema.Struct({});
const Num = { schema: Schema.Int, defaultValue: () => 0 };
class No extends Schema.TaggedError<No>()("No", {}) {}

describe("T1 all or nothing", () => {
  const pair = (end: "typed" | "defect") => {
    const a = State.make("a", Num);
    const b = State.make("b", Num);
    let broken = true;
    return {
      mend: () => (broken = false),
      ...program("p", { go: Empty, look: Empty }, { did: Empty, seen: Schema.Struct({ a: Schema.Int, b: Schema.Int }) }, (d) => ({
        inputs: {
          go: () =>
            Effect.gen(function* () {
              yield* a.update((n) => n + 1);
              yield* b.update((n) => n + 1);
              yield* Program.emit(d, "did", {} as never);
              if (broken) return yield* end === "typed" ? new No() : Effect.die("a bug");
            }),
          look: () => Effect.gen(function* () { yield* Program.emit(d, "seen", { a: yield* a, b: yield* b } as never); }),
        },
      })),
    };
  };

  it("a typed error drops both writes and the event, and the process goes on", async () => {
    const dir = folder();
    const p = await one(dir, pair("typed"));
    expect(await p.tell("go")).toBe("dropped");
    await p.tell("look");
    expect(await p.said()).toEqual([{ seen: { a: 0, b: 0 } }]);
  });

  it("a defect keeps nothing, ends the life, and the same step runs again in the next one", async () => {
    const dir = folder();
    const made = pair("defect");
    const p = await one(dir, made);
    await p.post("go");
    await until(() => rows(dir, "processes/p").some((row) => row.type === "exited"));
    expect(saved(dir)).toEqual({});
    expect(await p.said()).toEqual([]);
    made.mend();
    await p.tell("look");
    expect(await p.said()).toEqual([{ did: {} }, { seen: { a: 1, b: 1 } }]);
  });

  it("a poison input ends the process for good once its restarts run out, and later inputs are refused", async () => {
    const dir = folder();
    const p = await one(dir, pair("defect"));
    await p.post("go");
    await until(() => rows(dir, "processes/p").some((row) => row.type === "ended"));
    await expect(p.post("look")).rejects.toMatchObject({ _tag: "NoProcess" });
  });
});

describe("T2 the input", () => {
  it("an input the inbox took needs no sender any more: the copy dies before the step, and the next one does it by itself", async () => {
    const dir = folder();
    for (const at of [2, 3, 4, 5, 6]) {
      const name = `n${at}`;
      const p = await one(dir, NotesFull, { names: [name] });
      p.disk.killAt(at);
      await p.send(name, `m${at}`, { _tag: "save", data: { text: "kept" } }).catch(() => undefined);
      await p.kill();
      await one(dir, NotesFull, { names: [name] });
      await until(() => (saved(dir, name).notes ?? []).length === 1);
    }
  });
});

describe("T3 interruption", () => {
  it.each(["before", "between", "after", "during the host call"] as const)(
    "the copy is closed %s: nothing of the step is kept, and the next copy does it once",
    async (where) => {
      const dir = folder();
      const a = State.make("a", Num);
      const b = State.make("b", Num);
      let stuck = true;
      let reached = false;
      let hostCalls = 0;
      class Slow extends Program.Service<Slow, Program.Provider<typeof slow>>()("lab/Slow") {}
      const slow = { role: "x", operation: "slow", path: [], version: "1", input: Empty, answer: Empty, events: {} } as const;
      const stop = (at: string) =>
        Effect.suspend(() => {
          if (!stuck || at !== where) return Effect.void;
          reached = true;
          return Effect.never;
        });
      const pair = program(
        "p",
        { go: Empty },
        { did: Schema.Struct({ a: Schema.Int, b: Schema.Int }) },
        (d) => ({
          inputs: {
            go: () =>
              Effect.gen(function* () {
                yield* stop("before");
                yield* a.update((n) => n + 1);
                yield* stop("between");
                yield* (yield* Slow).call({});
                yield* b.update((n) => n + 1);
                yield* Program.emit(d, "did", { a: yield* a, b: yield* b } as never);
                yield* stop("after");
              }),
          },
        }),
        { needs: [{ service: Slow, contract: slow }] },
      );
      const call = () => Effect.andThen(Effect.sync(() => (hostCalls += 1)), Effect.as(stop("during the host call"), {}));
      const given = { services: services([Slow, { contract: slow, call }]) };
      const p = await one(dir, pair, given);
      await p.post("go", {}, "go-1");
      await until(() => reached);
      expect(await p.said()).toEqual([]);
      await p.kill();
      expect(saved(dir)).toEqual({});
      stuck = false;
      const again = await one(dir, pair, given);
      await again.tell("go", {}, "go-1");
      expect(await again.said()).toEqual([{ did: { a: 1, b: 1 } }]);
      expect(hostCalls).toBe(where === "before" || where === "between" ? 1 : 2);
    },
  );

  it("a step that interrupts itself is a defect, not a quiet drop", async () => {
    const dir = folder();
    const p = await one(dir, program("p", { go: Empty }, {}, () => ({ inputs: { go: () => Effect.interrupt } })));
    await p.post("go");
    await until(() => rows(dir, "processes/p").some((row) => row.type === "exited"));
    expect(rows(dir, "processes/p").find((row) => row.type === "exited")!.body.reason).toMatchObject({ _tag: "defect" });
  });
});

describe("T4 concurrency", () => {
  it("a hundred saves at once are a hundred notes, and two processes share nothing", async () => {
    const dir = folder();
    const p = await one(dir, NotesFull, { names: ["p", "q"] });
    await Promise.all(Array.from({ length: 100 }, (_, i) => p.tell("save", { text: `note ${i}` })));
    await p.send("q", "q1", { _tag: "save", data: { text: "alone" } });
    expect(new Set(saved(dir).notes.map((note: any) => note.id)).size).toBe(100);
    expect(saved(dir, "q").notes).toEqual([{ id: 1, text: "alone", archived: false }]);
  });

  // The model has one writer, the step. A fiber that outlives its step writes into a buffer that nobody reads any more.
  it("a library's own background fiber: a write while its step runs is kept, a later one is lost without a word", async () => {
    const dir = folder();
    const ticks = State.make("ticks", Num);
    let late = "not run";
    const pair = program("p", { go: Empty, wait: Empty }, {}, () => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            yield* ticks.update((n) => n + 1).pipe(Effect.forkDetach);
            yield* Effect.sleep("20 millis");
            yield* Effect.sleep("60 millis").pipe(
              Effect.andThen(ticks.update((n) => n + 100)),
              Effect.exit,
              Effect.tap((exit) => Effect.sync(() => (late = exit._tag))),
              Effect.forkDetach,
            );
          }),
        wait: () => Effect.sleep("120 millis"),
      },
    }));
    const p = await one(dir, pair);
    await p.tell("go");
    await p.tell("wait");
    expect(late).toBe("Success"); // The write answered well.
    expect(saved(dir).ticks).toBe(1); // And it is nowhere.
  });
});

describe("T5 a restart during a host call", () => {
  const world = (hold: () => boolean, calls: { n: number }) =>
    services([
      Watch.Worktree,
      {
        contract: Watch.changes,
        call: () =>
          Effect.suspend(() => {
            calls.n += 1;
            return hold() ? Effect.never : Effect.succeed([{ path: "a", change: "c1" }]);
          }),
      },
    ]);

  it("the host is asked again, and the change is told once", async () => {
    const dir = folder();
    const calls = { n: 0 };
    let held = true;
    const options = { args: { folder: "repo", every: 3_600_000 }, services: world(() => held, calls) };
    const p = await one(dir, Watch, options);
    await p.post("poll", {}, "poll-1");
    await until(() => calls.n === 1);
    await p.kill();
    held = false;
    const again = await one(dir, Watch, options);
    await again.tell("poll", {}, "poll-1");
    expect(calls.n).toBe(2);
    expect(await again.said()).toEqual([{ changed: { path: "a", change: "c1" } }]);
  });

  it("a tool keeps the host's answer, so a step that runs again after the answer does not ask twice", async () => {
    const dir = folder();
    let asked = 0;
    let held = true;
    const keys: Array<string> = [];
    const post = Tool.make("post", {
      parameters: Schema.Struct({ text: Schema.String }),
      success: Schema.Int,
      execute: (_, key) => Effect.sync(() => (keys.push(key), (asked += 1))),
    });
    const last = State.make("last", Num);
    const pair = program("p", { go: Empty }, {}, () => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            yield* last.set(yield* post({ text: "hello" }));
            if (held) yield* Effect.never;
          }),
      },
    }));
    const p = await one(dir, pair);
    await p.post("go", {}, "go-1");
    await until(() => asked === 1);
    await sleep(50); // The answer is on the journal before the step goes on.
    await p.kill();
    held = false;
    const again = await one(dir, pair);
    await again.tell("go", {}, "go-1");
    expect(asked).toBe(1);
    expect(saved(dir).last).toBe(1);
  });
});

describe("T6 the same message twice", () => {
  it("one id is one step, at once, later and after a restart", async () => {
    const dir = folder();
    const p = await one(dir, NotesFull);
    await Promise.all([p.tell("save", { text: "x" }, "m1"), p.tell("save", { text: "x" }, "m1")]);
    await p.tell("save", { text: "y" }, "m2");
    await p.tell("save", { text: "x" }, "m1");
    await p.kill();
    const again = await one(dir, NotesFull);
    await again.tell("save", { text: "x" }, "m1");
    expect(saved(dir).notes.map((note: any) => note.text)).toEqual(["x", "y"]);
    expect((await again.said()).length).toBe(2);
  });

  it("one id with another message is an error at the sender, never a silent drop", async () => {
    const dir = folder();
    const p = await one(dir, NotesFull);
    await p.tell("save", { text: "x" }, "m1");
    await expect(p.post("save", { text: "other" }, "m1")).rejects.toThrow(/sent before with another message/);
  });
});
