import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Match, Option, Queue, Stream, Tracer } from "effect";

import { Agents } from "./index.ts";
import {
  draw,
  handshake,
  hold,
  layer,
  options,
  peer,
  reasons,
  reports,
} from "./Peer.test-support.ts";

const parent = (span: Tracer.NativeSpan) => Option.getOrThrow(span.parent).spanId;
const exit = (span: Tracer.NativeSpan) =>
  Match.valueTags(span.status, {
    Started: () => expect.fail("span still open"),
    Ended: ({ exit }) => exit._tag,
  });

it.effect.prop(
  "S1 spans belong to the caller and report only the turn facts",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const cases = reasons.flatMap((stopReason) =>
        reports(n).map((report) => ({ ...report, stopReason })),
      );
      for (const enabled of [true, false]) {
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const p = peer(n, [
          ...handshake(n),
          ...cases.map(({ fields, stopReason }) => ({
            stopReason,
            ...fields,
            _meta: { message: `message-${n}` },
          })),
          "reject",
          { stopReason: `failure-${n}` },
        ]);
        const { id, ends } = yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const prompt = agents.prompt(id, { text: `prompt-${n}${text}` });
          const ends = yield* Effect.forEach(cases, () => prompt);
          yield* Effect.flip(prompt);
          yield* Effect.flip(prompt);
          yield* agents.close(id);
          yield* Effect.flip(prompt);
          return { id, ends };
        }).pipe(
          Effect.withSpan("caller"),
          Effect.withTracerEnabled(enabled),
          Effect.provideService(Tracer.Tracer, tracer),
          Effect.provide(layer({ first: p.row })),
        );
        if (!enabled) {
          expect(spans).toStrictEqual([]);
          continue;
        }
        const named = (name: string) => spans.filter((s) => s.name === name);
        const prompts = named("agents.prompt");
        const turns = named("agents.turn");
        expect(named("agents.open")).toHaveLength(1);
        expect(named("agents.close")).toHaveLength(1);
        expect(prompts).toHaveLength(cases.length + 3);
        expect(turns).toHaveLength(cases.length + 2);
        for (const call of [...named("agents.open"), ...prompts, ...named("agents.close")]) {
          expect(parent(call)).toBe(named("caller")[0]?.spanId);
        }
        expect(prompts.map(exit)).toStrictEqual([
          ...cases.map(() => "Success"),
          "Failure",
          "Failure",
          "Failure",
        ]);
        expect(turns.map(exit)).toStrictEqual([
          ...cases.map(() => "Success"),
          "Failure",
          "Failure",
        ]);
        for (const [i, turn] of turns.entries()) {
          expect(parent(turn)).toBe(prompts[i]?.spanId);
          const attrs = turn.attributes;
          expect(attrs.get("gen_ai.operation.name")).toBe("invoke_agent");
          expect(attrs.get("gen_ai.conversation.id")).toBe(id);
          const end = ends[i];
          if (end) {
            expect(attrs.get("kalfa.agents.turn.id")).toBe(end.turn);
            expect(attrs.get("gen_ai.response.finish_reasons")).toStrictEqual([
              cases[i]?.stopReason,
            ]);
          }
          const tokens = cases[i]?.tokens;
          const usage = Object.fromEntries(
            [...attrs].filter(([key]) => key.startsWith("gen_ai.usage.")),
          );
          expect(usage).toStrictEqual(
            tokens
              ? {
                  "gen_ai.usage.input_tokens": tokens.input,
                  "gen_ai.usage.output_tokens": tokens.output,
                  ...(tokens.cached === null
                    ? {}
                    : { "gen_ai.usage.cache_read.input_tokens": tokens.cached }),
                }
              : {},
          );
        }
        const rendered = inspect(
          spans.map(({ name, status, attributes, events, links }) => ({
            name,
            status,
            attributes,
            events,
            links,
          })),
          { depth: null, customInspect: false, showHidden: true },
        );
        for (const marker of [
          "prompt",
          "message",
          "title",
          "failure",
          "arg",
          "env",
          "http",
          "sse",
        ]) {
          expect(rendered).not.toContain(`${marker}-${n}`);
        }
      }
    }),
);

it.effect.prop(
  "S2 each tool call has one private child span until terminal status or turn exit",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      for (const enabled of [true, false]) {
        const spans: Tracer.NativeSpan[] = [];
        const started = yield* Queue.unbounded<Tracer.NativeSpan>();
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            if (span.name === "agents.tool") Queue.offerUnsafe(started, span);
            spans.push(span);
            return span;
          },
        });
        const named = (name: string) => spans.filter((s) => s.name === name);
        const turns = [hold(), hold(), hold(), hold(), hold()];
        const p = peer(n, [...handshake(n), ...turns.map((held) => held.receive)]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          yield* agents.session(id);
          for (const [i, held] of turns.entries()) {
            const direct = i % 2 === 0;
            const input = { text: `prompt-${n}${text}` };
            const run = direct
              ? Stream.runDrain(agents.turn(id, input))
              : Effect.asVoid(agents.prompt(id, input));
            const reader = yield* Effect.forkChild(run);
            const wire = yield* held.wire;
            const call = (
              toolCallId: string,
              status: "in_progress" | "completed" = "in_progress",
            ) =>
              wire.notify({
                sessionUpdate: "tool_call",
                toolCallId,
                status,
                title: `title-${n}`,
                rawInput: { text: `input-${n}` },
                _meta: { extra: `meta-${n}` },
              });
            const progress = (toolCallId: string, status: "in_progress" | "completed" | "failed") =>
              wire.notify({
                sessionUpdate: "tool_call_update",
                toolCallId,
                status,
                rawOutput: [`output-${n}`],
              });
            wire.notify({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: `message-${n}` },
            });
            wire.notify({
              sessionUpdate: "plan",
              entries: [{ content: `plan-${n}`, priority: "high", status: "pending" }],
            });
            progress("orphan", "completed");
            call("a");
            call("b");
            progress("a", "in_progress");
            progress("a", "in_progress");
            call("c", "completed");
            if (enabled) {
              const a = yield* Queue.take(started);
              const b = yield* Queue.take(started);
              yield* Queue.take(started);
              expect([a.status._tag, b.status._tag]).toStrictEqual(["Started", "Started"]);
            }
            progress("a", "completed");
            progress("b", "failed");
            progress("a", "completed");
            call("a", "completed");
            call("d");
            if (enabled) yield* Queue.take(started);
            const tools = named("agents.tool").slice(i * 4);
            if (enabled)
              expect(tools.map((s) => s.status._tag)).toStrictEqual([
                "Ended",
                "Ended",
                "Ended",
                "Started",
              ]);
            if (i === 4) {
              yield* Fiber.interrupt(reader);
            } else {
              wire.respond(i < 2 ? { stopReason: "end_turn" } : "reject");
              if (i < 2) yield* Fiber.join(reader);
              else yield* Effect.flip(Fiber.join(reader));
            }
            if (!enabled) continue;
            const turn = named("agents.turn")[i];
            if (!turn) return expect.fail("missing turn");
            expect(parent(turn)).toBe(
              (direct ? named("caller")[0] : named("agents.prompt")[Math.floor(i / 2)])?.spanId,
            );
            expect(exit(turn)).toBe(i < 2 ? "Success" : "Failure");
            expect(tools.map((tool) => Object.fromEntries(tool.attributes))).toStrictEqual(
              ["a", "b", "c", "d"].map((id) => ({
                "gen_ai.operation.name": "execute_tool",
                "gen_ai.tool.call.id": id,
              })),
            );
            for (const tool of tools) {
              expect(parent(tool)).toBe(turn.spanId);
              expect(tool.status._tag).toBe("Ended");
            }
          }
        }).pipe(
          Effect.withSpan("caller"),
          Effect.withTracerEnabled(enabled),
          Effect.provideService(Tracer.Tracer, tracer),
          Effect.provide(layer({ first: p.row })),
        );
        if (!enabled) expect(spans).toStrictEqual([]);
        else {
          expect(named("agents.session")).toHaveLength(1);
          expect(named("agents.turn")).toHaveLength(turns.length);
          expect(named("agents.tool")).toHaveLength(4 * turns.length);
          expect(named("agents.prompt")).toHaveLength(2);
          for (const span of [...named("agents.prompt"), ...named("agents.session")])
            expect(parent(span)).toBe(named("caller")[0]?.spanId);
          const rendered = inspect(
            spans.map(({ name, status, attributes, events, links }) => ({
              name,
              status,
              attributes,
              events,
              links,
            })),
            {
              depth: null,
              customInspect: false,
              showHidden: true,
              maxArrayLength: null,
              maxStringLength: null,
            },
          );
          for (const marker of [
            `prompt-${n}`,
            `prompt-${n}${text}`,
            `title-${n}`,
            `input-${n}`,
            `output-${n}`,
            `meta-${n}`,
            `message-${n}`,
            `plan-${n}`,
            `failure-${n}`,
            JSON.stringify({ text: `input-${n}` }),
            JSON.stringify([`output-${n}`]),
            JSON.stringify({ extra: `meta-${n}` }),
          ]) {
            const bytes = Buffer.from(marker);
            for (const form of [
              marker,
              bytes.toString("base64"),
              bytes.toString("base64url"),
              bytes.toString("hex"),
            ])
              expect(rendered).not.toContain(form);
          }
        }
      }
    }),
);
