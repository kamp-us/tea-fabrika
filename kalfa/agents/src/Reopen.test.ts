import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Schema, Stream } from "effect";

import { Agents, Session, type Harness, type Open } from "./index.ts";
import * as Memory from "./memory.ts";
import {
  draw,
  handshake,
  hold,
  layer,
  options,
  peer,
  refused,
  type Wire,
} from "./Peer.test-support.ts";

const resume = { sessionCapabilities: { resume: {} } };
const load = { loadSession: true };
const both = { ...load, ...resume };
const init = { protocolVersion: 1, agentCapabilities: both };
const end = { stopReason: "end_turn" };
const savedAt = (n: number) =>
  Agents.use((a) => a.open(options(n))).pipe(
    Effect.provide(layer({ first: peer(n, handshake(n)).row })),
  );
const savedCodec = Schema.fromJsonString(Session);

it.effect.prop(
  "R2 saved sessions continue only their own history across layers",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = options(n);
      const previous = "first-" + text;
      const script = Memory.row([
        {
          reason: "refusal",
          tokens: null,
          updates: [{ sessionUpdate: "usage_update", used: n, size: n + 1 }],
        },
        { reason: "max_tokens", tokens: null, history: [previous] },
      ]);
      const [encoded, other] = yield* Effect.gen(function* () {
        const a = yield* Agents;
        const one = yield* a.open(input);
        const two = yield* a.open(input);
        expect(one.id).not.toBe(two.id);
        expect(one.remote).not.toBe(two.remote);
        const last = yield* a.prompt(one.id, { text: previous });
        yield* a.prompt(two.id, { text: "second-" + text });
        const session = yield* a.session(one.id);
        expect(session).toMatchObject({ usage: { used: n, size: n + 1 }, last });
        return [Schema.encodeSync(savedCodec)(session), yield* a.session(two.id)] as const;
      }).pipe(Effect.provide(layer({ first: script })));
      expect(encoded).not.toContain(previous);
      const saved = Schema.decodeSync(savedCodec)(encoded);
      const missing = yield* Agents.use((a) => a.reopen(saved, input)).pipe(
        Effect.provide(layer({ first: Memory.row([]) })),
        Effect.flip,
      );
      expect(missing._tag).toBe("CannotReopen");
      yield* Effect.gen(function* () {
        const a = yield* Agents;
        for (const changes of [
          { folder: input.folder + "-other" },
          { remote: "gone-" + n },
          ...["constructor", "__proto__", "toString", "absent-" + n].map((harness) => ({
            harness,
          })),
        ]) {
          expect((yield* Effect.flip(a.reopen({ ...saved, ...changes }, input)))._tag).toBe(
            "CannotReopen",
          );
        }
        expect(yield* a.reopen(saved, input)).toStrictEqual(saved);
        expect(yield* a.session(saved.id)).toStrictEqual(saved);
        yield* a.reopen(other, input);
        expect(script.prompts).toBe(2);
        expect((yield* a.prompt(saved.id, { text })).reason).toBe("max_tokens");
        // The same script entry refuses the other session's different prior text.
        expect(yield* Effect.flip(a.prompt(other.id, { text }))).toMatchObject({
          operation: "prompt",
        });
        const fresh = yield* a.open(input);
        expect((yield* a.prompt(fresh.id, { text })).reason).toBe("refusal");
        expect(script.prompts).toBe(5);
      }).pipe(Effect.provide(layer({ first: script })));
    }),
);

it.effect.prop("R3 compare detached wire values before starting a row", draw, ({ n, text }) =>
  Effect.gen(function* () {
    const input = options(n);
    const command = "/local-" + text;
    const args = [text, "other-" + text];
    const env = [{ name: "env", value: text }];
    const local = {
      name: "local",
      command,
      args,
      env,
      _meta: { z: n, a: { z: text, a: [text, n] } },
    };
    const remote = {
      name: "web",
      type: "http" as const,
      url: "https://example.invalid/" + n,
      headers: [{ name: "key", value: text }],
    };
    const sse = { ...remote, name: "events", type: "sse" as const };
    const servers = [local, remote, sse, sse];
    const expected = structuredClone(servers);
    const equal = [
      { _meta: { a: { a: [text, n], z: text }, z: n }, env, args, command, name: "local" },
      remote,
      sse,
      sse,
    ];
    const changed: Open["servers"][] = [
      [],
      servers.slice(1),
      servers.slice(0, -1),
      [...servers, sse],
      [local, remote, remote, sse],
      [remote, local, sse, sse],
      ...[
        { ...local, name: "new" },
        { ...local, command: command + "!" },
        { ...local, args: [...args].reverse() },
        { ...local, args: [text, text] },
        { ...local, env: [{ name: "env", value: text + "!" }] },
        { ...local, _meta: { z: n, a: { z: text, a: [text, n + 1] } } },
      ].map((first) => [first, remote, sse, sse]),
      ...[
        { ...remote, type: "sse" as const },
        { ...remote, url: remote.url + "!" },
        { ...remote, headers: [{ name: "key", value: text + "!" }] },
      ].map((second) => [local, second, sse, sse]),
    ];
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    // Cloning a class strips its prototype and changes its JSON representation.
    class Label {
      readonly name = text;
      toJSON() {
        return this.name;
      }
    }
    const unreadable = {
      get name() {
        throw new Error(text);
      },
    };
    const invalid = [1n, NaN, undefined, cycle, new Label(), unreadable].map((value) => [
      { ...local, _meta: { value } },
    ]);
    const invalidInput = { _tag: "HarnessFailed", operation: "start" };
    const refusedServers = peer(n, handshake(n));
    yield* Effect.gen(function* () {
      const a = yield* Agents;
      for (const servers of invalid)
        expect(yield* Effect.flip(a.open({ ...input, servers }))).toMatchObject(invalidInput);
      expect(refusedServers.started).toStrictEqual([]);
    }).pipe(Effect.provide(layer({ first: refusedServers.row })));
    const held = hold();
    const first = peer(n, [held.receive, { sessionId: "remote-" + n }]);
    const saved = yield* Effect.gen(function* () {
      const a = yield* Agents;
      const initial = structuredClone(servers);
      const opening = yield* Effect.forkChild(a.open({ ...input, servers: initial }));
      const wire = yield* held.wire;
      initial.reverse();
      for (const item of initial) item.name += "!";
      wire.respond(init);
      return yield* Fiber.join(opening);
    }).pipe(Effect.provide(layer({ first: first.row })));
    expect(first.calls[1]?.params).toStrictEqual({ cwd: input.folder, mcpServers: expected });
    const next = hold();
    const p = peer(n, [next.receive, {}]);
    yield* Effect.gen(function* () {
      const a = yield* Agents;
      for (const servers of changed)
        expect((yield* Effect.flip(a.reopen(saved, { servers })))._tag).toBe("ServersDiffer");
      for (const servers of invalid)
        expect(yield* Effect.flip(a.reopen(saved, { servers }))).toMatchObject(invalidInput);
      expect(refusedServers.started).toStrictEqual([]);
    }).pipe(Effect.provide(layer({ first: refusedServers.row })));
    yield* Effect.gen(function* () {
      const a = yield* Agents;
      const opening = yield* Effect.forkChild(a.reopen(saved, { servers: equal }));
      const wire = yield* next.wire;
      args.push("late");
      equal.reverse();
      wire.respond(init);
      expect(yield* Fiber.join(opening)).toStrictEqual(saved);
      expect(p.calls[1]?.params).toStrictEqual({
        sessionId: saved.remote,
        cwd: input.folder,
        mcpServers: expected,
      });
    }).pipe(Effect.provide(layer({ first: p.row })));
    const empty = { ...input, servers: [] };
    const session = yield* Agents.use((a) => a.open(empty)).pipe(
      Effect.provide(layer({ first: peer(n, handshake(n)).row })),
    );
    expect(
      yield* Agents.use((a) => a.reopen(session, empty)).pipe(
        Effect.provide(layer({ first: peer(n, [init, {}]).row })),
      ),
    ).toStrictEqual(session);
  }),
);

it.effect.prop(
  "R4 restore once by the advertised method without replaying a turn",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const saved = yield* savedAt(n);
      const input = options(n);
      const absent = { sessionCapabilities: { resume: null } };
      for (const [agentCapabilities, method, reply] of [
        [undefined, null, {}],
        [{}, null, {}],
        [{ loadSession: false, ...absent }, null, {}],
        [load, "session/load", null],
        [{ ...load, ...absent }, "session/load", {}],
        [resume, "session/resume", { configOptions: null }],
        [both, "session/resume", { configOptions: [] }],
      ] as const) {
        const held = hold();
        const p = peer(n, [
          { protocolVersion: 1, agentCapabilities },
          method ? held.receive : {},
          end,
        ]);
        yield* Effect.gen(function* () {
          const a = yield* Agents;
          const opening = a.reopen(saved, input);
          if (!method) {
            expect((yield* Effect.flip(opening))._tag).toBe("CannotReopen");
            expect(p.calls.map((c) => c.method)).toStrictEqual(["initialize"]);
            expect(p.released).toStrictEqual([saved.folder]);
            return;
          }
          const pending = yield* Effect.forkChild(opening);
          const wire = yield* held.wire;
          wire.notify({ sessionUpdate: "usage_update", used: n, size: n + 1 });
          wire.notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
          wire.request(n, { toolCall: { toolCallId: text }, options: [] });
          expect(yield* Queue.take(wire.responses)).toMatchObject({
            id: n,
            result: { outcome: { outcome: "cancelled" } },
          });
          wire.respond(reply);
          expect(yield* Fiber.join(pending)).toStrictEqual(saved);
          expect(p.started).toStrictEqual([saved.folder]);
          expect(p.calls.slice(1)).toStrictEqual([
            {
              method,
              params: { sessionId: saved.remote, cwd: saved.folder, mcpServers: input.servers },
            },
          ]);
          const items = yield* Stream.runCollect(a.turn(saved.id, { text }));
          expect(items.map((item) => item._tag)).toStrictEqual(["ended"]);
          expect((yield* a.session(saved.id)).usage).toBeNull();
          expect(p.calls[2]?.params).toMatchObject({ sessionId: saved.remote });
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

const offer = (category: string, id: string, word: string) => ({
  type: "select",
  category,
  id,
  name: id,
  currentValue: "current-" + id,
  options: [{ group: id, name: id, options: [{ value: word, name: id }] }],
});
const choice = (typed: string | null, resolved: string) => ({ typed, resolved });

it.effect.prop(
  "R5 reapply typed words model first against the latest offers",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const saved = yield* savedAt(n);
      const input = options(n);
      const model = "model-" + text;
      const effort = "effort-" + text;
      for (const [m, e, missing] of [
        [null, null],
        [model, null],
        [null, effort],
        [model, effort],
        ["", ""],
        [model, effort, "model"],
        [model, effort, "effort"],
      ] as const) {
        const old = offer("thought_level", "old-" + n, e ?? effort);
        const fresh = offer("thought_level", "fresh-" + n, e ?? effort);
        const first = offer("model", "new-" + n, m ?? model);
        const second = { ...first, currentValue: "later-" + text };
        const final = { ...fresh, currentValue: "last-" + text };
        const offered = missing === "model" ? [old] : [first, old];
        const p = peer(n, [
          init,
          { configOptions: offered },
          ...(m === null
            ? []
            : [{ configOptions: missing === "effort" ? [second] : [second, fresh] }]),
          { configOptions: [second, final] },
        ]);
        const session = {
          ...saved,
          model: choice(m, "prior-" + n),
          effort: choice(e, "prior-" + n),
        };
        yield* Effect.gen(function* () {
          const a = yield* Agents;
          const opening = a.reopen(session, input);
          if (missing) {
            expect(yield* Effect.flip(opening)).toMatchObject({
              _tag: "NotOffered",
              option: missing,
            });
            expect((yield* Effect.flip(a.session(saved.id)))._tag).toBe("NoSession");
            expect(p.released).toStrictEqual([input.folder]);
          } else {
            const restored = yield* opening;
            expect(restored).toStrictEqual({
              ...saved,
              model: choice(m, m === null && e === null ? first.currentValue : second.currentValue),
              effort: choice(
                e,
                e !== null
                  ? final.currentValue
                  : m === null
                    ? old.currentValue
                    : fresh.currentValue,
              ),
            });
            expect(yield* a.session(saved.id)).toStrictEqual(restored);
          }
          const set = (configId: string, value: string) => ({
            method: "session/set_config_option",
            params: { sessionId: saved.remote, configId, value },
          });
          expect(p.calls.slice(2)).toStrictEqual([
            ...(m !== null && missing !== "model" ? [set(first.id, m)] : []),
            ...(e !== null && !missing ? [set(m === null ? old.id : fresh.id, e)] : []),
          ]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

const reject = (code: number) => (wire: Wire) => wire.reject(code);
const select = (n: number, text: string) => ({
  configOptions: [offer("model", "id-" + n, text)],
});

it.effect.prop(
  "R6 setup failures stop at the failing request and release the row",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = { ...options(n), model: text };
      const saved = { ...(yield* savedAt(n)), model: choice(text, "prior-" + n) };
      const failed = (operation: string) => ({ _tag: "HarnessFailed", operation });
      expect(
        yield* Agents.use((a) => a.reopen(saved, input)).pipe(
          Effect.provide(layer({ first: refused })),
          Effect.flip,
        ),
      ).toMatchObject(failed("start"));
      for (const opening of [true, false]) {
        const setup = opening ? "open" : "reopen";
        const second = { ...select(n, text), ...(opening ? { sessionId: saved.remote } : {}) };
        const steps = [
          "initialize",
          opening ? "session/new" : "session/resume",
          "session/set_config_option",
        ];
        for (const [index, operation] of ["initialize", setup, "set"].entries()) {
          const malformed =
            index === 0
              ? [
                  { protocolVersion: n + 1 },
                  ...[
                    { loadSession: n },
                    { sessionCapabilities: { resume: true } },
                    { sessionCapabilities: { resume: [] } },
                  ].map((agentCapabilities) => ({ protocolVersion: 1, agentCapabilities })),
                ]
              : [
                  { ...second, configOptions: {} },
                  { ...second, configOptions: [{ type: "select" }] },
                  [],
                ];
          for (const [reply, expected] of [
            ...[...malformed, "eof" as const, "reject" as const].map(
              (reply) => [reply, failed(operation)] as const,
            ),
            [reject(-32000), { _tag: "SignedOut" }],
            ...[-32002, -32601].map(
              (code) =>
                [
                  reject(code),
                  operation === "reopen" ? { _tag: "CannotReopen" } : failed(operation),
                ] as const,
            ),
          ] as const) {
            const p = peer(n, [...[init, second].slice(0, index), reply]);
            yield* Effect.gen(function* () {
              const a = yield* Agents;
              const failure = opening
                ? yield* Effect.flip(a.open(input))
                : yield* Effect.flip(a.reopen(saved, input));
              expect(failure).toMatchObject(expected);
              expect((yield* Effect.flip(a.session(saved.id)))._tag).toBe("NoSession");
              expect(p.calls.map((c) => c.method)).toStrictEqual(steps.slice(0, index + 1));
              expect(p.released).toStrictEqual([input.folder]);
            }).pipe(Effect.provide(layer({ first: p.row })));
            expect(p.released).toStrictEqual([input.folder]);
          }
        }
      }
    }),
);

it.effect.prop(
  "R7 reserve one id until setup settles and replace a dead connection once",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      const input = options(n);
      const saved = { ...(yield* savedAt(n)), model: choice(text, "prior-" + n) };
      const ready = [init, select(n, text), select(n, text)];
      for (const index of [0, 1, 2]) {
        const stalled = peer(n, [...ready.slice(0, index), "wait"]);
        const dead = peer(n, [...ready, "eof"]);
        const next = peer(n, [...ready, end]);
        const sibling = peer(n, [...handshake(n), end]);
        const rows = [stalled, dead, next];
        const first: Harness = { start: (folder) => (rows.shift()?.row ?? refused).start(folder) };
        yield* Effect.gen(function* () {
          const a = yield* Agents;
          const opening = a.reopen(saved, input);
          const pending = yield* Effect.forkChild(opening);
          yield* stalled.waiting;
          expect((yield* Effect.flip(a.session(saved.id)))._tag).toBe("NoSession");
          expect((yield* Effect.flip(opening))._tag).toBe("CannotReopen");
          const other = yield* a.open(options(n, "sibling"));
          yield* Fiber.interrupt(pending);
          expect(stalled.released).toStrictEqual([input.folder]);
          expect((yield* Effect.flip(a.session(saved.id)))._tag).toBe("NoSession");
          const live = yield* opening;
          expect((yield* Effect.flip(opening))._tag).toBe("CannotReopen");
          expect(yield* a.session(saved.id)).toStrictEqual(live);
          expect(yield* Effect.flip(a.prompt(live.id, { text }))).toMatchObject({
            operation: "prompt",
          });
          expect(yield* opening).toStrictEqual(live);
          expect(dead.released).toStrictEqual([input.folder]);
          expect((yield* a.prompt(live.id, { text })).reason).toBe("end_turn");
          yield* a.close(live.id);
          yield* a.close(live.id);
          expect((yield* Effect.flip(a.session(saved.id)))._tag).toBe("NoSession");
          expect((yield* a.prompt(other.id, { text })).reason).toBe("end_turn");
        }).pipe(Effect.provide(layer({ first, sibling: sibling.row })));
        for (const p of [stalled, dead, next, sibling]) {
          expect(p.started).toStrictEqual([input.folder]);
          expect(p.released).toStrictEqual([input.folder]);
        }
      }
    }),
);
