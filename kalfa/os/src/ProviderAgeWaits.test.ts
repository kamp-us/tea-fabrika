// What a call does while the process of its role checks too rarely for the age its step asks for (ticket 3831, law M3).
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { AGE, bed, keeper, plain, seconds, tooSlow, tried } from "./ProviderAges.test-support.ts";
import { cross, limit, reopen, times, until, ways } from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const waits = cross(["first look", "already waiting"] as const, [
  ...cross(["fast", "nobody"] as const, ["plain", "restart", "paused"] as const),
  ["slower", "plain"] as const,
]);

// M3, over time. Plants: count the slow process as one that is opening, and no deadline is saved; or say the line at each look.
it.effect.prop(
  "M3 property: whether the slow process is there at the first look or comes while the call already waits, a fast one that comes before the deadline gets the call once and no other gets it, else the job ends with BindingExpired at the one deadline, also over a restart or a pause; the line comes once each time the reason changes, and once more after a restart",
  draws,
  (draw) =>
    tried(
      waits.map(([when, [comes, how]], i) => ({
        when,
        comes,
        how,
        way: ways[(i + draw.word) % ways.length]!,
      })),
      ({ when, comes, how, way }, told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ when, comes, how, way });
          const s = yield* bed(draw, told, way, { scripts: plain });
          const slow = Effect.gen(function* () {
            if (when === "first look") yield* s.leave;
            yield* s.come(keeper, { shortest: seconds(60) });
          });
          s.before(() => (when === "first look" ? slow : s.leave));
          yield* s.ask();
          yield* until(4000);
          if (when !== "first look") yield* slow;
          yield* until(9000);
          const lines = [tooSlow(AGE, 60)];
          expect(yield* s.seen, why).toMatchObject({ calls: [], limits: [limit], told: lines });
          if (how === "restart") {
            expect(yield* reopen(s.f), why).toBe("open");
            // The step runs again, so its call waits anew. It keeps its deadline.
            lines.push(tooSlow(AGE, 60));
          }
          if (how === "paused") yield* s.hold("pause");
          yield* until(12_000);
          let to: string | undefined;
          if (comes !== "nobody") {
            yield* s.f.stop(s.provider.name);
            const next = yield* s.come(keeper, { shortest: seconds(comes === "fast" ? AGE : 90) });
            if (comes === "fast") to = next.id;
            else lines.push(tooSlow(AGE, 90));
          }
          if (how === "paused") yield* s.hold("resume");
          yield* until(limit - 1);
          const now = { calls: to ? [to] : [], limits: [limit], told: lines, starts: 1 };
          expect(yield* s.seen, why).toEqual({ ...now, reasons: [] });
          yield* until(limit);
          expect(yield* s.seen, why).toEqual({ ...now, reasons: to ? [] : ["BindingExpired"] });
          if (to === undefined) return;
          yield* until(limit + 9000);
          expect(yield* s.seen, why).toEqual({ ...now, reasons: [] });
        }),
    ),
  times,
);

// M3, a spent deadline. Plant: say the line only for a call that waits.
it.effect.prop(
  "M3 property: a call that finds a slow process after its job's deadline has passed ends the job at once, and the line still says why",
  draws,
  (draw) =>
    tried(["call", "quick", "deferred", "timer"] as const, (way, told) =>
      Effect.gen(function* () {
        const s = yield* bed(draw, told, way, { scripts: plain });
        s.before(() => s.leave);
        yield* s.ask();
        yield* until(1000);
        const { id } = yield* s.come(keeper, { shortest: seconds(AGE) });
        yield* until(limit + 5000);
        expect(yield* s.seen, way).toMatchObject({ calls: [id], limits: [limit], reasons: [] });
        s.before(() => s.swap(60));
        yield* s.ask(2);
        yield* still;
        expect(yield* s.seen, way).toMatchObject({
          calls: [id],
          limits: [limit],
          reasons: ["BindingExpired"],
          told: [tooSlow(AGE, 60)],
        });
      }),
    ),
  times,
);
