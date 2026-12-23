import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { endedAs, inputs, nested, slots } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import {
  answered,
  cross,
  each,
  every,
  limit,
  reopen,
  type Scene,
  scene,
  times,
  until,
  ways,
} from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** How a process ended by its saved facts: the reason of each exit, then whether its name was released. */
const facts = (f: Scene["f"], name: Parameters<Scene["f"]["rows"]>[0]) =>
  Effect.map(f.rows(name), (rows) =>
    rows.flatMap(({ type, body }) => {
      if (type === "released") return [type];
      const { reason } = body as { reason?: { _tag: string; class?: string } };
      return type === "exited" ? [reason?.class ?? reason?._tag ?? "no reason"] : [];
    }),
  );

/**
 * The ends no runner can bring about, each with the reason it must leave: its provider was replaced, so the runner finds one there; it lives
 * and is not open here, so the runner sees it; its sender lost the provider's room, so the runner's own timer is refused; or the runner still
 * waits for the init that waits.
 */
const ends = [
  ["replaced in flight", "BindingLost"],
  ["replaced, then a crash", "BindingLost"],
  ["never open here", "BindingExpired"],
  ["access gone", "BindingExpired"],
] as const;

// B3, B5, B8, B13 and B17, where they end the job. Plants: only log the end in the look; end the step in place of its script; or give a script
// that is ended while its step runs again at boot no reason.
it.effect.prop(
  "B3 B5 B8 B13 B17 property: a call that ends its job's wait ends the job itself, once and for the reason it says, at that moment and with every step, in an init and at the opening of a host too",
  draws,
  (draw) =>
    each(cross(ends, ways), ([[how, reason], way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ how, way });
        let open = true;
        const s: Scene = yield* scene(draw, way, {
          far: true,
          supplied: () => open,
          onCall: () => Effect.never,
        });
        if (how === "never open here")
          s.before(() =>
            Effect.sync(() => {
              open = false;
            }),
          );
        if (how === "access gone") s.before(() => s.leave);
        yield* s.ask();
        yield* still;
        if (how.startsWith("replaced")) {
          expect(yield* answered(s.f, 1), why).toBe("called");
          yield* s.leave;
          yield* s.come();
          if (how === "replaced, then a crash") expect(yield* reopen(s.f), why).toBe("open");
          else yield* until(every);
        } else {
          yield* s.lose;
          yield* s.regain;
          if (how === "access gone") {
            yield* s.lose;
            yield* s.come();
          }
          yield* until(limit);
        }
        // The clock stands still from here: the end may not wait for anyone's grace time.
        yield* still;
        expect(
          { asked: [...new Set(s.f.asked.map((one) => one.reason))], calls: s.f.calls.length },
          why,
        ).toEqual({ asked: [reason], calls: how.startsWith("replaced") ? 1 : 0 });
        expect(yield* facts(s.f, s.f.job), why).toEqual([reason, "released"]);
        expect((yield* facts(s.f, s.leaf())).at(-1), why).toBe("released");
      }),
    ),
  times,
);

// B3 and B6, one script inside another. Plant: end the outermost script in place of the step's own.
it.effect.prop(
  "B3 B6 property: a call ends the script its step belongs to, and the script around it hears that end by its own rules, as it hears any step's",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* scene(draw, "call", { scripts: nested, onCall: () => Effect.never });
      const at = draw.order ? ("i1" as const) : ("i2" as const);
      const { f } = s;
      const job = s.job();
      const inner = yield* f.child(job.step(slots[at]));
      yield* f.child(Script.childName(inner.id!, 0));
      yield* job.submit({ _tag: inputs[at], data: { n: 1 } });
      expect(yield* answered(f, 1)).toBe("called");
      yield* s.leave;
      yield* s.come();
      yield* until(every);
      expect(f.asked.map((one) => one.reason)).toEqual(["BindingLost"]);
      expect(yield* facts(f, job.step(slots[at]))).toEqual(["BindingLost", "released"]);
      expect(yield* facts(f, f.job)).toEqual([]);
      yield* job.submit({ _tag: "@wake" });
      yield* until(every + 1000);
      // A runner that hears of an end finishes its own step with that outcome, so its exit is a normal one.
      expect(yield* endedAs(f, job.to, "BindingLost")).toBe(true);
      expect(yield* facts(f, f.job)).toEqual(["normal", "released"]);
    }).pipe(Effect.scoped),
  times,
);
