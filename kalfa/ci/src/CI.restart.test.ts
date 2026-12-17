// C9, the restart law of the CI service over the memory host and a memory ledger: a new layer answers as the old. It draws its whole class. The world it
// runs in and how a law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. It runs in memory on every
// pull request.
import { expect, it } from "@effect/vitest";
import { Context, Effect, Equal, Layer } from "effect";

import { buildText, toCommit } from "./BuildHost.test-support.ts";
import { plays, watchedLedger } from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  RUNS,
  REPOSITORY,
  STREAM,
  hostCalls,
  get,
  tagSaid,
  play,
} from "./CI.world.test-support.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { Read } from "./Read.ts";
import { startedValues } from "./Settings.test-support.ts";
import { historyTexture } from "./Slots.test-support.ts";

// C9. Plant: keep a build's state in the layer, outside the stream, and answer get from it (c) red; start each layer from an empty fold (c) red;
// keep the fold's settings out of `Slots`, read from the layer instead: red; stamp each fold with the time: red.
it.effect.prop(
  "C9 restart: a new CI layer over the same ledger and host answers every get as the old one did, and its get(Read.slots) is Equal to the old one's",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const held = played.calls.flatMap((call) =>
          call.play.kind === "request" ? [toCommit(call.play.commit)] : [],
        );

        const builds = [
          ...played.calls.flatMap((call) =>
            call.play.kind === "request" ? [buildText(call.play.id)] : [],
          ),
          buildText(`${drawn.pool.slice(0, 20)}.stranger`),
        ];

        const problems: Array<string> = [];

        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const shared = yield* Layer.build(
              Layer.provideMerge(
                watchedLedger(values, STREAM, hostCalls),
                MemoryBuildHost.layer(held),
              ),
            );

            const answers = (context: Context.Context<CI.CI>) =>
              Effect.forEach(
                builds,
                (build) => Effect.map(Effect.exit(Effect.provide(get(build), context)), tagSaid),
                {
                  concurrency: 1,
                },
              );

            const whole = (context: Context.Context<CI.CI>) =>
              Effect.provide(
                CI.CI.use((ci) => ci.get(Read.slots)),
                context,
              );

            const before = yield* Effect.scoped(
              Effect.gen(function* () {
                const old = yield* Layer.build(
                  CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
                );

                yield* Effect.provide(play(played, problems), Context.merge(shared, old));

                return { gets: yield* answers(old), slots: yield* whole(old) };
              }),
            );

            const fresh = yield* Layer.build(
              CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
            );

            return {
              before: before.gets,
              after: yield* answers(fresh),
              slotsBefore: before.slots,
              slotsAfter: yield* whole(fresh),
            };
          }),
        );

        expect(problems, `${played.name}: the old layer answers as the model does`).toEqual([]);
        expect(
          Equal.equals(seen.slotsBefore, seen.slotsAfter),
          `${played.name}: the new layer's get(Read.slots) is Equal to the old one's`,
        ).toBe(true);
        expect(seen.before.at(-1), `${played.name}: a build not on record is NoSuchBuild`).toBe(
          "NoSuchBuild",
        );
        expect(
          seen.after,
          `${played.name}: the new layer answers every get as the old one did`,
        ).toEqual(seen.before);
      }
    }),
  RUNS,
);
