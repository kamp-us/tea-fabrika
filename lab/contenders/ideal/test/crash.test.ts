/** T2, T3, T5 and the two saved-state laws: kills, interrupts and restarts. */
import { it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program, State, Step } from "../kalfa/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Notes, noteIds, notes as notesState } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";
import { faults, host, said, settle, start, worktree } from "./kit.ts";

const when = ["before", "after"] as const;

it.effect("T2 kill Notes at every storage call of a save: all or nothing, and a resend under the same id lands once", () =>
  Effect.gen(function* () {
    // Count the storage calls of a start plus one save.
    const counting = faults();
    const dry = new Map();
    yield* (yield* start(Notes, "notes-1", dry, { faults: counting })).send.save({ text: "second" }, { id: "m2" });
    expect(counting.log).toEqual(["read", "append"]);

    const outcomes: Array<string> = [];
    for (let call = 1; call <= counting.calls; call++)
      for (const side of when) {
        const store = new Map();
        yield* (yield* start(Notes, "notes-1", store)).send.save({ text: "first" }, { id: "m1" });
        // The process dies at this call. Its memory is dropped, the stored bytes stay.
        const dying = faults();
        dying.killAt = { call, when: side };
        yield* Effect.exit(
          Effect.flatMap(start(Notes, "notes-1", store, { faults: dying }), (process) =>
            process.send.save({ text: "second" }, { id: "m2" }),
          ),
        );

        const restarted = yield* start(Notes, "notes-1", store);
        const view = Effect.all([State.get(notesState), State.get(noteIds.next)]);
        const [held, next] = yield* restarted.query(view);
        const events = yield* said(restarted);
        // All or nothing: the list, the counter and the events agree.
        expect(next).toBe(held.length + 1);
        expect(events).toEqual(held.map(() => "saved"));
        outcomes.push(`${counting.log[call - 1]} ${side}: ${held.length === 2 ? "applied" : "not applied"}`);

        // The sender did not get an answer, so it sends again under the same id.
        yield* restarted.send.save({ text: "second" }, { id: "m2" });
        yield* restarted.send.save({ text: "second" }, { id: "m2" });
        const [after] = yield* restarted.query(view);
        expect(after.map((note) => [note.id, note.text])).toEqual([[1, "first"], [2, "second"]]);
        expect(yield* said(restarted)).toEqual(["saved", "saved"]);
      }
    expect(outcomes).toEqual([
      "read before: not applied",
      "read after: not applied",
      "append before: not applied",
      "append after: applied",
    ]);
  }),
);

it.effect("T2 kill the receiver of a connection at every storage call: the event arrives once, never twice, never lost", () =>
  Effect.gen(function* () {
    for (let call = 1; call <= 2; call++)
      for (const side of when) {
        const store = new Map();
        const scripted = host([{ path: "src/a.ts", change: "c1" }]);
        const watching = Watch.make({ folder: ".", every: Duration.seconds(5) });
        const watch = yield* start(watching, "watch-1", store, { layer: worktree(scripted) });
        yield* watch.send.poll({});

        const dying = faults();
        dying.killAt = { call, when: side };
        yield* Effect.gen(function* () {
          const brief = yield* start(Brief, "brief-1", store, { faults: dying });
          yield* Process.connect(watch, brief, { changed: "changed" });
          while (!dying.dead) yield* Effect.yieldNow;
        }).pipe(Effect.scoped, Effect.exit);

        yield* Effect.gen(function* () {
          const brief = yield* start(Brief, "brief-1", store);
          yield* Process.connect(watch, brief, { changed: "changed" });
          yield* settle(brief, 1);
          for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
          expect(yield* said(brief)).toEqual(["unmatched"]);
        }).pipe(Effect.scoped);
      }
  }),
);

// A step that asks the outside world, with the answer recorded once per message.
const answer = State.make("ask/answer", { schema: Schema.String, initial: "" });
const asking = (world: { asked: number }) =>
  Program.make("ask", {
    ask: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
      const told = yield* Effect.sync(() => `answer ${++world.asked}`).pipe(Step.once("the-question", Schema.String));
      yield* State.set(answer, told);
    }),
  });

it.effect("T2 and the replay law: an answer of the outside world is asked for once, from the moment it is stored", () =>
  Effect.gen(function* () {
    const outcomes: Array<string> = [];
    for (let call = 1; call <= 3; call++)
      for (const side of when) {
        const store = new Map();
        const world = { asked: 0 };
        const dying = faults();
        dying.killAt = { call, when: side };
        yield* Effect.exit(
          Effect.flatMap(start(asking(world), "ask-1", store, { faults: dying }), (process) => process.send.ask({}, { id: "m1" })),
        );
        const restarted = yield* start(asking(world), "ask-1", store);
        yield* restarted.send.ask({}, { id: "m1" });
        yield* restarted.send.ask({}, { id: "m1" });
        outcomes.push(`${dying.log.at(-1)} ${call} ${side}: asked ${world.asked}, kept "${yield* restarted.query(State.get(answer))}"`);
      }
    expect(outcomes).toEqual([
      'read 1 before: asked 1, kept "answer 1"',
      'read 1 after: asked 1, kept "answer 1"',
      // The world answered, and the process died before the answer was stored: it is asked again. This window is real.
      'append 2 before: asked 2, kept "answer 2"',
      // From here on the answer is in the journal, and the second try reads it.
      'append 2 after: asked 1, kept "answer 1"',
      'append 3 before: asked 1, kept "answer 1"',
      'append 3 after: asked 1, kept "answer 1"',
    ]);
  }),
);

it.effect("T5 Watch dies while the host scans: after a restart the host is asked again, and each change is told once", () =>
  Effect.gen(function* () {
    const store = new Map();
    const scripted = host([{ path: "src/a.ts", change: "c1" }]);
    const watching = Watch.make({ folder: ".", every: Duration.seconds(5) });
    scripted.during = Effect.die("the process died during the host call");
    const first = yield* start(watching, "watch-1", store, { layer: worktree(scripted) });
    yield* Effect.exit(first.send.poll({}));
    expect(store.get("watch-1")).toBeUndefined(); // nothing of the dead step is stored

    scripted.during = Effect.void;
    const second = yield* start(watching, "watch-1", store, { layer: worktree(scripted) });
    yield* second.send.poll({});
    expect(scripted.asked).toBe(2); // asked again: safe here, because a scan only reads
    expect(yield* said(second)).toEqual(["changed"]);
  }),
);

it.effect("T3 interrupt before, between and after the writes, and during the host call", () =>
  Effect.gen(function* () {
    const a = State.make("a", { schema: Schema.Int, initial: 0 });
    const b = State.make("b", { schema: Schema.Int, initial: 0 });
    const gate = yield* Deferred.make<void>();
    const reached = yield* Deferred.make<void>();
    const Two = Program.make("two", {
      both: Program.input({ payload: Schema.Struct({ stopAt: Schema.String }), says: [] }, function* ({ stopAt }) {
        const stop = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gate));
        if (stopAt === "before") yield* stop;
        yield* State.set(a, 1);
        if (stopAt === "between") yield* stop;
        yield* State.set(b, 1);
      }),
    });
    const store = new Map();
    const stops = faults();
    const process = yield* start(Two, "two-1", store, { faults: stops });
    for (const stopAt of ["before", "between"]) {
      const fiber = yield* Effect.forkChild(process.send.both({ stopAt }));
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(fiber);
      expect(yield* process.query(Effect.all([State.get(a), State.get(b)]))).toEqual([0, 0]);
      expect(store.get("two-1")).toBeUndefined();
    }
    // After the writes: the interrupt arrives while the one append is running. The append is not interruptible.
    const inAppend = yield* Deferred.make<void>();
    stops.beforeAppend = Effect.andThen(Deferred.succeed(inAppend, undefined), Deferred.await(gate));
    const fiber = yield* Effect.forkChild(process.send.both({ stopAt: "never" }));
    yield* Deferred.await(inAppend);
    const interrupting = yield* Effect.forkChild(Fiber.interrupt(fiber));
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(interrupting);
    stops.beforeAppend = Effect.void;
    expect(yield* process.query(Effect.all([State.get(a), State.get(b)]))).toEqual([1, 1]);
    expect(yield* (yield* start(Two, "two-1", store)).query(Effect.all([State.get(a), State.get(b)]))).toEqual([1, 1]);

    // During the host call.
    const scripted = host([{ path: "src/a.ts", change: "c1" }]);
    const inHost = yield* Deferred.make<void>();
    scripted.during = Effect.andThen(Deferred.succeed(inHost, undefined), Effect.never);
    const watch = yield* start(Watch.make({ folder: ".", every: Duration.seconds(5) }), "watch-1", store, { layer: worktree(scripted) });
    const polling = yield* Effect.forkChild(watch.send.poll({}));
    yield* Deferred.await(inHost);
    yield* Fiber.interrupt(polling);
    expect(store.get("watch-1")).toBeUndefined();
    scripted.during = Effect.void;
    yield* watch.send.poll({}); // the process is not stuck: the lock was released
    expect(yield* said(watch)).toEqual(["changed"]);
  }),
);

it.effect("law: a stop at every message is the same run as no stop", () =>
  Effect.gen(function* () {
    const script = (send: (index: number) => Effect.Effect<Process.Process<typeof Notes.inputs>, unknown>) =>
      Effect.gen(function* () {
        yield* (yield* send(0)).send.save({ text: "tea at four" }, { id: "m1" });
        yield* (yield* send(1)).send.save({ text: "buy milk" }, { id: "m2" });
        yield* (yield* send(2)).send.archive({ id: 1 }, { id: "m3" });
        yield* (yield* send(3)).send.undo({}, { id: "m4" });
        yield* (yield* send(4)).send.find({ text: "" }, { id: "m5" });
        yield* (yield* send(5)).send.redo({}, { id: "m6" });
        yield* (yield* send(6)).send.find({ text: "" }, { id: "m7" });
      });
    const unbroken = new Map();
    const one = yield* start(Notes, "notes-1", unbroken);
    yield* script(() => Effect.succeed(one));
    const stopped = new Map();
    yield* script(() => start(Notes, "notes-1", stopped)); // a fresh process from the stored text before every message
    expect(stopped.get("notes-1")).toEqual(unbroken.get("notes-1"));
    expect(unbroken.get("notes-1")?.length).toBe(7);
  }),
);
