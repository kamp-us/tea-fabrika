// F9 to F11, the spans of the remote ledger over a connection (ticket 2090): the trace crosses from the command to the app, the span log makes no span,
// and each far call ends one client span. Each half runs under its own watching tracer. They run in Node on every pull request.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import { Effect, Exit, Fiber, Layer, Option, Schema, Stream, Tracer } from "effect";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { errorTypeOf } from "../internal/spans.ts";
import { NAME_CHARS, spanText, textBetween, watching } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as LedgerMiddleware from "../LedgerMiddleware.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import type { Log } from "./internal/wire.ts";
import { Logs, serve } from "./Serve.ts";
import {
  answerTexture,
  answerValue,
  appendExits,
  commandOver,
  entriesOf,
  frameOf,
  logsOf,
  nextCall,
  rawEnd,
  sentValue,
  waitExits,
  wired,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
/** A stamp that writes the trace id of the span its append runs under, as an app's own stamp reads the caller's trace. */
class TraceId extends LedgerMiddleware.Service<TraceId>()("@kalfa/ledger/test/TraceId", {
  slot: "traceId",
}) {}

const traceIdLayer: Layer.Layer<TraceId> = LedgerMiddleware.layer(
  TraceId,
  Effect.map(
    Effect.option(Effect.currentParentSpan),
    (span) => () => Option.map(span, (each) => each.traceId),
  ),
);

/** The app's log with the trace stamp, as the app hands it to `Logs.layer`. */
const stampedApp = LedgerMiddleware.wrapRemote(TraceId).pipe(
  Layer.provide(MemoryLedger.layer()),
  Layer.provide(traceIdLayer),
);

/** The four calls, each run once to its end on `ledger`, in `stream`. */
const fourCalls = (
  ledger: RemoteLedger["Service"],
  stream: string,
  word: string,
): ReadonlyArray<{ readonly call: string; readonly run: Effect.Effect<void, unknown> }> => [
  {
    call: "append",
    run: Effect.asVoid(
      ledger.append(stream, EntryId.make(`${word}-id`), { type: `${word}Type`, body: { word } }),
    ),
  },
  { call: "read", run: Effect.asVoid(Stream.runCollect(ledger.read(stream, Revision.make(0)))) },
  { call: "wait", run: Effect.asVoid(ledger.wait(stream, Revision.make(0))) },
  { call: "streams", run: Effect.asVoid(Stream.runCollect(ledger.streams(""))) },
];

/** Both halves over a memory pair, each under its own watching tracer, for the scope. */
const watchedHalves = (log: Log, app: Layer.Layer<RemoteLedger> = MemoryLedger.layer()) =>
  Effect.gen(function* () {
    const appWatch = yield* watching;
    const commandWatch = yield* watching;
    const logs = yield* logsOf(app, MemoryLedger.layer());
    const [client, gateway] = yield* MemorySocket.pair;

    yield* Effect.forkScoped(
      serve.pipe(
        Effect.provide(wired(gateway)),
        Effect.provideService(Logs, logs),
        Effect.withTracer(appWatch.tracer),
      ),
    );

    const ledger = yield* commandOver(client, log).pipe(Effect.withTracer(commandWatch.tracer));

    return { appWatch, commandWatch, ledger, logs };
  });

/** What F9 to F11 draw: a word every name is made of, so a span that holds a name shows it. */
const spanTexture = { word: textBetween(NAME_CHARS, 8, 16), texture: answerTexture };

/** (d) how a caller runs a call: in a span of its own, in none, or with propagation off. */
const TRACE_CASES = ["a current span", "no current span", "DisablePropagation"] as const;

const under =
  (way: (typeof TRACE_CASES)[number]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    way === "a current span"
      ? Effect.withSpan(effect, "caller")
      : way === "DisablePropagation"
        ? Effect.provideService(effect, Tracer.DisablePropagation, true)
        : effect;

const readTraceId = Schema.decodeUnknownOption(Schema.Struct({ traceId: Schema.String }));

// F9. Plant: write the call with no trace (the app's span is a root); run the app's call without the far trace as its parent.
it.effect.prop(
  "F9 the trace crosses: the app's ledger.<call> span is a child of the command's client span, in its trace, and a stamp in the app's layer writes the command's trace id; with DisablePropagation the frame carries no trace and the app's span is a root; a traceparent that is no W3C one is no trace, and the call answers as usual",
  spanTexture,
  ({ word }) =>
    Effect.gen(function* () {
      for (const way of TRACE_CASES) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { appWatch, commandWatch, ledger, logs } = yield* watchedHalves(
              "app",
              stampedApp,
            );
            const stream = `t/${word}`;

            for (const { call, run: once } of fourCalls(ledger, stream, word)) {
              yield* once.pipe(under(way), Effect.withTracer(commandWatch.tracer));

              const client = commandWatch.spans
                .filter((span) => span.name === `ledger.${call}` && span.kind === "client")
                .at(-1);
              const app = appWatch.spans.filter((span) => span.name === `ledger.${call}`).at(-1);
              const parent = Option.getOrUndefined(app?.parent ?? Option.none());

              if (way === "DisablePropagation") {
                expect(parent, `${way}, ${call}: the app's span is a root`).toBeUndefined();
              } else {
                expect(client, `${way}, ${call}: the command's client span`).toBeDefined();
                expect(
                  [parent?.traceId, parent?.spanId],
                  `${way}, ${call}: the app's span is the client span's child`,
                ).toEqual([client?.traceId, client?.spanId]);
                expect(app?.traceId, `${way}, ${call}: one trace`).toBe(client?.traceId);
              }
            }

            const [kept] = yield* Stream.runCollect(logs.app.read(stream, Revision.make(0)));
            const client = commandWatch.spans.find(
              (span) => span.name === "ledger.append" && span.kind === "client",
            );
            const stamped = Option.getOrUndefined(
              Option.map(readTraceId(kept?.metadata), (each) => each.traceId),
            );

            if (way === "DisablePropagation") {
              expect(stamped, `${way}: the stamp saw no command trace`).not.toBe(client?.traceId);
            } else {
              expect(stamped, `${way}: the stamp wrote the command's trace id`).toBe(
                client?.traceId,
              );
            }
          }),
        );
      }

      // A traceparent that is no W3C one, sent by hand: no trace, and the call answers.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const logs = yield* logsOf(MemoryLedger.layer(), MemoryLedger.layer());
          const [near, far] = yield* MemorySocket.pair;

          yield* Effect.forkScoped(
            serve.pipe(Effect.provide(wired(far)), Effect.provideService(Logs, logs)),
          );

          const client = yield* rawEnd(near);
          const withBadTrace = (value: Schema.Json) =>
            Effect.map(frameOf(value), (frame) =>
              frame.replace(
                '"params":{',
                `"params":{"_meta":{"traceparent":"00-${word}-nope-01"},`,
              ),
            );

          yield* client.sendText(yield* withBadTrace(sentValue({ _tag: "Open", log: "app" })));
          yield* client.sendText(
            yield* withBadTrace(
              sentValue({
                _tag: "Append",
                ref: 1,
                stream: `t/${word}`,
                id: word,
                entry: { type: "T", body: {} },
              }),
            ),
          );

          const answered = yield* client.next;

          expect(
            Option.map(Option.fromNullishOr(answered.value), (value) =>
              JSON.stringify(value).includes('"Success"'),
            ),
            "answered as usual",
          ).toEqual(Option.some(true));
        }),
      );
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// F10. Plant: run the app's calls with the tracer on, whatever the opening said; send the span log's calls with their trace.
it.effect.prop(
  "F10 on the span log neither half makes a ledger.* span: the command's half makes no span at all and its frames carry no traceparent, and the app's half makes none but the connection's transport.socket; on the app's log both make theirs",
  spanTexture,
  ({ word, texture }) =>
    Effect.gen(function* () {
      for (const log of ["app", "spans"] as const) {
        // Through both halves.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { appWatch, commandWatch, ledger } = yield* watchedHalves(log);

            for (const { run: once } of fourCalls(ledger, `s/${word}`, word)) {
              yield* once.pipe(Effect.withSpan("caller"), Effect.withTracer(commandWatch.tracer));
            }

            const commandNames = commandWatch.spans
              .map((span) => span.name)
              .filter((name) => name !== "caller");
            const appNames = [...new Set(appWatch.spans.map((span) => span.name))].toSorted();

            if (log === "spans") {
              expect(commandNames, "spans: the command's half makes no span").toEqual([]);
              expect(appNames, "spans: the app's half makes only the connection's span").toEqual([
                "transport.socket",
              ]);
            } else {
              expect(
                commandNames.filter((name) => name.startsWith("ledger.")).length,
                "app: four client spans",
              ).toBe(4);
              expect(
                appNames.filter((name) => name.startsWith("ledger.")).length,
                "app: the app's spans",
              ).toBeGreaterThan(0);
            }
          }),
        );

        // Against a stand-in app end: what the frames carry.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const commandWatch = yield* watching;
            const [client, gateway] = yield* MemorySocket.pair;
            const app = yield* rawEnd(gateway);
            const ledger = yield* commandOver(client, log).pipe(
              Effect.withTracer(commandWatch.tracer),
            );
            const traces: Array<string | undefined> = [];

            for (const each of appendExits(texture)) {
              const fiber = yield* Effect.forkChild(
                Effect.exit(
                  ledger.append(`s/${word}`, EntryId.make(word), { type: "T", body: {} }),
                ).pipe(Effect.withSpan("caller"), Effect.withTracer(commandWatch.tracer)),
              );
              const { call, traceparent } = yield* nextCall(app);

              traces.push(traceparent);
              yield* app.send(answerValue({ _tag: "Appended", ref: call.ref, exit: each.value }));
              yield* Fiber.join(fiber);
            }

            if (log === "spans") {
              expect(
                traces.filter((each) => each !== undefined),
                "spans: no frame carries a traceparent",
              ).toEqual([]);
              expect(
                commandWatch.spans.filter((span) => span.name !== "caller"),
                "spans: no span",
              ).toEqual([]);
            } else {
              expect(
                traces.filter((each) => each === undefined),
                "app: every call's frame carries a traceparent",
              ).toEqual([]);
            }
          }),
        );
      }
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

/** The span attributes every client span has. */
const rpcOf = (call: string) => ({
  "rpc.system.name": "kalfa_transport",
  "rpc.method": `Ledger/${call}`,
});

// F11. Plant: name the span ledger.call; put the stream name on it.
it.effect.prop(
  "F11 each far call on the app's log ends exactly one ledger.<call> span of kind client, with rpc.system.name kalfa_transport and rpc.method Ledger/<call>, error.type set exactly when it failed (_OTHER for a defect); a read's span is open while its lines come and ends with its stream; no span holds a stream, id, type, body or metadata",
  spanTexture,
  ({ word, texture }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const [client, gateway] = yield* MemorySocket.pair;
          const app = yield* rawEnd(gateway);
          const ledger = yield* commandOver(client, "app");
          const stream = `ci/${word}-stream`;
          const entry = {
            type: `${word}Type`,
            body: { note: `${word}-body` },
            metadata: { slot: `${word}-slot` },
          };
          const clientSpans = (name: string) =>
            watch.spans.filter((span) => span.name === name && span.kind === "client");

          const expectSpan = (
            label: string,
            call: string,
            before: number,
            exit: Exit.Exit<unknown, unknown>,
          ) => {
            const spans = clientSpans(`ledger.${call}`);
            const span = spans.at(-1);

            expect(spans.length - before, `${label}: one span`).toBe(1);
            expect(span?.status._tag, `${label}: its span ended`).toBe("Ended");
            expect(
              Object.fromEntries(
                Object.keys(rpcOf(call)).map((key) => [key, span?.attributes.get(key)]),
              ),
              `${label}: the span's RPC names`,
            ).toEqual(rpcOf(call));
            expect(span?.attributes.get("error.type"), `${label}: error.type`).toBe(
              Exit.isFailure(exit) ? Option.getOrUndefined(errorTypeOf(exit.cause)) : undefined,
            );
          };

          for (const each of appendExits(texture)) {
            const before = clientSpans("ledger.append").length;
            const fiber = yield* Effect.forkChild(
              Effect.exit(ledger.append(stream, EntryId.make(`${word}-id`), entry)),
            );
            const { call } = yield* nextCall(app);

            yield* app.send(answerValue({ _tag: "Appended", ref: call.ref, exit: each.value }));
            expectSpan(`an append answered ${each.id}`, "append", before, yield* Fiber.join(fiber));
          }

          for (const each of waitExits(texture)) {
            const before = clientSpans("ledger.wait").length;
            const fiber = yield* Effect.forkChild(
              Effect.exit(ledger.wait(stream, Revision.make(0))),
            );
            const { call } = yield* nextCall(app);

            yield* app.send(answerValue({ _tag: "Waited", ref: call.ref, exit: each.value }));
            expectSpan(`a wait answered ${each.id}`, "wait", before, yield* Fiber.join(fiber));
          }

          // A read: its span is open while its lines come, and ends with the stream.
          const before = clientSpans("ledger.read").length;
          const open: Array<string> = [];
          const reading = yield* Effect.forkChild(
            Effect.exit(
              Stream.runForEach(ledger.read(stream, Revision.make(0)), () =>
                Effect.sync(() => {
                  open.push(clientSpans("ledger.read").at(-1)?.status._tag ?? "none");
                }),
              ),
            ),
          );
          const { call } = yield* nextCall(app);

          for (const line of entriesOf(texture, 2)) {
            yield* app.send(
              answerValue({ _tag: "Line", ref: call.ref, entry: { ...line, stream } }),
            );
          }

          yield* app.send(answerValue({ _tag: "Ended", ref: call.ref, exit: Exit.void }));
          expectSpan("a read", "read", before, yield* Fiber.join(reading));
          expect(open, "the read's span is open while its lines come").toEqual([
            "Started",
            "Started",
          ]);

          const listedBefore = clientSpans("ledger.streams").length;
          const listing = yield* Effect.forkChild(
            Effect.exit(Stream.runCollect(ledger.streams(`ci/${word}`))),
          );
          const listed = yield* nextCall(app);

          yield* app.send(answerValue({ _tag: "Ended", ref: listed.call.ref, exit: Exit.void }));
          expectSpan("a list", "streams", listedBefore, yield* Fiber.join(listing));

          expect(
            watch.spans
              .filter((span) => span.kind === "client")
              .map(spanText)
              .filter((text) => text.includes(word)),
            "no client span holds a stream, id, type, body or metadata",
          ).toEqual([]);
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);
