import { inspect } from "node:util";

import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue, Result, Schema, Stream } from "effect";

import { Agents, applyUpdate, Ended, SessionId, TurnId, type Update } from "./index.ts";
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

const inputs = { ...draw, id: TurnId };
const normal = { stopReason: "end_turn" };
const now = { startImmediately: true };
const usage = (used: number): SessionUpdate => ({
  sessionUpdate: "usage_update",
  used,
  size: used + 1,
});
const request = (sessionId: string, text: string) => ({
  method: "session/prompt",
  params: { sessionId, prompt: [{ type: "text", text }] },
});

it.effect.prop(
  "I1 the script counts each supplied or generated turn once",
  inputs,
  ({ n, text, id }) => {
    const script = [...reasons, "end_turn" as const].map((reason) => ({ reason, tokens: null }));
    const row = Memory.row(script);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const session = yield* agents.open(options(n));
      const input = { text, id };
      const first = yield* agents.prompt(session.id, input);
      expect(first.turn).toBe(id);
      expect(yield* agents.prompt(session.id, input)).toStrictEqual(first);
      expect(row.prompts).toBe(1);
      const other = TurnId.make(id + "!");
      const second = yield* agents.prompt(session.id, { text, id: other });
      expect(second.turn).toBe(other);
      const prompt = agents.prompt(session.id, { text });
      const stream = agents.turn(session.id, { text });
      const read = Stream.runCollect(stream).pipe(
        Effect.map((items) => Schema.decodeUnknownSync(Ended)(items.at(-1))),
      );
      const ends = [first, second, yield* prompt, yield* prompt, yield* read, yield* read];
      expect(ends.map((e) => e.reason)).toStrictEqual(script.map((s) => s.reason));
      expect(new Set(ends.map((e) => e.turn)).size).toBe(ends.length);
      for (const end of ends)
        expect(yield* agents.prompt(session.id, { text, id: end.turn })).toStrictEqual(end);
      expect(row.prompts).toBe(ends.length);
      const exhausted = agents.prompt(session.id, { id: TurnId.make(id + "?"), text });
      for (let i = 0; i < 2; i++)
        expect((yield* Effect.flip(exhausted))._tag).toBe("HarnessFailed");
      expect(row.prompts).toBe(ends.length + 1);
      const another = yield* agents.open(options(n));
      expect(yield* agents.prompt(another.id, input)).toStrictEqual(first);
      expect(row.prompts).toBe(ends.length + 2);
    }).pipe(Effect.provide(layer({ first: row })));
  },
);

it.effect.prop(
  "I2 readers share one prompt and each sees its own ordered suffix",
  inputs,
  ({ n, text, id }) =>
    Effect.gen(function* () {
      for (const firstPrompt of [false, true]) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(options(n));
          const input = { id, text };
          const stream = agents.turn(session.id, input);
          const prompt = agents.prompt(session.id, input);
          const seen = yield* Queue.unbounded<Update | Ended>();
          const pause = yield* Deferred.make<void>();
          const read = stream.pipe(
            Stream.tap((item) => Queue.offer(seen, item)),
            Stream.runCollect,
          );
          const early = firstPrompt ? yield* Effect.forkChild(prompt, now) : undefined;
          const first = yield* Effect.forkChild(read, now);
          const second = yield* Effect.forkChild(prompt, now);
          const wire = yield* held.wire;
          wire.notify(usage(n));
          const prefix = yield* Queue.take(seen);
          expect(prefix).toStrictEqual({ _tag: "update", turn: id, update: usage(n) });
          const slow = yield* stream.pipe(
            Stream.tap(() => Deferred.await(pause)),
            Stream.runCollect,
            Effect.forkChild(now),
          );
          const late = yield* Effect.forkChild(prompt, now);
          const tail: SessionUpdate[] = [
            { sessionUpdate: "tool_call", toolCallId: String(n), title: text },
            usage(n + 1),
          ];
          for (const update of tail) wire.notify(update);
          yield* Queue.take(seen);
          yield* Queue.take(seen);
          wire.respond(normal);
          const final = yield* Effect.forkChild(read, now);
          const end = yield* Fiber.join(second);
          const suffix = [...tail.map((update) => ({ _tag: "update", turn: id, update })), end];
          expect(end).toMatchObject({ turn: id, reason: "end_turn" });
          const all = yield* Fiber.join(first);
          expect(all).toStrictEqual([prefix, ...suffix]);
          expect(yield* Fiber.join(final)).toStrictEqual([end]);
          if (early) expect(yield* Fiber.join(early)).toStrictEqual(end);
          expect(yield* Fiber.join(late)).toStrictEqual(end);
          yield* Deferred.succeed(pause, undefined);
          expect(yield* Fiber.join(slow)).toStrictEqual(suffix);
          expect(yield* agents.session(session.id)).toStrictEqual(all.reduce(applyUpdate, session));
          expect(p.calls.slice(2)).toStrictEqual([request(p.remote, text)]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

const refused = Effect.fnUntraced(function* (
  agents: Agents["Service"],
  session: SessionId,
  id: TurnId,
  text: string,
) {
  const changed = { id, text: text + " " };
  for (const call of [
    agents.prompt(session, changed),
    Stream.runDrain(agents.turn(session, changed)),
  ]) {
    const result = yield* Effect.result(Effect.asVoid(call));
    if (Result.isSuccess(result)) return expect.fail("reused id accepted changed text");
    const error = result.failure;
    expect(JSON.parse(JSON.stringify(error))).toStrictEqual({ _tag: "TurnIdReused" });
  }
});

it.effect.prop(
  "I3 waiting readers keep one place in their own session until all leave",
  inputs,
  ({ n, text, id }) =>
    Effect.gen(function* () {
      for (const leave of ["first", "second", "both", "neither"]) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, normal, normal]);
        const q = peer(n, [...handshake(n), normal]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(options(n));
          const other = yield* agents.open(options(n, "other"));
          const input = { id, text };
          const head = yield* Effect.forkChild(agents.prompt(session.id, { text: "a" + text }));
          const wire = yield* held.wire;
          const first = yield* Effect.forkChild(agents.prompt(session.id, input), now);
          expect((yield* agents.prompt(other.id, input)).turn).toBe(id);
          yield* refused(agents, session.id, id, text);
          const second = yield* Effect.forkChild(
            Stream.runCollect(agents.turn(session.id, input)),
            now,
          );
          const last = yield* Effect.forkChild(
            agents.prompt(session.id, { text: "c" + text }),
            now,
          );
          const dropFirst = leave === "first" || leave === "both";
          const dropSecond = leave === "second" || leave === "both";
          if (dropFirst) yield* Fiber.interrupt(first);
          if (dropSecond) yield* Fiber.interrupt(second);
          expect(p.calls).toHaveLength(3);
          wire.respond(normal);
          yield* Fiber.join(head);
          if (!dropFirst) expect((yield* Fiber.join(first)).turn).toBe(id);
          if (!dropSecond)
            expect(yield* Fiber.join(second)).toStrictEqual([
              expect.objectContaining({ turn: id }),
            ]);
          yield* Fiber.join(last);
          expect(p.calls.slice(2)).toStrictEqual(
            ["a" + text, ...(leave === "both" ? [] : [text]), "c" + text].map((t) =>
              request(p.remote, t),
            ),
          );
          if (leave === "both")
            expect((yield* agents.prompt(session.id, { id, text: text + " " })).turn).toBe(id);
          expect(q.calls.slice(2)).toStrictEqual([request(q.remote, text)]);
          expect(p.notifications).toStrictEqual([]);
        }).pipe(Effect.provide(layer({ first: p.row, other: q.row })));
      }
    }),
);

it.effect.prop(
  "I4 only exact retries replay the saved end without changing the session",
  inputs,
  ({ n, text, id }) => {
    const held = hold();
    const cases = reports(n).map(({ tokens, fields }, i) => ({
      tokens,
      fields,
      reason: reasons[(n + i) % reasons.length],
      turn: TurnId.make(id + "-" + i),
    }));
    const p = peer(n, [
      ...handshake(n),
      ...cases.map(({ fields, reason }) => ({ stopReason: reason, ...fields })),
      held.receive,
    ]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const session = yield* agents.open(options(n));
      const replay = Effect.fnUntraced(function* (end: Ended) {
        const before = yield* agents.session(session.id);
        yield* refused(agents, session.id, end.turn, text);
        const input = { id: end.turn, text };
        expect(yield* Stream.runCollect(agents.turn(session.id, input))).toStrictEqual([end]);
        expect(yield* agents.prompt(session.id, input)).toStrictEqual(end);
        expect(yield* agents.session(session.id)).toStrictEqual(before);
      });
      const ends: Ended[] = [];
      for (const { turn, reason, tokens } of cases) {
        const end = yield* agents.prompt(session.id, { id: turn, text });
        expect(end).toStrictEqual({ _tag: "ended", turn, reason, usage: { tokens }, answer: null });
        yield* replay(end);
        ends.push(end);
      }
      for (const end of ends) yield* replay(end);
      const input = { id, text };
      const active = yield* Effect.forkChild(agents.prompt(session.id, input));
      const wire = yield* held.wire;
      yield* refused(agents, session.id, id, text);
      const again = yield* Effect.forkChild(agents.prompt(session.id, input), now);
      for (const end of ends) yield* replay(end);
      wire.respond(normal);
      expect(yield* Fiber.join(again)).toStrictEqual(yield* Fiber.join(active));
      expect(p.calls).toHaveLength(3 + cases.length);
    }).pipe(Effect.provide(layer({ first: p.row })));
  },
);

it.effect.prop(
  "I5 cancellation retains the sent id through the actual reply",
  inputs,
  ({ n, text, id }) =>
    Effect.gen(function* () {
      for (const leave of ["first", "second", "take", "both", "late", "explicit", "race"]) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, normal]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(options(n));
          const input = { id, text };
          const prompt = agents.prompt(session.id, input);
          const stream = agents.turn(session.id, input);
          const first = yield* Effect.forkChild(prompt, now);
          const second = yield* Effect.forkChild(
            Stream.runCollect(leave === "take" ? Stream.take(stream, 1) : stream),
            now,
          );
          const wire = yield* held.wire;
          const next = yield* Effect.forkChild(agents.prompt(session.id, { text }), now);
          const abandon = leave === "both" || leave === "late";
          const cancel = agents.cancel(session.id, id);
          if (leave === "explicit") yield* cancel;
          if (leave === "race")
            yield* Effect.all([cancel, Fiber.interrupt(first)], { concurrency: "unbounded" });
          if (leave === "first" || abandon) yield* Fiber.interrupt(first);
          if (leave === "second" || abandon) yield* Fiber.interrupt(second);
          if (leave === "take") {
            wire.notify(usage(n));
            expect(yield* Fiber.join(second)).toStrictEqual([
              { _tag: "update", turn: id, update: usage(n) },
            ]);
          }
          const retry = leave === "late" ? undefined : yield* Effect.forkChild(prompt, now);
          if (leave !== "explicit") wire.notify(usage(n + 1));
          yield* Effect.yieldNow;
          expect(p.calls).toHaveLength(3);
          expect(p.notifications).toStrictEqual([
            { method: "session/cancel", params: { sessionId: p.remote } },
          ]);
          const reason = n % 2 === 0 ? "cancelled" : "end_turn";
          wire.respond({ stopReason: reason });
          if (!retry) yield* Fiber.join(next);
          const end = retry ? yield* Fiber.join(retry) : yield* prompt;
          expect(end).toStrictEqual({
            _tag: "ended",
            turn: id,
            reason,
            usage: { tokens: null },
            answer: null,
          });
          if (["second", "take", "explicit"].includes(leave))
            expect(yield* Fiber.join(first)).toStrictEqual(end);
          if (["first", "explicit", "race"].includes(leave))
            expect(yield* Fiber.join(second)).toStrictEqual([
              ...(leave === "explicit" ? [] : [{ _tag: "update", turn: id, update: usage(n + 1) }]),
              end,
            ]);
          const last = yield* Fiber.join(next);
          expect(yield* prompt).toStrictEqual(end);
          expect((yield* agents.session(session.id)).last).toStrictEqual(last);
          if (abandon) expect((yield* agents.session(session.id)).usage).toBeNull();
          expect(p.calls).toHaveLength(4);
          expect(p.notifications).toHaveLength(1);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

it.effect.prop(
  "I7 a stream that returns after the last reader left gets the remaining updates",
  inputs,
  ({ n, text, id }) =>
    Effect.gen(function* () {
      for (const reason of ["end_turn", "cancelled"]) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(options(n));
          const input = { id, text };
          const first = yield* Effect.forkChild(agents.prompt(session.id, input), now);
          const wire = yield* held.wire;
          yield* Fiber.interrupt(first);
          wire.notify(usage(n));
          yield* Effect.yieldNow;
          expect(yield* agents.session(session.id)).toStrictEqual(session);

          const stream = agents.turn(session.id, input);
          const retry = yield* Effect.forkChild(Stream.runCollect(stream), now);
          const updates: SessionUpdate[] = [
            usage(n + 1),
            { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
          ];
          wire.notify(usage(n + 2), "foreign");
          for (const update of updates) wire.notify(update);
          wire.respond({ stopReason: reason });
          const end = { _tag: "ended", turn: id, reason, usage: { tokens: null }, answer: null };
          expect(yield* Fiber.join(retry)).toStrictEqual([
            ...updates.map((update) => ({ _tag: "update", turn: id, update })),
            end,
          ]);
          expect(yield* Stream.runCollect(stream)).toStrictEqual([end]);
          expect(p.calls.slice(2)).toStrictEqual([request(p.remote, text)]);
          expect(p.notifications).toStrictEqual([
            { method: "session/cancel", params: { sessionId: p.remote } },
          ]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

it.effect.prop(
  "I6 a failed send stays failed and closing releases every reader",
  inputs,
  ({ n, text, id }) =>
    Effect.gen(function* () {
      for (const reply of [
        "reject",
        "eof",
        { stopReason: "failure-" + n },
        { ...normal, usage: { inputTokens: -n, outputTokens: n } },
        "close",
      ] as const) {
        const held = hold();
        const p = peer(n, [...handshake(n), normal, held.receive, normal]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(options(n));
          const input = { text, id };
          const saved = agents.prompt(session.id, { text, id: TurnId.make(id + "!") });
          const last = yield* saved;
          const prompt = agents.prompt(session.id, input);
          const items: (Update | Ended)[] = [];
          const stream = agents
            .turn(session.id, input)
            .pipe(Stream.runForEach((item) => Effect.sync(() => items.push(item))));
          const first = yield* Effect.forkChild(prompt, now);
          const wire = yield* held.wire;
          const second = yield* Effect.forkChild(stream, now);
          const failed = Effect.fnUntraced(function* <A, E>(call: Effect.Effect<A, E>) {
            const result = yield* Effect.result(call);
            if (Result.isSuccess(result)) return expect.fail("failed turn succeeded");
            const error = result.failure;
            expect(JSON.parse(JSON.stringify(error))).toStrictEqual({
              _tag: "HarnessFailed",
              operation: "prompt",
            });
            expect(inspect(error, { depth: null, showHidden: true })).not.toContain("failure-" + n);
          });
          const missing = Effect.fnUntraced(function* <A, E>(call: Effect.Effect<A, E>) {
            expect(yield* Effect.flip(call)).toMatchObject({ _tag: "NoSession" });
          });
          if (reply === "close") {
            const queued = { text, id: TurnId.make(id + "?") };
            const a = yield* Effect.forkChild(agents.prompt(session.id, queued), now);
            const b = yield* Effect.forkChild(
              Stream.runDrain(agents.turn(session.id, queued)),
              now,
            );
            yield* agents.close(session.id);
            yield* missing(Fiber.join(a));
            yield* missing(Fiber.join(b));
          } else wire.respond(reply);
          yield* failed(Fiber.join(first));
          yield* failed(Fiber.join(second));
          if (reply !== "close") {
            yield* failed(prompt);
            yield* failed(stream);
            expect((yield* agents.session(session.id)).last).toStrictEqual(last);
            yield* missing(agents.prompt(SessionId.make("missing-" + n), input));
            yield* Agents.use((other) => missing(other.prompt(session.id, input))).pipe(
              Effect.provide(layer({ first: p.row })),
            );
            if (reply !== "eof") yield* agents.prompt(session.id, { text });
          }
          expect(items).toStrictEqual([]);
          yield* agents.close(session.id);
          yield* missing(prompt);
          yield* missing(saved);
          yield* missing(stream);
          expect(p.calls).toHaveLength(reply === "eof" || reply === "close" ? 4 : 5);
          expect(p.released).toStrictEqual([session.folder]);
          expect(p.notifications).toStrictEqual([]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);
