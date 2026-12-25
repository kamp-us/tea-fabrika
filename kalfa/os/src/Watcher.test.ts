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
  let looks = 0;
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
  return { ...f, to, faults, during, told, save, stir, watches, wait, looks: () => looks };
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
