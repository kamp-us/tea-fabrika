import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Result, Schema, Tracer } from "effect";
import {
  bytes,
  closing,
  depth,
  fixture,
  ingestBytes,
  malformedFiles,
  measure,
  opening,
  partitions,
  wireSpan,
} from "./Ingest.test-support.ts";
import type { Subject } from "./StoreTest.ts";

const marker = Schema.String.check(Schema.isBetweenLength(1, 12));
const tick = Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 18446744073709551608n }));

export const ingestLaws = (subject: Subject) => {
  it.effect.prop(
    "I1: keep one native-shaped record per valid span",
    { mark: marker, tick, noise: Schema.Boolean },
    ({ mark, tick, noise }) =>
      Effect.gen(function* () {
        const f = fixture(mark, tick, noise);
        const exact = fixture(mark, 9007199254740991n, noise);
        for (const [encoded, expected] of [
          [f.encoded, f.expected],
          [exact.encoded, exact.expected],
          ...["{}", '{"resourceSpans":[]}', '{"onlyUnknown":{"spans":[false]}}'].map(
            (text) => [bytes(text), []] as const,
          ),
        ] as const) {
          const { store, read } = yield* subject.make;
          const current = Tracer.externalSpan({ traceId: "hostile-trace", spanId: "hostile-span", sampled: true });
          const { exit } = yield* measure([encoded], store).pipe(Effect.withParentSpan(current));
          expect(Exit.isSuccess(exit)).toBe(true);
          expect(yield* read).toEqual(expected);
        }
      }),
    depth,
  );

  const compareCuts = (encoded: Uint8Array, cuts: ReadonlyArray<ReadonlyArray<Uint8Array>>) =>
    Effect.gen(function* () {
      const control = yield* subject.make;
      const one = yield* measure([encoded], control.store);
      expect(Exit.isSuccess(one.exit)).toBe(true);
      const expected = yield* control.read;
      for (const chunks of cuts) {
        const { store, read } = yield* subject.make;
        const { exit, spans } = yield* measure(chunks, store);
        expect(Exit.isSuccess(exit)).toBe(true);
        expect(yield* read).toEqual(expected);
        expect(spans[0]?.attributes.get("kalfa.telemetry.file.size")).toBe(encoded.length);
      }
    });

  it.effect("I2 vector: every byte cut of a short OTLP file", () => {
    const short = bytes(opening + JSON.stringify(wireSpan('🧪"\\')) + closing);
    return compareCuts(short, [
      partitions(short, [1]),
      ...Array.from({ length: short.length - 1 }, (_, i) => [short.subarray(0, i + 1), short.subarray(i + 1)]),
    ]);
  });

  it.effect.prop(
    "I2: bytes do not depend on the caller's split",
    {
      mark: marker,
      tick,
      sizes: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1500 }))).check(
        Schema.isBetweenLength(1, 16),
      ),
    },
    ({ mark, tick, sizes }) =>
      Effect.gen(function* () {
        const f = fixture(mark, tick, true);
        yield* compareCuts(f.encoded, [partitions(f.encoded, sizes)]);
      }),
    depth,
  );

  const checkMalformed = (fault: ReturnType<typeof malformedFiles>[number], mark: string, split: number) =>
    Effect.gen(function* () {
      const prefix = bytes(opening + JSON.stringify(wireSpan(mark))).length;
      let first: { at: number; reason: string } | undefined;
      for (const chunks of [
        [fault.bad],
        [fault.bad.subarray(0, prefix), fault.bad.subarray(prefix)],
        partitions(fault.bad, [split]),
      ]) {
        const { store, read } = yield* subject.make;
        const exit = yield* ingestBytes(chunks, store).pipe(Effect.withTracerEnabled(false), Effect.exit);
        expect(Exit.isFailure(exit)).toBe(true);
        if (!Exit.isFailure(exit)) return;
        const result = Cause.findError(exit.cause);
        expect(Result.isSuccess(result) && result.success._tag).toBe("Malformed");
        if (Result.isSuccess(result) && result.success._tag === "Malformed") {
          expect(result.success.cause).toBeUndefined();
          expect(result.success.at).toBeGreaterThanOrEqual(0);
          expect(result.success.at).toBeLessThanOrEqual(fault.bad.length);
          if ("reason" in fault) expect(result.success.reason).toBe(fault.reason);
          const { at, reason } = result.success;
          first ??= { at, reason };
          expect({ at, reason }).toEqual(first);
        }
        expect(Cause.pretty(exit.cause)).not.toContain(mark);
        expect((yield* read).map((span) => span.name)).toEqual(fault.kept === 0 ? [] : [mark]);
      }
    });

  it.effect("I3 scenario: every named malformed guard stops the file", () =>
    Effect.gen(function* () {
      const mark = "generated-private-2227";
      for (const fault of malformedFiles(mark, 2227)) yield* checkMalformed(fault, mark, 23);
    }),
  );

  it.effect.prop(
    "I3: malformed input fails safely at the acknowledged prefix",
    {
      key: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999999 })),
      split: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 })),
      guard: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1024 })),
    },
    ({ key, split, guard }) => {
      const mark = `generated-private-${key}`;
      const faults = malformedFiles(mark, key);
      return checkMalformed(faults[guard % faults.length]!, mark, split);
    },
    depth,
  );
};
