import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Match, Option, Queue, Schema, Stream, Tracer } from "effect";

import { Agents, Session, TurnId, type Permissions } from "./index.ts";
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

const expectPrivate = (rendered: string, markers: ReadonlyArray<string>) => {
  for (const marker of markers) {
    const bytes = Buffer.from(marker);
    for (const form of [
      marker,
      bytes.toString("base64"),
      bytes.toString("base64url"),
      bytes.toString("hex"),
    ])
      expect(rendered).not.toContain(form);
  }
};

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
        const turns = [hold(), hold(), hold(), hold(), hold(), hold()];
        const p = peer(n, [...handshake(n), ...turns.map((held) => held.receive)]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          yield* agents.session(id);
          for (const [i, held] of turns.entries()) {
            const direct = i % 2 === 0;
            const input = { text: `prompt-${n}${text}` };
            const ids = yield* Queue.unbounded<TurnId>();
            const run = direct
              ? agents.turn(id, input).pipe(
                  Stream.tap((item) => Queue.offer(ids, item.turn)),
                  Stream.runDrain,
                )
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
            if (i >= 4) {
              yield* Fiber.interrupt(reader);
              wire.respond({ stopReason: "cancelled" });
            } else {
              const requested = direct ? yield* Queue.take(ids) : undefined;
              if (requested) yield* agents.cancel(id, requested);
              wire.respond(i < 2 ? { stopReason: "cancelled" } : "reject");
              if (i < 2) yield* Fiber.join(reader);
              else yield* Effect.flip(Fiber.join(reader));
              if (requested) yield* agents.cancel(id, requested);
              expect(p.notifications).toHaveLength(i < 2 ? 1 : 2);
            }
            if (!enabled) continue;
            const turn = named("agents.turn")[i];
            if (!turn) return expect.fail("missing turn");
            expect(parent(turn)).toBe(
              (direct ? named("caller")[0] : named("agents.prompt")[Math.floor(i / 2)])?.spanId,
            );
            expect(turn.attributes.get("gen_ai.response.finish_reasons")).toStrictEqual(
              i < 2 ? ["cancelled"] : undefined,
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
          expect(named("agents.prompt")).toHaveLength(3);
          expect(
            spans
              .filter((span) => span.attributes.has("kalfa.agents.cancel_requested"))
              .map((span) => [span.spanId, span.attributes.get("kalfa.agents.cancel_requested")]),
          ).toStrictEqual([0, 2, 4, 5].map((i) => [named("agents.turn")[i]?.spanId, true]));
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
          expectPrivate(rendered, [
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
          ]);
        }
      }
    }),
);

it.effect.prop(
  "S3 only the first reader owns the turn span and its private tool calls",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      for (const enabled of [true, false]) {
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, { stopReason: "failure-" + n }]);
        const input = { id: TurnId.make("turn-" + n), text: "private-" + n + text };
        const direct = n % 2 === 0;
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const stream = Stream.runDrain(agents.turn(id, input));
          const prompt = Effect.asVoid(agents.prompt(id, input));
          const first = yield* Effect.forkChild(direct ? stream : prompt, {
            startImmediately: true,
          });
          const wire = yield* held.wire;
          const join = yield* Effect.forkChild(direct ? prompt : stream, {
            startImmediately: true,
          });
          wire.notify({ sessionUpdate: "tool_call", title: "tool-" + n, toolCallId: String(n) });
          yield* agents.cancel(id, input.id);
          wire.respond({
            stopReason: "end_turn",
            usage: { inputTokens: n, outputTokens: 0, totalTokens: n },
          });
          yield* Fiber.join(first);
          yield* Fiber.join(join);
          yield* stream;
          yield* Effect.flip(agents.prompt(id, { ...input, text: "changed-" + n }));
          const failed = agents.prompt(id, { ...input, id: TurnId.make("failed-" + n) });
          yield* Effect.flip(failed);
          yield* Effect.flip(failed);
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
        const turns = named("agents.turn");
        expect(turns.map(exit)).toStrictEqual(["Success", "Failure"]);
        const [turn] = turns;
        if (!turn) return expect.fail("missing turn");
        expect(parent(turn)).toBe(named(direct ? "caller" : "agents.prompt")[0]?.spanId);
        expect(named("agents.tool").map(parent)).toStrictEqual([turn.spanId]);
        expect(Object.fromEntries(turn.attributes)).toMatchObject({
          "kalfa.agents.turn.id": input.id,
          "gen_ai.response.finish_reasons": ["end_turn"],
          "gen_ai.usage.input_tokens": n,
          "gen_ai.usage.output_tokens": 0,
          "kalfa.agents.cancel_requested": true,
        });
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
        for (const marker of ["private", "changed", "tool", "failure"])
          expect(rendered).not.toContain(marker + "-" + n);
      }
    }),
);

it.effect.prop("M7 turn spans report only resolved choices at dispatch", draw, ({ n, text }) =>
  Effect.gen(function* () {
    for (const enabled of [true, false]) {
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const name = "label-" + n;
      const model = {
        id: "private-" + n,
        type: "select",
        name,
        category: "model",
        currentValue: "default-" + n,
        options: [{ name, value: "typed-" + n + text }],
      } as const;
      const effort = {
        ...model,
        id: "e" + n,
        category: "thought_level",
        currentValue: "level-" + n,
      };
      const held = hold();
      const reply = { stopReason: "end_turn" };
      const p = peer(n, [
        { protocolVersion: 1 },
        { sessionId: "remote-" + n, configOptions: [model, effort] },
        { configOptions: [model, effort] },
        reply,
        held.receive,
        ({ respond, notify }) => {
          notify({
            sessionUpdate: "config_option_update",
            configOptions: [{ ...model, options: [], currentValue: "fallback-" + n }],
          });
          respond(reply);
        },
        ({ respond, notify }) => {
          notify({ sessionUpdate: "config_option_update", configOptions: [] });
          respond(reply);
        },
        reply,
      ]);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const { id } = yield* agents.open({ ...options(n), effort: "typed-" + n + text });
        yield* agents.session(id);
        const run = agents.prompt(id, { text });
        yield* run;
        const pending = yield* Effect.forkChild(agents.set(id, { model: "typed-" + n + text }));
        const wire = yield* held.wire;
        const prompt = agents.prompt(id, { text, id: TurnId.make("turn-" + n) });
        const next = yield* Effect.forkChild(prompt, { startImmediately: true });
        yield* Effect.yieldNow;
        wire.respond({
          configOptions: [
            { ...model, currentValue: "resolved-" + n },
            { ...effort, currentValue: "new-" + n },
          ],
          _meta: { name },
        });
        yield* Fiber.join(pending);
        expect(yield* Fiber.join(next)).toStrictEqual(yield* prompt);
        yield* run;
        yield* run;
        expect(
          yield* Effect.flip(agents.set(id, { effort: "rejected-" + n + text })),
        ).toMatchObject({ _tag: "NotOffered" });
      }).pipe(
        Effect.withSpan("caller"),
        Effect.withTracerEnabled(enabled),
        Effect.provideService(Tracer.Tracer, tracer),
        Effect.provide(layer({ first: p.row })),
      );
      expect(p.calls).toHaveLength(8);
      if (!enabled) {
        expect(spans).toStrictEqual([]);
        continue;
      }
      const named = (name: string) => spans.filter((span) => span.name === name);
      expect(named("agents.set").map(exit)).toStrictEqual(["Success", "Failure"]);
      const keys = ["gen_ai.request.model", "kalfa.agents.effort"];
      const choices = (span: Tracer.NativeSpan) =>
        Object.fromEntries([...span.attributes].filter(([key]) => keys.includes(key)));
      expect(named("agents.turn").map(choices)).toStrictEqual([
        { "gen_ai.request.model": "default-" + n, "kalfa.agents.effort": "level-" + n },
        { "gen_ai.request.model": "resolved-" + n, "kalfa.agents.effort": "new-" + n },
        { "gen_ai.request.model": "fallback-" + n },
        {},
      ]);
      for (const span of spans)
        if (span.name !== "agents.turn") expect(choices(span)).toStrictEqual({});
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
      for (const marker of ["typed", "rejected", "private", "label"])
        expect(rendered).not.toContain(marker + "-" + n);
    }
  }),
);

it.effect.prop(
  "R8 restore the permission rule and keep private data out of spans and errors",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const rules: ReadonlyArray<Permissions> = [
        { _tag: "allow" },
        { _tag: "reject" },
        { _tag: "ask", within: Duration.millis(n) },
        { _tag: "ask", within: Duration.infinity },
      ];
      const codec = Schema.fromJsonString(Session);
      const serverValues = [`arg-${n}`, `env-${n}`, `http-${n}`, `sse-${n}`];
      const turnValues = [`replay-${n}`, `prompt-${n}`, `tool-${n}`, `yes-${n}`, `no-${n}`];
      for (const permissions of rules) {
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const input = { ...options(n), permissions, model: "word-" + n + text };
        const offers = {
          configOptions: [
            {
              id: "config-" + n,
              type: "select",
              category: "model",
              currentValue: "resolved-" + n,
              options: [{ value: input.model }],
            },
          ],
        };
        const first = peer(n, [
          { protocolVersion: 1 },
          { sessionId: "remote-" + n, ...offers },
          offers,
        ]);
        const init = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
        const held = hold();
        const next = peer(n, [
          init,
          ({ notify, respond }) => {
            notify({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "replay-" + n },
            });
            respond(offers);
          },
          offers,
          held.receive,
        ]);
        const failed = peer(n, [init, ({ reject }) => reject(-32603)]);
        const failure = yield* Effect.gen(function* () {
          const opened = yield* Agents.use((a) => a.open(input)).pipe(
            Effect.provide(layer({ first: first.row })),
          );
          const encoded = Schema.encodeSync(codec)(opened);
          expectPrivate(encoded, serverValues);
          const saved = Schema.decodeSync(codec)(encoded);
          expect(saved.permissions).toStrictEqual(permissions);
          yield* Effect.gen(function* () {
            const a = yield* Agents;
            const session = yield* a.reopen(saved, { servers: input.servers });
            const reader = yield* a.turn(session.id, { text: "prompt-" + n }).pipe(
              Stream.tap((item) =>
                "toolCall" in item &&
                "within" in permissions &&
                Duration.isFinite(permissions.within)
                  ? a.answer(session.id, item.request, "allow")
                  : Effect.void,
              ),
              Stream.runCollect,
              Effect.forkChild,
            );
            const wire = yield* held.wire;
            wire.request(n, {
              toolCall: { toolCallId: "tool-" + n },
              options: [
                { optionId: "yes-" + n, name: "yes", kind: "allow_once" },
                { optionId: "no-" + n, name: "no", kind: "reject_once" },
              ],
            });
            const [reason, optionId] = Match.valueTags(permissions, {
              allow: () => ["rule", "yes-" + n],
              reject: () => ["rule", "no-" + n],
              ask: ({ within }) =>
                Duration.isFinite(within) ? ["reply", "yes-" + n] : ["timeout", "no-" + n],
            });
            expect(yield* Queue.take(wire.responses)).toMatchObject({
              id: n,
              result: { outcome: { outcome: "selected", optionId } },
            });
            wire.respond({ stopReason: "end_turn" });
            const items = yield* Fiber.join(reader);
            expect(items.filter((item) => "optionId" in item)).toMatchObject([
              { reason, optionId },
            ]);
            const again = Schema.encodeSync(codec)(yield* a.session(session.id));
            expectPrivate(again, [...serverValues, ...turnValues]);
          }).pipe(Effect.provide(layer({ first: next.row })));
          return yield* Agents.use((a) => a.reopen(saved, input)).pipe(
            Effect.provide(layer({ first: failed.row })),
            Effect.flip,
          );
        }).pipe(Effect.withTracerEnabled(true), Effect.provideService(Tracer.Tracer, tracer));
        expect(spans.filter((span) => span.name === "agents.reopen").map(exit)).toStrictEqual([
          "Success",
          "Failure",
        ]);
        const rendered = inspect(
          {
            failure,
            spans: spans.map(({ name, status, attributes, events, links }) => ({
              name,
              status,
              attributes,
              events,
              links,
            })),
          },
          {
            depth: null,
            customInspect: false,
            showHidden: true,
            maxArrayLength: null,
            maxStringLength: null,
          },
        );
        expectPrivate(rendered, [
          ...serverValues,
          ...turnValues,
          input.model,
          `word-${n}`,
          `config-${n}`,
          `remote-${n}`,
          `failure-${n}`,
          `detail-${n}`,
        ]);
      }
    }),
);
