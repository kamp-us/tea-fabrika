import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { review, send, setup } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);

// I1. Plant: set the saved timer again after a look that found nothing.
it.effect(
  "I1 a thousand empty looks of a waiting job, and of the script inside it, add no row to any stream",
  () =>
    Effect.gen(function* () {
      const f = yield* setup({ id: 1, word: 1, order: true }, [send, review]);
      const looks = (count: number) =>
        Effect.repeat(
          Effect.andThen(TestClock.adjust(recheck), Effect.repeat(Effect.yieldNow, { times: 300 })),
          { times: count - 1 },
        );
      const sizes = Effect.gen(function* () {
        const streams = yield* Stream.runCollect(f.ledger.streams(""));
        const all: Record<string, number> = {};
        for (const stream of streams) all[stream] = (yield* read(f.ledger, stream)).length;
        return all;
      });
      yield* looks(5);
      const before = yield* sizes;
      // Compare in parts, so a look that saves is told soon.
      for (let part = 0; part < 20; part++) {
        yield* looks(50);
        expect(yield* sizes).toEqual(before);
      }
      // The job still hears its source after all that.
      yield* f.publish(0, "late", "c1");
      yield* looks(2);
      yield* f.received(1);
      expect(f.ordinary).toEqual(["c1"]);
    }).pipe(Effect.scoped),
  120_000,
);
