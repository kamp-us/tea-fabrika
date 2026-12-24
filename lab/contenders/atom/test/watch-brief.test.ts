import { it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import * as Every from "../lib/every.ts";
import * as BriefModule from "../programs/brief.ts";
import { Brief } from "../programs/brief.ts";
import { active, Notes } from "../programs/notes.ts";
import * as Watch from "../programs/watch.ts";
import { eventsOnDisk, life, makeDisk } from "./harness.ts";

// The lab's host: a folder whose changes the test sets, and a count of how often it was asked.
const makeHost = () => {
  const host = { changes: [] as Array<{ path: string; change: string }>, asked: 0, slow: 0 };
  const layer = Layer.succeed(Watch.Host, {
    changed: () =>
      Effect.suspend(() => {
        host.asked++;
        const now = [...host.changes];
        return host.slow > 0 ? Effect.as(Effect.sleep(host.slow), now) : Effect.succeed(now);
      }),
  });
  return Object.assign(host, { layer });
};
const watch = Watch.make("docs", 1000);
const changedOnDisk = (disk: ReturnType<typeof makeDisk>) =>
  eventsOnDisk(disk).filter((event) => event._tag === "changed").map((event) => `${event["path"]}:${event["change"]}`);

it.effect("Watch scan says what the host says", () =>
  Effect.gen(function* () {
    const host = makeHost();
    host.changes = [{ path: "a.md", change: "modified" }];
    const process = yield* Process.open(watch, "w");
    const scanned = yield* process.send("scan", {}).pipe(Effect.provide(host.layer));
    expect(scanned.events).toEqual([{ _tag: "scanned", changes: [{ path: "a.md", change: "modified" }] }]);
  }).pipe(Effect.scoped, Effect.provide(makeDisk().layer)),
);

it.effect("T12 time: Watch scans every so often, tells each change once, and picks up its clock after a restart", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const host = makeHost();
    const run = (body: Effect.Effect<void>) =>
      life(
        disk,
        Effect.gen(function* () {
          const process = yield* Process.open(watch, "w");
          yield* Every.drive(process, Watch.nextAt).pipe(Effect.provide(host.layer));
          yield* body;
        }),
      );
    host.changes = [{ path: "a.md", change: "modified" }];
    yield* run(
      Effect.gen(function* () {
        yield* TestClock.adjust(0); // due at once: the first tick
        yield* TestClock.adjust(2500); // two more, at 1000 and 2000
        host.changes.push({ path: "b.md", change: "added" });
        yield* TestClock.adjust(500); // the tick at 3000
      }),
    );
    expect(changedOnDisk(disk)).toEqual(["a.md:modified", "b.md:added"]);
    expect(host.asked).toBe(4);
    // Dead from 3000 to 3400. The next tick is due at 4000, not 1000 after the restart.
    yield* TestClock.adjust(400);
    yield* run(
      Effect.gen(function* () {
        yield* TestClock.adjust(500);
        expect(host.asked).toBe(4); // 3900: not yet
        host.changes[0] = { path: "a.md", change: "deleted" };
        yield* TestClock.adjust(100); // 4000
        expect(host.asked).toBe(5);
      }),
    );
    // Dead for a long time: one late tick, not one per missed interval. No repeat of what was told, no loss.
    yield* TestClock.adjust(60_000);
    yield* run(TestClock.adjust(0));
    expect(host.asked).toBe(6);
    expect(changedOnDisk(disk)).toEqual(["a.md:modified", "b.md:added", "a.md:deleted"]);
  }),
);

it.effect("T5 restart during a host call: the host is asked again, each change is still told once", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const host = makeHost();
    host.changes = [{ path: "a.md", change: "modified" }];
    host.slow = 5000;
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(watch, "w");
        yield* Every.drive(process, Watch.nextAt).pipe(Effect.provide(host.layer));
        yield* TestClock.adjust(1000); // the tick began, the host is still scanning
        expect(host.asked).toBe(1);
      }),
    ); // the process dies here
    expect(disk.bytes.size).toBe(0);
    host.slow = 500;
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(watch, "w");
        yield* Every.drive(process, Watch.nextAt).pipe(Effect.provide(host.layer));
        yield* TestClock.adjust(600);
      }),
    );
    expect(host.asked).toBe(2); // asked again. Safe here only because a scan changes nothing at the host.
    expect(changedOnDisk(disk)).toEqual(["a.md:modified"]);
  }),
);

it.effect("T5 BREAKS for work the host cannot repeat: the call ran, the record did not land, the retry calls again", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const host = makeHost();
    disk.failAt = 1;
    const died = yield* Effect.exit(
      life(disk, Effect.flatMap(Process.open(watch, "w"), (process) => process.send("scan", {}, { id: "m1" }).pipe(Effect.provide(host.layer)))),
    );
    expect(Exit.isFailure(died)).toBe(true);
    yield* life(disk, Effect.flatMap(Process.open(watch, "w"), (process) => process.send("scan", {}, { id: "m1" }).pipe(Effect.provide(host.layer))));
    expect(host.asked).toBe(2); // one input, two calls to the outside world. The model records no answer on its own.
  }),
);

it.effect("T11 a slow step: the process takes no other input meanwhile, but its views stay readable", () =>
  Effect.gen(function* () {
    const host = makeHost();
    host.slow = 60_000;
    const process = yield* Process.open(watch, "w");
    const slow = yield* Effect.forkChild(process.send("scan", {}).pipe(Effect.provide(host.layer)));
    yield* TestClock.adjust(1000);
    const quick = yield* Effect.forkChild(process.send("tick", { at: 0 }).pipe(Effect.provide(makeHost().layer)));
    yield* TestClock.adjust(58_000);
    expect([slow.pollUnsafe() === undefined, quick.pollUnsafe() === undefined]).toEqual([true, true]); // both wait
    expect(process.get(Watch.nextAt)).toBe(0); // a read does not wait
    yield* TestClock.adjust(1000);
    yield* Fiber.join(slow);
    yield* Fiber.join(quick);
    expect(process.get(Watch.nextAt)).toBe(1000);
  }).pipe(Effect.scoped, Effect.provide(makeDisk().layer)),
);

it.effect("Connections: notes.found -> brief.heard and watch.changed -> brief.changed, matched, unmatched, repeated", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const host = makeHost();
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, "n");
        const watching = yield* Process.open(watch, "w");
        const brief = yield* Process.open(Brief, "b");
        // A connection is one line. It is a fiber in this scope with a durable cursor in the receiver.
        yield* Process.connect(notes, "found", brief, "heard");
        yield* Process.connect(watching, "changed", brief, "changed");
        const told = yield* Effect.forkChild(brief.events().pipe(Stream.take(3), Stream.runCollect));

        yield* notes.send("save", { text: "fix a.md headings" });
        yield* notes.send("find", { text: "" });
        host.changes = [{ path: "a.md", change: "modified" }, { path: "b.md", change: "added" }];
        yield* watching.send("tick", { at: 0 }).pipe(Effect.provide(host.layer));
        // The same change comes again from a second, by-hand delivery: repeated.
        yield* Effect.yieldNow;
        yield* brief.send("changed", { path: "a.md", change: "modified" });
        expect((yield* Fiber.join(told)).map((said) => said.event)).toEqual([
          { _tag: "matched", path: "a.md", change: "modified", notes: [{ id: 1, text: "fix a.md headings", archived: false }] },
          { _tag: "unmatched", path: "b.md", change: "added" },
          { _tag: "repeated", path: "a.md", change: "modified" },
        ]);
        // A view over a family, for a page.
        expect(Object.keys(brief.get(BriefModule.toldFor(["a.md", "b.md", "c.md"])))).toEqual(["a.md", "b.md", "c.md"]);
        expect(brief.get(BriefModule.toldFor(["c.md"]))).toEqual({ "c.md": "" });
      }),
    );
  }),
);

it.effect("Connections: the receiver is down. The message waits in the sender's records and arrives once, later", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const host = makeHost();
    // Life 1: only Watch runs. Brief is down. Two changes are said.
    yield* life(
      disk,
      Effect.gen(function* () {
        const watching = yield* Process.open(watch, "w");
        host.changes = [{ path: "a.md", change: "modified" }];
        yield* watching.send("tick", { at: 0 }).pipe(Effect.provide(host.layer));
        host.changes = [{ path: "a.md", change: "deleted" }];
        yield* watching.send("tick", { at: 1000 }).pipe(Effect.provide(host.layer));
      }),
    );
    const briefSaid = () => eventsOnDisk(disk).filter((event) => event._tag === "unmatched").map((event) => event["change"]);
    // Life 2: both are up. Brief gets both, in order. Then everything dies.
    yield* life(
      disk,
      Effect.gen(function* () {
        const watching = yield* Process.open(watch, "w");
        const brief = yield* Process.open(Brief, "b");
        yield* Process.connect(watching, "changed", brief, "changed");
        yield* brief.events().pipe(Stream.take(2), Stream.runDrain);
      }),
    );
    expect(briefSaid()).toEqual(["modified", "deleted"]);
    // Life 3: the connection starts from its cursor. Nothing is delivered twice; a new change still arrives.
    yield* life(
      disk,
      Effect.gen(function* () {
        const watching = yield* Process.open(watch, "w");
        const brief = yield* Process.open(Brief, "b");
        yield* Process.connect(watching, "changed", brief, "changed");
        host.changes = [{ path: "a.md", change: "added" }];
        yield* watching.send("tick", { at: 2000 }).pipe(Effect.provide(host.layer));
        yield* brief.events(brief.seq()).pipe(Stream.take(1), Stream.runDrain);
        expect(brief.seq()).toBe(3);
      }),
    );
    expect(briefSaid()).toEqual(["modified", "deleted", "added"]);
  }),
);

it.effect("A view of a process: a derived atom as a stream. One value per committed step, never a half step", () =>
  Effect.gen(function* () {
    const process = yield* Process.open(Notes, "n");
    const seen: Array<ReadonlyArray<string>> = [];
    const page = yield* Effect.forkChild(
      process.changes(active).pipe(Stream.runForEach((notes) => Effect.sync(() => seen.push(notes.map((note) => note.text))))),
    );
    yield* Effect.yieldNow;
    yield* process.send("save", { text: "tea" });
    yield* process.send("save", { text: "milk" });
    yield* Effect.exit(process.step(Effect.andThen(Notes.inputs.save.handler({ text: "never" }), Effect.fail("boom"))));
    yield* process.send("archive", { id: 1 });
    yield* process.send("find", { text: "" }); // changes no state: the page hears nothing
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(page);
    expect(seen).toEqual([[], ["tea"], ["tea", "milk"], ["milk"]]);
  }).pipe(Effect.scoped, Effect.provide(makeDisk().layer)),
);
