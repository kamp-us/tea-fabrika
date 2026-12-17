// P8, fabrika/. Real P11/P12 regressions: p25's ProgramDown laws, when the runner is down. The runner
// contract laws run in four files by law group (ticket 2814): refusals (runner-contract.test.ts),
// replay, crash and delivery. All four share runner-contract.test-support.ts.
// Source: fabrika/packages/libfabrika/src/app/runner.test.ts at 9b48d622b5d4.
import { expect, it } from "@effect/vitest";
import { ProgramDown } from "@kampus/libfabrika";
import { Arbitrary, Array as Arr, Effect, Schema } from "effect";

import {
  BadMsgCases,
  badInput,
  Body,
  build,
  empty,
  failedAs,
  fresh,
  incoming,
  makeProgram,
  opts,
  replayRefuse,
  text,
  unchanged,
  world,
} from "./runner-contract.test-support.ts";

it.effect.prop(
  "p25: an accepted saved letter whose shape no longer decodes crashes, is kept, and is never re-refused",
  { c: BadMsgCases },
  ({ c }) =>
    Effect.gen(function* () {
      for (const kind of ["admit_wrong", "admit_missing"] as const) {
        const spy = { calls: 0 };
        const w = yield* world(makeProgram(() => replayRefuse(spy)));

        const m = fresh(1, badInput(c, kind)),
          placed = yield* w.append(m);

        if (placed._tag !== "placed") {
          return yield* Effect.die("seed append refused");
        }

        yield* w.store.save(
          { saved: { v: 1, build, model: empty, after: 0 }, turn: null, cmds: [] },
          [{ id: m.id, rev: placed.rev, pos: placed.pos }],
        );

        const before = yield* w.rows(),
          runner = yield* w.runner();

        failedAs(yield* Effect.exit(runner.open("watcher")), "saved_letter");
        unchanged(before, yield* w.rows());
        expect(w.updates).toEqual([]);
        expect(w.calls).toEqual([]);
        expect(w.dead()).toEqual([]);
        expect(spy.calls).toBe(0);
      }
    }),
  opts,
);

it.effect.prop(
  "p25: a fresh throw is ProgramDown, never a refusal or accepted letter",
  { body: Arbitrary.schema(text(4096)) },
  ({ body }) =>
    Effect.gen(function* () {
      const w = yield* world(makeProgram(() => null, true));
      const runner = yield* w.runner();
      yield* runner.open("watcher");
      w.updates.length = 0;
      failedAs(yield* Effect.exit(runner.msg(incoming(1, body))), "step");
      expect(yield* w.rows()).toEqual([]);
      expect(w.calls).toEqual([]);
      expect(w.updates).toEqual([]);
    }),
  opts,
);

it.prop(
  "p25: a ProgramDown names its saved error class, else the thrown class",
  { name: Arbitrary.schema(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(96))) },
  ({ name }) => {
    expect(
      ProgramDown.make({ reason: "step", error: name, cause: new RangeError("x") }).errorClass,
    ).toBe(name);
    expect(ProgramDown.make({ reason: "step", cause: new RangeError("x") }).errorClass).toBe(
      "RangeError",
    );
    expect(ProgramDown.make({ reason: "step", cause: null }).errorClass).toBe("null");
    expect(ProgramDown.make({ reason: "step" }).errorClass).toBe("ProgramDown");
  },
  opts,
);

it.effect.prop(
  "p25: a saved fold failure crashes and retains every accepted input",
  { body: Arbitrary.schema(text(4096)) },
  ({ body }) =>
    Effect.gen(function* () {
      const spy = { calls: 0 };
      const w = yield* world(makeProgram(() => replayRefuse(spy), true));

      const m = incoming(1, body),
        placed = yield* w.append(m);

      if (placed._tag !== "placed") {
        return yield* Effect.die("seed append refused");
      }

      yield* w.store.save(
        { saved: { v: 1, build, model: empty, after: 0 }, turn: null, cmds: [] },
        [{ id: m.id, rev: placed.rev, pos: placed.pos }],
      );

      const before = yield* w.rows(),
        runner = yield* w.runner();

      failedAs(yield* Effect.exit(runner.open("watcher")), "saved_letter");
      unchanged(before, yield* w.rows());
      expect(w.updates).toEqual([]);
      // Amendment 4: the crash re-refuses no saved letter.
      expect(spy.calls).toBe(0);
    }),
  opts,
);

it.effect.prop(
  "p25: saved failure restarts with backoff, no dead move and no down before the brake",
  { body: Arbitrary.schema(Body) },
  ({ body }) =>
    Effect.gen(function* () {
      const spy = { calls: 0 };
      const w = yield* world(makeProgram(() => replayRefuse(spy), true));
      yield* w.boot;

      const input = incoming(1, body),
        placed = yield* w.append(input);

      if (placed._tag !== "placed") {
        return yield* Effect.die("seed append refused");
      }

      yield* w.store.save(
        { saved: { v: 1, build, model: empty, after: 0 }, turn: null, cmds: [] },
        [{ id: input.id, rev: placed.rev, pos: placed.pos }],
      );

      const before = yield* w.rows(),
        runner = yield* w.runner();

      failedAs(yield* Effect.exit(runner.open("watcher")), "saved_letter");
      expect(spy.calls).toBe(0);
      expect(w.down()).toEqual([]);
      expect(w.dead()).toEqual([]);
      unchanged(before, yield* w.rows());
      yield* w.recover(runner).pipe(Effect.exit);
      // Amendment 4: the restart re-refuses no saved letter either.
      expect(spy.calls).toBe(0);
      unchanged(before, yield* w.rows());
      expect(w.dead()).toEqual([]);
      expect(w.down()).toEqual([]);
      expect(Arr.every(w.receipts(), (r) => r.tries === 0)).toBe(true);
    }),
  opts,
);
