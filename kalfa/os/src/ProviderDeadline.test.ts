import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Deferred, Effect } from "effect";

import {
  answered,
  cross,
  deadlines,
  each,
  every,
  last,
  limit,
  reopen,
  saved,
  type Scene,
  scene,
  stop,
  times,
  until,
  ways,
  whose,
} from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** A time the job cannot look. */
interface Away {
  readonly from: number;
  readonly to: number;
}
/** When a call looks again after a look at `from` that found nobody: each `every`, and once `last` before the limit. */
const after = (from: number) => {
  const all = from < limit - last ? [limit - last] : [];
  for (let at = from + every; at < limit; at += every) all.push(at);
  return all.toSorted((a, b) => a - b);
};
/** Every time a call looks that first looked at 0. One that could not look does so the moment it can again. */
const looks = (away?: Away) =>
  away ? [...after(0).filter((at) => at < away.from), away.to, ...after(away.to)] : after(0);

// B5. Plant: end a wait only past its limit, not at it, and a provider that is back at the limit gets the call.
it.effect.prop(
  "B5 property: a call that waits leaves at its first look with a provider there and strictly before the limit, else the job ends with BindingExpired: never both, never late, also when the job was paused or its host down over the limit",
  draws,
  (draw) =>
    each(
      cross(["plain", "paused", "down"] as const, [
        limit - 1000,
        limit - last - 1,
        limit - last + 50,
        limit,
        limit + 1000,
      ]).map(([how, at], i) => ({ how, at, way: ways[(i + draw.word) % ways.length]! })),
      ({ how, at, way }) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ how, at, way });
          const s = yield* scene(draw, way);
          s.before(() => s.leave);
          yield* s.ask();
          yield* still;
          const away = how === "plain" ? undefined : { from: 5000, to: at };
          const back = away ? 4000 : at;
          const stops = [limit - last, at];
          yield* until(back, stops);
          yield* s.come();
          yield* still;
          if (away) {
            yield* until(away.from);
            yield* how === "paused" ? s.hold("pause") : s.f.down;
            yield* until(away.to, stops);
            expect(s.f.calls, why).toEqual([]);
            yield* how === "paused" ? s.hold("resume") : s.f.up;
            yield* still;
          }
          yield* until(limit * 2, stops);
          const goes = looks(away).some((look) => look >= at && look > back && look < limit);
          expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, why).toEqual(
            goes ? { calls: 1, reasons: [] } : { calls: 0, reasons: ["BindingExpired"] },
          );
        }),
    ),
  times,
);

// B6. Plants: save a deadline for each call, and the second wait outlives the first one's limit; or save none for a step, and nothing ends it.
it.effect.prop(
  "B6 property: every wait of a job ends at the one deadline its first miss saved: two steps that wait at once, and a step that waits again after its provider was back",
  draws,
  (draw) =>
    each(cross(["at once", "again"] as const, ["call", "deferred"] as const), ([how, way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ how, way });
        const second = yield* Deferred.make<void>();
        let both = 0;
        const s: Scene = yield* scene(draw, way, {
          two: true,
          ...(how === "at once" && {
            asks: {
              way,
              // Both leaves got their input while the provider was there. The second one asks three seconds after the first.
              before: (n: number) =>
                Effect.gen(function* () {
                  both++;
                  yield* Effect.repeat(Effect.yieldNow, { until: () => both === 2 });
                  if (n === 1) yield* s.outside(s.leave);
                  else yield* Deferred.await(second);
                }),
            },
          }),
        });
        if (how === "at once") {
          yield* s.ask(1);
          yield* s.ask(2, "guest", "more");
          yield* until(3000);
          yield* Deferred.succeed(second, undefined);
        } else {
          s.before(() => s.leave);
          yield* s.ask();
          yield* until(5000);
          const back = yield* s.come();
          yield* until(9000);
          expect(s.f.calls, why).toHaveLength(1);
          s.before(() => s.f.stop(back.name));
          yield* s.ask(2);
        }
        yield* until(limit - 1);
        expect({ asked: s.f.asked, limits: yield* deadlines(s.f) }, why).toEqual({
          asked: [],
          limits: [limit],
        });
        yield* until(limit);
        // Whoever sees the limit first ends the job: a step's call, or the runner's own timer. The others then find it over.
        expect(yield* s.reasons, why).toEqual(["BindingExpired"]);
        expect(
          s.f.asked.filter((one) => one.at !== limit),
          why,
        ).toEqual([]);
        expect(yield* saved(s.f), why).toHaveLength(how === "at once" ? 2 : 3);
        const waits = (yield* saved(s.f)).filter((row) => row.type === "waiting");
        expect(new Set(waits.map((row) => row.body["deadline"])), why).toEqual(new Set([limit]));
        expect(yield* deadlines(s.f), why).toEqual([limit]);
      }),
    ),
  times,
);

// B7. Plant: let the job's deadline stop every call, not only one that waits.
it.effect.prop(
  "B7 property: a call that waits for nobody leaves after the job's deadline, and the job goes on",
  draws,
  (draw) =>
    each(["call", "quick", "deferred", "timer"] as const, (way) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, way);
        s.before(() => s.leave);
        yield* s.ask();
        yield* until(1000);
        yield* s.come();
        yield* until(limit + 5000);
        expect({ calls: s.f.calls.length, limits: yield* deadlines(s.f) }, way).toEqual({
          calls: 1,
          limits: [limit],
        });
        yield* s.ask(2);
        expect(yield* answered(s.f, 2), way).toBe("called");
        yield* until(limit * 2);
        expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, way).toEqual({
          calls: 2,
          reasons: [],
        });
      }),
    ),
  times,
);

// B8. Plant: count a provider this host has not opened as one that left, and a restart starts the job's one deadline.
it.effect.prop(
  "B8 property: a provider that lives and is not open on this host yet starts no job deadline: the call goes once it is open, else the wait ends at its own limit, which a restart does not move, and one that leaves after all keeps that limit",
  draws,
  (draw) =>
    each(cross(["opens", "never", "restart", "leaves"] as const, ways), ([what, way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ what, way });
        let open = true;
        const s = yield* scene(draw, way, { supplied: () => open });
        s.before(() =>
          Effect.sync(() => {
            open = false;
          }),
        );
        yield* s.ask();
        yield* until(10_000);
        if (what === "opens") open = true;
        if (what === "restart") expect(yield* reopen(s.f), why).toBe("open");
        if (what === "leaves") yield* s.leave;
        yield* until(limit - 1);
        expect({ asked: s.f.asked, limits: yield* deadlines(s.f) }, why).toEqual({
          asked: [],
          limits: what === "leaves" ? [limit] : [],
        });
        yield* until(limit);
        const step = s.leaf();
        expect({ calls: whose(s), asked: s.f.asked }, why).toEqual(
          what === "opens"
            ? { calls: ["first"], asked: [] }
            : { calls: [], asked: [{ step, reason: "BindingExpired", at: limit }] },
        );
      }),
    ),
  times,
);

// B9. Plant: do not tell the opening host that a step waits or calls, and the host waits for it.
it.effect.prop(
  "B9 property: a host opens with its clock still while a step waits for its provider, is held by a pause, or waits for the answer to its call, in an init too, and the step then goes on",
  draws,
  (draw) =>
    each(cross(["waiting", "held", "calling"] as const, ways), ([what, way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ what, way });
        const s = yield* scene(draw, way, {
          onCall: () => (what === "calling" ? Effect.never : Effect.void),
        });
        if (what === "waiting") s.before(() => s.leave);
        if (what === "held") s.before(() => s.hold("pause"));
        yield* s.ask();
        yield* still;
        expect(yield* reopen(s.f), why).toBe("open");
        if (what === "waiting") yield* s.come();
        if (what === "held") yield* s.hold("resume");
        yield* until(every + 1000);
        // A deferred tool took no answer yet, so it asks again as the plain call does.
        expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, why).toEqual({
          calls: what === "calling" ? 2 : 1,
          reasons: [],
        });
      }),
    ),
  times,
);

/** A leaf with a borrowed provider, beside a listener whose end is the script's own last event. */
const finishing = `from . use push, listener
inputs go p.go
       quit near.probe
outputs gone { reason }
push as p
listener as near
@near: ended -> gone!`;

// B18. Plant: read only the runner's registration, which still says that it lives, and the call goes out for a job that is over.
it.effect.prop(
  "B18 property: no call leaves once the runner has saved its end, though its exit is not saved yet",
  draws,
  (draw) =>
    each(["call", "quick", "deferred", "timer"] as const, (way) =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const over = yield* Deferred.make<void>();
        const exits = yield* Deferred.make<void>();
        const s: Scene = yield* scene(draw, way, {
          scripts: { root: "top", files: { top: finishing } },
          writing: (stream, type) =>
            type === "exited" && stream === "processes/" + s.f.job
              ? Effect.andThen(Deferred.succeed(over, undefined), Deferred.await(exits))
              : Effect.void,
        });
        // A failed run must still let its host close.
        yield* Effect.addFinalizer(() => Deferred.succeed(exits, undefined));
        s.before(() => Deferred.await(gate));
        yield* s.ask();
        yield* still;
        yield* s.job().submit({ _tag: "quit", data: "quit" });
        yield* s.f.released(s.leaf(1));
        yield* until(11_000);
        yield* Deferred.await(over);
        yield* Deferred.succeed(gate, undefined);
        yield* until(11_000 + every);
        expect(s.f.calls, way).toEqual([]);
        yield* Deferred.succeed(exits, undefined);
        yield* until(40_000);
        yield* s.f.released(s.f.job);
        expect(s.f.calls, way).toEqual([]);
      }),
    ),
  times,
);

// B20. Plants: look only for a call that has a saved row, and a job from an earlier build never goes on; or do not read the deadline it already has.
it.effect.prop(
  "B20 property: a job an earlier build saved, with a call that left and no row for it, opens and looks as for a first call: the process that serves now gets it, else it waits to the deadline the job already had, or to a new one",
  draws,
  (draw) =>
    each(
      cross(cross([undefined, 12_000], [true, false]), [
        "call",
        "quick",
        "deferred",
        "timer",
      ] as const),
      ([[before, serves], way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ before, serves, way });
          const point = yield* stop;
          let earlier: Scene["provider"] | undefined;
          const s = yield* scene(draw, way, {
            earlier: () => earlier,
            onCall: () => point.here,
          });
          earlier = s.provider;
          yield* s.f.restart;
          yield* s.ask();
          yield* point.reached;
          yield* still;
          expect(yield* saved(s.f), why).toEqual([]);
          if (before !== undefined)
            yield* s.f.runner.append("os/binding-deadlines", EntryId.make(s.job().to.id), {
              type: "deadline",
              body: { deadline: before },
            });
          yield* s.leave;
          const other = serves ? yield* s.come() : undefined;
          earlier = undefined;
          expect(yield* reopen(s.f), why).toBe("open");
          const over = before ?? limit;
          yield* until(over - 1);
          expect(
            { calls: s.f.calls.slice(1).map((call) => call.id), asked: s.f.asked },
            why,
          ).toEqual({ calls: other ? [other.id] : [], asked: [] });
          yield* until(over);
          expect(s.f.asked, why).toEqual(
            other ? [] : [{ step: s.leaf(), reason: "BindingExpired", at: over }],
          );
        }),
    ),
  times,
);
