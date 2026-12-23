// A call that was sent or answered is not checked against its step's age again (ticket 3831, laws M3 and M4).
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { AGE, bed, plain, resaved, tooSlow, tried } from "./ProviderAges.test-support.ts";
import {
  answered,
  cross,
  every,
  reopen,
  stop,
  times,
  until,
  ways,
} from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

// M3, a call that was sent. Plant: check the age of a call that was already sent, and it waits after the crash.
it.effect.prop(
  "M3 property: a call that was sent goes on to its first process, also after a crash and when that process now says a longer interval or none",
  draws,
  (draw) =>
    tried(
      ways.map((way, i) => ({ way, says: (i + draw.word) % 2 ? "longer" : "none" })),
      ({ way, says }, told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ says, way });
          const point = yield* stop;
          let changed = false;
          const s = yield* bed(draw, told, way, {
            scripts: plain,
            onCall: () => point.here,
            change: resaved(() =>
              changed
                ? { shortest: says === "none" ? null : { _tag: "Millis", value: 3_600_000 } }
                : {},
            ),
          });
          yield* s.ask();
          yield* point.reached;
          changed = true;
          expect(yield* reopen(s.f), why).toBe("open");
          yield* until(every + 1000);
          expect(yield* s.seen, why).toEqual({
            calls: [s.provider.id, s.provider.id],
            limits: [],
            reasons: [],
            told: [],
            starts: 1,
          });
        }),
    ),
  times,
);

// M4. Plant: ask again once the age has passed since the answer.
it.effect.prop(
  "M4 property: a step that got its answer keeps it when its age passes, when a slow process takes the name and when the host restarts: nothing is asked again, and its next input is answered or waits by the process of then",
  draws,
  (draw) =>
    tried(
      // The answer of a deferred tool comes as a later message, which these stand-ins do not send, so its request is sent again (B2).
      cross(["call", "quick", "timer", "init"] as const, ["age passed", "slow too"] as const),
      ([way, what], told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ way, what });
          const s = yield* bed(draw, told, way, { scripts: plain });
          yield* s.ask();
          expect(yield* answered(s.f, 1), why).toBe("called");
          yield* still;
          yield* until((AGE + 1) * 1000);
          if (what === "slow too") yield* s.swap(60);
          expect(yield* reopen(s.f), why).toBe("open");
          yield* until((AGE + 1) * 1000 + every);
          expect(s.f.answers, why).toEqual([1]);
          const first = { calls: [s.provider.id], limits: [], reasons: [], told: [], starts: 1 };
          expect(yield* s.seen, why).toEqual(first);
          yield* s.ask(2);
          yield* still;
          expect(yield* s.seen, why).toMatchObject(
            what === "age passed"
              ? { calls: [s.provider.id, s.provider.id], told: [] }
              : { calls: [s.provider.id], told: [tooSlow(AGE, 60)] },
          );
        }),
    ),
  times,
);
