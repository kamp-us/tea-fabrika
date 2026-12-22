import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Option, Tracer } from "effect";

import { normal } from "./Ledger.test-support.ts";
import { handshake, hold, options, peer, reports } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, fixture, settle, until } from "./ProgramTurn.test-support.ts";

it.effect.prop(
  "T8 ordinary inputs check fresh authority through the registered MCP server",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = hold(),
        second = hold();
      const p = peer(draw.n, [...handshake(draw.n), first.receive, second.receive]);
      const f = yield* fixture(draw, p);
      yield* f.send();
      const a = yield* first.wire;
      const client = f.clients[0]!;
      expect(p.calls[1]?.params).toMatchObject({ mcpServers: options(draw.n).servers });
      expect((yield* client.listTools()).tools.map((t) => t.name).sort()).toEqual([
        "note",
        "read",
        "second",
      ]);
      const data = { line: draw.text };
      const trace = { callId: draw.name, "claudecode/toolUseId": draw.id };
      const call = (name: string, args: Record<string, unknown> = { data }) =>
        client
          .callTool({ name, arguments: args, _meta: trace })
          .pipe(Effect.map((r) => r.structuredContent));
      for (const name of ["note", "second"]) expect(yield* call(name)).toEqual({ _tag: "taken" });
      expect(yield* call("read", {})).toEqual({ _tag: "taken", output: { count: draw.n } });
      expect(yield* call("note", { data, caller: draw.id })).toEqual({
        _tag: "refused",
        reason: "bad_input",
      });
      yield* f.send();
      a.respond(normal);
      const b = yield* second.wire;
      f.grants.call = false;
      f.grants.read = false;
      const refused = { _tag: "refused", reason: "not_allowed" };
      expect(yield* call("second")).toEqual(refused);
      expect(yield* call("read", {})).toEqual(refused);
      f.grants.call = true;
      f.grants.admit = false;
      expect(yield* call("note")).toEqual(refused);
      expect(f.messages).toEqual(
        ["note", "second"].map((_tag) => [draw.id, { _tag, data }, trace]),
      );
      expect(f.clients).toHaveLength(1);
      b.respond(normal);
      yield* until(() => f.replies.length === 2);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T8 one unlistable input prevents the whole opening",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p, false);
      yield* f.send();
      yield* until(() => f.replies.length === 1);
      expect(f.replies[0]?.outcome).toBe("refused");
      expect(f.clients).toHaveLength(0);
      expect(p.started).toHaveLength(0);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T9 private updates never reach steps, the project or spans and each turn has its own prompt parent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const first = hold();
      const p = peer(draw.n, [
        ...handshake(draw.n),
        first.receive,
        { ...normal, ...reports(draw.n)[2]!.fields },
        "reject",
      ]);
      const marker = "update-" + draw.n;
      const f = yield* Effect.gen(function* () {
        const f = yield* fixture(draw, p);
        yield* f.send();
        const a = yield* first.wire;
        yield* f.send();
        yield* until(() => f.calls.length === 2);
        yield* settle;
        const before = yield* f.history;
        a.notify({ sessionUpdate: "session_info_update", title: marker });
        a.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "answer-" + draw.n },
        });
        a.notify({ sessionUpdate: "tool_call", toolCallId: "id-1", title: "tool-title-" + draw.n });
        yield* settle;
        expect(yield* f.history).toEqual(before);
        expect(f.replies).toHaveLength(0);
        a.respond(normal);
        yield* until(() => f.calls.filter((c) => c._tag === "consume").length === 2);
        yield* f.send();
        yield* until(() => f.errors.length > 0);
        yield* until(() => f.heard.length === 3);
        yield* settle;
        return f;
      }).pipe(Effect.provide(services), Effect.provideService(Tracer.Tracer, tracer));
      const { asks, reports: told } = f.paid;
      expect(asks).toHaveLength(3);
      expect(told.length).toBeGreaterThanOrEqual(3);
      const shared = inspect([spans, yield* all(f.book), asks, told, f.heard], {
        depth: null,
        maxArrayLength: null,
        maxStringLength: null,
      });
      const local = yield* all(f.local);
      const opened = local.find((row) => row.type === "opened");
      expect(JSON.stringify(local)).toContain(marker);
      for (const secret of [
        marker,
        "answer-" + draw.n,
        "tool-title-" + draw.n,
        "prompt-" + draw.n,
        p.remote,
        "failure-" + draw.n,
        "env-" + draw.n,
        options(draw.n).folder,
        f.work.job,
        f.origin.caller,
        Object(opened?.body).session.id,
      ])
        expect(shared).not.toContain(secret);
      const turns = spans.filter((s) => s.name === "agents.turn");
      const prompts = spans.filter((s) => s.name === "agents.prompt");
      expect(prompts).toHaveLength(3);
      expect(turns.map((s) => Option.getOrThrow(s.parent).spanId)).toEqual(
        prompts.map((s) => s.spanId),
      );
      expect(turns[0]?.attributes.has("gen_ai.usage.input_tokens")).toBe(false);
      expect(turns[1]?.attributes.get("gen_ai.usage.input_tokens")).toBe(0);
      expect(f.replies.map((r) => r.outcome)).toEqual(["ended", "ended", "stuck"]);
    }),
  runs,
);
