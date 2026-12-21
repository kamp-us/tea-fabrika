import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Schema, Stream } from "effect";

import {
  Agents,
  applyUpdate,
  Ended,
  Session,
  SessionId,
  startSession,
  type Update,
} from "./index.ts";
import * as Memory from "./memory.ts";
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

const usage = (used: number): SessionUpdate => ({
  sessionUpdate: "usage_update",
  used,
  size: used + 1,
});
const reply = { stopReason: "end_turn" };
const message = (text: string): SessionUpdate => ({
  sessionUpdate: "agent_message_chunk",
  content: { type: "text", text },
});

const updates = (n: number, text: string): SessionUpdate[] => {
  const content = { type: "text", text } as const;
  const planId = String(n);
  const entries = [{ content: text, priority: "high", status: "pending" } as const];
  const toolCallId = String(n);
  const messageId = String(n);
  const compactionId = String(n);
  return [
    { sessionUpdate: "user_message_chunk", content, _meta: { n, nested: [text] } },
    message("雪\n"),
    message(text),
    { sessionUpdate: "agent_thought_chunk", content },
    {
      sessionUpdate: "agent_message_chunk",
      content: { type: "image", data: "AQ==", mimeType: "image/png" },
    },
    { sessionUpdate: "tool_call", toolCallId, title: text, rawInput: [text, n] },
    {
      sessionUpdate: "tool_call_update",
      toolCallId,
      rawOutput: { nested: [{ text }] },
      content: [{ type: "content", content }],
      status: "completed",
    },
    { sessionUpdate: "plan", entries },
    { sessionUpdate: "plan_update", plan: { type: "items", entries, planId } },
    { sessionUpdate: "plan_removed", planId },
    { sessionUpdate: "available_commands_update", availableCommands: [] },
    { sessionUpdate: "current_mode_update", currentModeId: planId },
    {
      sessionUpdate: "config_option_update",
      configOptions: [
        {
          id: planId,
          name: text,
          type: "select",
          currentValue: planId,
          options: [{ value: planId, name: text }],
        },
      ],
    },
    { sessionUpdate: "session_info_update", title: text },
    usage(n),
    { sessionUpdate: "notice", title: `Notice ${text}`, severity: "info" },
    { sessionUpdate: "compaction_update", compactionId, status: "in_progress" },
    { sessionUpdate: "compaction_summary_chunk", compactionId, content },
    { sessionUpdate: "subagent_update", sessionId: planId, title: text },
    { sessionUpdate: "session_message", messageId, content: [content] },
    { sessionUpdate: "session_message_chunk", messageId, content },
    ...Array.from({ length: 32 + (n % 32) }, () => message(text)),
  ];
};

const check = (items: readonly (Update | Ended)[], expected: readonly SessionUpdate[]) => {
  const end = Schema.decodeUnknownSync(Ended)(items.at(-1));
  expect(items).toStrictEqual([
    ...expected.map((update) => ({ _tag: "update", turn: end.turn, update })),
    end,
  ]);
  return end;
};

it.effect.prop("U1 delivers every ACP update before the one end", draw, ({ n, text }) => {
  const sequence = updates(n, text);
  const held = hold();
  const p = peer(n, [...handshake(n), held.receive]);
  const script = [[], [message(text)], sequence].map(
    (updates) => ({ reason: "end_turn", tokens: null, updates }) as const,
  );
  return Effect.gen(function* () {
    const agents = yield* Agents;
    const { id } = yield* agents.open(options(n));
    const seen = yield* Queue.unbounded<Update | Ended>();
    const reader = yield* agents.turn(id, { text }).pipe(
      Stream.tap((item) => Queue.offer(seen, item)),
      Stream.runCollect,
      Effect.forkChild,
    );
    const wire = yield* held.wire;
    for (const update of sequence) wire.notify(update);
    expect(yield* Queue.take(seen)).toMatchObject({ _tag: "update", update: sequence[0] });
    wire.respond(reply);
    wire.notify(usage(n + 1));
    check(yield* Fiber.join(reader), sequence);
    const memory = yield* agents.open(options(n, "memory"));
    for (const { updates } of script) {
      check(yield* Stream.runCollect(agents.turn(memory.id, { text })), updates);
    }
    expect((yield* agents.session(id)).usage?.used).toBe(n);
  }).pipe(Effect.provide(layer({ first: p.row, memory: Memory.row(script) })));
});

it.effect.prop(
  "U2 routes only active requests and isolates readers that leave early",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const released = peer(n, handshake(n));
      const pending = yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const opened = yield* agents.open(options(n));
        return {
          opened,
          read: agents.session(opened.id),
          turn: agents.turn(opened.id, { text }),
        };
      }).pipe(Effect.provide(layer({ first: released.row })));
      expect(released.released).toStrictEqual([pending.opened.folder]);
      expect(yield* Effect.result(pending.read)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "NoSession" },
      });
      expect((yield* Effect.flip(Stream.runDrain(pending.turn)))._tag).toBe("NoSession");
      expect(released.calls).toHaveLength(2);

      for (const mode of ["finish", "take", "interrupt", "both", "close", "prompt", "stream"]) {
        const held = hold();
        const next = hold();
        const p = peer(n, [
          { protocolVersion: 1 },
          ({ notify, respond }) => {
            notify(usage(n + 9));
            respond({ sessionId: `remote-${n}` });
          },
          held.receive,
          next.receive,
        ]);
        const b = peer(n, [
          ...handshake(n),
          ({ notify, respond }) => {
            notify(usage(n + 2));
            respond(reply);
          },
        ]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const other = yield* agents.open(options(n, "other"));
          const missing = Effect.fnUntraced(function* (service: Agents["Service"], key: SessionId) {
            expect((yield* Effect.flip(service.session(key)))._tag).toBe("NoSession");
            expect((yield* Effect.flip(Stream.runDrain(service.turn(key, { text }))))._tag).toBe(
              "NoSession",
            );
          });
          yield* missing(agents, SessionId.make(`missing-${n}`));
          yield* Agents.use((foreign) => missing(foreign, id)).pipe(
            Effect.provide(layer({ first: p.row })),
          );
          const stream = agents.turn(id, { text });
          const later = agents.turn(id, { text: "later" });
          expect(p.calls).toHaveLength(2);
          const seen = yield* Queue.unbounded<Update | Ended>();
          const before = mode === "prompt" || mode === "stream";
          const first = yield* Effect.forkChild(
            mode === "prompt"
              ? Effect.map(agents.prompt(id, { text }), (end) => [end])
              : (mode === "take" ? Stream.take(stream, 1) : stream).pipe(
                  Stream.tap((item) => Queue.offer(seen, item)),
                  Stream.runCollect,
                ),
          );
          const wire = yield* held.wire;
          const middle = yield* Effect.forkChild(agents.prompt(id, { text: `middle-${text}` }), {
            startImmediately: true,
          });
          if (!before) {
            wire.notify(usage(n + 8), "foreign");
            wire.notify(usage(n));
            const item = yield* Queue.take(seen);
            expect(item).toMatchObject({ _tag: "update", update: usage(n) });
            if (mode === "take") expect(yield* Fiber.join(first)).toStrictEqual([item]);
            if (mode === "both") yield* agents.cancel(id, item.turn);
          }
          if (before || mode === "interrupt" || mode === "both") yield* Fiber.interrupt(first);
          const second = yield* Effect.forkChild(Stream.runCollect(later), {
            startImmediately: true,
          });
          check(yield* Stream.runCollect(agents.turn(other.id, { text })), [usage(n + 2)]);
          yield* Fiber.interrupt(middle);
          const cancelled = mode !== "finish" && mode !== "close";
          expect(p.notifications).toStrictEqual(
            cancelled ? [{ method: "session/cancel", params: { sessionId: p.remote } }] : [],
          );
          expect(p.calls).toHaveLength(3);
          expect((yield* agents.session(id)).usage?.used).toBe(before ? undefined : n);
          if (mode === "close") {
            yield* agents.close(id);
            expect((yield* Effect.flip(Fiber.join(first)))._tag).toBe("HarnessFailed");
            expect((yield* Effect.flip(Fiber.join(second)))._tag).toBe("NoSession");
            expect(p.calls).toHaveLength(3);
            expect(p.released).toStrictEqual([options(n).folder]);
            expect(p.notifications).toStrictEqual([]);
            return;
          }
          wire.notify(usage(n + 1));
          wire.respond(cancelled ? { stopReason: "cancelled" } : reply);
          if (mode === "finish") check(yield* Fiber.join(first), [usage(n), usage(n + 1)]);
          const secondWire = yield* next.wire;
          const current = yield* agents.session(id);
          expect(current.usage?.used).toBe(before ? undefined : mode === "finish" ? n + 1 : n);
          if (mode !== "finish") expect(current.last).toBeNull();
          secondWire.notify(message(text));
          secondWire.respond(reply);
          check(yield* Fiber.join(second), [message(text)]);
          expect((yield* agents.session(other.id)).usage?.used).toBe(n + 2);
          const stale = agents.turn(id, { text });
          yield* agents.close(id);
          expect((yield* Effect.flip(Stream.runDrain(stale)))._tag).toBe("NoSession");
          yield* missing(agents, id);
          expect(p.calls).toHaveLength(4);
          expect(p.notifications).toHaveLength(cancelled ? 1 : 0);
        }).pipe(Effect.provide(layer({ first: p.row, other: b.row })));
      }
    }),
);

it.effect.prop("U3 prompt reads one turn to its exact end", draw, ({ n, text }) => {
  const cases = reasons.flatMap((reason) =>
    reports(n).map(({ fields, tokens }) => ({ reason, tokens, fields, updates: [usage(n)] })),
  );
  const p = peer(n, [
    ...handshake(n),
    ...cases.map(({ reason, fields }) => ({ stopReason: reason, ...fields })),
  ]);
  return Effect.gen(function* () {
    const agents = yield* Agents;
    const a = yield* agents.open(options(n));
    const b = yield* agents.open(options(n, "memory"));
    const c = yield* agents.open(options(n, "memory"));
    for (const { reason, tokens, updates } of cases) {
      const end = check(yield* Stream.runCollect(agents.turn(b.id, { text })), updates);
      const last = yield* agents.prompt(c.id, { text });
      const remote = yield* agents.prompt(a.id, { text });
      for (const [session, item] of [
        [a, remote],
        [b, end],
        [c, last],
      ] as const) {
        expect(item).toStrictEqual({
          _tag: "ended",
          turn: item.turn,
          reason,
          answer: null,
          usage: { tokens },
        });
        expect((yield* agents.session(session.id)).last).toStrictEqual(item);
      }
      expect((yield* agents.session(c.id)).usage?.used).toBe(n);
      expect(new Set([remote.turn, end.turn, last.turn]).size).toBe(3);
    }
    expect(p.calls.slice(2)).toStrictEqual(
      cases.map(() => ({
        method: "session/prompt",
        params: { sessionId: p.remote, prompt: [{ type: "text", text }] },
      })),
    );
  }).pipe(Effect.provide(layer({ first: p.row, memory: Memory.row(cases) })));
});

it.effect.prop(
  "U4 replay rebuilds every session snapshot from the opening value",
  draw,
  ({ n, text }) => {
    const held = hold();
    const p = peer(n, [...handshake(n), held.receive, reply]);
    const zero = { used: 0, size: 0, cost: null };
    const safe = { used: Number.MAX_SAFE_INTEGER, size: Number.MAX_SAFE_INTEGER, cost: null };
    const boundary = { used: 2 ** 53, size: 2 ** 53, cost: null };
    const wide = { used: 2 ** 53 + 2 * n, size: 2 ** 53 + 4 * n, cost: null };
    const free = { used: n + 1, size: n + 2, cost: { amount: 0, currency: "USD" } };
    const euros = { used: n, size: n + 2, cost: { amount: n + 0.5, currency: "EUR" } };
    const dollars = { used: 0, size: n + 2, cost: { amount: 0.25, currency: "USD" } };
    const context = { used: n, size: n + 1, cost: null };
    const reports: [SessionUpdate, Session["usage"]][] = [
      [{ sessionUpdate: "usage_update", ...zero }, zero],
      [{ sessionUpdate: "usage_update", ...safe }, safe],
      [{ sessionUpdate: "usage_update", ...boundary }, boundary],
      [{ sessionUpdate: "usage_update", ...wide }, wide],
      [{ sessionUpdate: "usage_update", ...free }, free],
      [
        { sessionUpdate: "usage_update", ...euros, cost: { ...euros.cost, _meta: { text } } },
        euros,
      ],
      [message(text), euros],
      [{ sessionUpdate: "usage_update", ...dollars }, dollars],
      [usage(n), context],
    ];
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const opened = yield* agents.open(options(n));
      const seed = startSession(opened);
      expect(opened).toStrictEqual(seed);
      for (const invalid of [-n, n + 0.5, Infinity, NaN]) {
        expect(Schema.is(Session)({ ...seed, usage: { ...zero, used: invalid } })).toBe(false);
        expect(Schema.is(Session)({ ...seed, usage: { ...zero, size: invalid } })).toBe(false);
      }
      const seen = yield* Queue.unbounded<Update | Ended>();
      const items: (Update | Ended)[] = [];
      const reader = yield* agents.turn(opened.id, { text }).pipe(
        Stream.tap((item) => Queue.offer(seen, item)),
        Stream.runDrain,
        Effect.forkChild,
      );
      const wire = yield* held.wire;
      const encoded = Schema.fromJsonString(Session);
      const snapshots: Session[] = [];
      const expected: Session[] = [];
      const snapshot = Effect.fnUntraced(function* (usage: Session["usage"], last: Ended | null) {
        const value = yield* agents.session(opened.id);
        expect(items.reduce(applyUpdate, seed)).toStrictEqual(value);
        expect(Schema.decodeSync(encoded)(Schema.encodeSync(encoded)(value))).toStrictEqual(value);
        snapshots.push(value);
        expected.push({ ...seed, usage, last });
        expect(snapshots).toStrictEqual(expected);
      });
      yield* snapshot(null, null);
      for (const [update, expectedUsage] of reports) {
        wire.notify(update);
        items.push(yield* Queue.take(seen));
        yield* snapshot(expectedUsage, null);
      }
      wire.respond(reply);
      yield* Fiber.join(reader);
      const first = Schema.decodeUnknownSync(Ended)(yield* Queue.take(seen));
      items.push(first);

      yield* snapshot(context, first);
      const next = yield* agents.prompt(opened.id, { text });
      items.push(next);
      yield* snapshot(context, next);
      expect(startSession(yield* agents.session(opened.id))).toStrictEqual(opened);
      expect(opened).toMatchObject({ usage: null, last: null });
    }).pipe(Effect.provide(layer({ first: p.row })));
  },
);

it.effect.prop("U5 failed turns preserve the prefix and the previous end", draw, ({ n, text }) =>
  Effect.gen(function* () {
    for (const failure of [
      "reject",
      "eof",
      { stopReason: text + "!" },
      { ...reply, usage: { inputTokens: -n, outputTokens: n } },
    ] as const) {
      for (const direct of [true, false]) {
        const p = peer(n, [
          ...handshake(n),
          reply,
          ({ notify, respond }) => {
            notify(usage(n));
            notify(message(text));
            respond(failure);
          },
        ]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const opened = yield* agents.open(options(n));
          const last = yield* agents.prompt(opened.id, { text });
          const seen: (Update | Ended)[] = [];
          const result = direct
            ? yield* agents.turn(opened.id, { text }).pipe(
                Stream.runForEach((item) => Effect.sync(() => seen.push(item))),
                Effect.result,
              )
            : yield* Effect.result(agents.prompt(opened.id, { text }));
          expect(result).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "HarnessFailed", operation: "prompt" },
          });
          if (direct) {
            const turn = seen[0]?.turn;
            expect(turn).not.toBe(last.turn);
            expect(seen).toStrictEqual(
              [usage(n), message(text)].map((update) => ({ _tag: "update", turn, update })),
            );
          }
          expect(yield* agents.session(opened.id)).toStrictEqual({
            ...opened,
            last,
            usage: { used: n, size: n + 1, cost: null },
          });
          expect(p.calls).toHaveLength(4);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }
  }),
);
