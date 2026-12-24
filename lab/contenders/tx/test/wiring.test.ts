import { it } from "@effect/vitest";
import { Effect, Layer, Latch } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import { Connection, Process } from "../kernel/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Notes } from "../programs/Notes.ts";
import { Folder, Watch } from "../programs/Watch.ts";
import { Disk } from "./Disk.ts";

/** A test folder: what it holds can be changed, and it counts how often it is asked. */
const folder = () => {
  const state = { changes: [] as Array<{ path: string; change: string }>, asked: 0, gate: undefined as Latch.Latch | undefined };
  const layer = Layer.succeed(Folder)({
    changes: Effect.suspend(() => {
      state.asked++;
      const answer = [...state.changes];
      return state.gate === undefined ? Effect.succeed(answer) : Effect.as(state.gate.await, answer);
    }),
  });
  return { state, layer };
};
const tags = (events: ReadonlyArray<unknown>) => events.map((event: any) => (event.path === undefined ? event._tag : `${event._tag} ${event.path}`));
const settle = Effect.forEach(Array.from({ length: 30 }), () => Effect.yieldNow, { discard: true });

/** All three programs with their two connections. This is how a connection is written. */
const system = Effect.gen(function* () {
  const notes = yield* Process.open(Notes, "notes");
  const watch = yield* Process.open(Watch, "watch");
  const brief = yield* Process.open(Brief, "brief");
  yield* Effect.forkScoped(Connection.run({ from: notes, event: "found", to: brief, input: "heard" }));
  yield* Effect.forkScoped(Connection.run({ from: watch, event: "changed", to: brief, input: "changed" }));
  return { notes, watch, brief };
});

describe("Watch, Brief and connections", () => {
  it.effect("Brief says matched, unmatched and repeated from what Notes and Watch say", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const host = folder();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const { notes, watch, brief } = yield* system;
          yield* notes.send("save", { text: "fix a.ts soon" });
          yield* notes.send("find", { text: "" });
          host.state.changes = [{ path: "a.ts", change: "modified" }, { path: "b.ts", change: "added" }];
          yield* settle; // the first scan is due at once
          yield* watch.send("scan", {});
          host.state.changes = [{ path: "a.ts", change: "deleted" }, { path: "b.ts", change: "added" }];
          yield* TestClock.adjust("5 minutes");
          yield* settle;
          return { watch: tags(yield* watch.events), brief: tags(yield* brief.events) };
        }).pipe(Effect.provide(host.layer)),
      );
      expect(seen).toMatchObject({
        value: {
          watch: ["changed a.ts", "changed b.ts", "scanned", "changed a.ts"],
          brief: ["matched a.ts", "unmatched b.ts", "matched a.ts"],
        },
      });
    }),
  );

  it.effect("`repeated`: the same change with the same notes, told again", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const brief = yield* Process.open(Brief, "brief");
          yield* brief.send("heard", { notes: [{ id: 1, text: "a.ts" }] });
          yield* brief.send("changed", { path: "a.ts", change: "modified" });
          yield* brief.send("changed", { path: "a.ts", change: "modified" });
          return tags(yield* brief.events);
        }),
      );
      expect(seen).toMatchObject({ value: ["matched a.ts", "repeated a.ts"] });
    }),
  );

  it.effect("the receiver is down: the events wait in the sender's store, and are heard once, in order, when it is back", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const host = folder();
      host.state.changes = [{ path: "a.ts", change: "modified" }];
      // Life 1: Brief is not running at all.
      yield* disk.life(
        Effect.gen(function* () {
          const notes = yield* Process.open(Notes, "notes");
          yield* Process.open(Watch, "watch");
          yield* notes.send("save", { text: "a.ts" });
          yield* notes.send("find", { text: "" });
          yield* settle;
        }).pipe(Effect.provide(host.layer)),
      );
      // Life 2 and 3: everything runs. Nothing new happens in life 3.
      const run = disk.life(
        Effect.gen(function* () {
          const { brief } = yield* system;
          yield* settle;
          return tags(yield* brief.events);
        }).pipe(Effect.provide(host.layer)),
      );
      expect(yield* run).toMatchObject({ value: ["matched a.ts"] });
      expect(yield* run).toMatchObject({ value: ["matched a.ts"] });
    }),
  );
});

describe("T5 restart during a host call", () => {
  it.effect("Watch dies while the host scans: the host is asked again, and each change is told once", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const host = folder();
      host.state.changes = [{ path: "a.ts", change: "modified" }];
      host.state.gate = yield* Latch.make();
      yield* disk.life(Effect.andThen(Process.open(Watch, "watch"), settle).pipe(Effect.provide(host.layer)));
      expect(host.state.asked).toBe(1); // asked, never answered, and the life ended
      host.state.gate = undefined;
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const watch = yield* Process.open(Watch, "watch");
          yield* settle;
          return tags(yield* watch.events);
        }).pipe(Effect.provide(host.layer)),
      );
      expect(host.state.asked).toBe(2);
      expect(woke).toMatchObject({ value: ["changed a.ts"] });
    }),
  );

  it.effect("Watch dies at each storage call of the step that tells: no change is told twice and none is lost", () =>
    Effect.gen(function* () {
      for (const when of ["before", "after"] as const) {
        const disk = new Disk();
        const host = folder();
        host.state.changes = [{ path: "a.ts", change: "modified" }, { path: "b.ts", change: "added" }];
        // Storage calls of this life: get watch/log/0 (open), then set watch/log/0 (the telling step).
        const died = yield* disk.life(Effect.andThen(Process.open(Watch, "watch"), settle).pipe(Effect.provide(host.layer)), { call: 2, when });
        expect(disk.trace).toEqual(["get watch/log/0", "set watch/log/0"]);
        expect(died._tag).toBe("Success"); // the background fiber died, not the life
        const woke = yield* disk.life(
          Effect.gen(function* () {
            const watch = yield* Process.open(Watch, "watch");
            yield* settle;
            yield* TestClock.adjust("5 minutes");
            yield* settle;
            return tags(yield* watch.events);
          }).pipe(Effect.provide(host.layer)),
        );
        expect(woke).toMatchObject({ value: ["changed a.ts", "changed b.ts"] });
      }
    }),
  );
});

describe("T12 time", () => {
  it.effect("the next scan is booked in a cell: a restart neither scans early nor forgets the scan", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const host = folder();
      const life = (wait: "2 minutes" | "3 minutes" | "0 minutes") =>
        disk.life(
          Effect.gen(function* () {
            yield* Process.open(Watch, "watch");
            yield* settle;
            yield* TestClock.adjust(wait);
            yield* settle;
          }).pipe(Effect.provide(host.layer)),
        );
      yield* life("2 minutes"); // scans at minute 0, books minute 5, dies at minute 2
      expect(host.state.asked).toBe(1);
      yield* life("2 minutes"); // restarts at minute 2, dies at minute 4: no scan
      expect(host.state.asked).toBe(1);
      yield* life("3 minutes"); // restarts at minute 4, minute 5 passes: one scan
      expect(host.state.asked).toBe(2);
      yield* TestClock.adjust("20 minutes"); // down for a long time: the scan is overdue
      yield* life("0 minutes");
      expect(host.state.asked).toBe(3); // it runs once at once, not four times
    }),
  );
});

describe("the two laws of saved state", () => {
  const script = [
    ["save", { text: "a" }],
    ["save", { text: "b" }],
    ["archive", { id: 1 }],
    ["undo", {}],
    ["find", { text: "" }],
    ["redo", {}],
    ["save", { text: "c" }],
    ["find", { text: "" }],
  ] as const;

  it.effect("law 1: a stop after every message is the same run as no stop", () =>
    Effect.gen(function* () {
      const straight = new Disk();
      const one = yield* straight.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          for (const [input, payload] of script) yield* process.send(input, payload as never);
          return yield* process.events;
        }),
      );
      const stopped = new Disk();
      for (const [input, payload] of script) {
        yield* stopped.life(Effect.flatMap(Process.open(Notes, "n"), (process) => process.send(input, payload as never)));
      }
      const two = yield* stopped.life(Effect.flatMap(Process.open(Notes, "n"), (process) => process.events));
      expect((two as any).value).toEqual((one as any).value);
      expect((one as any).value.length).toBe(8);
      expect([...stopped.data]).toEqual([...straight.data]); // the bytes are the same too
    }),
  );

  it.effect("law 2: a restart runs no step again, so a recorded answer is never asked for again", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const host = folder();
      host.state.changes = [{ path: "a.ts", change: "modified" }];
      yield* disk.life(Effect.flatMap(Process.open(Watch, "watch"), (watch) => watch.send("scan", {}, { id: "ask-1" })).pipe(Effect.provide(host.layer)));
      const asked = host.state.asked;
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const watch = yield* Process.open(Watch, "watch");
          yield* watch.send("scan", {}, { id: "ask-1" }); // the sender tries again after the restart
          return tags(yield* watch.events).filter((tag) => tag === "scanned").length;
        }).pipe(Effect.provide(host.layer)),
      );
      expect(woke).toMatchObject({ value: 1 });
      expect(host.state.asked - asked).toBeLessThanOrEqual(1); // only the background scan may ask, the step does not
    }),
  );
});
