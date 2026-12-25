import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Exit, Logger, Redacted, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { type Look, type Wait, watcher } from "./Watcher.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const settle = Effect.repeat(Effect.yieldNow, { times: 200 });
const round = Effect.andThen(TestClock.adjust(recheck), settle);
const source = "test/news";
/** A stream that is watched too, and never brings news. */
const noise = "test/noise";
const away = { cause: Redacted.make("away") };

/** A job that handles each event as soon as it is told, watched through hooks at each read. */
const watched = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw);
  const { to } = yield* f.start();
  const faults = { streams: 0, heads: 0, look: 0, tell: 0, die: false };
  const during: Array<Effect.Effect<unknown, unknown>> = [];
  const told: string[] = [];
  /** What the ledger's own signal does when somebody waits for it. */
  const signal: { is: "heard" | "never" | "fails" | "dies" } = { is: "heard" };
  let looks = 0;
  /** The waits for a stream to grow that nobody has ended yet. */
  let open = 0;
  let saved = 0;
  const save = Effect.suspend(() =>
    f.runner.append(source, EntryId.make("event-" + ++saved), { type: "event", body: {} }),
  );
  let stirred = 0;
  const stir = Effect.suspend(() =>
    f.runner.append(noise, EntryId.make("noise-" + ++stirred), { type: "noise", body: {} }),
  );
  const strike = (at: "streams" | "heads" | "look" | "tell") =>
    Effect.suspend(() => {
      if (faults[at] === 0) return Effect.void;
      faults[at]--;
      if (faults.die) return Effect.die(new Error("a broken read"));
      return Effect.fail(draw.order ? new StorageFailed(away) : new Unreachable(away));
    });
  const watches = watcher(
    Ledger.of({
      ...f.runner,
      transaction: (step) => Effect.andThen(strike("heads"), f.runner.transaction(step)),
      wait: (stream, after) =>
        Effect.acquireUseRelease(
          Effect.sync(() => open++),
          () => {
            if (signal.is === "never") return Effect.never;
            if (signal.is === "fails") return new Unreachable(away);
            if (signal.is === "dies") return Effect.die(new Error("a broken wait"));
            return f.runner.wait(stream, after);
          },
          () => Effect.sync(() => open--),
        ),
    }),
  );
  const wait: Wait = {
    streams: Effect.as(strike("streams"), [source, noise]),
    look: Effect.gen(function* (): Effect.fn.Return<Look, StorageFailed | Unreachable> {
      looks++;
      yield* strike("look");
      const rows = yield* read(f.ledger, source).pipe(Effect.orDie);
      const next = rows[told.length];
      yield* (during.shift() ?? Effect.void).pipe(Effect.orDie);
      return next ? { id: Program.DeliveryId.make(next.id) } : "nothing";
    }),
    tell: (id) =>
      Effect.as(
        Effect.andThen(
          Effect.orDie(strike("tell")),
          Effect.sync(() => told.push(id)),
        ),
        "told",
      ),
  };
  return {
    ...f,
    to,
    faults,
    signal,
    during,
    told,
    save,
    stir,
    watches,
    wait,
    looks: () => looks,
    open: () => open,
  };
});
const names = (count: number) => Array.from({ length: count }, (_, i) => "event-" + (i + 1));

// W1. Plant: read the heads after the look, and an event saved during a look waits for the one after it.
it.effect.prop(
  "W1 an event saved before, during or after a look is told by the next round, once and in order",
  {
    ...draws,
    when: Arbitrary.schema(
      Schema.Array(Schema.Literals(["before", "beside", "during", "after", "none"])).check(
        Schema.isMaxLength(6),
      ),
    ),
  },
  ({ when, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      let count = 0;
      for (const at of [...when, "beside", "during", "before", "after"]) {
        if (at !== "none") count++;
        // A look comes only when something grew. This one finds nothing, and the event is saved before it is over.
        if (at === "during") {
          f.during.push(f.save);
          yield* f.stir;
        }
        // And this one finds one event while the next is saved.
        if (at === "beside") {
          f.during.push(f.save);
          count++;
          yield* f.save;
        }
        if (at === "before") yield* f.save;
        yield* round;
        if (at === "after") yield* f.save;
        yield* round;
        yield* round;
        expect(f.told, at).toEqual(names(count));
      }
    }).pipe(Effect.scoped),
  depth,
);

// W2. Plant: compare the heads first and never forget them after a look that failed.
it.effect.prop(
  "W2 a read that fails or dies at any place is tried again in the next round, and the watch goes on",
  {
    ...draws,
    at: Arbitrary.schema(Schema.Literals(["streams", "heads", "look", "tell"])),
    die: Arbitrary.schema(Schema.Boolean),
    times: Arbitrary.schema(Schema.Literals([1, 2, 3])),
  },
  ({ at, die, times, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      f.faults.die = die;
      f.faults[at] = times;
      yield* f.save;
      for (let i = 0; i < times; i++) yield* round;
      expect(f.told).toEqual([]);
      expect(f.faults[at]).toBe(0);
      yield* round;
      expect(f.told).toEqual(names(1));
    }).pipe(Effect.scoped),
  depth,
);

// W3. Plants: look again though nothing grew; or wait a recheck before the first look at a process.
it.effect.prop(
  "W3 the first look comes at once and a new wait of the same process does not, and nothing is looked at again until a stream grows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.save;
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      expect(f.told).toEqual(names(1));
      yield* round;
      const before = f.looks();
      for (let i = 0; i < 20; i++) yield* round;
      expect(f.looks()).toBe(before);
      // Between two waits the process takes a turn, and its next wait is not its first.
      yield* f.watches.set(f.to);
      yield* f.save;
      yield* round;
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      expect(f.told).toEqual(names(1));
      yield* round;
      expect(f.told).toEqual(names(2));
      // Only the newest watch looks.
      yield* f.watches.set(f.to, { ...f.wait, look: Effect.succeed("nothing") });
      yield* f.save;
      yield* round;
      yield* round;
      expect(f.told).toEqual(names(2));
    }).pipe(Effect.scoped),
  depth,
);

// W4. Plant: say the reason on every look, or never again once it was said.
it.effect.prop(
  "W4 a reason is said once each time it changes, however many looks find it",
  {
    ...draws,
    reasons: Arbitrary.schema(
      Schema.Array(Schema.Literals(["access", "unverified", "nothing", "fails"])).check(
        Schema.isMaxLength(5),
      ),
    ),
  },
  ({ reasons, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      const said: unknown[] = [];
      const logger = Logger.make(({ message }) => {
        said.push(message);
      });
      let now: string = "nothing";
      const look = Effect.gen(function* (): Effect.fn.Return<Look, StorageFailed> {
        if (now === "fails") return yield* new StorageFailed(away);
        return now === "nothing" ? "nothing" : { blocked: now };
      });
      yield* Effect.gen(function* () {
        yield* f.watches.set(f.to, { ...f.wait, look });
        yield* settle;
        let expected = 0;
        for (const reason of [...reasons, "access", "fails", "unverified"]) {
          if (reason !== now && reason !== "nothing") expected++;
          now = reason;
          // After "nothing" only growth brings a look.
          yield* f.save;
          for (let i = 0; i < 4; i++) yield* round;
          expect(said, reason).toHaveLength(expected);
        }
      }).pipe(Effect.provide(Logger.layer([logger])));
    }).pipe(Effect.scoped),
  depth,
);

// W5. Plant: leave out the read of the registration.
it.effect.prop(
  "W5 a process that is closing, stopped or gone gets no message and no more looks",
  { ...draws, fact: Arbitrary.schema(Schema.Literals(["closing", "other"])) },
  ({ fact, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      if (fact === "closing") yield* f.fact({ _tag: "closing", process: f.to.name, id: f.to.id });
      const to = fact === "other" ? { ...f.to, id: f.root } : f.to;
      if (fact === "other") yield* f.watches.set(to, f.wait);
      const before = f.looks();
      yield* f.save;
      for (let i = 0; i < 5; i++) yield* round;
      if (fact === "closing") {
        expect(f.told).toEqual([]);
        expect(f.looks()).toBe(before);
      } else expect(f.told).toEqual(names(1));
      expect(
        Result.isSuccess(
          yield* f.ledger.transaction((tx) => ProcessLedger.registration(tx, f.to.name)),
        ),
      ).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

// W6. Plant: keep a process's place after its life ends, and its next life waits a recheck for the first look.
it.effect.prop(
  "W6 the watch of a process ends with the life that set it, and the next life in the same host is looked at at once",
  { ...draws, waiting: Arbitrary.schema(Schema.Boolean) },
  ({ waiting, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      const life = yield* Scope.make();
      yield* f.watches.set(f.to, f.wait).pipe(Scope.provide(life));
      yield* settle;
      if (!waiting) yield* f.watches.set(f.to).pipe(Scope.provide(life));
      yield* Scope.close(life, Exit.void);
      const looks = f.looks();
      yield* f.save;
      yield* round;
      yield* round;
      expect(f.looks()).toBe(looks);
      yield* f.watches.set(f.to, f.wait);
      yield* settle;
      expect(f.told).toEqual(names(1));
    }).pipe(Effect.scoped),
  depth,
);

const step = Effect.andThen(TestClock.adjust("100 millis"), settle);
const soon = Effect.andThen(step, step);

// W7. Plants: read the heads after the look; wait for one stream only; wake a wait that did not ask for it.
it.effect.prop(
  "W7 a wait that wakes finds an event right after it is saved, also one saved during a look, and any other wait finds it at the recheck",
  {
    ...draws,
    when: Arbitrary.schema(
      Schema.Array(Schema.Literals(["alone", "during"])).check(Schema.isMaxLength(4)),
    ),
  },
  ({ when, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.watches.set(f.to, { ...f.wait, wakes: true });
      yield* settle;
      let count = 0;
      for (const at of [...when, "alone", "during", "alone"]) {
        count++;
        if (at === "alone") yield* f.save;
        else {
          f.during.push(f.save);
          yield* f.stir;
        }
        yield* soon;
        yield* soon;
        expect(f.told, at).toEqual(names(count));
      }
      yield* f.watches.set(f.to, f.wait);
      yield* round;
      yield* f.save;
      yield* soon;
      yield* soon;
      expect(f.told).toEqual(names(count));
      yield* round;
      expect(f.told).toEqual(names(count + 1));
    }).pipe(Effect.scoped),
  depth,
);

// W8. Plants: wait for the wake alone; let a wait that fails end the pause between two looks, or the watch.
it.effect.prop(
  "W8 a wake that never comes, fails or breaks costs one recheck and no look before it",
  { ...draws, is: Arbitrary.schema(Schema.Literals(["never", "fails", "dies"])) },
  ({ is, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      f.signal.is = is;
      yield* f.watches.set(f.to, { ...f.wait, wakes: true });
      yield* settle;
      const before = f.looks();
      yield* f.save;
      for (let i = 0; i < 90; i++) yield* step;
      expect(f.looks()).toBe(before);
      yield* round;
      expect(f.told).toEqual(names(1));
    }).pipe(Effect.scoped),
  depth,
);

// W9. Plants: look at once at each row; keep the old heads after a read that failed.
it.effect.prop(
  "W9 rows saved together bring one more look, and a read that fails is not tried again before the recheck",
  {
    ...draws,
    rows: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 30 }))),
  },
  ({ rows, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* watched(draw);
      yield* f.watches.set(f.to, { ...f.wait, wakes: true });
      yield* settle;
      yield* round;
      const before = f.looks();
      for (let i = 0; i < rows; i++) {
        yield* f.stir;
        yield* settle;
      }
      yield* soon;
      yield* soon;
      expect(f.looks() - before).toBe(1);
      f.faults.look = 1;
      yield* f.save;
      yield* soon;
      expect(f.faults.look).toBe(0);
      const failed = f.looks();
      for (let i = 0; i < 50; i++) {
        yield* f.stir;
        yield* step;
      }
      expect(f.looks()).toBe(failed);
      yield* round;
      expect(f.told).toEqual(names(1));
      yield* f.watches.end(f.to.id);
      const over = f.looks();
      yield* f.save;
      yield* round;
      expect(f.looks()).toBe(over);
    }).pipe(Effect.scoped),
  depth,
);

// W10. Plants: run each wait in a fiber of its own; keep the old waits when a watch is replaced.
it.effect.prop(
  "W10 a watch holds one wait for each stream however often it looked, and none once it is over",
  {
    ...draws,
    rounds: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }))),
    over: Arbitrary.schema(Schema.Literals(["turn", "end", "host"])),
  },
  ({ rounds, over, ...draw }) =>
    Effect.gen(function* () {
      const open = yield* Effect.scoped(
        Effect.gen(function* () {
          const f = yield* watched(draw);
          const wait = { ...f.wait, wakes: true };
          for (let i = 0; i < rounds; i++) {
            // A new wait takes the place of the old one, and a row that wakes it brings another.
            if (i % 3 === 0) yield* f.watches.set(f.to, wait);
            if (i % 2 === 0) yield* f.stir;
            yield* round;
            expect(f.open()).toBe(2);
          }
          if (over === "turn") yield* f.watches.set(f.to);
          if (over === "end") yield* f.watches.end(f.to.id);
          if (over !== "host") {
            yield* settle;
            expect(f.open()).toBe(0);
          }
          return f.open;
        }),
      );
      expect(open()).toBe(0);
    }),
  depth,
);
