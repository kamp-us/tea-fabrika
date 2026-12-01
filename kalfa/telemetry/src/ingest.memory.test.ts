import { getHeapStatistics } from "node:v8";
import { expect, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Fiber, Stream } from "effect";
import * as Telemetry from "./index.ts";
import { bytes, closing, opening, wireSpan } from "./Ingest.test-support.ts";

const sample = () => {
  const { heapUsed, arrayBuffers, external } = process.memoryUsage();
  return { heapUsed, arrayBuffers, external };
};
const MiB = 1024 * 1024;
const gc = globalThis.gc;
const proof = process.env.OTLP_MEMORY_PROOF === "1";
const pad = "p".repeat(8192);
const encoder = new TextEncoder();
const encodePiece = (piece: string) => {
  if (piece !== pad) return bytes(piece);
  const view = new Uint8Array(pad.length + 16).subarray(16);
  encoder.encodeInto(piece, view);
  return view;
};
const step = (digest: number, index: number) => Math.imul(digest ^ index, 16777619) >>> 0;

function* feed(count: number, skipped: number, nameSize: number, depth: number, grouped: boolean) {
  yield '{"ignored":' + "[".repeat(depth) + '"';
  for (let i = 0; i < skipped; i++) yield pad;
  yield '"';
  for (let i = 0; i < skipped; i++) yield ",-12.3e+4,true,false,null,{},[]".repeat(16);
  yield "]".repeat(depth) + "," + opening.slice(1);
  for (let i = 0; i < count; i++) {
    if (i !== 0) yield !grouped ? "," : i % 2 === 0 ? '] }]} , {"scopeSpans":[{"spans":[' : ']},{"spans":[';
    yield JSON.stringify(wireSpan(`${String(i).padStart(6, "0")}:${pad.slice(0, nameSize)}`));
  }
  yield closing.slice(0, -1) + ',"ignoredTail":["';
  for (let i = 0; i < skipped; i++) yield pad;
  yield '"';
  for (let i = 0; i < skipped; i++) yield ",null".repeat(64);
  yield " ,true,{}]}";
}

it.effect(
  "I6 scenario: a larger file does not retain more working data",
  () =>
    Effect.gen(function* () {
      expect(Telemetry.ingest, "Telemetry.ingest handles OTLP bytes").toBeTypeOf("function");
      const { ingestObserved } = yield* Effect.promise(() => import("./internal/ingest.ts"));
      let baseline: ReturnType<typeof sample> | undefined;
      const run = (count: number, skipped: number, nameSize: number, depth: number, grouped: boolean) =>
        Effect.gen(function* () {
          const pieces = feed(count, skipped, nameSize, depth, grouped);
          let pulled = 0,
            writePull = 0,
            kept = 0,
            digest = 0,
            total = 0,
            offeredBytes = 0;
          let pullBacking = 0,
            spanBacking = 0,
            nesting = 0,
            pending = 0;
          const maxSample = (max: ReturnType<typeof sample>, current: ReturnType<typeof sample>) => ({
            heapUsed: Math.max(max.heapUsed, current.heapUsed),
            arrayBuffers: Math.max(max.arrayBuffers, current.arrayBuffers),
            external: Math.max(max.external, current.external),
          });
          let peak = sample();
          let livePeak = { heapUsed: 0, arrayBuffers: 0, external: 0 };
          const takeSample = (collect = false) => {
            peak = maxSample(peak, sample());
            if (collect) {
              gc?.();
              gc?.();
              const live = sample();
              livePeak = maxSample(livePeak, live);
              if (baseline !== undefined) {
                const fixtureBytes = 4 * Math.max(pullBacking, 8208) + 4 * spanBacking + 128 * nesting;
                expect(live.heapUsed - baseline.heapUsed, "live JS heap during traversal").toBeLessThan(
                  5 * MiB + fixtureBytes,
                );
                expect(live.arrayBuffers - baseline.arrayBuffers, "live backing buffers during traversal").toBeLessThan(
                  2 * MiB + fixtureBytes,
                );
                expect(live.external - baseline.external, "live external memory during traversal").toBeLessThan(
                  6 * MiB + fixtureBytes,
                );
              }
            }
          };
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const source = Stream.fromEffectRepeat(
            Effect.suspend(() => {
              const next = pieces.next();
              if (next.done) return Cause.done();
              const chunk = encodePiece(next.value);
              pulled++;
              total += chunk.length;
              if (proof && pulled % 1024 === 0) takeSample(pulled % 8192 === 0);
              return Effect.succeed(chunk);
            }),
          );
          const fiber = yield* ingestObserved(
            source,
            {
              write: (record) =>
                Effect.gen(function* () {
                  const index = Number(record.name.split(":", 1)[0]);
                  if (index !== kept) throw new Error("Spans arrived out of order");
                  digest = step(digest, index);
                  offeredBytes += record.name.length;
                  kept++;
                  if (index === 0) {
                    writePull = pulled;
                    yield* Deferred.succeed(started, undefined);
                    yield* Deferred.await(release);
                  }
                  if (proof && kept % 1024 === 0) takeSample();
                }),
            },
            (state) => {
              pullBacking = Math.max(pullBacking, state.pullBacking);
              spanBacking = Math.max(spanBacking, state.spanBacking);
              nesting = Math.max(nesting, state.nesting);
              pending = Math.max(pending, state.pending);
            },
          ).pipe(Effect.forkChild);
          yield* Effect.raceFirst(Deferred.await(started), Fiber.join(fiber));
          expect(pulled).toBe(writePull);
          expect(kept).toBe(1);
          expect(pending).toBe(1);
          if (proof) takeSample(true);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(fiber);
          let expected = 0;
          for (let index = 0; index < count; index++) expected = step(expected, index);
          expect({ kept, digest }).toEqual({ kept: count, digest: expected });
          expect(pullBacking).toBe(8208);
          expect(spanBacking).toBeLessThanOrEqual(4 * (nameSize + 256));
          expect(nesting).toBe(Math.max(depth + 2, 7));
          expect(pending).toBe(1);
          if (proof) takeSample(true);
          return {
            total,
            kept,
            digest,
            offeredBytes,
            peak,
            livePeak,
            postGc: sample(),
            pullBacking,
            spanBacking,
            nesting,
            pending,
          };
        });
      yield* run(16, 2, 384, 12, false);
      if (proof) {
        expect(gc).toBeTypeOf("function");
        expect(process.execArgv).toEqual(
          expect.arrayContaining(["--max-old-space-size=64", "--max-semi-space-size=4", "--expose-gc"]),
        );
        gc?.();
        gc?.();
      }
      baseline = sample();
      const small = yield* run(128, 2, 384, 12, false);
      const large = yield* run(proof ? 210_000 : 1200, proof ? 4608 : 48, 384, 12, false);
      expect({
        ...large,
        total: small.total,
        kept: small.kept,
        digest: small.digest,
        offeredBytes: small.offeredBytes,
        peak: small.peak,
        livePeak: small.livePeak,
        postGc: small.postGc,
      }).toEqual(small);
      const varied = yield* run(48, 3, 4096, 80, true);
      expect(varied.spanBacking).toBeGreaterThan(small.spanBacking);
      expect(varied.nesting).toBeGreaterThan(small.nesting);
      if (proof) {
        const heapLimit = getHeapStatistics().heap_size_limit;
        expect(large.total).toBeGreaterThan(heapLimit);
        expect(large.offeredBytes).toBeGreaterThan(heapLimit);
        console.info(
          JSON.stringify({
            node: process.versions.node,
            flags: process.execArgv,
            heapLimit,
            baseline,
            small,
            large,
            varied,
          }),
        );
        // Account for the fixture's pull, span window and nesting separately from V8's
        // nursery and the test runner. Raw peaks include dead but uncollected objects.
        const fixtureBytes = 4 * small.pullBacking + 4 * small.spanBacking + 128 * small.nesting;
        for (const { peak, livePeak, postGc } of [small, large]) {
          expect(peak.heapUsed - baseline.heapUsed).toBeLessThan(28 * MiB + fixtureBytes);
          expect(peak.arrayBuffers - baseline.arrayBuffers).toBeLessThan(24 * MiB + fixtureBytes);
          expect(peak.external - baseline.external).toBeLessThan(24 * MiB + fixtureBytes);
          for (const live of [livePeak, postGc]) {
            expect(live.heapUsed - baseline.heapUsed).toBeLessThan(5 * MiB + fixtureBytes);
            expect(live.arrayBuffers - baseline.arrayBuffers).toBeLessThan(2 * MiB + fixtureBytes);
            expect(live.external - baseline.external).toBeLessThan(6 * MiB + fixtureBytes);
          }
        }
      }
    }),
  proof ? 60_000 : undefined,
);
