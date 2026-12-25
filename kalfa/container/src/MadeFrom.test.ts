// K1 on the scripted tool: a container starts only once the tool says that it was made from the approved image. The look
// comes before the start, since the first program of the image runs with it.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import type { Containers, Spec } from "./index.ts";
import {
  DIGEST,
  inTime,
  refusal,
  type Reply,
  spec,
  type Step,
  world,
} from "./Tool.test-support.ts";

const OTHER = `sha256:${"cd".repeat(32)}`;
type World = ReturnType<typeof world>;

/** The two calls that start a container: a session's, and the one that builds use. */
const STARTS = {
  open: (containers: Containers, s: Spec) => Effect.asVoid(containers.open(s)),
  keep: (containers: Containers, s: Spec) => Effect.asVoid(containers.keep(s, () => Effect.void)),
};
const calls = Object.entries(STARTS);
const count = (w: World, step: Step) => w.steps().filter((one) => one === step).length;
const madeFrom = (w: World, s: Spec) => w.things.container.get(s.name)?.image;
/** From now on the name leads to another image each time a container is made, and back again right after. */
const moves = (w: World, times = Number.POSITIVE_INFINITY) => {
  let moved = 0;
  w.breakAt((step, usual) => {
    if (step !== "create container" || moved++ >= times) return undefined;
    w.moveImage(OTHER);
    const reply = usual();
    w.moveImage(DIGEST);
    return reply;
  });
};
/** What the tool says of a container's image, changed to this. */
const saying = (change: (digest: string) => unknown) => (usual: () => Reply) => {
  const reply = usual();
  if (typeof reply === "string" || typeof reply.out !== "string") return reply;
  const [one] = JSON.parse(reply.out);
  const { image, ...configuration } = one.configuration;
  const next = change(image.descriptor.digest);
  return {
    ...reply,
    out: JSON.stringify([{ ...one, configuration: { ...configuration, ...Object(next) } }]),
  };
};
const digest = (text: unknown) => ({ image: { descriptor: { digest: text } } });

for (const [name, starts] of calls) {
  it.effect(`K1 ${name}: a container of the approved image starts, also when its name moved`, () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      const { id } = w.things.container.get(s.name)!;
      for (const now of [DIGEST, OTHER]) {
        w.moveImage(now);
        yield* Effect.scoped(starts(containers, s));
        expect(w.things.container.get(s.name)).toMatchObject({ id, image: DIGEST });
      }
      expect(count(w, "start")).toBe(2);
    }),
  );

  // Plants: leave the comparison out; compare only after the start; make it again without another look.
  it.effect(`K1 ${name}: one of another image is made again once, and the other never starts`, () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      moves(w, 1);
      yield* containers.make(s);
      expect(madeFrom(w, s), "the name moved between the look and the create").toBe(OTHER);
      const volume = w.things.volume.get(s.name)!.id;
      w.calls.length = 0;
      yield* Effect.scoped(starts(containers, s));
      expect(madeFrom(w, s)).toBe(DIGEST);
      expect(w.things.volume.get(s.name)!.id).toBe(volume);
      expect(count(w, "create container")).toBe(1);
      expect(count(w, "start")).toBe(1);
      expect(w.steps().indexOf("start")).toBeGreaterThan(w.steps().indexOf("create container"));
    }),
  );

  it.effect(`K1 ${name}: a name that moves each time is a refusal, and nothing starts`, () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      moves(w);
      yield* containers.make(s);
      w.calls.length = 0;
      expect(yield* refusal(starts(containers, s))).toMatchObject({ reason: "image" });
      expect(count(w, "create container")).toBe(1);
      expect(w.steps()).not.toContain("start");
      expect(w.things.container.get(s.name)?.running).toBe(false);
      // It gives the name back, and the next one passes.
      w.breakAt(undefined);
      yield* Effect.scoped(starts(containers, s));
      expect(madeFrom(w, s)).toBe(DIGEST);
    }),
  );

  // Plant: make it again without another look, where the first one could not start.
  it.effect(`K1 ${name}: one that is made again since it cannot start is looked at too`, () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      // Whoever did it gave the new network our labels, so the old container cannot start.
      w.things.network.set(s.name, { ...w.things.network.get(s.name)!, id: 1000 });
      moves(w);
      w.calls.length = 0;
      expect(yield* refusal(starts(containers, s))).toMatchObject({ reason: "image" });
      expect(madeFrom(w, s)).toBe(OTHER);
      expect(count(w, "start"), "the first one alone").toBe(1);
      expect(w.things.container.get(s.name)?.running).toBe(false);
    }),
  );

  const HEX = "0123456789abcdef";
  // Plants: compare the first half alone; take an answer that names no image for the right one.
  it.effect.prop(
    `K1 ${name}: an answer that names another image, or none that can be read, starts nothing`,
    {
      /** One digit of the digest is another one. */
      at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 })),
      by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 })),
      say: Schema.Literals(["another", "short", "long", "upper", "bare", "number", "gone", "none"]),
    },
    ({ at, by, say }) =>
      Effect.gen(function* () {
        const w = world();
        const s = spec();
        const containers = yield* w.make();
        yield* containers.make(s);
        w.calls.length = 0;
        const start = DIGEST.length - 64;
        const answers: Record<typeof say, (now: string) => unknown> = {
          another: (now) => {
            const digit = HEX[(HEX.indexOf(now[start + at]!) + by) % 16]!;
            return digest(now.slice(0, start + at) + digit + now.slice(start + at + 1));
          },
          short: (now) => digest(now.slice(0, -1 - (at % 60))),
          long: (now) => digest(now + HEX[by]),
          upper: (now) => digest(now.toUpperCase()),
          bare: (now) => digest(now.slice(start)),
          number: () => digest(at),
          gone: () => ({}),
          none: () => ({ image: { reference: "test/agent:1" } }),
        };
        w.breakAt((step, usual) =>
          step === "inspect stopped" ? saying(answers[say])(usual) : undefined,
        );
        const known = say === "another";
        expect(yield* refusal(starts(containers, s))).toMatchObject({
          reason: known ? "image" : "failed",
        });
        expect(w.steps()).not.toContain("start");
        expect(count(w, "create container")).toBe(known ? 1 : 0);
      }),
    { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } },
  );

  it.effect(`K1 ${name}: a look that gives no answer starts nothing`, () =>
    Effect.gen(function* () {
      for (const reply of [
        "hang",
        { code: 1, by: "tool" },
        { code: 0, out: "" },
      ] satisfies Reply[]) {
        const w = world();
        const s = spec();
        const containers = yield* w.make();
        yield* containers.make(s);
        w.breakAt((step) => (step === "inspect stopped" ? reply : undefined));
        expect(yield* inTime(refusal(starts(containers, s)))).toMatchObject({ reason: "failed" });
        expect(w.steps()).not.toContain("start");
      }
    }),
  );
}
