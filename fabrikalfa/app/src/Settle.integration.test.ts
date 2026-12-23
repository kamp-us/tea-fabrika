import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { repository } from "./Changes.test-support.ts";
import { project } from "./CI.test-support.ts";
import { eventually, lands, poll, scene } from "./Settle.test-support.ts";

const tracker = "tracker/" + project;

for (const way of [
  "while the project is down",
  "with every prompt closed",
  "as an answer is lost",
] as const)
  // Plants: end the job when its prompt closes; ask that the starter is among a push's senders; record under a new request at each start.
  // E7: leave the ticket check out of `Merges.ts`; record under a new id on each ask.
  it.effect(
    `V8 V10 E7 scenario: a fix another sender answered lands ${way}, and its evidence is recorded once`,
    () =>
      Effect.gen(function* () {
        const f = yield* scene;
        expect(yield* f.files).toMatchObject({ name: "filed", data: { ticket: 1 } });
        const { target, askers, before, after, m1, ending } = yield* lands(f, way);
        expect(askers).toEqual([["member"], ["second"]]);
        expect(before).toEqual(["file"]);
        if (way === "as an answer is lost") expect(after).toEqual(["file", "meet"]);
        expect(ending).toMatchObject({
          name: "remaining",
          data: { remaining: { ticket: 1, criteria: [{ id: 2, words: "screenshot" }] } },
        });
        const saved = yield* f.rows(tracker);
        expect(saved.map(({ type }) => type)).toEqual(["file", "meet"]);
        const evidence = { kind: "merge", source: repository, reference: m1, opening: 1 };
        expect(saved[1]!.body).toMatchObject({ mutation: { criterion: 1, evidence } });
        // One more life of the project tells and records nothing new.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("first");
            yield* Effect.sleep(Duration.times(poll, 10));
            expect(yield* app.endings(target)).toEqual([ending]);
          }),
        );
        expect(yield* f.rows(tracker)).toEqual(saved);
        if (way !== "as an answer is lost") return;

        // The same merge is offered for another ticket, which no job worked on.
        expect(yield* f.files).toMatchObject({ name: "filed", data: { ticket: 2 } });
        const filed = yield* f.rows(tracker);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("first");
            const args = "--ticket 2 --criterion 1 --opening 1 as other";
            const { to, target } = yield* app.start("work/settle", args);
            yield* app.send(to, "landed", "landed", { commit: m1! });
            const told = yield* eventually(
              "the refusal",
              Effect.map(app.endings(target, "work/settle"), (all) =>
                all.length ? all : undefined,
              ),
            );
            const why = "This merge is not from work on this ticket";
            expect(told).toEqual([{ _tag: "ending", name: "rejected", data: { why } }]);
          }),
        );
        expect(yield* f.rows(tracker)).toEqual(filed);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    180_000,
  );
