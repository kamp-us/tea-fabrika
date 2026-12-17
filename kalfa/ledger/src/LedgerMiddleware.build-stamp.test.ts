import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Result, Schema, Tracer } from "effect";

import type { Entry, NewEntry } from "./Entry.ts";
import { asId, send, spanText, take, watching } from "./Ledger.test-support.ts";
import { Ledger } from "./Ledger.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

const FixtureBuild = Schema.Struct({
  commit: Schema.String,
  version: Schema.String,
});
type FixtureBuild = typeof FixtureBuild.Type;

class FixtureBuildStamp extends LedgerMiddleware.Service<FixtureBuildStamp>()(
  "test/FixtureBuildStamp",
  {
    slot: "build",
  },
) {}

const startFixtureWriter = (compute: () => FixtureBuild) => {
  const build = Option.some(compute());
  const fill: LedgerMiddleware.Fill = () => build;

  return LedgerMiddleware.layer(FixtureBuildStamp, Effect.succeed(fill));
};

const firstBuild = {
  commit: "1111111111111111111111111111111111111111",
  version: "1.2.3-fixture+one",
};
const secondBuild = {
  commit: "2222222222222222222222222222222222222222",
  version: "2.3.4-fixture+two",
};
const decoy = {
  commit: "3333333333333333333333333333333333333333",
  version: "3.4.5-fixture+decoy",
};
const decodeBuild = Schema.decodeUnknownSync(FixtureBuild);

const source = (initial: FixtureBuild) => {
  let next = initial;
  let reads = 0;

  return {
    compute: () => {
      reads++;
      return decodeBuild(next);
    },
    useDecoy: () => {
      next = decoy;
    },
    reads: () => reads,
  };
};

const stream = "fixture/build";
const view = ({ id, type, body, metadata }: Entry) => ({ id, type, body, metadata });

it.effect(
  "BS1 to BS3 scenario: a writer's startup build reaches plain and transactional appends without extra spans",
  () =>
    Effect.gen(function* () {
      const originalTracer = yield* Tracer.Tracer;

      const schedule = Effect.fnUntraced(function* (
        label: string,
        expectedBuild: FixtureBuild,
        stamp: Layer.Layer<FixtureBuildStamp>,
        watch: Effect.Success<typeof watching>,
      ) {
        const moves = ["plain", "plain-with-slots", "step", "step-with-slots"].map((id, at) => {
          const other = { caller: id };
          const type = at < 2 ? "Plain" : "InStep";
          const body = { at };
          const entry: NewEntry =
            at % 2 === 0
              ? { type, body }
              : { type, body, metadata: { build: "caller-build", ...other } };
          const expected = {
            id: asId(`${label}-${id}`),
            type,
            // A middleware mutation must not change what the fixture expects.
            body: { at },
            metadata: { ...(entry.metadata ? other : {}), build: expectedBuild },
          };

          return { entry, expected };
        });
        const read = (ledger: Ledger["Service"]) =>
          take(ledger, stream, 0).pipe(Effect.withTracer(originalTracer));

        yield* Effect.gen(function* () {
          const ledger = yield* Ledger;

          expect(yield* read(ledger), `${label}: fresh ledger starts empty`).toEqual([]);

          for (const { entry, expected } of moves.slice(0, 2)) {
            yield* send(ledger, stream, expected.id, entry);
          }

          const inStep = moves.slice(2);
          const answer = yield* ledger.transaction((tx) => {
            for (const { entry, expected } of inStep) {
              expect(
                Result.isSuccess(tx.append(stream, expected.id, entry)),
                `BS2 ${expected.id}: tx.append succeeded`,
              ).toBe(true);
            }
            for (const { expected } of inStep) {
              expect(
                Option.map(tx.get(stream, expected.id), view),
                `BS2 ${expected.id}: tx.get sees the stamped entry`,
              ).toEqual(Option.some(expected));
            }
            return "kept";
          });

          expect(answer, `${label}: step returned a plain value`).toBe("kept");
          expect(
            (yield* read(ledger)).map(view),
            `BS2 ${label}: committed entries carry the build and keep the other fields`,
          ).toEqual(moves.map(({ expected }) => expected));
        }).pipe(
          Effect.provide(
            LedgerMiddleware.wrap(FixtureBuildStamp).pipe(
              Layer.provide(Layer.merge(MemoryLedger.layer(), stamp)),
            ),
            { local: true },
          ),
        );

        expect(
          watch.spans.map(({ name, status }) => [name, status._tag]),
          `BS3 ${label}: complete ended span sequence`,
        ).toEqual([
          ["ledger.append", "Ended"],
          ["ledger.append", "Ended"],
          ["ledger.transaction", "Ended"],
        ]);
        const text = watch.spans.map(spanText).join("\n");
        for (const { commit, version } of [firstBuild, secondBuild, decoy]) {
          expect(text, `BS3 ${label}: no build commit in spans`).not.toContain(commit);
          expect(text, `BS3 ${label}: no build version in spans`).not.toContain(version);
        }
      });

      const a = source(firstBuild);
      const first = yield* watching;
      const stampA = yield* Effect.sync(() => startFixtureWriter(a.compute)).pipe(
        Effect.withTracer(first.tracer),
      );
      expect(a.reads(), "BS1 A: source read before any Layer build").toBe(1);
      a.useDecoy();
      yield* schedule("a1", firstBuild, stampA, first).pipe(Effect.withTracer(first.tracer));
      expect(a.reads(), "BS1 A: one source read after the first build and writes").toBe(1);
      const rebuilt = yield* watching;
      yield* schedule("a2", firstBuild, stampA, rebuilt).pipe(Effect.withTracer(rebuilt.tracer));
      expect(a.reads(), "BS1 A: one source read across independent builds").toBe(1);

      const b = source(secondBuild);
      const last = yield* watching;
      const stampB = yield* Effect.sync(() => startFixtureWriter(b.compute)).pipe(
        Effect.withTracer(last.tracer),
      );
      expect(b.reads(), "BS1 B: independently read its source before any Layer build").toBe(1);
      b.useDecoy();
      yield* schedule("b1", secondBuild, stampB, last).pipe(Effect.withTracer(last.tracer));
      expect([a.reads(), b.reads()], "BS1 A and B: one source read each after all writes").toEqual([
        1, 1,
      ]);
    }),
);
