// T7 and S4 on the journal on the ledger: a name started again has no timers, a supervised restart keeps them, and a timeout that fires in a
// later life links to the span of the step that started it. They run in memory on every pull request, on `@kalfa/ledger/memory`, with Effect's
// TestClock. Their twins on the memory journal are in `Timer.test.ts`; T3 runs in the suite every journal passes.
import { expect, it } from "@effect/vitest";
import { Clock, Effect } from "effect";
import { TestClock } from "effect/testing";

import { journalOn, memoryLedger, placeOf } from "./JournalLedger.test-support.ts";
import { between, tracing } from "./laws/support.test-support.ts";
import { Act, DAY, life, makeLab, timers } from "./laws/timers.test-support.ts";
import * as Ledger from "./ledger.ts";
import * as Program from "./Program.ts";
import { childKinds, SEED } from "./Timer.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// T7. Plant: keep the timers by process name, so a name started again finds them, and the ended line is red; drop the Model's timers when a
// life dies, and the restarted line is red.
it.effect.prop(
  "T7 property: on the Ledger, a start from init has none, a recovery keeps them: a child ended with a timer pending and started again under its name gets no timeout, even once the clock is past it; a supervised child restarted after its step died gets its pending timeout at its point, and not before",
  { length: between(2, DAY) },
  ({ length }) =>
    Effect.gen(function* () {
      const seen = yield* childKinds(journalOn(yield* memoryLedger()), length);

      expect(seen.endedFired, "a name started again gets no timeout").toEqual([]);
      expect(seen.early, "the restarted child's timeout is not early").toEqual([]);
      expect(seen.restarted, "the restarted child's timeout comes, with its ref and point").toEqual(
        seen.want,
      );
    }).pipe(Effect.scoped),
  check(30),
);

// S4 on the Ledger. Plant: drop `link` from the Model, and the link line is red.
it.effect.prop(
  "S4 property: on the Ledger, a timeout that fires in a later life, on a new build of the journal, links its `program.step` span to the span of the step that started its timer",
  { length: between(1, DAY) },
  ({ length }) =>
    Effect.gen(function* () {
      const traced = tracing();
      const lab = yield* makeLab;
      const ledger = yield* memoryLedger();
      const zero = yield* Clock.currentTimeMillis;
      const first = yield* life(timers(lab)(), yield* placeOf(ledger, "timers"), { traced });

      yield* first.send(
        Program.deliver(
          Act.make({
            id: 0,
            calls: [{ _tag: "start", label: 0, when: { _tag: "millis", n: length } }],
            end: "ok",
          }),
          { id: Program.DeliveryId.make("act-0") },
        ),
      );
      yield* first.probe(1);
      yield* first.end;

      const second = yield* life(timers(lab)(), yield* placeOf(ledger, "timers"), { traced });

      yield* TestClock.adjust(length);
      yield* second.probe(2);

      const spans = traced.spans();
      const step = spans.find(
        (span) =>
          span.name === "program.step" && span.attributes.get("kalfa.program.delivery") === "act-0",
      );
      const timeout = spans.find(
        (span) =>
          span.name === "program.step" &&
          span.attributes.get("kalfa.program.delivery") === `timer:${lab.refs.get(0)}`,
      );

      expect(
        lab.fired.map((fired) => fired.at),
        "the timeout came in the second life",
      ).toEqual([zero + length]);
      expect(timeout?.links, "its step links to the step that started it").toEqual([step?.spanId]);
    }).pipe(Effect.scoped),
  check(30),
);

// P6, the ledger entry's half: `@kalfa/program/ledger`, which is `ledger.ts`. Plant: export `startTimer` from `ProcessLedger.ts`, and the line
// is red.
it.effect(
  "P6 scenario: the ledger entry point, `ledger.ts`, exports no timer: it names nothing with timer or timeout in it, at its top or one level down",
  () =>
    // scenario: the entry point at head; no generated input says what a file exports.
    Effect.sync(() => {
      const names = Object.entries(Ledger).flatMap(([name, value]) => [
        name,
        ...(typeof value === "object" || typeof value === "function" ? Object.keys(value) : []),
      ]);

      expect(
        names.filter((name) => /timer|timeout/iu.test(name)),
        "the ledger entry exports no timer",
      ).toEqual([]);
    }),
);
