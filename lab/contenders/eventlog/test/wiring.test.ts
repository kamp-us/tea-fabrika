// Watch, Brief, connections, T5, T11, T12 and the second saved-state law.
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import type { Disk } from "../journals.ts";
import { disk, layerDisk } from "../journals.ts";
import { connect, read, spawn } from "../kernel.ts";
import { Brief } from "../programs/brief.ts";
import { Found, Notes } from "../programs/notes.ts";
import type { Change } from "../programs/watch.ts";
import { Changed, Host, run, told, Watch } from "../programs/watch.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const said = (d: Disk, id: string) =>
  (d.lines.get(id) ?? []).flatMap(
    (line) => JSON.parse(line).events as Array<{ name: string; payload: any }>,
  );
const names = (events: ReadonlyArray<{ name: string }>) =>
  events.map((e) => e.name);

/** The lab's host: a folder the test edits, and a count of how often it was asked. */
const testHost = () => {
  const state = {
    changes: [] as Array<Change>,
    asked: 0,
    hold: undefined as Deferred.Deferred<void> | undefined,
    entered: undefined as Deferred.Deferred<void> | undefined,
  };
  const layer = Layer.succeed(
    Host,
    Host.of({
      changedFiles: () =>
        Effect.gen(function* () {
          state.asked++;
          const changes = state.changes.slice();
          if (state.entered) yield* Deferred.succeed(state.entered, undefined);
          if (state.hold) yield* Deferred.await(state.hold);
          return changes;
        }),
    }),
  );
  return { state, layer };
};

it.effect(
  "Watch scan says scanned, and changed once for each new change, with no repeat and no loss over a restart",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      host.state.changes = [{ path: "a.md", change: "modified" }];
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        expect(names(yield* watch.send("scan", { folder: "docs" }))).toEqual([
          "watch/scanned",
          "watch/changed",
        ]);
        expect(names(yield* watch.send("scan", { folder: "docs" }))).toEqual([
          "watch/scanned",
        ]);
      }).pipe(on(d), Effect.provide(host.layer));
      host.state.changes = [
        { path: "a.md", change: "modified" },
        { path: "b.md", change: "added" },
      ];
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        expect(names(yield* watch.send("scan", { folder: "docs" }))).toEqual([
          "watch/scanned",
          "watch/changed",
        ]);
        expect(yield* watch.query(read(told))).toEqual({
          "a.md": "modified",
          "b.md": "added",
        });
      }).pipe(on(d), Effect.provide(host.layer));
      expect(
        said(d, "w")
          .filter((e) => e.name === "watch/changed")
          .map((e) => e.payload.path),
      ).toEqual(["a.md", "b.md"]);
    }),
);

it.effect(
  "connections: notes.found -> brief.heard and watch.changed -> brief.changed, and a receiver that was down misses nothing",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      // Life 1: Notes and Watch run. Brief is down: it does not exist as a process at all.
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "notes");
        const watch = yield* spawn(Watch, "watch");
        yield* notes.send("save", { text: "check a.md before the release" });
        yield* notes.send("find", { text: "" });
        host.state.changes = [
          { path: "a.md", change: "modified" },
          { path: "z.md", change: "added" },
        ];
        yield* watch.send("scan", { folder: "docs" });
      }).pipe(on(d), Effect.provide(host.layer));
      expect(d.lines.get("brief")).toBeUndefined();
      // Life 2: Brief comes up. A connection is a reader of the sender's log. The messages were waiting there.
      yield* Effect.gen(function* () {
        const brief = yield* spawn(Brief, "brief");
        const heard = connect({
          from: "notes",
          event: Found,
          to: brief,
          input: "heard",
        });
        const changed = connect({
          from: "watch",
          event: Changed,
          to: brief,
          input: "changed",
        });
        expect(yield* heard.pump).toBe(1);
        expect(yield* changed.pump).toBe(2);
        expect(yield* changed.pump).toBe(0);
      }).pipe(on(d));
      expect(names(said(d, "brief"))).toEqual([
        "brief/heard",
        "brief/matched",
        "brief/unmatched",
      ]);
      // Life 3: everything restarts and the connection has forgotten where it was. It reads from the start and
      // sends it all again. The ids are log positions, so Brief takes each message once.
      yield* Effect.gen(function* () {
        const brief = yield* spawn(Brief, "brief");
        const watch = yield* spawn(Watch, "watch");
        const changed = connect({
          from: "watch",
          event: Changed,
          to: brief,
          input: "changed",
        });
        expect(yield* changed.pump).toBe(2);
        expect(said(d, "brief").length).toBe(3);
        // Watch tells a.md again after it changed back and forth. For Brief each is a new change, so it matches again.
        host.state.changes = [{ path: "a.md", change: "deleted" }];
        yield* watch.send("scan", { folder: "docs" });
        host.state.changes = [{ path: "a.md", change: "modified" }];
        yield* watch.send("scan", { folder: "docs" });
        yield* changed.pump;
      }).pipe(on(d), Effect.provide(host.layer));
      expect(names(said(d, "brief")).slice(3)).toEqual([
        "brief/matched",
        "brief/matched",
      ]);
    }),
);

it.effect(
  "Brief says repeated when it already told the same change with the same notes",
  () =>
    Effect.gen(function* () {
      const brief = yield* spawn(Brief, "brief");
      yield* brief.send("heard", {
        text: "",
        notes: [{ id: "n1", text: "about a.md" }],
      });
      expect(
        names(
          yield* brief.send("changed", { path: "a.md", change: "modified" }),
        ),
      ).toEqual(["brief/matched"]);
      expect(
        names(
          yield* brief.send("changed", { path: "a.md", change: "modified" }),
        ),
      ).toEqual(["brief/repeated"]);
      expect(
        names(yield* brief.send("changed", { path: "q.md", change: "added" })),
      ).toEqual(["brief/unmatched"]);
      yield* brief.send("heard", { text: "", notes: [] });
      expect(
        names(
          yield* brief.send("changed", { path: "a.md", change: "modified" }),
        ),
      ).toEqual(["brief/unmatched"]);
    }).pipe(on(disk())),
);

it.effect(
  "T5 restart during a host call: nothing was recorded, the host is asked again, and that is safe for a read",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      host.state.changes = [{ path: "a.md", change: "modified" }];
      host.state.hold = yield* Deferred.make<void>();
      host.state.entered = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        const fiber = yield* Effect.forkChild(
          watch.send("scan", { folder: "docs" }, "m1"),
        );
        yield* Deferred.await(host.state.entered!);
        yield* Fiber.interrupt(fiber); // the process dies while the host scans
      }).pipe(on(d), Effect.provide(host.layer));
      expect(d.lines.get("w")).toBeUndefined();
      host.state.hold = undefined;
      host.state.entered = undefined;
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        yield* watch.send("scan", { folder: "docs" }, "m1"); // the sender tries again
        yield* watch.send("scan", { folder: "docs" }, "m1"); // and once more: now the answer is on record
      }).pipe(on(d), Effect.provide(host.layer));
      expect(host.state.asked).toBe(2); // once lost with the dead process, once recorded. Never a third time.
      expect(names(said(d, "w"))).toEqual(["watch/scanned", "watch/changed"]);
    }),
);

it.effect(
  "law 2: a replay runs the folds again and never asks the host again",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      host.state.changes = [{ path: "a.md", change: "modified" }];
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        yield* watch.send("scan", { folder: "docs" }, "m1");
      }).pipe(on(d), Effect.provide(host.layer));
      host.state.changes = [{ path: "other.md", change: "added" }]; // the world moved on
      for (let i = 0; i < 3; i++)
        yield* Effect.gen(function* () {
          const watch = yield* spawn(Watch, "w");
          expect(yield* watch.query(read(told))).toEqual({
            "a.md": "modified",
          }); // the recorded answer, not a new one
          yield* watch.send("scan", { folder: "docs" }, "m1");
        }).pipe(on(d), Effect.provide(host.layer));
      expect(host.state.asked).toBe(1);
    }),
);

it.effect(
  "T11 a slow step: the host takes its time and the process takes other inputs meanwhile",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      host.state.changes = [{ path: "a.md", change: "modified" }];
      host.state.hold = yield* Deferred.make<void>();
      host.state.entered = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const watch = yield* spawn(Watch, "w");
        const slow = yield* Effect.forkChild(
          watch.send("scan", { folder: "docs" }),
        );
        yield* Deferred.await(host.state.entered!);
        // While the first scan hangs at the host, a second input goes through.
        const hold = host.state.hold!;
        host.state.hold = undefined;
        host.state.entered = undefined;
        expect(names(yield* watch.send("scan", { folder: "docs" }))).toEqual([
          "watch/scanned",
          "watch/changed",
        ]);
        // The slow one finishes later. It decides against the state as it is NOW, so it does not tell a.md twice.
        yield* Deferred.succeed(hold, undefined);
        expect(names(yield* Fiber.join(slow))).toEqual(["watch/scanned"]);
      }).pipe(on(d), Effect.provide(host.layer));
    }),
);

it.effect(
  "T12 time: every so often, across a restart, with no early scan and no forgotten one",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const host = testHost();
      const life = (minutes: number) =>
        Effect.gen(function* () {
          const watch = yield* spawn(Watch, "w");
          const timer = yield* Effect.forkChild(
            run(watch, "docs", 10 * 60_000),
          );
          yield* TestClock.adjust(minutes * 60_000);
          yield* Fiber.interrupt(timer);
        }).pipe(on(d), Effect.provide(host.layer));
      yield* life(25); // scans at 0, 10, 20
      expect(host.state.asked).toBe(3);
      yield* life(4); // restart at 25: the next is due at 30, not now
      expect(host.state.asked).toBe(3);
      yield* life(2); // restart at 29: due at 30
      expect(host.state.asked).toBe(4);
      yield* TestClock.adjust(60 * 60_000); // the machine is off for an hour
      yield* life(1); // overdue: scans at once, one time, not six times
      expect(host.state.asked).toBe(5);
    }),
);

it.effect(
  "a connection still delivers what an undone step said: retracting is not unsaying",
  () =>
    Effect.gen(function* () {
      const d = disk();
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "notes");
        const brief = yield* spawn(Brief, "brief");
        // A listener on `saved` would be the natural case. Brief hears `found`, so undo is told to cover `find` too.
        yield* notes.send("save", { text: "about a.md" });
        yield* notes.send("find", { text: "" });
        yield* notes.send("undo", {}); // takes back the save (find is not an undo target)
        yield* notes.send("find", { text: "" }); // now finds nothing
        const heard = connect({
          from: "notes",
          event: Found,
          to: brief,
          input: "heard",
        });
        expect(yield* heard.pump).toBe(2);
      }).pipe(on(d));
      // Brief heard the first list, with the note that was later undone, and then the second, empty one.
      expect(said(d, "brief").map((e) => e.payload.notes.length)).toEqual([
        1, 0,
      ]);
    }),
);
