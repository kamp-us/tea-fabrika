import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";

import { Agents, Ended, Session, SessionId, type StopReason } from "./index.ts";
import * as Memory from "./memory.ts";
import {
  draw,
  handshake,
  layer,
  options,
  peer,
  reasons,
  refused,
  reports,
} from "./Peer.test-support.ts";

const methods = ["initialize", "session/new", "session/prompt"];

it.effect.prop(
  "A1 open sends the folder and every server to an own row and returns plain data",
  draw,
  ({ n, text }) => {
    const input = options(n, `row-${text}`);
    const p = peer(n, handshake(n));
    return Effect.gen(function* () {
      const agents = yield* Agents;
      for (const harness of ["constructor", "__proto__", "toString", `missing-${text}`]) {
        expect((yield* Effect.flip(agents.open({ ...input, harness })))._tag).toBe(
          "UnknownHarness",
        );
      }
      expect(p.started).toStrictEqual([]);
      const session = yield* agents.open(input);
      expect(session).toStrictEqual({
        id: session.id,
        remote: p.remote,
        serversHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        permissions: input.permissions,
        harness: input.harness,
        folder: input.folder,
        model: { typed: null, resolved: null },
        effort: { typed: null, resolved: null },
        usage: null,
        last: null,
      });
      expect(session.id).not.toBe(p.remote);
      const encoded = Schema.fromJsonString(Session);
      expect(Schema.decodeSync(encoded)(Schema.encodeSync(encoded)(session))).toStrictEqual(
        session,
      );
      expect(p.started).toStrictEqual([input.folder]);
      expect(p.calls).toStrictEqual([
        { method: "initialize", params: expect.objectContaining({ protocolVersion: 1 }) },
        { method: "session/new", params: { cwd: input.folder, mcpServers: input.servers } },
      ]);
    }).pipe(Effect.provide(layer({ [input.harness]: p.row })));
  },
);

it.effect.prop(
  "A2 route each prompt once to its own session, even when remote ids coincide",
  draw,
  ({ n, text }) => {
    const prompts = ["", text, `雪\n${text}`];
    const replies = prompts.map(() => ({ stopReason: "max_tokens" }));
    const a = peer(n, [...handshake(n), ...replies]);
    const b = peer(n, [...handshake(n), { stopReason: "refusal" }]);
    const c = peer(n + 1, [...handshake(n + 1), { stopReason: "cancelled" }]);
    const script = Memory.row([
      { reason: "cancelled", tokens: null },
      { reason: "end_turn", tokens: null },
    ]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const first = yield* agents.open({ ...options(n), permissions: { _tag: "allow" } });
      const second = yield* agents.open({
        ...options(n + 1, "second"),
        servers: [],
        permissions: { _tag: "reject" },
      });
      const third = yield* agents.open(options(n + 2, "third"));
      const x = yield* agents.open(options(n, "script"));
      const y = yield* agents.open(options(n + 1, "script"));
      expect(new Set([x.id, y.id, first.id, second.id, third.id]).size).toBe(5);
      const turns = [];
      const send = Effect.fnUntraced(function* (id: SessionId, value: string, reason: StopReason) {
        const end = yield* agents.prompt(id, { text: value });
        expect(end.reason).toBe(reason);
        return end.turn;
      });
      turns.push(yield* send(second.id, text, "refusal"));
      turns.push(yield* send(third.id, text, "cancelled"));
      yield* agents.close(second.id);
      for (const value of prompts) turns.push(yield* send(first.id, value, "max_tokens"));
      turns.push(
        yield* send(x.id, text, "cancelled"),
        yield* send(x.id, text, "end_turn"),
        yield* send(y.id, text, "cancelled"),
      );
      expect(new Set(turns).size).toBe(turns.length);
      expect(yield* Effect.flip(agents.prompt(x.id, { text }))).toMatchObject({
        _tag: "HarnessFailed",
        operation: "prompt",
      });
      const request = (sessionId: string, value: string) => ({
        method: "session/prompt",
        params: { sessionId, prompt: [{ type: "text", text: value }] },
      });
      expect(a.calls.slice(2)).toStrictEqual(prompts.map((value) => request(a.remote, value)));
      expect(b.calls.slice(2)).toStrictEqual([request(b.remote, text)]);
      expect(c.calls.slice(2)).toStrictEqual([request(c.remote, text)]);
      expect(b.calls[1]?.params).toStrictEqual({ cwd: options(n + 1).folder, mcpServers: [] });
    }).pipe(Effect.provide(layer({ first: a.row, second: b.row, third: c.row, script })));
  },
);

it.effect.prop(
  "A3 end preserves each stop reason and the reported counts, including zero and unknown",
  draw,
  ({ n, text }) => {
    const cases = reasons.flatMap((reason) =>
      reports(n).map(({ tokens, fields }) => ({
        reason,
        tokens,
        reply: { stopReason: reason, ...fields, _meta: { extra: n } },
      })),
    );
    const p = peer(n, [...handshake(n), ...cases.map((c) => c.reply)]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      for (const harness of ["first", "memory"]) {
        const session = yield* agents.open(options(n, harness));
        for (const { reason, tokens } of cases) {
          const end = yield* agents.prompt(session.id, { text });
          expect(Schema.is(Ended)(end)).toBe(true);
          expect(end).toStrictEqual({
            _tag: "ended",
            turn: end.turn,
            reason,
            answer: null,
            usage: { tokens },
          });
        }
      }
    }).pipe(Effect.provide(layer({ first: p.row, memory: Memory.row(cases) })));
  },
);

it.effect.prop(
  "A4 failure at any stage stops the exchange with one typed error",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = options(n);
      const failed = yield* Agents.use((a) => a.open(input)).pipe(
        Effect.provide(layer({ first: refused })),
        Effect.flip,
      );
      expect(failed).toMatchObject({ _tag: "HarnessFailed", operation: "start" });
      const init = { protocolVersion: 1 };
      const valid = { inputTokens: n, outputTokens: n + 1 };
      const badUsage = [
        {},
        { inputTokens: n },
        { outputTokens: n },
        { ...valid, inputTokens: "wrong" },
        { ...valid, outputTokens: null },
        { ...valid, inputTokens: -n },
        { ...valid, outputTokens: n + 0.5 },
        { ...valid, cachedReadTokens: -n },
        { ...valid, cachedReadTokens: n + 0.5 },
      ];
      const cases = [
        ...(["reject", "eof", { protocolVersion: 1 + n }, {}] as const).map(
          (reply) => ({ operation: "initialize", replies: [reply] }) as const,
        ),
        ...(["reject", "eof", {}, { sessionId: n }, { sessionId: "" }] as const).map(
          (reply) => ({ operation: "open", replies: [init, reply] }) as const,
        ),
        ...(
          [
            "reject",
            "eof",
            {},
            { stopReason: `bad-${text}` },
            ...badUsage.map((usage) => ({ stopReason: "end_turn", usage })),
          ] as const
        ).map((reply) => ({ operation: "prompt", replies: [...handshake(n), reply] }) as const),
      ];
      for (const { operation, replies } of cases) {
        const p = peer(n, replies);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const failure =
            operation === "prompt"
              ? yield* Effect.flip(agents.prompt((yield* agents.open(input)).id, { text }))
              : yield* Effect.flip(agents.open(input));
          expect(failure).toMatchObject({ _tag: "HarnessFailed", operation });
          expect(p.calls.map((c) => c.method)).toStrictEqual(methods.slice(0, replies.length));
          if (operation !== "prompt") expect(p.released).toStrictEqual([input.folder]);
        }).pipe(Effect.provide(layer({ first: p.row })));
        expect(p.released).toStrictEqual([input.folder]);
      }
    }),
);

it.effect.prop(
  "A5 lifetime releases failed, interrupted and closed sessions once and isolates layers",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = options(n);
      const p = peer(n, handshake(n));
      const q = peer(n, [...handshake(n), { stopReason: "end_turn" }]);
      const stalled = peer(n, ["wait"]);
      const bad = peer(n, ["reject"]);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const missing = Effect.fnUntraced(function* (id: SessionId) {
          expect((yield* Effect.flip(agents.prompt(id, { text })))._tag).toBe("NoSession");
        });
        const a = yield* agents.open(input);
        const b = yield* agents.open(options(n, "other"));
        yield* missing(SessionId.make(`unknown-${n}`));
        const foreign = yield* Agents.use((other) => other.prompt(a.id, { text })).pipe(
          Effect.provide(layer({ first: p.row })),
          Effect.flip,
        );
        expect(foreign._tag).toBe("NoSession");
        yield* agents.close(a.id);
        yield* agents.close(a.id);
        yield* missing(a.id);
        expect(p.released).toStrictEqual([input.folder]);
        yield* Effect.flip(agents.open(options(n, "bad")));
        expect(bad.released).toStrictEqual([input.folder]);
        const opening = yield* Effect.forkChild(agents.open(options(n, "stalled")));
        yield* stalled.waiting;
        yield* Fiber.interrupt(opening);
        expect(stalled.released).toStrictEqual([input.folder]);
        expect(q.released).toStrictEqual([]);
        expect((yield* agents.prompt(b.id, { text })).reason).toBe("end_turn");
      }).pipe(
        Effect.provide(layer({ first: p.row, other: q.row, stalled: stalled.row, bad: bad.row })),
      );
      for (const row of [p, q, stalled, bad]) {
        expect(row.started).toStrictEqual([input.folder]);
        expect(row.released).toStrictEqual([input.folder]);
        expect(row.cancelled).toStrictEqual([input.folder]);
      }
    }),
);
