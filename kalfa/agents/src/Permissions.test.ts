import { inspect } from "node:util";

import type { PermissionOption, RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Queue, Result, Schema, Stream, Tracer } from "effect";
import { TestClock } from "effect/testing";

import {
  Agents,
  applyUpdate,
  type Ended,
  RequestId,
  SessionId,
  TurnId,
  type Update,
} from "./index.ts";
import { draw, handshake, hold, layer, options, peer, type Wire } from "./Peer.test-support.ts";

type Offer = Omit<RequestPermissionRequest, "sessionId">;
const done = { stopReason: "end_turn" };
const usage = (used: number) => ({ sessionUpdate: "usage_update", used, size: used + 1 }) as const;
const offer = (n: number, text: string): Offer => ({
  toolCall: { toolCallId: String(n), title: `private-title-${n}`, rawInput: { text } },
  options: [
    { optionId: `private-yes-${n}`, name: "Reject", kind: "allow_once" },
    { optionId: `private-no-${n}`, name: "Allow", kind: "reject_once" },
  ],
});

const response = Effect.fnUntraced(function* (
  wire: Wire,
  id: number | string,
  optionId: string | null = null,
) {
  const outcome = optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId };
  expect(yield* Queue.take(wire.responses)).toStrictEqual({
    jsonrpc: "2.0",
    id,
    result: { outcome },
  });
});

const start = Effect.fnUntraced(function* (
  id: SessionId,
  text: string,
  held: ReturnType<typeof hold>,
  take?: number,
) {
  const agents = yield* Agents;
  const seen = yield* Queue.unbounded<Update | Ended>();
  const stream = agents.turn(id, { text });
  const reader = yield* (take ? Stream.take(stream, take) : stream).pipe(
    Stream.tap((item) => Queue.offer(seen, item)),
    Stream.runCollect,
    Effect.forkChild,
  );
  const wire = yield* held.wire;
  const next = Queue.take(seen);
  const question = Effect.gen(function* () {
    const item = yield* next;
    if (!("toolCall" in item)) return expect.fail("missing permission request");
    return item;
  });
  return { wire, reader, next, question, seen };
});

const deadlines = (...remaining: number[]) =>
  TestClock.testClockWith((clock) =>
    Effect.sync(() => {
      const { timestamp, sleeps } = clock.stateUnsafe();
      expect(sleeps.map(([at]) => at - timestamp)).toStrictEqual(remaining);
    }),
  );

const missing = Effect.fnUntraced(function* (answer: ReturnType<Agents["Service"]["answer"]>) {
  expect(yield* Effect.result(answer)).toMatchObject({
    _tag: "Failure",
    failure: { _tag: "NoSuchRequest" },
  });
});

it.effect.prop(
  "P1 only unambiguous once options can be selected",
  { ...draw, label: Schema.String },
  ({ n, text, label }) =>
    Effect.gen(function* () {
      for (const rule of ["allow", "reject", "ask"] as const) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive]);
        const skip = `cancel-${text}`;
        const row = n % 2 ? { ...p.row, cancels: [skip] } : p.row;
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const opened = options(n);
          const { id } = yield* agents.open({
            ...opened,
            permissions: rule === "ask" ? opened.permissions : { _tag: rule },
          });
          const { wire, reader, question, next } = yield* start(id, text, held);
          const ids = new Set<RequestId>();
          for (const reply of rule === "ask" ? (["allow", "reject"] as const) : [rule]) {
            const option = (
              kind: PermissionOption["kind"],
              optionId: string,
            ): PermissionOption => ({ kind, optionId, name: label });
            const first = option(`${reply}_once`, `first-${text}`);
            const second = { ...first, optionId: `second-${text}` };
            const duplicate = { ...first, optionId: `both-${text}` };
            const traps = [
              option("reject_always", `reject-${text}`),
              option("allow_always", `allow-${text}`),
              option(reply === "allow" ? "reject_once" : "allow_once", `other-${text}`),
              duplicate,
              option("allow_always", duplicate.optionId),
            ];
            const valid = n % 3 ? [first, second] : [second, first];
            for (const [choices, expected] of [
              [[], null],
              [traps, null],
              [[...traps, ...valid], valid[0]?.optionId ?? null],
              [[{ ...first, optionId: skip }, second, ...traps], n % 2 ? second.optionId : skip],
            ] as const) {
              wire.request(n, { ...offer(n, text), options: [...choices] });
              const ask = rule === "ask" ? yield* question : undefined;
              if (ask) {
                for (const option of ask.options) option.optionId = "changed";
                yield* agents.answer(id, ask.request, reply);
              }
              yield* response(wire, n, expected);
              const record = yield* next;
              if (!("answerer" in record)) return expect.fail("missing permission answer");
              expect(ids.has(record.request)).toBe(false);
              ids.add(record.request);
              expect(record).toStrictEqual({
                _tag: "permission_answered",
                turn: ask?.turn ?? record.turn,
                request: ask?.request ?? record.request,
                toolCallId: String(n),
                answerer: ask ? "sender" : "session",
                reason: ask ? "reply" : "rule",
                reply: expected === null ? "cancelled" : reply,
                optionId: expected,
              });
            }
          }
          wire.respond(done);
          const items = yield* Fiber.join(reader);
          expect(items.at(-1)).toMatchObject({ _tag: "ended", turn: items[0]?.turn });
          expect(items).toHaveLength(ids.size * (rule === "ask" ? 2 : 1) + 1);
        }).pipe(Effect.provide(layer({ first: row })));
      }
    }),
);

it.effect.prop("P2 a sender claims each request once in stream order", draw, ({ n, text }) => {
  const held = hold();
  const p = peer(n, [...handshake(n), held.receive]);
  return Effect.gen(function* () {
    const agents = yield* Agents;
    const opened = yield* agents.open(options(n));
    const { id } = opened;
    const { wire, reader, question } = yield* start(id, text, held);
    const params = offer(n, text);
    const tool = {
      sessionUpdate: "tool_call",
      toolCallId: String(n),
      title: text,
      status: "completed",
    } as const;
    wire.request(n, params);
    wire.request(String(n), params);
    wire.notify(tool);
    wire.notify(usage(n));
    const a = yield* question;
    const b = yield* question;
    const { turn } = a;
    expect(a.request).not.toBe(b.request);
    const replies = yield* Effect.all(
      (["reject", "allow"] as const).map((reply) =>
        Effect.result(agents.answer(id, b.request, reply)),
      ),
      { concurrency: "unbounded" },
    );
    expect(replies.filter(Result.isSuccess)).toHaveLength(1);
    expect(replies.filter(Result.isFailure).map((r) => r.failure._tag)).toStrictEqual([
      "NoSuchRequest",
    ]);
    const rejected = replies[0] && Result.isSuccess(replies[0]);
    const choice = rejected ? `private-no-${n}` : `private-yes-${n}`;
    yield* response(wire, String(n), choice);
    const allow = agents.answer(id, a.request, "allow");
    yield* allow;
    yield* missing(allow);
    yield* response(wire, n, `private-yes-${n}`);
    wire.respond(done);
    const items = yield* Fiber.join(reader);
    const request = (request: RequestId) => ({
      _tag: "permission_request",
      turn,
      request,
      ...params,
    });
    const answered = (request: RequestId, reply: string, optionId: string) => ({
      _tag: "permission_answered",
      turn,
      request,
      toolCallId: String(n),
      answerer: "sender",
      reason: "reply",
      reply,
      optionId,
    });
    const last = { _tag: "ended", turn, reason: "end_turn", answer: null, usage: { tokens: null } };
    expect(items).toStrictEqual([
      request(a.request),
      request(b.request),
      { _tag: "update", turn, update: tool },
      { _tag: "update", turn, update: usage(n) },
      answered(b.request, rejected ? "reject" : "allow", choice),
      answered(a.request, "allow", `private-yes-${n}`),
      last,
    ]);
    for (const item of items) if ("request" in item) expect(applyUpdate(opened, item)).toBe(opened);
    expect(items.reduce(applyUpdate, opened)).toStrictEqual({
      ...opened,
      last,
      usage: { used: n, size: n + 1, cost: null },
    });
    expect(yield* agents.session(id)).toStrictEqual(items.reduce(applyUpdate, opened));
    expect(yield* Queue.size(wire.responses)).toBe(0);
  }).pipe(Effect.provide(layer({ first: p.row })));
});

it.effect.prop("P3 only the active session and request pair can answer", draw, ({ n, text }) => {
  const a = hold(),
    b = hold(),
    again = hold();
  const p = peer(n, [...handshake(n), a.receive, again.receive]);
  const other = peer(n, [...handshake(n), b.receive]);
  return Effect.gen(function* () {
    const agents = yield* Agents;
    const { id } = yield* agents.open(options(n));
    const second = yield* agents.open({ ...options(n, "other"), permissions: { _tag: "allow" } });
    const one = yield* start(id, text, a);
    const two = yield* start(second.id, text, b);
    const params = offer(n, text);
    for (const { wire } of [one, two]) {
      wire.request(n, params, "foreign");
      yield* response(wire, n);
    }
    one.wire.request(n, params);
    const { request } = yield* one.question;
    const saved = agents.answer(id, request, "allow");
    yield* missing(agents.answer(second.id, request, "reject"));
    yield* missing(agents.answer(SessionId.make(String(n)), request, "reject"));
    yield* missing(agents.answer(id, RequestId.make(String(n)), "allow"));
    yield* Agents.use((foreign) => missing(foreign.answer(id, request, "reject"))).pipe(
      Effect.provide(layer({})),
    );
    yield* agents.answer(id, request, "reject");
    yield* response(one.wire, n, `private-no-${n}`);
    one.wire.respond(done);
    two.wire.respond(done);
    expect(yield* Fiber.join(one.reader)).toHaveLength(3);
    expect(yield* Fiber.join(two.reader)).toHaveLength(1);
    one.wire.request(n, params);
    yield* response(one.wire, n);
    const later = yield* start(id, text, again);
    later.wire.request(n, params);
    const fresh = yield* later.question;
    expect(fresh.request).not.toBe(request);
    yield* missing(saved);
    yield* agents.answer(id, fresh.request, "allow");
    yield* response(later.wire, n, `private-yes-${n}`);
    later.wire.respond(done);
    yield* Fiber.join(later.reader);
    yield* agents.close(id);
    yield* missing(saved);
  }).pipe(Effect.provide(layer({ first: p.row, other: other.row })));
});

it.effect.prop(
  "P4 every request has its own deadline even without a reader",
  { ...draw, delay: draw.n },
  ({ n, text, delay }) => {
    const held = hold(),
      prompt = hold();
    const p = peer(n, [...handshake(n), held.receive, prompt.receive]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const within = n + delay;
      const { id } = yield* agents.open(options(within));
      const { wire, reader, question, next } = yield* start(id, text, held);
      const params = offer(n, text);
      const no = `private-no-${n}`;
      // Wake the sender at the deadline before the request timer gets a turn.
      const first = yield* Deferred.make<RequestId>();
      const onTime = yield* Effect.forkChild(
        Effect.gen(function* () {
          yield* Effect.sleep(within);
          yield* missing(agents.answer(id, yield* Deferred.await(first), "allow"));
        }),
        { startImmediately: true },
      );
      wire.request(n, params);
      const a = yield* question;
      yield* Deferred.succeed(first, a.request);
      yield* TestClock.adjust(delay);
      wire.request(n + 1, params);
      const b = yield* question;
      wire.request(n + 2, params);
      const c = yield* question;
      yield* TestClock.adjust(n - 1);
      expect(yield* Queue.size(wire.responses)).toBe(0);
      // Two sleeps at the first deadline include the competing sender.
      yield* deadlines(1, 1, delay + 1, delay + 1);
      yield* agents.answer(id, c.request, "allow");
      yield* response(wire, n + 2, `private-yes-${n}`);
      expect(yield* next).toMatchObject({ request: c.request, reply: "allow" });
      yield* deadlines(1, 1, delay + 1);
      yield* TestClock.adjust(1);
      yield* Fiber.join(onTime);
      yield* missing(agents.answer(id, a.request, "allow"));
      const timeout = {
        _tag: "permission_answered",
        answerer: "session",
        reason: "timeout",
        reply: "reject",
        optionId: no,
      };
      yield* response(wire, n, no);
      expect(yield* next).toMatchObject({ ...timeout, request: a.request });
      yield* TestClock.adjust(delay - 1);
      expect(yield* Queue.size(wire.responses)).toBe(0);
      yield* TestClock.adjust(2);
      yield* response(wire, n + 1, no);
      yield* missing(agents.answer(id, b.request, "allow"));
      expect(yield* next).toMatchObject({ ...timeout, request: b.request });
      yield* TestClock.adjust(within);
      expect(yield* Queue.size(wire.responses)).toBe(0);
      wire.notify(usage(n));
      wire.respond(done);
      expect((yield* Fiber.join(reader)).slice(6)).toMatchObject([
        { update: usage(n) },
        { reason: "end_turn" },
      ]);
      const running = yield* Effect.forkChild(agents.prompt(id, { text }));
      const silent = yield* prompt.wire;
      silent.request(n, params);
      silent.request("barrier", params, "foreign");
      yield* response(silent, "barrier");
      yield* TestClock.adjust(within);
      yield* response(silent, n, no);
      silent.respond(done);
      expect((yield* Fiber.join(running)).reason).toBe("end_turn");
      expect(p.notifications).toStrictEqual([]);
      for (const limit of [Duration.zero, Duration.millis(-n), Duration.infinity]) {
        const immediate = hold();
        const q = peer(n, [...handshake(n), immediate.receive]);
        yield* Effect.gen(function* () {
          const service = yield* Agents;
          const session = yield* service.open({
            ...options(n),
            permissions: { _tag: "ask", within: limit },
          });
          const run = yield* start(session.id, text, immediate);
          run.wire.request(n, params);
          const ask = yield* run.question;
          yield* missing(service.answer(session.id, ask.request, "allow"));
          yield* response(run.wire, n, no);
          expect(yield* run.next).toMatchObject({ ...timeout, request: ask.request });
          run.wire.respond(done);
          yield* Fiber.join(run.reader);
        }).pipe(Effect.provide(layer({ first: q.row })));
      }
    }).pipe(Effect.provide(layer({ first: p.row })));
  },
);

it.effect.prop(
  "P5 cancellation drains all waiters and withdrawal affects only one",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      for (const mode of ["cancel", "take", "interrupt"]) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, done]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const params = offer(n, text);
          const prompt =
            mode === "interrupt" ? yield* Effect.forkChild(agents.prompt(id, { text })) : undefined;
          const run = prompt
            ? undefined
            : yield* start(id, text, held, mode === "take" ? 4 : undefined);
          const wire = yield* held.wire;
          wire.request(n, params);
          wire.request(n + 1, params);
          if (run && mode === "cancel") {
            const a = yield* run.question;
            const b = yield* run.question;
            yield* agents.cancel(id, TurnId.make(String(n)));
            yield* deadlines(n, n);
            wire.withdraw(n);
            yield* response(wire, n);
            expect(yield* run.next).toMatchObject({
              request: a.request,
              reason: "withdrawn",
              answerer: "harness",
              reply: "cancelled",
              optionId: null,
            });
            yield* deadlines(n);
            yield* missing(agents.answer(id, a.request, "allow"));
            yield* agents.answer(id, b.request, "reject");
            yield* response(wire, n + 1, `private-no-${n}`);
            expect(yield* run.next).toMatchObject({ request: b.request, reason: "reply" });
            yield* deadlines();
            expect(p.notifications).toStrictEqual([]);
          }
          wire.request(n + 2, params);
          wire.request(n + 3, params);
          if (prompt) {
            wire.request("barrier", params, "foreign");
            yield* response(wire, "barrier");
            yield* Fiber.interrupt(prompt);
          } else if (run && mode === "take") {
            expect(yield* Fiber.join(run.reader)).toHaveLength(4);
          } else if (run) {
            const c = yield* run.question;
            const d = yield* run.question;
            yield* agents.cancel(id, c.turn);
            yield* agents.cancel(id, c.turn);
            for (const { request } of [c, d]) {
              expect(yield* run.next).toMatchObject({
                request,
                answerer: "session",
                reason: "cancel",
                reply: "cancelled",
                optionId: null,
              });
              yield* missing(agents.answer(id, request, "allow"));
            }
          }
          for (const i of mode === "cancel" ? [2, 3] : [0, 1, 2, 3]) yield* response(wire, n + i);
          yield* deadlines();
          wire.request(n + 4, params);
          yield* response(wire, n + 4);
          expect(p.notifications).toStrictEqual([
            { method: "session/cancel", params: { sessionId: p.remote } },
          ]);
          wire.notify(usage(n));
          wire.respond({ stopReason: "cancelled" });
          if (run && mode === "cancel")
            expect((yield* Fiber.join(run.reader)).slice(8)).toMatchObject([
              { update: usage(n) },
              { reason: "cancelled" },
            ]);
          expect((yield* agents.prompt(id, { text })).reason).toBe("end_turn");
          expect(yield* Queue.size(wire.responses)).toBe(0);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

it.effect.prop(
  "P6 settlement retires requests and keeps private data off errors and spans",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = `private-input-${n}`;
      const params = offer(n, input);
      for (const [index, option] of params.options.entries())
        option.name = `private-name-${index}-${n}`;
      const invalid = { stopReason: `private-stop-${n}` };
      const markers = [
        `private-title-${n}`,
        input,
        JSON.stringify(params.toolCall.rawInput),
        ...params.options.flatMap((option) => [
          option.name,
          option.optionId,
          JSON.stringify(option),
        ]),
        JSON.stringify(params.toolCall),
        JSON.stringify(params.options),
        JSON.stringify(params),
        invalid.stopReason,
        JSON.stringify(invalid),
        `failure-${n}`,
      ];
      for (const reply of [done, invalid, "reject", "eof", "close"] as const) {
        const held = hold();
        const p = peer(n, [...handshake(n), held.receive, done]);
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
        const errors = yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const { id } = yield* agents.open(options(n));
          const { wire, reader, question, next, seen } = yield* start(id, text, held);
          wire.request(n, params);
          const a = yield* question;
          yield* agents.answer(id, a.request, "allow");
          yield* response(wire, n, `private-yes-${n}`);
          yield* next;
          wire.request(n + 1, params);
          const b = yield* question;
          yield* deadlines(n);
          if (reply === "close") yield* agents.close(id);
          else wire.respond(reply);
          const result = yield* Effect.result(Fiber.join(reader));
          yield* deadlines();
          if (reply === done)
            expect(Result.getOrThrow(result).at(-1)).toMatchObject({ reason: "end_turn" });
          else
            expect(result).toMatchObject({
              _tag: "Failure",
              failure: { _tag: "HarnessFailed", operation: "prompt" },
            });
          if (reply !== "eof" && reply !== "close") {
            yield* response(wire, n + 1);
            expect(yield* next).toMatchObject({
              request: b.request,
              answerer: "harness",
              reason: "ended",
              reply: "cancelled",
              optionId: null,
            });
            if (reply !== done) expect((yield* agents.session(id)).last).toBeNull();
            expect((yield* agents.prompt(id, { text })).reason).toBe("end_turn");
          }
          const stale = yield* Effect.flip(agents.answer(id, b.request, "allow"));
          expect(stale._tag).toBe("NoSuchRequest");
          if (reply === "close" || reply === "eof") {
            expect(yield* next).toMatchObject({
              request: b.request,
              answerer: reply === "close" ? "session" : "harness",
              reason: reply === "close" ? "close" : "withdrawn",
              reply: "cancelled",
              optionId: null,
            });
          }
          if (reply !== done) expect(yield* Queue.size(seen)).toBe(0);
          return [stale, Result.isFailure(result) ? result.failure : null];
        }).pipe(
          Effect.provideService(Tracer.Tracer, tracer),
          Effect.provide(layer({ first: p.row })),
        );
        expect(spans.some((s) => s.name === "agents.turn")).toBe(true);
        const rendered = inspect(
          {
            errors,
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
            maxStringLength: null,
            maxArrayLength: null,
          },
        );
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
      }
    }),
);

it.effect.prop(
  "P7 joined readers share each request and replay only the end",
  { ...draw, turn: TurnId },
  ({ n, text, turn }) => {
    const held = hold();
    const p = peer(n, [...handshake(n), held.receive, done]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const { id } = yield* agents.open(options(n));
      const input = { id: turn, text };
      const stream = agents.turn(id, input);
      const read = Effect.fnUntraced(function* () {
        const seen = yield* Queue.unbounded<Update | Ended>();
        const reader = yield* stream.pipe(
          Stream.tap((item) => Queue.offer(seen, item)),
          Stream.runCollect,
          Effect.forkChild({ startImmediately: true }),
        );
        return { reader, next: Queue.take(seen) };
      });
      const first = yield* read();
      const wire = yield* held.wire;
      wire.notify(usage(n));
      expect(yield* first.next).toMatchObject({ turn, update: usage(n) });
      const joined = yield* read();
      const params = offer(n, text);
      wire.request(n, params);
      const a = yield* first.next;
      const shared = yield* joined.next;
      expect(shared).toStrictEqual(a);
      if (!("toolCall" in a && "toolCall" in shared)) return expect.fail("missing shared request");
      yield* deadlines(n);
      yield* agents.answer(id, shared.request, "allow");
      yield* missing(agents.answer(id, a.request, "reject"));
      yield* response(wire, n, `private-yes-${n}`);
      const answered = yield* first.next;
      wire.request(n + 1, params);
      const b = yield* first.next;
      if (!("toolCall" in b)) return expect.fail("missing second request");
      yield* Fiber.interrupt(first.reader);
      yield* response(wire, n + 1);
      yield* deadlines();
      yield* agents.cancel(id, turn);
      wire.request(n + 2, params);
      yield* response(wire, n + 2);
      wire.notify(usage(n + 1));
      wire.respond(done);
      const items = yield* Fiber.join(joined.reader);
      expect(p.calls).toHaveLength(3);
      expect(items).toMatchObject([
        a,
        answered,
        b,
        { request: b.request, turn, reason: "cancel", reply: "cancelled" },
        { turn, update: usage(n + 1) },
        { _tag: "ended", turn, reason: "end_turn" },
      ]);
      expect(items.slice(0, 3)).toStrictEqual([a, answered, b]);
      yield* missing(agents.answer(id, b.request, "allow"));
      expect(yield* Stream.runCollect(stream)).toStrictEqual([items.at(-1)]);
      expect(p.notifications).toStrictEqual([
        { method: "session/cancel", params: { sessionId: p.remote } },
      ]);
      expect(yield* Queue.size(wire.responses)).toBe(0);
      expect(p.calls).toHaveLength(3);
    }).pipe(Effect.provide(layer({ first: p.row })));
  },
);
