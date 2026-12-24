// Two copies of one process alive at once, a store whose answer is lost, and connections that meet trouble.
import { Effect, Exit, Fiber, Layer, Scope } from "effect";
import { KeyValueStore } from "effect/persistence";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import * as Every from "../../contenders/atom/lib/every.ts";
import { Brief, notes as heardNotes } from "../../contenders/atom/programs/brief.ts";
import { Notes, notes } from "../../contenders/atom/programs/notes.ts";
import * as Watch from "../../contenders/atom/programs/watch.ts";
import { breaks, holds, life, makeDisk, rest, storeError } from "./claim.ts";

const texts = (all: ReadonlyArray<{ readonly text: string }>): ReadonlyArray<string> => all.map((note) => note.text);

breaks("T4: the same process opened twice. Both saves are answered with success, one is gone", {
  law: { ids: [1, 2], afterRestart: ["from one", "from two"] as ReadonlyArray<string> },
  observed: { ids: [1, 1], afterRestart: ["from two"] },
  body: () => {
    const disk = makeDisk();
    return Effect.gen(function* () {
      const ids = yield* life(
        disk,
        Effect.gen(function* () {
          const one = yield* Kalfa.open(Notes, "a");
          const two = yield* Kalfa.open(Notes, "a"); // no error, no warning
          const first = yield* one.send("save", { text: "from one" }, { id: "m1" });
          const second = yield* two.send("save", { text: "from two" }, { id: "m2" });
          return [first, second].map((said) => (said.events[0] as any).note.id as number);
        }),
      );
      return { ids, afterRestart: yield* life(disk, Effect.map(Kalfa.open(Notes, "a"), (p) => texts(p.get(notes)))) };
    });
  },
});

breaks("T2, T5: a restart while the old copy still waits for its host. The old copy wakes up and writes over an answered step", {
  law: { told: ["b.md"] as ReadonlyArray<string>, oldStep: "failed" },
  // The old caller is told its step failed, and the step is on disk all the same, in the place of the answered one.
  observed: { told: ["a.md"], oldStep: "failed" },
  body: () => {
    const disk = makeDisk();
    const watch = Watch.make("docs", 1000);
    const host = (path: string, millis: number) =>
      Layer.succeed(Watch.Host, { changed: () => Effect.as(Effect.sleep(millis), [{ path, change: "added" }]) });
    return Effect.gen(function* () {
      // Life 1: opened in its own scope. A caller outside that scope sends a slow tick.
      const scope = yield* Scope.make();
      const old = yield* Kalfa.open(watch, "w").pipe(Scope.provide(scope), Effect.provideService(KeyValueStore.KeyValueStore, disk.store));
      const slow = yield* Effect.forkChild(old.send("tick", { at: 0 }).pipe(Effect.provide(host("a.md", 40))));
      yield* rest(5);
      yield* Scope.close(scope, Exit.void); // the process is stopped
      // Life 2: the process starts again and answers a tick.
      yield* life(disk, Effect.flatMap(Kalfa.open(watch, "w"), (p) => p.send("tick", { at: 0 }).pipe(Effect.provide(host("b.md", 0)))));
      const exit = yield* Fiber.await(slow);
      const events = JSON.parse(disk.bytes.get("watch/w/step/1")!).events as Array<{ path: string }>;
      return { told: events.map((event) => event.path), oldStep: Exit.isSuccess(exit) ? "succeeded" : "failed" };
    });
  },
});

holds("T2: the write lands but its answer is lost. The next step writes over it, and the first sender's retry heals it", {
  law: ["two", "one"] as ReadonlyArray<string>,
  body: () => {
    const disk = makeDisk();
    return Effect.gen(function* () {
      yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(Notes, "a");
          disk.after = () => Effect.fail(storeError("set")); // a time-out after the write
          yield* Effect.exit(p.send("save", { text: "one" }, { id: "m1" }));
          disk.after = () => Effect.void;
          yield* p.send("save", { text: "two" }, { id: "m2" }); // record 1 is on disk; this writes record 1 again
          yield* p.send("save", { text: "one" }, { id: "m1" }); // the sender was told "failed", so it sends again
        }),
      );
      return yield* life(disk, Effect.map(Kalfa.open(Notes, "a"), (p) => texts(p.get(notes))));
    });
  },
});

breaks("T8: a process id with a slash. Two different processes share one record log", {
  law: ["mine"] as ReadonlyArray<string>,
  observed: ["yours", "mine"],
  body: () => {
    const make = (name: string) => Kalfa.make(name, { events: Notes.events, inputs: Notes.inputs });
    const disk = makeDisk();
    return Effect.gen(function* () {
      yield* life(disk, Effect.flatMap(Kalfa.open(make("team"), "a/b"), (p) => p.send("save", { text: "yours" })));
      return yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(make("team/a"), "b");
          yield* p.send("save", { text: "mine" });
          return texts(p.get(notes));
        }),
      );
    });
  },
});

// ---- connections ----------------------------------------------------------------------------------------------------------

const pair = (disk: ReturnType<typeof makeDisk>) =>
  Effect.gen(function* () {
    const from = yield* Kalfa.open(Notes, "n");
    const brief = yield* Kalfa.open(Brief, "b");
    yield* Kalfa.connect(from, "found", brief, "heard");
    void disk;
    return { from, brief };
  });

breaks("one busy moment of the store ends a connection for good, with both processes alive and nothing said about it", {
  law: { delivered: 3 },
  observed: { delivered: 1 },
  body: () => {
    const disk = makeDisk();
    return life(
      disk,
      Effect.gen(function* () {
        const { from, brief } = yield* pair(disk);
        const tell = Effect.andThen(from.send("find", { text: "" }), rest());
        yield* tell;
        disk.before = (key) => (key.startsWith("brief/") ? Effect.fail(storeError("set")) : Effect.void);
        yield* tell;
        disk.before = () => Effect.void; // the store is well again
        yield* tell;
        return { delivered: brief.seq() };
      }),
    );
  },
});

breaks("the same for `Every`: one busy moment of the store, and Watch never scans again until a restart", {
  law: { moreThanOneScanAfterTrouble: true },
  observed: { moreThanOneScanAfterTrouble: false },
  body: () => {
    const disk = makeDisk();
    let asked = 0;
    const host = Layer.succeed(Watch.Host, { changed: () => Effect.sync(() => (asked++, [])) });
    return life(
      disk,
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Watch.make("docs", 5), "w");
        disk.before = () => Effect.fail(storeError("set"));
        yield* Every.drive(p, Watch.nextAt).pipe(Effect.provide(host));
        yield* rest(5);
        disk.before = () => Effect.void;
        const then = asked;
        yield* rest(60);
        return { moreThanOneScanAfterTrouble: asked - then > 1 };
      }),
    );
  },
});

breaks("SPEC, Brief: it must keep the full list. A search result reaches it too and replaces the list", {
  law: ["fix a.md", "tea"] as ReadonlyArray<string>,
  observed: ["tea"],
  body: () => {
    const disk = makeDisk();
    return life(
      disk,
      Effect.gen(function* () {
        const { from, brief } = yield* pair(disk);
        yield* from.send("save", { text: "fix a.md" });
        yield* from.send("save", { text: "tea" });
        yield* from.send("find", { text: "" });
        yield* from.send("find", { text: "tea" }); // somebody searches
        yield* rest();
        return texts(brief.get(heardNotes));
      }),
    );
  },
});

holds("T6: 50 copies of one message at once are one step", {
  law: { notes: 1, records: 1, duplicates: 49 },
  body: () => {
    const disk = makeDisk();
    disk.before = () => Effect.sleep(1);
    return life(
      disk,
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Notes, "a");
        const all = yield* Effect.forEach(Array.from({ length: 50 }), () => p.send("save", { text: "x" }, { id: "m" }), { concurrency: "unbounded" });
        return { notes: p.get(notes).length, records: disk.bytes.size, duplicates: all.filter((each) => each.duplicate).length };
      }),
    );
  },
});
