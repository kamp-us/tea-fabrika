import { expect } from "@effect/vitest";
import { Effect, Stream, Tracer } from "effect";
import * as Telemetry from "./index.ts";
import type { FinishedSpan } from "./index.ts";

const rawNumber = (decimal: string): unknown => Reflect.apply(Reflect.get(JSON, "rawJSON"), JSON, [decimal]);

export const bytes = (text: string) => new TextEncoder().encode(text);
export const opening = '{"resourceSpans":[{"scopeSpans":[{"spans":[';
export const closing = "]}]}]}";
export const traceId = "0123456789abcdef0123456789abcdef";
export const spanId = "0123456789abcdef";
export const wireSpan = (name: string) => ({
  name,
  traceId,
  spanId,
  startTimeUnixNano: "1",
  endTimeUnixNano: "2",
});

export const fixture = (mark: string, tick: bigint, noise: boolean) => {
  const otherTrace = "abcdef0123456789abcdef0123456789";
  const keyValue = (key: string, value: object) => ({ key, value });
  const attrs = [
    keyValue("safe", { stringValue: mark }),
    keyValue("__proto__", { boolValue: true }),
    keyValue("hidden", { stringValue: "<redacted>" }),
    keyValue("count", { intValue: "42" }),
    keyValue("rounded", { intValue: "9007199254740993" }),
    keyValue("decimal", { doubleValue: 2.5 }),
    keyValue("not-finite", { doubleValue: "Infinity" }),
    keyValue("blob", { bytesValue: "AA==" }),
    keyValue("map", { kvlistValue: { values: [keyValue("nested", { boolValue: false })] } }),
    keyValue("empty", { arrayValue: {} }),
    keyValue("same", { arrayValue: { values: [{ intValue: "3" }, { doubleValue: 4 }] } }),
    keyValue("mixed", { arrayValue: { values: [{ stringValue: mark }, { boolValue: true }] } }),
    keyValue("nested", { arrayValue: { values: [{ arrayValue: {} }] } }),
  ];
  const expectedAttrs = {
    safe: mark,
    ["__proto__"]: true,
    hidden: "<redacted>",
    count: 42,
    decimal: 2.5,
    empty: [],
    same: [3, 4],
  };
  const kinds = ["internal", "internal", "server", "client", "producer", "consumer"] as const;
  const expected: Array<FinishedSpan> = [];
  const texts = kinds.map((kind, index) => {
    const name = `${mark} 🧪 " \\ ${index}`;
    const id = (0xfedcba9876543210n + BigInt(index)).toString(16);
    const time = tick + BigInt(index);
    const sampled = index % 2 === 0;
    const status = index === 2 ? 2 : index === 3 ? 1 : 0;
    const interrupted = index === 4;
    const flags = index === 5 ? undefined : sampled ? 769 : 768;
    const parentSpanId = index === 0 ? undefined : index === 1 ? "" : spanId.toUpperCase();
    const events = [
      {
        name: "exception",
        timeUnixNano: time.toString(),
        attributes: [
          ...attrs,
          ...["type", "message", "stacktrace"].map((key) =>
            keyValue(`exception.${key}`, { stringValue: `raw-${mark}` }),
          ),
        ],
      },
      { name: mark, timeUnixNano: (time + 1n).toString(), attributes: attrs },
    ];
    const links = [
      { traceId: otherTrace.toUpperCase(), spanId, flags: 513, traceState: `raw-${mark}`, attributes: attrs },
      { traceId, spanId, attributes: attrs },
    ];
    expected.push({
      name,
      traceId,
      spanId: id,
      kind,
      sampled,
      parent: parentSpanId ? { traceId, spanId, sampled } : null,
      startTimeUnixNano: time,
      endTimeUnixNano: time + 2n,
      attributes: {
        ...expectedAttrs,
        ...(status === 2 ? { "error.type": "Declared" } : interrupted ? { "effect.fiber.interrupted": true } : {}),
      },
      events: [
        { name: "exception", timeUnixNano: time, attributes: expectedAttrs },
        { name: mark, timeUnixNano: time + 1n, attributes: expectedAttrs },
      ],
      links: [
        { traceId: otherTrace, spanId, sampled: true, attributes: expectedAttrs },
        { traceId, spanId, sampled: false, attributes: expectedAttrs },
      ],
      outcome: { _tag: status === 2 ? "failure" : interrupted ? "interruption" : "success" },
    });
    return JSON.stringify({
      name,
      traceId: noise ? traceId.toUpperCase() : traceId,
      spanId: noise ? id.toUpperCase() : id,
      parentSpanId,
      kind: index === 0 ? undefined : index,
      flags,
      startTimeUnixNano: index % 2 === 0 ? rawNumber(time.toString()) : time.toString(),
      endTimeUnixNano: index % 2 === 0 ? (time + 2n).toString() : rawNumber(`${time + 2n}0e-1`),
      status: index === 0 ? undefined : { code: status, message: `raw-${mark}` },
      attributes: [
        ...attrs,
        ...(status === 2 ? [keyValue("error.type", { stringValue: "Declared" })] : []),
        ...(interrupted ? [keyValue("effect.fiber.interrupted", { boolValue: true })] : []),
      ],
      events,
      links,
      traceState: `raw-${mark}`,
    });
  });
  const path = `"scopeSpans":[{"spans":[]},{"sp\\u0061ns":[${texts.slice(0, 2)}],"scope":{"spans":[false]}},{"spans":[${texts.slice(2, 4)}]}]`;
  const meta = '"resource":{"scopeSpans":[false],"attributes":[{"value":1e-3}]}';
  return {
    expected,
    encoded: bytes(
      `{"resource\\u0053pans":[{}, {${noise ? `${meta},${path}` : `${path},${meta}`}},{"scopeSpans":[{}, {"spans":[${texts.slice(4)}]}]}]}`,
    ),
  };
};

export const partitions = (input: Uint8Array, sizes: ReadonlyArray<number>) => {
  const chunks: Array<Uint8Array> = [new Uint8Array()];
  for (let at = 0, i = 0; at < input.length; i++) {
    const size = sizes[i % sizes.length]!;
    chunks.push(input.subarray(at, at + size));
    at += size;
  }
  chunks.push(new Uint8Array());
  return chunks;
};

export const observeTracer = () => {
  const spans: Array<Tracer.Span> = [];
  const active = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  return { active, spans };
};

export const ingestBytes = (chunks: ReadonlyArray<Uint8Array>, store: Telemetry.Store) => {
  expect(Telemetry.ingest, "Telemetry.ingest handles OTLP bytes").toBeTypeOf("function");
  return Telemetry.ingest(Stream.fromArrays(...chunks.map((chunk) => [chunk])), store);
};

export const depth = { arbitrary: { runs: process.env.KALFA_QUALITY_VITEST_DEPTH === "full" ? 200 : 50, seed: 2227 } };

export const measure = (chunks: ReadonlyArray<Uint8Array>, store: Telemetry.Store) =>
  Effect.gen(function* () {
    const { active, spans } = observeTracer();
    const exit = yield* ingestBytes(chunks, store).pipe(Effect.exit, Effect.withTracer(active));
    return { exit, spans };
  });

export const malformedFiles = (mark: string, number: number) => {
  const good = JSON.stringify(wireSpan(mark));
  const invalidSpans = [
    "null",
    ...[
      { traceId: undefined },
      { spanId: undefined },
      { traceId: "0".repeat(32) },
      { spanId: "0".repeat(16) },
      { traceId: `!${mark}` },
      { parentSpanId: mark },
      { links: [null] },
      { links: [{ traceId, spanId: mark }] },
      { links: [{ traceId, spanId, flags: "1" }] },
      { kind: "1" },
      { kind: 6 },
      { flags: -1 },
      { flags: "1" },
      { status: { code: 3 } },
      { status: { code: "2" } },
      { startTimeUnixNano: undefined },
      { startTimeUnixNano: "18446744073709551616" },
      { startTimeUnixNano: rawNumber("1e99999999") },
      { startTimeUnixNano: rawNumber("1.1") },
      { startTimeUnixNano: -1 },
      { endTimeUnixNano: mark },
      { events: [{ timeUnixNano: "2" }] },
      { attributes: [{ key: mark, value: { stringValue: false } }] },
      { attributes: [false] },
      { attributes: [{ key: mark, value: { arrayValue: { values: [null] } } }] },
    ].map((bad) => JSON.stringify({ ...wireSpan(mark), ...bad })),
  ];
  const envelope = opening + good + closing;
  const early = [
    "",
    "[]",
    '{"resourceSpans":null}',
    '{"resourceSpans":[false]}',
    '{"resourceSpans":[{"scopeSpans":{}}]}',
    '{"resourceSpans":[{"scopeSpans":[false]}]}',
    '{"resourceSpans":[{"scopeSpans":[{"spans":false}]}]}',
    '{"resourceMetrics":[]}',
    '{"resourceLogs":[]}',
    '{"skip":[[1,]]}',
    `{"${mark}":[01]}`,
    '{"skip":1e+}',
    '{"skip":"\\q"}',
    '{"skip":"\\u0Z00"}',
    ...invalidSpans.map((bad) => opening + bad + "," + good + closing),
  ];
  const suffixes = [
    ...invalidSpans.map((bad) => "," + bad + "," + good + closing),
    "",
    "," + closing,
    " " + good + closing,
    closing + ` ${mark}`,
    closing + " {}",
    '] ,"sp\\u0061ns":[] }]}]}',
    ']}],"scopeSpans":[] }]}',
    ']}]}],"resourceSpans":[]}',
    `]}]}],"ignored":{"safe":${number},"bad":[true false]}}`,
    ']}]}],"ignored":"\\bad\\q"}',
  ];
  const encoded = (text: string, tail: number[]) => Uint8Array.of(...bytes(text), ...tail);
  return [
    ...early.map((text) => ({ bad: bytes(text), kept: 0 })),
    ...suffixes.map((tail) => ({ bad: bytes(opening + good + tail), kept: 1 })),
    { bad: encoded(envelope, [0xff]), kept: 1, reason: "utf8" },
    { bad: encoded(envelope, [0xf0, 0x9f]), kept: 1, reason: "utf8" },
    { bad: encoded('{"ignored":"', [0xff]), kept: 0, reason: "utf8" },
  ];
};
