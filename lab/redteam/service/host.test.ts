/** Outside work and time, killed at every storage call by a store that counts all of them. */
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { Process, Store } from "../../contenders/service/kernel/index.ts";
import { WatchLive, Worktree } from "../../contenders/service/programs/watch.ts";
import { log, settle } from "./kit.ts";

/** A memory store that dies just before its nth call, the reads of `wait` included. */
const killable = (disk: Store.Disk, at: number) => {
  const state = { calls: 0, dead: false };
  const guard = <A>(run: () => A) =>
    Effect.suspend(() => {
      if (state.dead || ++state.calls === at) {
        state.dead = true;
        return Effect.die("this machine is dead") as Effect.Effect<A>;
      }
      return Effect.sync(run);
    });
  const store = Store.make({
    append: (name, record) => guard(() => void disk.set(name, [...(disk.get(name) ?? []), record])),
    read: (name, from) => guard(() => (disk.get(name) ?? []).slice(from)),
  });
  return { state, store };
};

it.effect("WEAKER T5: the builder's own window, counted over both lives: a kill just before the answer's append asks the host twice", () =>
  Effect.gen(function* () {
    const twice: Array<number> = [];
    for (let at = 1; at <= 14; at++) {
      const disk = Store.makeDisk();
      let asked = 0;
      const host = Worktree.of({ changes: () => Effect.sync(() => (asked++, [{ path: "a", change: `c${asked}` }])) });
      const scan = (store: Store.Store["Service"]) =>
        Effect.scoped(
          Effect.gen(function* () {
            const process = yield* Process.make(WatchLive("src", "1000 days"), "w");
            yield* process.send("scan", {}, { id: "s1" });
            yield* settle;
          }).pipe(Effect.timeoutOption("1 second")),
        ).pipe(Effect.provideService(Store.Store, store), Effect.provideService(Worktree, host));
      const first = yield* Effect.forkChild(scan(killable(disk, at).store));
      yield* settle;
      yield* TestClock.adjust("1 second");
      yield* settle;
      void first;
      yield* scan(killable(disk, Number.POSITIVE_INFINITY).store);
      if (asked === 2) twice.push(at);
      expect(asked).toBeLessThanOrEqual(2);
      expect(log(disk, "w").filter((record) => record.events?.some((event: any) => event.name === "scanned"))).toHaveLength(1);
    }
    // The host was asked before each of these calls, and its answer was not on disk yet. The builder's sweep passes through
    // the same place, but it counts only the asks after the restart, so it reads as "asked once".
    expect(twice).toEqual([7, 8]);
  }),
);

it.effect("CONFIRMED T12: killed before any storage call of a tick, Watch tells each change once and loses none", () =>
  Effect.gen(function* () {
    const expected = ["a c1", "b c1", "a c2"];
    let fired = 0;
    for (let at = 1; at <= 40; at++) {
      yield* TestClock.setTime(1_000_000 * at);
      const disk = Store.makeDisk();
      const world = { changes: [{ path: "a", change: "c1" }, { path: "b", change: "c1" }] };
      const host = Worktree.of({ changes: () => Effect.sync(() => world.changes) });
      const run = (store: Store.Store["Service"], ticks: number) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            Effect.scoped(Effect.andThen(Process.make(WatchLive("src", "30 seconds"), "w"), Effect.never)).pipe(
              Effect.provideService(Store.Store, store),
              Effect.provideService(Worktree, host),
            ),
          );
          yield* settle;
          for (let n = 0; n < ticks; n++) {
            yield* TestClock.adjust("30 seconds");
            yield* settle;
          }
          fiber.interruptUnsafe();
          yield* settle;
        });
      const first = killable(disk, at);
      yield* run(first.store, 1);
      yield* run(killable(disk, Number.POSITIVE_INFINITY).store, 1);
      world.changes = [{ path: "a", change: "c2" }, { path: "b", change: "c1" }];
      yield* run(killable(disk, Number.POSITIVE_INFINITY).store, 3);
      if (first.state.dead) fired++;
      const told = log(disk, "w").flatMap((record) => record.events ?? []).map((event: any) => `${event.payload.path} ${event.payload.change}`);
      expect(told, `kill at call ${at}`).toEqual(expected);
    }
    expect(fired).toBeGreaterThan(8);
  }),
);
