import { it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber } from "effect";
import { expect } from "vitest";

import { Process, Store } from "../kernel/index.ts";
import { ids, notes, NotesLive } from "../programs/notes.ts";
import { a, b, Gate, gateOpen, Nope, PairLive } from "./programs.ts";
import { layerKillable, life } from "./support.ts";

const pair = Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gateOpen);
const steps = (disk: Store.Disk, log: string) =>
  (disk.get(log) ?? []).map((line) => JSON.parse(line)).filter((record) => record._tag === "step");

it.effect("T1 all or nothing: a step that writes two states, says an event and then fails leaves nothing", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* pair;
        const failed = yield* Effect.flip(process.call("both", { end: "fail" }, { id: "m1" }));
        expect(failed).toBeInstanceOf(Nope); // the typed failure comes back, decoded from the log
        expect(yield* process.read(Effect.all([a, b]))).toEqual([0, 0]);
        expect(yield* process.events).toEqual([]);
        // The failure is the input's answer: the same id again does not run the step again.
        expect(yield* Effect.flip(process.call("both", { end: "fail" }, { id: "m1" }))).toBeInstanceOf(Nope);
        expect(steps(disk, "pair-1")).toHaveLength(1);
        expect(yield* process.call("both", { end: "well" })).toEqual([{ name: "wrote", payload: { a: 1, b: 1 } }]);
      }),
    );
  }),
);

it.effect("T1 a step that dies saves nothing, stops the process, and its input waits for the restart", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const exit = yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* pair;
        return yield* Effect.exit(process.call("both", { end: "die" }, { id: "m1" }));
      }),
    );
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Process.Down);
    expect(steps(disk, "pair-1")).toEqual([]);
    // After a restart the input runs again, and dies again: a step that always dies blocks its process.
    const again = yield* life(disk, Effect.flatMap(pair, (process) => Effect.exit(process.down)));
    expect(Exit.isFailure(again)).toBe(true);
    expect(steps(disk, "pair-1")).toEqual([]);
  }),
);

/** Two notes on disk, then one `save` under the id "m1" in a life that is killed at one storage call. */
const prepared = Effect.gen(function* () {
  const disk = Store.makeDisk();
  yield* life(
    disk,
    Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "notes-1");
      yield* process.call("save", { text: "one" });
      yield* process.call("save", { text: "two" });
    }),
  );
  return disk;
});
const copy = (disk: Store.Disk): Store.Disk => new Map([...disk].map(([log, lines]) => [log, [...lines]]));
const saveThree = Effect.gen(function* () {
  const process = yield* Process.make(NotesLive, "notes-1");
  return yield* process.call("save", { text: "three" }, { id: "m1" });
});
const look = (disk: Store.Disk, resend: boolean) =>
  life(
    disk,
    Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "notes-1");
      if (resend) yield* process.call("save", { text: "three" }, { id: "m1" });
      else yield* process.call("find", { text: "" }); // any later input: the pending one runs first
      return {
        notes: (yield* process.read(notes)).map((note) => `${note.id}:${note.text}`),
        next: yield* process.read(ids.state),
        saved: (yield* process.events).filter((event) => event.name === "saved").length,
      };
    }),
  );

it.effect("T2 crash at every storage call: the step is whole or absent, the input is not lost, the event is said once", () =>
  Effect.gen(function* () {
    const base = yield* prepared;
    const count = { calls: 0 };
    yield* life(copy(base), saveThree, layerKillable(copy(base), undefined, count));
    expect(count.calls).toBeGreaterThanOrEqual(4); // open reads, the input append, the step append, the reads after
    const applied = { notes: ["1:one", "2:two", "3:three"], next: 4, saved: 3 };
    const absent = { notes: ["1:one", "2:two"], next: 3, saved: 2 };
    const seen: Array<string> = [];
    for (let at = 1; at <= count.calls; at++)
      for (const when of ["before", "after"] as const) {
        const disk = copy(base);
        const exit = yield* Effect.exit(life(disk, saveThree, layerKillable(disk, { at, when })));
        const acknowledged = (disk.get("notes-1") ?? []).some((line) => line.includes('"id":"m1"'));
        // With no resend: the step is applied exactly when the input reached the disk. Never half.
        const alone = yield* look(copy(disk), false);
        expect(alone, `kill ${when} call ${at}, no resend`).toEqual(acknowledged ? applied : absent);
        // When the sender sends the same id again, as it must after a lost answer: applied, exactly once.
        expect(yield* look(disk, true), `kill ${when} call ${at}, resend`).toEqual(applied);
        // A caller that got its answer is never wrong about it.
        if (Exit.isSuccess(exit)) expect(acknowledged).toBe(true);
        seen.push(`${at}${when[0]}:${Exit.isSuccess(exit) ? "ok" : "killed"}:${acknowledged ? "kept" : "lost"}`);
      }
    expect(seen.some((each) => each.endsWith("killed:lost"))).toBe(true);
    expect(seen.some((each) => each.endsWith("killed:kept"))).toBe(true);
  }),
);

it.effect("T3 interruption before, between and after the writes: nothing is saved, and the restart applies the step once", () =>
  Effect.gen(function* () {
    for (const point of ["before", "between", "after"]) {
      const disk = Store.makeDisk();
      const reached = yield* Deferred.make<void>();
      const gate = Gate.of({ at: (at) => (at === point ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never) : Effect.void) });
      const fiber = yield* Effect.forkChild(
        life(
          disk,
          Effect.gen(function* () {
            const process = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gate);
            return yield* process.call("both", { end: "well" }, { id: "m1" });
          }),
        ),
      );
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(fiber);
      expect(steps(disk, "pair-1"), point).toEqual([]);
      const after = yield* life(
        disk,
        Effect.gen(function* () {
          const process = yield* pair;
          yield* process.call("quick", {});
          return { states: yield* process.read(Effect.all([a, b])), events: yield* process.events };
        }),
      );
      expect(after.states, point).toEqual([101, 1]);
      expect(after.events.map((event) => event.name), point).toEqual(["wrote"]);
    }
  }),
);

it.effect("T3 interrupting the caller does not touch the step", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const reached = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();
    const gate = Gate.of({ at: (at) => (at === "between" ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(open)) : Effect.void) });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Effect.provideService(Process.make(PairLive, "pair-1"), Gate, gate);
        const caller = yield* Effect.forkChild(process.call("both", { end: "well" }, { id: "m1" }));
        yield* Deferred.await(reached);
        yield* Fiber.interrupt(caller);
        yield* Deferred.succeed(open, undefined);
        expect(yield* process.call("both", { end: "well" }, { id: "m1" })).toEqual([{ name: "wrote", payload: { a: 1, b: 1 } }]);
      }),
    );
  }),
);

it.effect("T6 the same message twice under one id is one input", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "notes-1");
        const once = yield* process.call("save", { text: "tea" }, { id: "m1" });
        const twice = yield* process.call("save", { text: "tea" }, { id: "m1" });
        expect(twice).toEqual(once);
        expect(yield* process.read(notes)).toHaveLength(1);
      }),
    );
    // Also across a restart: the ids a process has seen are folded back from its log.
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "notes-1");
        yield* process.call("save", { text: "tea" }, { id: "m1" });
        expect(yield* process.read(notes)).toHaveLength(1);
      }),
    );
  }),
);
