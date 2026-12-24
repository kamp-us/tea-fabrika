// T1, T2, T3, T4, T6, T8 and the two saved-state laws.
import { it } from "@effect/vitest";
import { Context, Data, Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { expect } from "vitest";
import type { Disk } from "../journals.ts";
import { disk, layerDisk } from "../journals.ts";
import {
  emit,
  event,
  fold,
  Journal,
  program,
  read,
  spawn,
  step,
} from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import { active, noteIds, Notes } from "../programs/notes.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const commits = (d: Disk, id: string) =>
  (d.lines.get(id) ?? []).map((line) => JSON.parse(line));
const count = (d: Disk, id: string, name: string) =>
  commits(d, id)
    .flatMap((c) => c.events)
    .filter((e: { name: string }) => e.name === name).length;

class Boom extends Data.TaggedError("Boom")<{}> {}

/** A gate a test can hold shut, as a service a step needs. */
class Gate extends Context.Service<
  Gate,
  { readonly pass: Effect.Effect<void> }
>()("test/Gate") {}

const A = event("two/a", Schema.Struct({ v: Schema.Number }));
const B = event("two/b", Schema.Struct({ v: Schema.Number }));
const Said = event("two/said", Schema.Struct({}));
const a = fold("two/a", 0).on(A, (_, { v }) => v);
const b = fold("two/b", 0).on(B, (_, { v }) => v);
const Two = program("two", {
  // Writes two states, says an event, then fails.
  fail: step(Schema.Struct({}), () =>
    Effect.gen(function* () {
      yield* emit(A({ v: 1 }));
      yield* emit(B({ v: 1 }));
      yield* emit(Said({}));
      // Inside the step its own writes are visible.
      expect(yield* read(a)).toBe(1);
      return yield* new Boom();
    }),
  ),
  // Writes one state, waits at a gate, writes the other.
  gated: step(Schema.Struct({ v: Schema.Number }), ({ v }) =>
    Effect.gen(function* () {
      yield* emit(A({ v }));
      yield* Gate.use((gate) => gate.pass);
      yield* emit(B({ v }));
    }),
  ),
});

it.effect(
  "T1 all or nothing: a step that fails after two writes and an event leaves nothing",
  () =>
    Effect.gen(function* () {
      const d = disk();
      yield* Effect.gen(function* () {
        const p = yield* spawn(Two, "t");
        const error = yield* Effect.flip(p.send("fail", {}, "m1"));
        expect(error._tag).toBe("Boom");
        expect([yield* p.query(read(a)), yield* p.query(read(b))]).toEqual([
          0, 0,
        ]);
      }).pipe(on(d));
      expect(commits(d, "t")).toEqual([]);
    }),
);

it.effect(
  "T2 crash at every storage call: the step is whole or absent, the input is not lost, the event is said once",
  () =>
    Effect.gen(function* () {
      const outcomes: Array<string> = [];
      // One life is: spawn (1 read), save (1 append). Crash at each call, before and after the bytes land.
      for (const at of [1, 2])
        for (const when of ["before", "after"] as const) {
          const d = disk();
          yield* Effect.gen(function* () {
            const notes = yield* spawn(Notes, "n");
            yield* notes.send("save", { text: "first" }, "m0");
          }).pipe(on(d));
          d.calls = 0;
          d.crash = { at, when };
          const exit = yield* Effect.exit(
            Effect.gen(function* () {
              const notes = yield* spawn(Notes, "n");
              yield* notes.send("save", { text: "second" }, "m1");
            }).pipe(on(d)),
          );
          expect(exit._tag).toBe("Failure");
          d.crash = undefined;
          // Restart. Whole or absent: the id counter and the note list always agree.
          const applied = yield* Effect.gen(function* () {
            const notes = yield* spawn(Notes, "n");
            const list = yield* notes.query(read(active));
            expect(yield* notes.query(read(noteIds.last))).toBe(list.length);
            // The sender never got an answer, so it sends m1 again. That is how the input is not lost.
            yield* notes.send("save", { text: "second" }, "m1");
            expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual(
              ["n1", "n2"],
            );
            return list.length === 2;
          }).pipe(on(d));
          expect(count(d, "n", "notes/saved")).toBe(2); // said once, never twice
          outcomes.push(
            `call ${at} ${when}: ${applied ? "applied" : "absent"}`,
          );
        }
      expect(outcomes).toEqual([
        "call 1 before: absent",
        "call 1 after: absent",
        "call 2 before: absent",
        "call 2 after: applied",
      ]);
    }),
);

it.effect("T3 interruption: before, between and after the writes", () =>
  Effect.gen(function* () {
    const d = disk();
    const gate = yield* Deferred.make<void>();
    const reached = yield* Deferred.make<void>();
    const gateLayer = Layer.succeed(
      Gate,
      Gate.of({
        pass: Effect.andThen(
          Deferred.succeed(reached, undefined),
          Deferred.await(gate),
        ),
      }),
    );
    yield* Effect.gen(function* () {
      const p = yield* spawn(Two, "t");
      // Between the writes: the step stands at the gate with one state written.
      const fiber = yield* Effect.forkChild(p.send("gated", { v: 7 }));
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(fiber);
      expect([yield* p.query(read(a)), yield* p.query(read(b))]).toEqual([
        0, 0,
      ]);
      expect(commits(d, "t")).toEqual([]);
      // Before: a second send is interrupted while it waits for its turn behind a step that stands at the gate.
      const holder = yield* Effect.forkChild(p.send("gated", { v: 1 }));
      yield* Effect.yieldNow;
      const waiting = yield* Effect.forkChild(p.send("gated", { v: 2 }));
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(waiting);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(holder);
      expect([yield* p.query(read(a)), yield* p.query(read(b))]).toEqual([
        1, 1,
      ]);
      expect(commits(d, "t").length).toBe(1);
      // The process is still usable: every turn was given back.
      yield* p.send("gated", { v: 8 });
      expect([yield* p.query(read(a)), yield* p.query(read(b))]).toEqual([
        8, 8,
      ]);
    }).pipe(on(d), Effect.provide(gateLayer));
  }),
);

it.effect(
  "T3 interruption during the storage call itself: the commit lands in the log and in memory together",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const inAppend = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      // A journal whose append is slow: it stops half way until the test lets go.
      const slow = Layer.effect(
        Journal,
        Effect.gen(function* () {
          const inner = yield* Journal;
          return Journal.of({
            read: inner.read,
            append: (process, at, line) =>
              Deferred.succeed(inAppend, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(inner.append(process, at, line)),
              ),
          });
        }),
      ).pipe(Layer.provide(layerDisk(d)));
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        const fiber = yield* Effect.forkChild(
          notes.send("save", { text: "x" }),
        );
        yield* Deferred.await(inAppend);
        const interrupting = yield* Effect.forkChild(Fiber.interrupt(fiber));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(interrupting);
        expect((yield* notes.query(read(active))).length).toBe(1);
        expect(d.lines.get("n")!.length).toBe(1);
      }).pipe(Effect.provide(slow));
    }),
);

it.effect(
  "T4 concurrency: 100 saves at once give 100 notes with 100 ids, and two processes do not share notes",
  () =>
    Effect.gen(function* () {
      const one = yield* spawn(Notes, "one");
      const other = yield* spawn(Notes, "other");
      yield* Effect.forEach(
        Array.from({ length: 100 }, (_, i) => i),
        (i) => one.send("save", { text: `note ${i}` }),
        {
          concurrency: "unbounded",
        },
      );
      yield* other.send("save", { text: "mine" });
      const list = yield* one.query(read(active));
      expect(list.length).toBe(100);
      expect(new Set(list.map((n) => n.id)).size).toBe(100);
      expect(yield* other.query(read(active))).toEqual([
        { id: "n1", text: "mine" },
      ]);
    }).pipe(on(disk())),
);

it.effect(
  "T4 a library's own background fiber writes a state while a step runs: it waits its turn, nothing is torn",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const Beat = event("heart/beat", Schema.Struct({}));
      const beats = fold("heart/beats", 0).on(Beat, (n) => n + 1);
      const gate = yield* Deferred.make<void>();
      const reached = yield* Deferred.make<void>();
      const gateLayer = Layer.succeed(
        Gate,
        Gate.of({
          pass: Effect.andThen(
            Deferred.succeed(reached, undefined),
            Deferred.await(gate),
          ),
        }),
      );
      yield* Effect.gen(function* () {
        const p = yield* spawn(Two, "t");
        const stepFiber = yield* Effect.forkChild(p.send("gated", { v: 5 }));
        yield* Deferred.await(reached);
        // The library's fiber: an unnamed step through the same door.
        const beatFiber = yield* Effect.forkChild(p.transact(emit(Beat({}))));
        yield* Effect.yieldNow;
        expect(yield* p.query(read(beats))).toBe(0); // it is waiting for the step to finish
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(stepFiber);
        yield* Fiber.join(beatFiber);
        expect([
          yield* p.query(read(a)),
          yield* p.query(read(b)),
          yield* p.query(read(beats)),
        ]).toEqual([5, 5, 1]);
      }).pipe(on(d), Effect.provide(gateLayer));
      expect(
        commits(d, "t").map((c) =>
          c.events.map((e: { name: string }) => e.name),
        ),
      ).toEqual([["two/a", "two/b"], ["heart/beat"]]);
    }),
);

it.effect(
  "T6 the same message twice under one id: one commit, the same answer, also after a restart",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const first = yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        const once = yield* notes.send("save", { text: "tea" }, "m1");
        const twice = yield* notes.send("save", { text: "tea" }, "m1");
        expect(twice).toEqual(once);
        return once;
      }).pipe(on(d));
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        expect(yield* notes.send("save", { text: "tea" }, "m1")).toEqual(first);
        // Two at once under one id.
        yield* Effect.all(
          [
            notes.send("save", { text: "x" }, "m2"),
            notes.send("save", { text: "x" }, "m2"),
          ],
          {
            concurrency: "unbounded",
          },
        );
        expect((yield* notes.query(read(active))).length).toBe(2);
      }).pipe(on(d));
      expect(commits(d, "n").length).toBe(2);
    }),
);

it.effect(
  "T8 identity: a library used twice, reordered declarations, a state inside a branch, a state per key in a loop",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const tickets = Sequence.make("tickets");
      const orders = Sequence.make("orders");
      const Desk = program("desk", {
        take: step(
          Schema.Struct({
            what: Schema.Literals(["ticket", "order"]),
            paths: Schema.Array(Schema.String),
          }),
          ({ what, paths }) =>
            Effect.gen(function* () {
              // A state used only inside a branch.
              if (what === "ticket") yield* tickets.next;
              else yield* orders.next;
              // A state per key, made in a loop.
              for (const path of paths)
                yield* Sequence.make(`path:${path}`).next;
            }),
        ),
      });
      yield* Effect.gen(function* () {
        const p = yield* spawn(Desk, "d");
        yield* p.send("take", { what: "ticket", paths: ["a.md", "b.md"] });
        yield* p.send("take", { what: "ticket", paths: ["a.md"] });
        yield* p.send("take", { what: "order", paths: [] });
      }).pipe(on(d));
      // "Reordered": a fresh process that makes the same states in another order, and some not at all.
      yield* Effect.gen(function* () {
        const p = yield* spawn(Desk, "d");
        expect(yield* p.query(read(Sequence.make("path:a.md").last))).toBe(2);
        expect(yield* p.query(read(Sequence.make("orders").last))).toBe(1);
        expect(yield* p.query(read(Sequence.make("tickets").last))).toBe(2);
        expect(yield* p.query(read(Sequence.make("path:b.md").last))).toBe(1);
        expect(yield* p.query(read(Sequence.make("path:never").last))).toBe(0);
      }).pipe(on(d));
    }),
);

it.effect(
  "T8 two libraries that picked the same name: BREAKS. Same state name is harmless, same EVENT name merges in silence",
  () =>
    Effect.gen(function* () {
      // Two strangers both call their event "counter/added". Nothing stops them.
      const AddedByOne = event(
        "counter/added",
        Schema.Struct({ n: Schema.Number }),
      );
      const AddedByTwo = event(
        "counter/added",
        Schema.Struct({ n: Schema.Number }),
      );
      const one = fold("counter", 0).on(AddedByOne, (s, { n }) => s + n);
      const two = fold("counter", 0).on(AddedByTwo, (s, { n }) => s + n); // same state name: no harm by itself
      const p = yield* spawn(program("p", {}), "p");
      yield* p.transact(emit(AddedByOne({ n: 1 })));
      yield* p.transact(emit(AddedByTwo({ n: 10 })));
      // Each library sees the other's events as its own.
      expect([yield* p.query(read(one)), yield* p.query(read(two))]).toEqual([
        11, 11,
      ]);
      // If the shapes differ it is at least loud.
      const Other = event(
        "counter/added",
        Schema.Struct({ label: Schema.String }),
      );
      const three = fold("counter3", 0).on(Other, (s) => s + 1);
      expect((yield* Effect.flip(p.query(read(three))))._tag).toBe(
        "FoldFailed",
      );
    }).pipe(on(disk())),
);

it.effect(
  "law 1: a stop at every message is the same run as no stop (the logs match byte for byte)",
  () =>
    Effect.gen(function* () {
      const script = [
        ["save", { text: "a" }],
        ["save", { text: "b" }],
        ["archive", { id: "n1" }],
        ["undo", {}],
        ["find", { text: "" }],
        ["redo", {}],
        ["save", { text: "c" }],
        ["find", { text: "" }],
      ] as const;
      const noStop = disk();
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        for (const [name, input] of script)
          yield* notes.send(name, input as never);
      }).pipe(on(noStop));
      const stops = disk();
      for (const [name, input] of script)
        yield* Effect.gen(function* () {
          const notes = yield* spawn(Notes, "n"); // a new process for every message, from the text on disk
          yield* notes.send(name, input as never);
        }).pipe(on(stops));
      expect(stops.lines.get("n")).toEqual(noStop.lines.get("n"));
    }),
);
