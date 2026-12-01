import { Cause, Effect, Exit, Schema, Stream } from "effect";
import { Malformed } from "./ingestErrors.ts";
import type { TelemetryUnavailable } from "./ingestErrors.ts";
import { OtlpFile } from "./otlpFile.ts";
import { projectSpan } from "./otlpSpan.ts";
import type { Store } from "./store.ts";

type Retained = {
  readonly pullBacking: number;
  readonly spanBacking: number;
  readonly nesting: number;
  readonly pending: number;
};
class IngestFailed extends Schema.TaggedError<IngestFailed, { readonly brand: unique symbol }>()("IngestFailed", {}) {}

const isMalformed = Schema.is(Malformed);
const read = <A>(step: () => A) =>
  Effect.try({
    try: step,
    catch: (error) => {
      if (isMalformed(error)) return error;
      throw error;
    },
  });
const decode = (span: Uint8Array, at: number) =>
  Effect.try({
    try: () => projectSpan(span),
    catch: (error) => {
      if (Schema.isSchemaError(error) || error instanceof SyntaxError) return new Malformed({ reason: "otlp", at });
      throw error;
    },
  });

export const ingestObserved = <R>(
  otlp: Stream.Stream<Uint8Array, never, R>,
  store: Store<TelemetryUnavailable>,
  observe?: (retained: Retained) => void,
): Effect.Effect<void, Malformed | TelemetryUnavailable, R> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const file = new OtlpFile();
      let kept = 0;
      const consume = Stream.runForEachArray(
        otlp,
        Effect.fnUntraced(function* (chunks) {
          let pullBacking = 0;
          if (observe !== undefined) {
            for (const buffer of new Set(chunks.map((chunk) => chunk.buffer))) pullBacking += buffer.byteLength;
          }
          for (const chunk of chunks) {
            for (let next = 0; next < chunk.length;) {
              const parsed = yield* read(() => file.scan(chunk, next));
              next = parsed.next;
              observe?.({
                pullBacking,
                spanBacking: file.spanBacking,
                nesting: file.nesting,
                pending: parsed.span === undefined ? 0 : 1,
              });
              if (parsed.span === undefined) continue;
              const span = yield* decode(parsed.span, file.at);
              if (span === undefined) return yield* new Malformed({ reason: "otlp", at: file.at });
              yield* Effect.suspend(() => store.write(span)).pipe(Effect.withTracerEnabled(false));
              kept++;
            }
          }
        }),
      ).pipe(Effect.andThen(read(() => file.finish())));
      let original: Exit.Exit<void, Malformed | TelemetryUnavailable> | undefined;
      const traced = yield* Effect.gen(function* () {
        original = yield* Effect.exit(restore(consume));
        const success = Exit.isSuccess(original);
        yield* Effect.annotateCurrentSpan({
          "kalfa.telemetry.spans": kept,
          [success ? "kalfa.telemetry.file.size" : "kalfa.telemetry.bytes.read"]: file.at,
        });
        // OtlpTracer follows the exit's cause. Give it no caller error, even indirectly.
        if (Exit.isFailure(original)) {
          if (Cause.hasInterruptsOnly(original.cause)) return yield* Exit.interrupt();
          return yield* new IngestFailed();
        }
      }).pipe(Effect.withSpan("telemetry.ingest"), Effect.exit);
      return yield* original ?? Effect.orDie(traced);
    }),
  );

/** Read one OTLP JSON trace file and write each finished span to the supplied store. */
export const ingest = <R>(otlp: Stream.Stream<Uint8Array, never, R>, store: Store<TelemetryUnavailable>) =>
  ingestObserved(otlp, store);
