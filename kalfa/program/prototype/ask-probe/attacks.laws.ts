// What an ordinary program can say with `Tool.make` and Effect alone when its provider refuses. Nothing here uses `Program.ask`,
// `Program.Refused`, or either patch: it runs on main as it is. One made-up program that answers once, one message, one provider.
import { expect, it } from "@effect/vitest";
import { Clock, Effect, Result, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program, State, Tool } from "../../src/index.ts";
import { Guard } from "../../src/internal/guard.ts";
import { live } from "../../src/laws/support.test-support.ts";
import { cutAt, drive, ended, hostGuard, memoryText, open, refill, textOf, write } from "./desk.ts";

class Denied extends Schema.TaggedError<Denied>()("Denied", { reason: Schema.String }) {}
const seen = State.make("seen", { schema: Schema.Int, defaultValue: () => 0 });
const done = Schema.Struct({ n: Schema.Int }).annotate({ final: true });
const told = Schema.Struct({ why: Schema.String }).annotate({ final: true });
const declaration = Program.make("asker", {
  args: {},
  outputs: { seen: Schema.Int },
  startup: { actions: [] },
  needs: [],
  inputs: { go: Schema.Int.annotate({ actions: [] }) },
  events: { done, told },
});
type Body = (n: number) => Effect.Effect<unknown, unknown, any>;
/** The program writes, then does `body`. A refused step must show neither the write nor a second end. */
const program = (body: Body) => {
  const implementation = Program.implement(declaration, {
    inputs: {
      go: (n) =>
        Effect.gen(function* () {
          yield* seen.update((sum) => sum + n);
          yield* body(n) as Effect.Effect<unknown, unknown, never>;
        }),
    },
    outputs: () =>
      Effect.gen(function* () {
        return { seen: yield* seen };
      }),
  });
  return Result.getOrThrow(Program.bind({ declaration, implementation }))();
};
const go = (id: string) =>
  Program.deliver({ _tag: "go", data: 1 } as const, {
    id: Program.DeliveryId.make(id),
    metadata: { sender: "ada" },
  });

/** What a sender and a room can read of the first message after one life. */
const outcome = (body: Body, ids = ["one", "two"]) =>
  Effect.gen(function* () {
    const memory = memoryText();
    const life = yield* drive(live(program(body), yield* open(memory), ids.map(go)));
    const rows = yield* textOf(memory);
    const first = ended(rows)[0];
    return {
      life: life ? (life.exit._tag === "Success" ? "goes on" : "died") : "waits",
      steps: ended(rows).length,
      ends: ended(rows).some((answer) => answer.finish === true),
      writes: first?.writes ?? null,
      room: first?.events ?? null,
      sender: first?.refused ?? null,
      reasonInRoom: JSON.stringify(first?.events ?? null).includes("denied"),
    };
  });
const table: Record<string, unknown> = {};
const row = (way: string, body: Body) =>
  Effect.map(outcome(body), (found) => {
    table[way] = found;
    write("ways", table);
    return found;
  });
const ask = Tool.make("look_up", {
  parameters: Schema.Int,
  success: Schema.Int,
  error: Denied,
  execute: () => Effect.fail(new Denied({ reason: "denied" })),
});

// The smallest counterexample. One step, one provider, one answer: `denied`. The wish: the job ends, the write is gone, the room reads one bare
// end, and only the sender reads `denied`. Each way below misses at least one of the four, where the
// sender's side is the record's own `refused`. `review.laws.ts` has the nearest public way, with a box the host would have to build.
it.effect("W1 its own typed error leaves the job open: the hang the tickets are about", () =>
  Effect.gen(function* () {
    const found = yield* row("own typed error, plain", () =>
      Effect.fail(new Denied({ reason: "denied" })),
    );
    expect(found).toMatchObject({ ends: false, life: "goes on", sender: null });
    expect(yield* row("own typed error, from Tool.make", (n) => ask(n))).toMatchObject({
      ends: false,
      sender: null,
    });
  }),
);
it.effect(
  "W2 `Process.finish` ends it as a success: the write is kept and nobody reads a reason",
  () =>
    Effect.gen(function* () {
      const found = yield* row("Process.finish", (n) =>
        Effect.catch(ask(n), () => Process.finish as Effect.Effect<unknown>),
      );
      expect(found).toMatchObject({ ends: true, steps: 1, writes: { seen: 1 }, sender: null });
    }),
);
it.effect("W3 a final event tells the reason to the whole room", () =>
  Effect.gen(function* () {
    const found = yield* row("a final event", (n) =>
      Effect.catch(ask(n), (error) =>
        Program.emit(declaration, "told", { why: (error as Denied).reason }),
      ),
    );
    expect(found).toMatchObject({
      ends: true,
      reasonInRoom: true,
      writes: { seen: 1 },
      sender: null,
    });
  }),
);
it.effect(
  "W4 a defect or an interrupt kills the life, saves no end, and runs again in the next life",
  () =>
    Effect.gen(function* () {
      for (const [way, stop] of [
        ["a defect", Effect.die(new Denied({ reason: "denied" }))],
        ["an interrupt", Effect.interrupt],
      ] as const) {
        const found = yield* row(way, (n) => Effect.catch(ask(n), () => stop));
        expect(found).toMatchObject({ life: "died", ends: false, steps: 0, sender: null });
      }
    }),
);

/** A provider that is unavailable for good, and an asker who loses access at the third check. */
const lost = (body: (call: () => Effect.Effect<"unavailable">) => Body) =>
  Effect.gen(function* () {
    let calls = 0;
    let checks = 0;
    const memory = memoryText();
    const tried = body(() => Effect.sync(() => (calls++, "unavailable" as const)));
    const life = yield* drive(
      live(program(tried), yield* open(memory), [go("one")]).pipe(
        Effect.provideService(
          Guard,
          hostGuard({ retry: () => Effect.sync(() => ++checks < 3) }) as never,
        ),
      ),
    );
    const rows = yield* textOf(memory);
    return {
      calls,
      checks,
      life: life?.exit._tag,
      ends: ended(rows).some((answer) => answer.finish),
      steps: ended(rows).length,
    };
  });
it.effect("W5 `Effect.retry` inside a tool never asks whether the sender still has access", () =>
  Effect.gen(function* () {
    const found = yield* lost((call) => {
      const tool = Tool.make("look_up", {
        parameters: Schema.Int,
        success: Schema.Int,
        error: Denied,
        execute: () =>
          Effect.flatMap(call(), (reason) => Effect.fail(new Denied({ reason }))).pipe(
            Effect.retry({ schedule: Schedule.spaced("1 second"), times: 20 }),
          ),
      });
      return (n) => tool(n);
    });
    table["Effect.retry in a tool"] = found;
    write("ways", table);
    expect(found).toMatchObject({ calls: 21, checks: 0, ends: false });
  }),
);
it.effect(
  "W6 the public `Program.retryWhile` asks, but its `no` cannot be caught: the step is dropped and the job stays open",
  () =>
    Effect.gen(function* () {
      let caught = 0;
      const found = yield* lost(
        (call) => () =>
          Program.retryWhile(
            call,
            (answer): answer is "unavailable" => answer === "unavailable",
          ).pipe(
            Effect.catchCause(() => Effect.sync(() => void caught++)),
          ) as Effect.Effect<unknown>,
      );
      table["Program.retryWhile"] = { ...found, caught };
      write("ways", table);
      expect(found).toMatchObject({ calls: 3, ends: false, steps: 0 });
    }),
);

/** One tool use for each try. `more` says whether to go on after a try: by the time since a start that a tool of its own saved, or by the count. */
const tryEach = (by: "time" | "count", provider: (key: string) => Effect.Effect<string>) => {
  const clock = Tool.make("start", {
    parameters: Schema.Null,
    success: Schema.Int,
    execute: () => Clock.currentTimeMillis,
  });
  const once = Tool.make("try", {
    parameters: Schema.String,
    success: Schema.String,
    execute: (_delivery, key) => provider(key),
  });
  return (): Effect.Effect<unknown, unknown, any> =>
    Effect.gen(function* () {
      const { id } = yield* Program.Step;
      const end = (yield* clock(null)) + 60_000;
      for (let n = 1; ; n++) {
        const answer = yield* once(id);
        if (answer !== "unavailable") return yield* Program.emit(declaration, "done", { n: 1 });
        const over = by === "count" ? n === 60 : (yield* Clock.currentTimeMillis) >= end;
        if (over) return yield* Program.emit(declaration, "told", { why: "unavailable" });
        yield* Effect.sleep("1 second");
      }
    });
};
/** A provider that is unavailable twice and then does the work. The process is lost before that answer is saved, and comes back two minutes later. */
const backLate = (by: "time" | "count") =>
  Effect.gen(function* () {
    const provider = { calls: 0, acted: false };
    const call = () =>
      Effect.sync(() => {
        if (++provider.calls < 3 && !provider.acted) return "unavailable";
        provider.acted = true;
        return "done";
      });
    let rows: readonly string[] = [];
    for (let k = 1; !provider.acted; k++) {
      provider.calls = 0;
      const memory = memoryText();
      const { place } = cutAt(yield* open(memory), k, false);
      yield* drive(live(program(tryEach(by, call)), place, [go("one")]));
      rows = yield* textOf(memory);
    }
    yield* TestClock.adjust("2 minutes");
    const before = provider.calls;
    const memory = yield* refill(rows);
    yield* drive(live(program(tryEach(by, call)), yield* open(memory), []));
    const room = ended(yield* textOf(memory)).flatMap((answer) => answer.events);
    const found = { acted: provider.acted, newCalls: provider.calls - before, room };
    table["a tool for each try, back late, by " + by] = found;
    write("ways", table);
    return found;
  });
it.effect(
  "W7 a tool for each try, by time: work that was done is told as given up, when the process comes back late",
  () =>
    Effect.gen(function* () {
      expect(yield* backLate("time")).toMatchObject({
        acted: true,
        newCalls: 0,
        room: [{ name: "told" }],
      });
      // A fixed number of tries has no such hole. It still has W8's, and a reopening gives it no new minute.
      expect(yield* backLate("count")).toMatchObject({
        acted: true,
        newCalls: 1,
        room: [{ name: "done" }],
      });
    }),
);
it.effect(
  "W8 a tool for each try: a provider that knows its work by the tool's key does it twice",
  () =>
    Effect.gen(function* () {
      const work = new Set<string>();
      let calls = 0;
      // The first try does the work, and its reply is lost on the way: the host says `unavailable`.
      const provider = (key: string) =>
        Effect.sync(() => {
          work.add(key);
          return ++calls === 1 ? "unavailable" : "done";
        });
      yield* drive(
        live(program(tryEach("count", provider)), yield* open(memoryText()), [go("one")]),
      );
      table["a tool for each try, work kept by key"] = { keys: [...work] };
      write("ways", table);
      expect([...work]).toEqual(["tool-2:one", "tool-3:one"]);
    }),
);
