import type { SessionConfigOption, SessionUpdate } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Schema, Stream } from "effect";

import { Agents, applyUpdate, Session, SessionId, TurnId } from "./index.ts";
import { draw, hold, layer, options, peer, type Wire } from "./Peer.test-support.ts";

const inputs = { ...draw, label: Schema.String, key: Schema.String, level: Schema.String };
const init = { protocolVersion: 1 };
const opened = (n: number, configOptions?: unknown) => ({
  sessionId: `remote-${n}`,
  configOptions,
});
const end = { stopReason: "end_turn" };
const change = (sessionId: string, configId: string, value: string) => ({
  method: "session/set_config_option",
  params: { sessionId, configId, value },
});
const pair = (typed: string | null, resolved: string | null) => ({ typed, resolved });
const select = (
  category: string | null,
  id: string,
  currentValue: string,
  word: string,
  name: string,
  grouped = false,
) => {
  const options = [{ name, value: word }];
  return {
    type: "select",
    id,
    category,
    name,
    currentValue,
    options: grouped
      ? [
          { name, group: "empty", options: [] },
          { name, group: "later", options },
        ]
      : options,
  } satisfies SessionConfigOption;
};
const config = (...configOptions: SessionConfigOption[]): SessionUpdate => ({
  sessionUpdate: "config_option_update",
  configOptions,
});
const range = (n: number) => ({
  type: "range",
  id: "verbosity",
  category: "_verbosity",
  currentValue: n,
  name: "Verbosity",
});
const roundTrip = Schema.fromJsonString(Session);

it.effect.prop(
  "M2 defaults and refusals use only offered values in the named category",
  inputs,
  ({ n, text, key, label }) =>
    Effect.gen(function* () {
      const word = "A" + text;
      const name = "label-" + label;
      const base = select("model", "model", text, word, name);
      const effort = select("thought_level", key, word, word, name, true);
      const { category: _, ...uncategorized } = base;
      const noise = [
        uncategorized,
        { ...base, id: "effort", category: null },
        { ...base, category: "_custom", id: "reasoning_effort" },
        { ...base, category: "mode", id: "thought_level" },
        { type: "boolean", id: "toggle", category: "model", currentValue: true, name },
      ];
      const input = options(n);
      for (const [list, model, level] of [
        [undefined, null, null],
        [null, null, null],
        [[], null, null],
        [noise, null, null],
        [
          [
            { ...base, type: "future-" + key },
            { ...effort, type: "future-" + key },
          ],
          null,
          null,
        ],
        [[range(n), base, effort], text, word],
        [[{ ...base, options: [] }], text, null],
        [[effort], null, word],
        [[effort, base], text, word],
      ] as const) {
        const p = peer(n, [init, opened(n, list)]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const session = yield* agents.open(input);
          expect(session).toMatchObject({ model: pair(null, model), effort: pair(null, level) });
          expect(Schema.decodeSync(roundTrip)(Schema.encodeSync(roundTrip)(session))).toStrictEqual(
            session,
          );
          for (const option of ["model", "effort"] as const) {
            const invalid = [name, "a" + text, " " + word, word + " ", ""];
            if (option === "model" ? model === null || level === null : level === null)
              invalid.push(word);
            for (const value of invalid) {
              const to = { [option]: value };
              const refusal = { _tag: "NotOffered", option };
              expect(yield* Effect.flip(agents.set(session.id, to))).toMatchObject(refusal);
            }
            const failed = peer(n, [init, opened(n, list)]);
            const refused = yield* Agents.use((other) =>
              other.open({ ...input, [option]: name }),
            ).pipe(Effect.provide(layer({ first: failed.row })), Effect.flip);
            expect(refused).toMatchObject({ _tag: "NotOffered", option });
            expect(failed.calls).toHaveLength(2);
            expect(failed.released).toStrictEqual([input.folder]);
          }
          expect(yield* agents.session(session.id)).toStrictEqual(session);
          expect(p.calls.slice(1)).toStrictEqual([
            { method: "session/new", params: { cwd: input.folder, mcpServers: input.servers } },
          ]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
    }),
);

it.effect.prop(
  "M3 each confirmed change replaces both offers before the next choice",
  inputs,
  ({ n, text, key, label, level }) =>
    Effect.gen(function* () {
      for (const [id, word] of [
        ["effort", level],
        ["reasoning_effort", ""],
        ["other-" + key, " " + level],
      ] as const) {
        const model = select("model", "m-" + key, text, text, label, true);
        const effort = select("thought_level", id, "default", word, label, true);
        const fresh = select("thought_level", "e-" + key, "actual-" + level, "new-" + level, label);
        const resolved = "resolved-" + text;
        const later = "later-" + text;
        const afterModel = {
          configOptions: [effort, select("model", model.id, "first-" + text, later, label)],
        };
        const afterBoth = { configOptions: [{ ...model, currentValue: resolved }, fresh] };
        const afterSet = { configOptions: [range(n), ...afterModel.configOptions] };
        const removed = {
          configOptions: [
            { ...model, currentValue: "fallback-" + text },
            { ...effort, type: "future-" + key },
          ],
        };
        const p = peer(n, [init, opened(n, [model]), afterModel, afterBoth, afterSet, removed]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const first = yield* agents.open({ ...options(n), model: text, effort: word });
          const saved = { model: pair(text, resolved), effort: pair(word, fresh.currentValue) };
          expect(first).toMatchObject(saved);
          expect(Schema.decodeSync(roundTrip)(Schema.encodeSync(roundTrip)(first))).toStrictEqual(
            first,
          );
          expect(yield* agents.set(first.id, {})).toStrictEqual(first);
          expect(yield* Effect.flip(agents.set(first.id, { effort: word }))).toMatchObject({
            _tag: "NotOffered",
            option: "effort",
          });
          const second = yield* agents.set(first.id, { effort: "new-" + level });
          const changed = {
            model: pair(text, "first-" + text),
            effort: pair("new-" + level, "default"),
          };
          expect(second).toMatchObject(changed);
          expect(yield* agents.session(first.id)).toStrictEqual(second);
          expect(
            yield* Effect.flip(agents.set(first.id, { model: later, effort: word })),
          ).toMatchObject({ _tag: "NotOffered", option: "effort" });
          expect(yield* agents.session(first.id)).toMatchObject({
            model: pair(later, "fallback-" + text),
            effort: pair("new-" + level, null),
          });
          expect(first).toMatchObject(saved);
          expect(second).toMatchObject(changed);
          expect(p.calls.slice(2)).toStrictEqual([
            change(p.remote, model.id, text),
            change(p.remote, id, word),
            change(p.remote, fresh.id, "new-" + level),
            change(p.remote, model.id, later),
          ]);
        }).pipe(Effect.provide(layer({ first: p.row })));
      }
      const effort = select("thought_level", key, level, level, label);
      const p = peer(n, [init, opened(n, [effort]), { configOptions: [] }]);
      const first = yield* Agents.use((a) => a.open({ ...options(n), effort: level })).pipe(
        Effect.provide(layer({ first: p.row })),
      );
      expect(first).toMatchObject({ model: pair(null, null), effort: pair(level, null) });
      expect(p.calls.slice(2)).toStrictEqual([change(p.remote, key, level)]);
    }),
);

it.effect.prop(
  "M4 malformed replies and broken writes stop the exchange and release failed opens",
  inputs,
  ({ n, text, key, label, level }) =>
    Effect.gen(function* () {
      const model = select("model", key, text, text, label);
      const effort = select("thought_level", "e-" + key, level, level, label);
      const list = [model, effort, range(n)];
      const start = [init, opened(n, list)];
      const input = { ...options(n), model: text, effort: level };
      const broken = [
        n,
        [{ ...model, id: n }],
        [{ ...model, category: n }],
        [{ ...model, currentValue: n }],
        [{ ...model, type: "boolean" }],
        [{ ...model, type: n }],
        [{ ...model, type: null }],
        [{ ...model, type: undefined }],
        [{ ...model, options: null }],
        [{ ...model, options: [{ value: n }] }],
        [{ ...model, options: [{ group: key, options: [{ value: n }] }] }],
      ];
      const check = Effect.fnUntraced(function* (
        p: ReturnType<typeof peer>,
        operation: string,
        count: number,
      ) {
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const failed = yield* Effect.flip(agents.open(input));
          expect(failed).toMatchObject({ _tag: "HarnessFailed", operation });
          expect(p.released).toStrictEqual([input.folder]);
        }).pipe(Effect.provide(layer({ first: p.row })));
        expect(p.released).toStrictEqual([input.folder]);
        expect(p.calls.map((c) => c.method)).toStrictEqual([
          "initialize",
          "session/new",
          ...Array.from({ length: count }, () => "session/set_config_option"),
        ]);
      });
      for (const bad of broken) yield* check(peer(n, [init, opened(n, bad)]), "open", 0);
      for (const prefix of [start, [...start, { configOptions: list }]]) {
        for (const failure of [
          "reject",
          "eof",
          {},
          { configOptions: null },
          ...broken.map((configOptions) => ({ configOptions })),
        ] as const)
          yield* check(peer(n, [...prefix, failure]), "set", prefix.length - 1);
        const stalled = peer(n, [...prefix, "wait"]);
        yield* Effect.gen(function* () {
          const agents = yield* Agents;
          const opening = yield* Effect.forkChild(agents.open(input));
          yield* stalled.waiting;
          yield* Fiber.interrupt(opening);
          expect(stalled.released).toStrictEqual([input.folder]);
        }).pipe(Effect.provide(layer({ first: stalled.row })));
      }
      const p = peer(n, [...start, { configOptions: [effort] }, {}]);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        const { id } = yield* agents.open(options(n));
        expect(yield* Effect.flip(agents.set(id, input))).toMatchObject({
          _tag: "HarnessFailed",
          operation: "set",
        });
        expect(yield* agents.session(id)).toMatchObject({
          model: pair(text, null),
          effort: pair(null, level),
        });
      }).pipe(Effect.provide(layer({ first: p.row })));
    }),
);

// A reply to a later ACP request proves the client has read the preceding notifications.
const barrier = Effect.fnUntraced(function* (wire: Wire) {
  wire.request(1, { toolCall: { toolCallId: "sync" }, options: [] }, "foreign");
  yield* Queue.take(wire.responses);
});

it.effect.prop(
  "M5 config updates replace offers across turns and replay in wire order",
  inputs,
  ({ n, text, key, label, level }) => {
    const model = select("model", key, "start", text, label);
    const effort = select("thought_level", "e-" + key, level, level, label, true);
    const fallback = { ...model, currentValue: "fallback-" + text };
    const first = hold();
    const abandoned = hold();
    const busy = hold();
    const changeDuringTurn = hold();
    const start = [init, opened(n, [model])];
    const p = peer(n, [
      ...start,
      { configOptions: [model, effort] },
      first.receive,
      { configOptions: [model] },
      abandoned.receive,
      busy.receive,
      changeDuringTurn.receive,
    ]);
    const other = peer(n, start);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const seed = yield* agents.open({ ...options(n), model: text });
      expect(seed).toMatchObject({ model: pair(text, "start"), effort: pair(null, level) });
      const { id } = seed;
      const sibling = yield* agents.open(options(n, "other"));
      const reader = yield* Effect.forkChild(Stream.runCollect(agents.turn(id, { text })));
      const wire = yield* first.wire;
      const usage = { sessionUpdate: "usage_update", used: n, size: n + 1 } as const;
      const updates = [config(), usage, config(effort), config(fallback, effort)];
      for (const item of updates) wire.notify(item);
      wire.notify(config(), "foreign");
      wire.respond(end);
      const items = yield* Fiber.join(reader);
      const live = yield* agents.session(id);
      expect(live).toMatchObject({
        model: pair(text, fallback.currentValue),
        effort: pair(null, level),
        usage: { used: n, size: n + 1, cost: null },
        last: { reason: "end_turn" },
      });
      expect(items).toStrictEqual([
        ...updates.map((update) => ({ _tag: "update", turn: live.last?.turn, update })),
        live.last,
      ]);
      expect(items.reduce(applyUpdate, seed)).toStrictEqual(live);
      expect(seed).toMatchObject({ model: pair(text, "start"), usage: null, last: null });
      wire.notify(config());
      yield* barrier(wire);
      expect(yield* agents.session(id)).toStrictEqual({
        ...live,
        model: pair(text, null),
        effort: pair(null, null),
      });
      expect(yield* Effect.flip(agents.set(id, { model: text }))).toMatchObject({
        _tag: "NotOffered",
        option: "model",
      });
      wire.notify(config(effort));
      yield* barrier(wire);
      const changed = yield* agents.set(id, { effort: level });
      expect(changed).toStrictEqual({
        ...live,
        model: pair(text, "start"),
        effort: pair(level, null),
      });
      expect(p.calls[4]).toStrictEqual(change(p.remote, effort.id, level));
      const left = yield* Effect.forkChild(agents.prompt(id, { text }));
      const late = yield* abandoned.wire;
      yield* Fiber.interrupt(left);
      late.notify(config(fallback));
      yield* barrier(late);
      expect(yield* agents.session(id)).toStrictEqual({
        ...changed,
        model: pair(text, fallback.currentValue),
      });
      late.respond({ stopReason: "cancelled" });
      const next = yield* Effect.forkChild(agents.prompt(id, { text }));
      const active = yield* busy.wire;
      const pending = yield* Effect.forkChild(agents.set(id, { model: text }));
      const answer = yield* changeDuringTurn.wire;
      for (let i = 0; i < 8; i++)
        active.notify({
          sessionUpdate: "tool_call",
          toolCallId: key + i,
          title: label,
          status: "completed",
        });
      active.notify(config());
      answer.respond({ configOptions: [model, effort] });
      active.respond(end);
      active.notify(config(fallback, effort));
      yield* barrier(active);
      yield* Fiber.join(pending);
      const last = yield* Fiber.join(next);
      expect(yield* agents.session(id)).toStrictEqual({
        ...changed,
        last,
        model: pair(text, fallback.currentValue),
        effort: pair(level, level),
      });
      expect(yield* agents.session(sibling.id)).toStrictEqual(sibling);
    }).pipe(Effect.provide(layer({ first: p.row, other: other.row })));
  },
);

it.effect.prop(
  "M6 changes serialize with dispatch and respect interruption and close",
  inputs,
  ({ n, text, key, label, level }) => {
    const model = select("model", key, "start", text, label);
    const effort = select("thought_level", "e-" + key, level, level, label);
    const initial = { configOptions: [model] };
    const both = { configOptions: [model, effort] };
    const prompt = hold();
    const first = hold();
    const second = hold();
    const third = hold();
    const closing = hold();
    const p = peer(n, [
      init,
      opened(n, [model]),
      prompt.receive,
      first.receive,
      second.receive,
      both,
      end,
      third.receive,
      initial,
      closing.receive,
    ]);
    const other = peer(n, [init, opened(n, [model]), initial, initial]);
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const { id } = yield* agents.open(options(n));
      const sibling = yield* agents.open(options(n, "other"));
      const missing = (a: Agents["Service"], id: SessionId) => Effect.flip(a.set(id, {}));
      expect((yield* missing(agents, SessionId.make("unknown-" + n)))._tag).toBe("NoSession");
      expect(
        (yield* Agents.use((a) => missing(a, id)).pipe(Effect.provide(layer({ first: other.row }))))
          ._tag,
      ).toBe("NoSession");
      const turn = TurnId.make("turn-" + n);
      const running = yield* Effect.forkChild(agents.prompt(id, { text, id: turn }));
      const active = yield* prompt.wire;
      const setting = yield* Effect.forkChild(agents.set(id, { model: text, effort: level }));
      const a = yield* first.wire;
      const waiting = yield* Effect.forkChild(agents.set(id, { effort: level }), {
        startImmediately: true,
      });
      const next = yield* Effect.forkChild(agents.prompt(id, { text }), { startImmediately: true });
      yield* agents.cancel(id, turn);
      active.respond({ stopReason: "cancelled" });
      yield* Fiber.join(running);
      yield* agents.set(sibling.id, { model: text });
      expect(p.calls).toHaveLength(4);
      expect(p.notifications).toHaveLength(1);
      a.respond(both);
      const b = yield* second.wire;
      yield* barrier(b);
      expect(p.calls).toHaveLength(5);
      b.respond({ configOptions: [model, { ...effort, id: "changed-" + key }] });
      yield* Fiber.join(setting);
      yield* Fiber.join(waiting);
      yield* Fiber.join(next);
      expect(p.calls.slice(3)).toStrictEqual([
        change(p.remote, key, text),
        change(p.remote, effort.id, level),
        change(p.remote, "changed-" + key, level),
        {
          method: "session/prompt",
          params: { sessionId: p.remote, prompt: [{ type: "text", text }] },
        },
      ]);
      const sent = yield* Effect.forkChild(agents.set(id, { model: text }));
      const c = yield* third.wire;
      yield* Fiber.interrupt(sent);
      const after = yield* Effect.forkChild(agents.set(id, { effort: level }), {
        startImmediately: true,
      });
      yield* agents.set(sibling.id, { model: text });
      expect(p.calls).toHaveLength(8);
      c.respond({ configOptions: [model, { ...effort, id: "after-" + key }] });
      yield* Fiber.join(after);
      expect(p.calls[8]).toStrictEqual(change(p.remote, "after-" + key, level));
      const pending = yield* Effect.forkChild(agents.set(id, { model: text }));
      yield* closing.wire;
      const queued = yield* Effect.forkChild(agents.set(id, { model: text }), {
        startImmediately: true,
      });
      const blocked = yield* Effect.forkChild(agents.prompt(id, { text }), {
        startImmediately: true,
      });
      yield* agents.close(id);
      expect((yield* Effect.flip(Fiber.join(pending)))._tag).toBe("HarnessFailed");
      expect((yield* Effect.flip(Fiber.join(queued)))._tag).toBe("NoSession");
      expect((yield* Effect.flip(Fiber.join(blocked)))._tag).toBe("NoSession");
      expect((yield* missing(agents, id))._tag).toBe("NoSession");
      expect((yield* Effect.flip(agents.session(id)))._tag).toBe("NoSession");
      expect(p.calls).toHaveLength(10);
      expect(p.released).toStrictEqual([options(n).folder]);
    }).pipe(Effect.provide(layer({ first: p.row, other: other.row })));
  },
);
