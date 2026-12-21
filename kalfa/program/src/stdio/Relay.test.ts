import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  Fiber,
  Redacted,
  Schema,
  Sink,
  Stdio,
  Stream,
  Tracer,
} from "effect";

import { between } from "../laws/support.test-support.ts";
import { pipe } from "./relay.ts";
import { bytes, json, peer, text } from "./Serve.test-support.ts";

const token = Arbitrary.schema(Schema.String.check(Schema.isUUID(4)));
const draw = { token, payload: Arbitrary.array(between(0, 255), { minLength: 1, maxLength: 64 }) };
const ack = json({ _tag: "accepted", link: { spanId: "abc", traceId: "def", sampled: true } });

it.effect.prop(
  "S2 copy bytes after acceptance across every acknowledgment split",
  draw,
  ({ token, payload }) =>
    Effect.gen(function* () {
      const body = bytes("🍵\n\r\nnot JSON\n");
      const suffix = new Uint8Array(payload);
      const all = [...body, ...payload];
      for (let cut = 0; cut < ack.length; cut++) {
        const link = yield* peer;
        const got: number[] = [];
        const stdout = () =>
          Sink.forEach((chunk: Uint8Array | string) =>
            Effect.gen(function* () {
              yield* Effect.yieldNow;
              got.push(...(typeof chunk === "string" ? bytes(chunk) : chunk));
            }),
          );
        const stdin = Stream.make(body.slice(0, 2), body.slice(2), suffix);
        const fiber = yield* pipe(link.socket, Redacted.make(token)).pipe(
          Effect.scoped,
          Effect.provide(Stdio.layerTest({ stdin, stdout })),
          Effect.forkChild,
        );
        expect(text(yield* link.read)).toEqual(token + "\n");
        yield* link.give(bytes(ack.slice(0, cut)));
        yield* Effect.yieldNow;
        expect(link.writes).toHaveLength(1);
        yield* link.give(bytes(ack.slice(cut) + "🍵\n\r\nnot JSON\n"), suffix);
        yield* link.ended;
        expect(link.writes.slice(1).flatMap((c) => [...c])).toEqual(all);
        yield* link.give(suffix);
        yield* link.eof;
        yield* Fiber.join(fiber);
        yield* link.closed;
        expect(link.state.readers).toBe(1);
        expect(got).toEqual([...all, ...payload]);
      }
    }),
  { arbitrary: { runs: 5 } },
);

it.effect.prop(
  "S7 refusal hides private bytes and peer close cancels stdin",
  { token },
  ({ token }) =>
    Effect.gen(function* () {
      for (const reply of ["", ack.slice(0, -1), token + "\n", json({ _tag: "other" }), ack]) {
        const link = yield* peer;
        const opened = yield* Deferred.make<void>();
        const released = yield* Deferred.make<void>();
        const stdin = Stream.fromEffect(
          Deferred.succeed(opened, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.ensuring(Deferred.succeed(released, undefined)),
          ),
        );
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (opts) => {
            const span = new Tracer.NativeSpan(opts);
            spans.push(span);
            return span;
          },
        });
        const output: unknown[] = [];
        const stdout = () =>
          Sink.forEach((s: Uint8Array | string) =>
            Effect.sync(() => {
              output.push(s);
            }),
          );
        const fiber = yield* pipe(link.socket, Redacted.make(token)).pipe(
          Effect.scoped,
          Effect.withTracer(tracer),
          Effect.provide(Stdio.layerTest({ stdin, stdout })),
          Effect.result,
          Effect.forkChild,
        );
        yield* link.read;
        yield* link.give(bytes(reply));
        if (reply === ack) yield* Deferred.await(opened);
        yield* link.eof;
        const result = yield* Fiber.join(fiber);
        yield* link.closed;
        expect(output).toEqual([]);
        if (reply === ack) {
          yield* Deferred.await(released);
          expect(result._tag).toBe("Success");
          const span = spans.find((s) => s.name === "program.mcp.pipe");
          expect(span?.links).toMatchObject([
            {
              span: { _tag: "ExternalSpan", traceId: "def", spanId: "abc", sampled: true },
              attributes: {},
            },
          ]);
          expect([...span!.attributes]).toEqual([]);
        } else {
          expect(yield* Deferred.isDone(opened)).toBe(false);
          expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "PipeRefused" } });
          expect(JSON.stringify(result)).not.toContain(token);
        }
      }
    }),
  { arbitrary: { runs: 5 } },
);
