import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Fiber } from "effect";

import { actions, job as jobOf } from "./Confirmation.test-support.ts";
import {
  cross,
  each,
  ends,
  every,
  limit,
  type Scene,
  scene,
  still,
  times,
  until,
  ways,
} from "./ProviderCalls.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** A gate for one kind of row of one process: what is written there waits until it opens. */
const gate = Effect.gen(function* () {
  const opened = yield* Deferred.make<void>();
  let shut: string | undefined;
  const opens = Effect.addFinalizer(() => Deferred.succeed(opened, undefined));
  return {
    /** A law that fails must not hold its own host. Its world is made before this, so this runs first. */
    opens,
    writing: (stream: string, type: string) =>
      Effect.suspend(() =>
        stream === shut && type === "closing" ? Deferred.await(opened) : Effect.void,
      ),
    shut: (name: Parameters<typeof ProcessLedger.streamOf>[0]) => {
      shut = ProcessLedger.streamOf(name);
    },
    open: Deferred.succeed(opened, undefined),
  };
});
/** How long a process that is told to stop may take. */
const grace = 5000;
const names = { stop: "shutdown", kill: "killed" } as const;

// B32. Plants: read only the closing of a job in the look; or give a step that waits for a provider its grace time.
it.effect.prop(
  "B32 property: a stop or a kill that is saved before a step's call looks ends the job for that reason alone: no call goes out, no wait runs out, and the step that asked gets no grace time",
  draws,
  (draw) =>
    each(cross(actions, ways), ([action, way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ action, way });
        const door = yield* gate;
        const s: Scene = yield* scene(draw, way, { writing: door.writing });
        yield* door.opens;
        const { f } = s;
        s.before(() =>
          Effect.gen(function* () {
            // The registry hears of it only after the call has looked.
            door.shut(f.job);
            const answer = yield* f.act(jobOf(s.job().to, action, "end"));
            expect(answer._tag, why).toBe("ending");
          }),
        );
        yield* s.ask();
        yield* still;
        expect({ calls: f.calls.length, asked: f.asked }, why).toEqual({ calls: 0, asked: [] });
        yield* door.open;
        yield* still;
        // A script that is told to stop while a step of it still starts has its own grace time, and is killed after it.
        const slow = way === "init" && action === "stop";
        if (slow) yield* until(grace);
        expect(yield* ends(f, f.job), why).toEqual([slow ? "killed" : names[action], "released"]);
        expect((yield* ends(f, s.leaf())).at(-1), why).toBe("released");
        expect({ calls: f.calls.length, asked: f.asked }, why).toEqual({ calls: 0, asked: [] });
      }),
    ),
  times,
);

// B33. Plant: compare the rows of a call, or the job's deadline, with the question, and a slow yes never ends a job that waits.
it.effect.prop(
  "B33 property: a job that waits for a provider in a call keeps one question while it looks again, so a yes several looks later ends it",
  draws,
  (draw) =>
    each(
      cross(
        actions,
        cross(["never open here", "gone", "in flight"] as const, ["call", "later"] as const),
      ),
      ([action, [how, first]]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ action, how, first });
          let open = how !== "never open here";
          const s: Scene = yield* scene(draw, first === "call" ? "call" : "deferred", {
            supplied: () => open,
            onCall: () => Effect.never,
          });
          const { f } = s;
          if (how === "gone") s.before(() => s.leave);
          yield* s.ask();
          yield* still;
          // One that left finds its provider not open any more, so its wait is saved while it is out.
          if (how === "in flight") open = false;
          expect(f.calls.length, why).toBe(how === "in flight" ? 1 : 0);
          const { to } = s.job();
          const asked = yield* f.act(jobOf(to, action, "ask", { _tag: "ask" }));
          if (asked._tag !== "confirmationRequired" || !asked.question)
            return yield* Effect.die("no question " + JSON.stringify(asked));
          yield* until(limit - every / 2);
          const { id } = asked.question;
          const reply = yield* f.act(jobOf(to, action, "yes", { _tag: "answer", question: id }));
          expect(reply._tag, why).toBe("ending");
          // A step that sleeps between two looks has the grace time of any step.
          yield* until(limit - every / 2 + grace);
          expect(yield* ends(f, f.job), why).toEqual([names[action], "released"]);
          expect(f.asked, why).toEqual([]);
        }),
    ),
  times,
);

// B34. Plants: read only the closing of a provider in what a runner and a first look see; or in what a later look sees.
it.effect.prop(
  "B34 property: a provider that a person stopped takes no call from then on, before its host has closed it too, and a call it has is lost at the next look",
  draws,
  (draw) =>
    each(cross(actions, [false, true]), ([action, sent]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ action, sent });
        const door = yield* gate;
        const s: Scene = yield* scene(draw, "call", {
          writing: door.writing,
          onCall: () => Effect.never,
        });
        yield* door.opens;
        const { f, provider } = s;
        const end = Effect.gen(function* () {
          door.shut(provider.name);
          const answer = yield* f.act(jobOf(provider as never, action, "end"));
          expect(answer._tag, why).toBe("ending");
        });
        if (!sent) s.before(() => end);
        yield* s.ask();
        yield* still;
        if (sent) yield* end;
        yield* until(every);
        expect({ calls: f.calls.length, asked: f.asked.map((one) => one.reason) }, why).toEqual(
          sent ? { calls: 1, asked: ["BindingLost"] } : { calls: 0, asked: [] },
        );
        yield* door.open;
      }),
    ),
  times,
);

/** What a leaf writes around its request that a fiber of its own, or a region that cannot be interrupted, keeps from a plain interrupt. */
const shapes = {
  "a region that cannot be interrupted": (one: Effect.Effect<number>) =>
    Effect.uninterruptible(one),
  "a child that cannot be interrupted": (one: Effect.Effect<number>) =>
    Effect.uninterruptible(
      Effect.flatMap(
        Effect.forkChild(one, { startImmediately: true, uninterruptible: true }),
        Fiber.join,
      ),
    ),
  "two at once": (one: Effect.Effect<number>) =>
    Effect.uninterruptible(
      Effect.map(Effect.all([one, one], { concurrency: "unbounded" }), ([n]) => n),
    ),
  "a finalizer": (one: Effect.Effect<number>) =>
    Effect.as(Effect.ensuring(Effect.void, Effect.ignore(one)), 0),
};

// B35. Plant: interrupt only the step, and a call from such a place keeps its job and its host from ever closing.
it.effect.prop(
  "B35 property: a call ends its job from a child, a finalizer and a region that cannot be interrupted too, whatever it waits for, and the host closes",
  draws,
  (draw) =>
    each(
      cross(["in flight", "never open here"] as const, Object.entries(shapes)),
      ([how, [shape, around]]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ how, shape });
          const s: Scene = yield* scene(draw, "call", {
            asks: { around },
            supplied: () => how === "in flight",
            onCall: () => Effect.never,
          });
          const { f } = s;
          yield* s.ask();
          yield* still;
          if (how === "in flight") {
            yield* s.leave;
            yield* until(every);
          } else yield* until(limit);
          const reason = how === "in flight" ? "BindingLost" : "BindingExpired";
          expect(yield* ends(f, f.job), why).toEqual([reason, "released"]);
          expect(
            yield* Effect.raceFirst(
              Effect.as(f.down, "closed"),
              Effect.promise(
                () => new Promise<string>((done) => setTimeout(() => done("still open"), 10_000)),
              ),
            ),
            why,
          ).toBe("closed");
        }),
    ),
  times,
);
