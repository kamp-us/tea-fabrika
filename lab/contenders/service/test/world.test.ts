import { it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { Connection, Process, Store } from "../kernel/index.ts";
import { Brief, BriefLive } from "../programs/brief.ts";
import { Notes, NotesLive } from "../programs/notes.ts";
import { type Change, Watch, WatchLive, Worktree } from "../programs/watch.ts";
import { layerKillable, life } from "./support.ts";

/** The test host: a folder whose changes the test sets, and a count of how often it was asked. */
const host = () => {
  const world = { changes: [] as Array<Change>, asked: 0 };
  const service = Worktree.of({ changes: () => Effect.sync(() => (world.asked++, [...world.changes])) });
  return { world, service };
};
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true });
const names = (process: { readonly events: Effect.Effect<ReadonlyArray<{ readonly name: string }>> }) =>
  Effect.map(process.events, (all) => all.map((event) => event.name));
const watch = (service: Worktree["Service"]) =>
  Effect.provideService(Process.make(WatchLive("src", "30 seconds"), "watch-1"), Worktree, service);

it.effect("Watch: scan says what the host says", () =>
  Effect.gen(function* () {
    const { world, service } = host();
    world.changes = [{ path: "README.md", change: "c1" }];
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* watch(service);
        expect(yield* process.call("scan", {})).toContainEqual({
          name: "scanned",
          payload: { changes: [{ path: "README.md", change: "c1" }] },
        });
      }),
    );
  }),
);

it.effect("T12 time: Watch tells each change once, every 30 seconds, with no repeat and no loss across restarts", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const { world, service } = host();
    yield* TestClock.setTime(1_000_000);
    world.changes = [{ path: "a.ts", change: "c1" }];
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* watch(service);
        yield* settle; // a new process is overdue, so it scans at once
        expect(yield* process.events).toMatchObject([{ name: "changed", payload: { path: "a.ts", change: "c1" } }]);
        yield* TestClock.adjust("30 seconds");
        yield* settle;
        expect(yield* names(process)).toEqual(["changed"]); // same change: not told again
        world.changes = [{ path: "a.ts", change: "c2" }, { path: "b.ts", change: "c2" }];
        yield* TestClock.adjust("10 seconds"); // 10 seconds into the next wait, the machine stops
        yield* settle;
        expect(yield* names(process)).toEqual(["changed"]);
      }),
    );
    const asked = world.asked;
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* watch(service);
        yield* settle;
        expect(world.asked).toBe(asked); // the restart does not reset the 30 seconds, and it is not due yet
        yield* TestClock.adjust("20 seconds");
        yield* settle;
        expect((yield* process.events).map((event) => event.payload)).toEqual([
          { path: "a.ts", change: "c1" },
          { path: "a.ts", change: "c2" },
          { path: "b.ts", change: "c2" },
        ]);
      }),
    );
    yield* TestClock.adjust("10 minutes"); // down for 20 ticks
    const before = world.asked;
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* watch(service);
        yield* settle;
        expect(world.asked).toBe(before + 1); // one scan for all the missed ticks
        expect(yield* names(process)).toHaveLength(3);
      }),
    );
  }),
);

it.effect("T5 restart during a host call: with Step.once the host is asked again only if its answer never reached the log", () =>
  Effect.gen(function* () {
    const scan = (disk: Store.Disk, service: Worktree["Service"], layer = Store.layerMemory(disk)) =>
      life(
        disk,
        Effect.gen(function* () {
          // A long interval and a set clock keep the background scan out of the count.
          const process = yield* Effect.provideService(Process.make(WatchLive("src", "1000 days"), "watch-1"), Worktree, service);
          return yield* process.call("scan", {}, { id: "s1" });
        }),
        layer,
      );
    const count = { calls: 0 };
    const first = host();
    yield* scan(Store.makeDisk(), first.service, layerKillable(Store.makeDisk(), undefined, count));
    const outcomes = new Set<string>();
    for (let at = 1; at <= count.calls; at++)
      for (const when of ["before", "after"] as const) {
        const disk = Store.makeDisk();
        const { world, service } = host();
        world.changes = [{ path: "a.ts", change: "c1" }];
        yield* Effect.exit(scan(disk, service, layerKillable(disk, { at, when })));
        const askedBefore = world.asked;
        const recorded = (disk.get("watch-1") ?? []).some((line) => line.includes('"answer"'));
        world.changes = [{ path: "a.ts", change: "c2" }]; // the world moved on while the machine was down
        const events = yield* scan(disk, service);
        const scanned = events.find((event) => event.name === "scanned");
        // The recorded answer is used and the host is not asked again. With no record, the host is asked again.
        expect(scanned?.payload, `kill ${when} call ${at}`).toEqual({
          changes: [{ path: "a.ts", change: recorded ? "c1" : "c2" }],
        });
        // Asked for this input: once, or twice when the first answer died with the machine. The first, automatic
        // scan of a new process is one more, and it is a step of its own.
        outcomes.add(`${recorded ? "recorded" : "none"}:${world.asked - askedBefore}`);
      }
    // Killed before the host was reached: asked once, after the restart. Killed after the answer was recorded:
    // not asked again. No kill point lies between the host's answer and its record, since the store is not called
    // there, so "none:2" needs a crash of the machine itself and is not in this list.
    expect([...outcomes].sort()).toEqual(["none:1", "recorded:0"]);
  }),
);

const connect = Effect.gen(function* () {
  yield* Connection.make({
    from: { program: Notes, process: "notes-1" },
    event: "found",
    to: { program: Brief, process: "brief-1" },
    input: "heard",
  });
  yield* Connection.make({
    from: { program: Watch, process: "watch-1" },
    event: "changed",
    to: { program: Brief, process: "brief-1" },
    input: "changed",
  });
});

it.effect("Connections: notes.found -> brief.heard and watch.changed -> brief.changed, end to end", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const { world, service } = host();
    yield* TestClock.setTime(1_000_000);
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.make(NotesLive, "notes-1");
        const brief = yield* Process.make(BriefLive, "brief-1");
        const watching = yield* watch(service);
        yield* connect;
        yield* notes.call("save", { text: "README.md needs a setup part" });
        yield* notes.call("find", { text: "" });
        yield* settle;
        world.changes = [{ path: "README.md", change: "c1" }, { path: "x.ts", change: "c1" }];
        yield* TestClock.adjust("30 seconds");
        yield* settle;
        expect(yield* brief.events).toMatchObject([
          { name: "matched", payload: { path: "README.md", notes: [{ id: 1 }] } },
          { name: "unmatched", payload: { path: "x.ts" } },
        ]);
        // A person types the same change again: Brief has told it with the same notes.
        expect(yield* brief.call("changed", { path: "README.md", change: "c1" })).toEqual([
          { name: "repeated", payload: { path: "README.md" } },
        ]);
        void watching;
      }),
    );
  }),
);

it.effect("Connections: a message to a receiver that is down waits in its log, and a redelivery is dropped", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    // Life 1: Notes runs and is connected. Brief is down.
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.make(NotesLive, "notes-1");
        yield* connect;
        yield* notes.call("save", { text: "x.ts is odd" });
        yield* notes.call("find", { text: "" });
        yield* settle;
      }),
    );
    expect((disk.get("brief-1") ?? []).map((line) => JSON.parse(line)._tag)).toEqual(["input"]);
    // Life 2: everything starts again. The connection reads the sender's log from the start and posts again.
    yield* life(
      disk,
      Effect.gen(function* () {
        const brief = yield* Process.make(BriefLive, "brief-1");
        yield* connect;
        yield* settle;
        expect(yield* brief.call("changed", { path: "x.ts", change: "c1" })).toMatchObject([
          { name: "matched", payload: { notes: [{ id: 1 }] } },
        ]);
      }),
    );
    const inputs = (disk.get("brief-1") ?? []).map((line) => JSON.parse(line)).filter((record) => record._tag === "input");
    const steps = (disk.get("brief-1") ?? []).map((line) => JSON.parse(line)).filter((record) => record._tag === "step");
    expect(inputs.filter((input) => input.name === "heard")).toHaveLength(2); // posted twice, under one id
    expect(steps).toHaveLength(2); // and taken once: one `heard`, one `changed`
  }),
);
