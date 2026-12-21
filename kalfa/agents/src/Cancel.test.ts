import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Stream } from "effect";

import { Agents, applyUpdate, type Ended, SessionId, TurnId, type Update } from "./index.ts";
import * as Memory from "./memory.ts";
import { draw, handshake, hold, layer, options, peer, reports } from "./Peer.test-support.ts";

const normal = { stopReason: "end_turn" };
const cancelled = { stopReason: "cancelled" };
const usage = (used: number): SessionUpdate => ({
  sessionUpdate: "usage_update",
  used,
  size: used + 1,
});
const notification = (sessionId: string) => ({ method: "session/cancel", params: { sessionId } });

const start = Effect.fnUntraced(function* (
  agents: Agents["Service"],
  id: SessionId,
  text: string,
  held: ReturnType<typeof hold>,
  n: number,
) {
  const seen = yield* Queue.unbounded<Update | Ended>();
  const reader = yield* agents.turn(id, { text }).pipe(
    Stream.tap((item) => Queue.offer(seen, item)),
    Stream.runCollect,
    Effect.forkChild,
  );
  const wire = yield* held.wire;
  wire.notify(usage(n));
  const first = yield* Queue.take(seen);
  expect(first).toMatchObject({ _tag: "update", update: usage(n) });
  return { wire, reader, first, seen };
});

it.effect.prop(
  "C1 cancel sends once and keeps updates until the confirmed end",
  draw,
  ({ n, text }) => {
    const cases = reports(n).map((report) => ({ ...report, held: hold() }));
    const p = peer(n, [...handshake(n), ...cases.map(({ held }) => held.receive), normal]);
    const memory = Memory.row([
      {
        reason: "end_turn",
        tokens: null,
        updates: Array.from({ length: 32 }, (_, i) => usage(n + i)),
      },
      { reason: "end_turn", tokens: null },
    ]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const opened = yield* agents.open(options(n));
      const { id } = opened;
      let replay = opened;
      for (const [i, { held, tokens, fields }] of cases.entries()) {
        const { wire, reader, first, seen } = yield* start(agents, id, text, held, n);
        const { turn } = first;
        yield* agents.cancel(id, turn);
        yield* agents.cancel(id, turn);
        expect(p.notifications).toStrictEqual(
          cases.slice(0, i + 1).map(() => notification(p.remote)),
        );
        expect((yield* agents.session(id)).last).toStrictEqual(replay.last);
        const toolCallId = String(n);
        const tail: SessionUpdate[] = [
          { sessionUpdate: "tool_call", toolCallId, title: text },
          { sessionUpdate: "tool_call_update", toolCallId, status: "completed" },
          usage(n + 1),
        ];
        for (const update of tail) wire.notify(update);
        expect(yield* Queue.take(seen)).toMatchObject({ turn, update: tail[0] });
        wire.respond({ ...cancelled, ...fields });
        const items = yield* Fiber.join(reader);
        expect(items).toStrictEqual([
          first,
          ...tail.map((update) => ({ _tag: "update", turn, update })),
          { _tag: "ended", turn, reason: "cancelled", usage: { tokens }, answer: null },
        ]);
        replay = items.reduce(applyUpdate, replay);
        expect(yield* agents.session(id)).toStrictEqual(replay);
      }
      expect((yield* agents.prompt(id, { text })).reason).toBe("end_turn");
      expect(p.calls).toHaveLength(3 + cases.length);
      const session = yield* agents.open(options(n, "memory"));
      const items = yield* agents.turn(session.id, { text }).pipe(
        Stream.tap((item) => agents.cancel(session.id, item.turn)),
        Stream.runCollect,
      );
      expect(items.at(-1)).toMatchObject({ _tag: "ended", reason: "cancelled" });
      expect((yield* agents.prompt(session.id, { text })).reason).toBe("end_turn");
    }).pipe(Effect.provide(layer({ first: p.row, memory })));
  },
);

it.effect.prop(
  "C2 only the live session and running turn own cancellation",
  draw,
  ({ n, text }) => {
    const a = hold(),
      b = hold(),
      c = hold();
    const p = peer(n, [...handshake(n), a.receive, c.receive]);
    const q = peer(n, [...handshake(n), b.receive]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const { id } = yield* agents.open(options(n));
      const other = yield* agents.open(options(n, "other"));
      const active = yield* start(agents, id, text, a, n);
      const turn = active.first.turn;
      const later = agents.cancel(id, turn);
      yield* agents.cancel(other.id, turn);
      yield* agents.cancel(SessionId.make(`missing-${n}`), turn);
      yield* Agents.use((foreign) => foreign.cancel(id, turn)).pipe(
        Effect.provide(layer({ first: p.row })),
      );
      const second = yield* start(agents, other.id, text, b, n);
      yield* agents.cancel(id, TurnId.make(`wrong-${n}`));
      yield* agents.cancel(other.id, turn);
      yield* agents.cancel(id, second.first.turn);
      active.wire.respond(normal);
      expect((yield* Fiber.join(active.reader)).at(-1)).toMatchObject({ turn, reason: "end_turn" });
      yield* agents.cancel(id, turn);
      const next = yield* start(agents, id, text, c, n);
      yield* later;
      yield* agents.cancel(id, turn);
      expect(p.notifications).toStrictEqual([]);
      expect(q.notifications).toStrictEqual([]);
      yield* agents.cancel(id, next.first.turn);
      next.wire.respond(cancelled);
      expect((yield* Fiber.join(next.reader)).at(-1)).toMatchObject({
        turn: next.first.turn,
        reason: "cancelled",
      });
      yield* agents.close(id);
      yield* agents.cancel(id, next.first.turn);
      second.wire.respond(normal);
      expect((yield* Fiber.join(second.reader)).at(-1)).toMatchObject({
        turn: second.first.turn,
        reason: "end_turn",
      });
      expect(p.notifications).toStrictEqual([notification(p.remote)]);
      expect(q.notifications).toStrictEqual([]);
      expect(p.calls).toHaveLength(4);
      expect(q.calls).toHaveLength(3);
    }).pipe(Effect.provide(layer({ first: p.row, other: q.row })));
  },
);

it.effect.prop(
  "C3 prompts and streams take turns in arrival order within one session",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      for (const head of ["normal", "cancelled", "reject"]) {
        const a = hold(),
          b = hold(),
          c = hold();
        const p = peer(n, [...handshake(n), a.receive, b.receive, c.receive]);
        const q = peer(n, [...handshake(n), normal]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const other = yield* agents.open(options(n, "other"));
          const request = (prefix: string) => ({
            method: "session/prompt",
            params: { sessionId: p.remote, prompt: [{ type: "text", text: prefix + text }] },
          });
          const seen = yield* Queue.unbounded<Update | Ended>();
          const read = (prefix: string, stream: boolean) =>
            stream
              ? agents.turn(id, { text: prefix + text }).pipe(
                  Stream.tap((item) => Queue.offer(seen, item)),
                  Stream.runCollect,
                )
              : Effect.map(agents.prompt(id, { text: prefix + text }), (end) => [end]);
          const mixed = head === "cancelled";
          const first = yield* Effect.forkChild(read("a", mixed));
          const wire = yield* a.wire;
          const second = yield* Effect.forkChild(read("b", head !== "normal"), {
            startImmediately: true,
          });
          const third = yield* Effect.forkChild(read("c", false), { startImmediately: true });
          if (mixed) {
            wire.notify(usage(n));
            yield* agents.cancel(id, (yield* Queue.take(seen)).turn);
          }
          expect((yield* agents.prompt(other.id, { text })).reason).toBe("end_turn");
          expect(p.calls.slice(2)).toStrictEqual([request("a")]);
          wire.respond(mixed ? cancelled : head === "reject" ? "reject" : normal);
          const ids = new Set<TurnId>();
          const check = (items: readonly (Update | Ended)[], reason: string) => {
            const last = items.at(-1);
            if (!last) return expect.fail("missing end");
            expect(items).toStrictEqual([
              ...(reason === "cancelled"
                ? [{ _tag: "update", turn: last.turn, update: usage(n) }]
                : []),
              { _tag: "ended", turn: last.turn, reason, answer: null, usage: { tokens: null } },
            ]);
            ids.add(last.turn);
          };
          if (head === "reject")
            expect((yield* Effect.flip(Fiber.join(first)))._tag).toBe("HarnessFailed");
          else check(yield* Fiber.join(first), mixed ? "cancelled" : "end_turn");
          const next = yield* b.wire;
          expect(p.calls.slice(2)).toStrictEqual([request("a"), request("b")]);
          next.respond({ stopReason: "max_tokens" });
          check(yield* Fiber.join(second), "max_tokens");
          (yield* c.wire).respond({ stopReason: "refusal" });
          check(yield* Fiber.join(third), "refusal");
          expect(ids.size).toBe(head === "reject" ? 2 : 3);
          expect(p.calls.slice(2)).toStrictEqual(["a", "b", "c"].map(request));
          expect(p.notifications).toStrictEqual(mixed ? [notification(p.remote)] : []);
        }).pipe(Effect.provide(layer({ first: p.row, other: q.row })));
      }
    }),
);

it.effect.prop("C4 cancellation never substitutes for a validated reply", draw, ({ n, text }) =>
  Effect.gen(function* () {
    for (const reply of [
      normal,
      "reject",
      "eof",
      { stopReason: text + "!" },
      { ...cancelled, usage: { inputTokens: n, outputTokens: -n } },
      "write",
    ] as const) {
      const held = hold();
      const p = peer(n, [...handshake(n), normal, held.receive], reply === "write");
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const { id } = yield* agents.open(options(n));
        const last = yield* agents.prompt(id, { text });
        const { wire, reader, first, seen } = yield* start(agents, id, text, held, n);
        yield* agents.cancel(id, first.turn);
        if (reply !== "write") wire.respond(reply);
        if (reply === normal) {
          const end = {
            _tag: "ended",
            turn: first.turn,
            reason: "end_turn",
            answer: null,
            usage: { tokens: null },
          };
          expect(yield* Fiber.join(reader)).toStrictEqual([first, end]);
          expect((yield* agents.session(id)).last).toStrictEqual(end);
        } else {
          expect(yield* Effect.flip(Fiber.join(reader))).toMatchObject({
            _tag: "HarnessFailed",
            operation: "prompt",
          });
          expect(yield* Queue.size(seen)).toBe(0);
          expect(yield* agents.session(id)).toMatchObject({ last, usage: { used: n } });
        }
        yield* agents.cancel(id, first.turn);
        expect(p.notifications).toStrictEqual([notification(p.remote)]);
        expect(p.calls).toHaveLength(4);
      }).pipe(Effect.provide(layer({ first: p.row })));
    }
  }),
);
