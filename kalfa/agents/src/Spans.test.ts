import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Match, Option, Tracer } from "effect";

import { Agents } from "./index.ts";
import { draw, handshake, layer, options, peer, reasons, reports } from "./Peer.test-support.ts";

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
