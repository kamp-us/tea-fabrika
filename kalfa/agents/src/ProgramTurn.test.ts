import { expect, it } from "@effect/vitest";
import { AgentId, HumanId } from "@kalfa/identity";
import { Effect, Option, Queue, Schema } from "effect";
import { TestClock } from "effect/testing";

import { RequestId, TurnId } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { handshake, hold, peer, type Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, fixture, settle, until } from "./ProgramTurn.test-support.ts";

it.effect.prop(
  "T1 the child commits prompt steps while opening and sends each turn in order",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const open = hold(),
        first = hold(),
        second = hold();
      const p = peer(draw.n, [
        { protocolVersion: 1 },
        open.receive,
        first.receive,
        second.receive,
        normal,
      ]);
      const f = yield* fixture(draw, p);
      const refs = [
        yield* f.send(),
        yield* f.send(),
        yield* f.send({ ...f.prompt, text: "last" + draw.text }),
      ];
      const wire = yield* open.wire;
      yield* until(() => f.calls.length === 3);
      yield* settle;
      expect(yield* f.state(refs[0]!)).toBe("opening");
      const journal = JSON.stringify(yield* f.history);
      for (const [i, call] of f.calls.entries()) {
        if (call._tag !== "prompt") return expect.fail("missing deferred prompt");
        expect(call.reference).toBe(refs[i]);
        expect(call.turn).toBe("tool-1:" + call.delivery);
        expect(journal).toContain(call.token.id);
        expect(journal).toContain(call.turn);
      }
      expect(f.prompts()).toHaveLength(0);
      wire.respond({ sessionId: p.remote });
      const a = yield* first.wire;
      expect(f.prompts()).toHaveLength(1);
      expect(yield* f.state(refs[0]!)).toBe("turn");
      a.respond(normal);
      const b = yield* second.wire;
      expect(f.replies.map((r) => r.reference)).toEqual(refs.slice(0, 1));
      b.respond(normal);
      yield* until(() => f.calls.filter((c) => c._tag === "consume").length === 3);
      expect(f.replies.map((r) => r.reference)).toEqual(refs);
      expect(f.prompts().map((c) => c.params)).toEqual(
        [f.prompt.text, f.prompt.text, "last" + draw.text].map((text) => ({
          sessionId: p.remote,
          prompt: [{ type: "text", text }],
        })),
      );
      expect(p.started).toHaveLength(1);
      expect(yield* f.state(refs[0]!)).toBe("idle");
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T2 sessions belong to one start and all five work fields",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal, normal]);
      const f = yield* fixture(draw, p);
      const { work } = f;
      const original = yield* f.send();
      yield* f.send();
      yield* until(() => f.replies.length === 2);
      expect(p.started).toHaveLength(1);
      const other = AgentId.make(draw.id === "other" ? "next" : "other");
      const variants = [
        { ...work, starter: HumanId.make(draw.human) },
        { ...work, role: work.role + "|" + work.job },
        { ...work, room: work.room + "|" + work.role },
        { ...work, job: work.job + "|" + work.room },
      ];
      for (const key of [...variants, { ...work, agent: other }]) {
        f.access.work = key;
        expect(yield* Effect.isSuccess(f.state(original))).toBe(false);
      }
      delete f.access.work;
      for (const key of variants) yield* f.send(f.prompt, key);
      yield* until(() => f.replies.length === 2 + variants.length);
      expect(p.started).toHaveLength(1 + variants.length);
      expect((yield* all(f.local)).filter((r) => r.type === "opened")).toHaveLength(
        1 + variants.length,
      );
      const next = yield* f.summon(other).pipe(Effect.flip);
      expect(next).toMatchObject({ reason: "NameTaken" });
      yield* f.end("stop");
      const fresh = yield* f.summon(other);
      yield* f.send(f.prompt, { ...work, agent: other }, fresh.id);
      yield* until(() => f.replies.length === 3 + variants.length);
      expect(p.started).toHaveLength(2 + variants.length);
      expect(f.replies.at(-1)?.start).toBe(fresh.id);
    }).pipe(Effect.provide(services)),
  runs,
);

const question = (toolCallId: string) => ({
  toolCall: { toolCallId, title: toolCallId },
  options: [
    { kind: "allow_once" as const, optionId: "yes", name: "Yes" },
    { kind: "reject_once" as const, optionId: "no", name: "No" },
  ],
});

it.effect.prop(
  "T5 asking counts live requests and cancel reaches only its own turn",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const reply of ["allow", "reject"] as const) {
        yield* Effect.gen(function* () {
          const first = hold(),
            second = hold(),
            autoWire = hold();
          let opens = 0;
          const p = peer(draw.n, [
            ...handshake(draw.n),
            (wire) => (opens++ === 0 ? first : autoWire).receive(wire),
            second.receive,
          ]);
          const f = yield* fixture(draw, p);
          const ref = yield* f.send();
          const a = yield* first.wire;
          const turn = TurnId.make("tool-1:" + f.calls[0]!.delivery);
          const ask = (id: number) => a.request(id, question("tool-" + id + "-" + draw.n));
          ask(1);
          ask(2);
          yield* settle;
          expect(yield* f.state(ref)).toBe("asking");
          const items = (yield* f.session).rows.filter((row) => row.type === "updated");
          expect(items).toHaveLength(2);
          const request = RequestId.make(Object(items[0]?.body).item.request);
          const answer = { _tag: "answer", request, reply, turn } as const;
          yield* f.send({ ...answer, turn: TurnId.make("other") });
          yield* settle;
          expect(yield* Queue.size(a.responses)).toBe(0);
          yield* f.send(answer);
          expect(yield* Queue.take(a.responses)).toMatchObject({
            id: 1,
            result: { outcome: { optionId: reply === "allow" ? "yes" : "no" } },
          });
          yield* f.send(answer);
          yield* settle;
          expect(yield* f.state(ref)).toBe("asking");
          yield* TestClock.adjust(draw.n);
          expect(yield* Queue.take(a.responses)).toMatchObject({
            id: 2,
            result: { outcome: { optionId: "no" } },
          });
          yield* settle;
          expect(yield* f.state(ref)).toBe("turn");
          ask(3);
          yield* settle;
          expect(yield* f.state(ref)).toBe("asking");
          a.withdraw(3);
          yield* settle;
          expect(yield* f.state(ref)).toBe("turn");
          ask(4);
          yield* settle;
          yield* f.send();
          const cancel = { _tag: "cancel", turn } as const;
          yield* f.send(cancel);
          yield* until(() => p.notifications.length > 0);
          expect(f.replies).toHaveLength(0);
          expect(f.prompts()).toHaveLength(1);
          a.respond({ stopReason: "cancelled" });
          const b = yield* second.wire;
          yield* f.send(cancel);
          yield* settle;
          expect(p.notifications).toHaveLength(1);
          b.respond(normal);
          yield* until(() => f.replies.length === 2);
          expect(yield* f.state(ref)).toBe("idle");
          expect(p.started).toHaveLength(1);
          const auto = { ...f.work, job: "auto" };
          f.access.rule = { _tag: reply };
          const other = yield* f.send(f.prompt, auto);
          yield* until(() => f.prompts().length === 3);
          const c = yield* autoWire.wire;
          c.request(5, question("auto"));
          expect(yield* Queue.take(c.responses)).toMatchObject({
            id: 5,
            result: { outcome: { optionId: reply === "allow" ? "yes" : "no" } },
          });
          yield* settle;
          expect(yield* f.state(other)).toBe("turn");
          c.respond(normal);
          yield* until(() => f.replies.length === 3);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "T6 config sets only authorized offered choices before the next turn",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const keys of [["model"], ["effort"], ["model", "effort"]]) {
        yield* Effect.gen(function* () {
          const first = hold();
          const model = "model-" + draw.n,
            effort = "effort-" + draw.n;
          const configOptions = [model, effort].map((value) => ({
            type: "select",
            id: value,
            name: value,
            category: value === model ? "model" : "thought_level",
            currentValue: "resolved-" + value,
            options: [{ value, name: value }],
          }));
          let opening = 0;
          const p = peer(draw.n, [
            { protocolVersion: 1 },
            { sessionId: "remote-" + draw.n, configOptions },
            (wire) => (opening++ === 0 ? first.receive(wire) : wire.respond({ configOptions })),
            ...keys.map(
              (_, index) => (wire: Wire) =>
                wire.respond(opening > 1 && index === keys.length - 1 ? normal : { configOptions }),
            ),
            normal,
          ]);
          const f = yield* fixture(draw, p);
          yield* f.send();
          const wire = yield* first.wire;
          const config = {
            _tag: "config" as const,
            ...(keys.includes("model") ? { model } : {}),
            ...(keys.includes("effort") ? { effort } : {}),
          };
          yield* f.send(config);
          yield* f.send();
          yield* until(() => f.calls.length === 3);
          expect(p.calls).toHaveLength(3);
          wire.respond(normal);
          yield* until(() => f.replies.length === 3);
          expect(f.replies.map((r) => r.outcome)).toEqual(["ended", "set", "ended"]);
          expect(p.calls.slice(3, -1)).toEqual(
            keys.map((key) => ({
              method: "session/set_config_option",
              params: {
                sessionId: p.remote,
                configId: key + "-" + draw.n,
                value: key + "-" + draw.n,
              },
            })),
          );
          const { rows, value } = yield* f.session;
          expect(rows.find((r) => r.type === "configured")?.body).toMatchObject({
            model: value.model,
            effort: value.effort,
          });
          for (const key of keys)
            expect(value[key === "model" ? "model" : "effort"]).toEqual({
              typed: key + "-" + draw.n,
              resolved: "resolved-" + key + "-" + draw.n,
            });
          yield* f.send({ _tag: "config", model: "missing" });
          yield* until(() => f.replies.length === 4);
          f.grants.config = false;
          yield* f.send(config);
          yield* until(() => f.replies.length === 5);
          expect(f.replies.slice(3).map((r) => r.outcome)).toEqual(["refused", "refused"]);
          expect(p.calls).toHaveLength(4 + keys.length);
          f.grants.config = true;
          const changes = p.calls.slice(3, -1);
          yield* f.send(f.prompt, { ...f.work, job: "another" });
          yield* until(() => f.replies.length === 6);
          expect(f.replies[5]?.outcome).toBe("ended");
          expect(p.calls.slice(-keys.length - 1, -1)).toEqual(changes);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "T7 closure preserves the name and final termination retires queued work",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const when of ["open", "idle", "turn", "kill", "stop"] as const) {
        yield* Effect.gen(function* () {
          const held = hold();
          const p = peer(
            draw.n,
            when === "open" ? ["reject"] : [...handshake(draw.n), held.receive, normal],
          );
          const f = yield* fixture(draw, p);
          const ref = yield* f.send();
          if (when === "open") {
            yield* until(() => f.replies.length === 1);
            expect(f.replies[0]?.outcome).toBe("refused");
          } else {
            const wire = yield* held.wire;
            if (when === "idle") {
              wire.respond(normal);
              yield* until(() => f.replies.length === 1);
            } else {
              yield* f.send();
              yield* until(() => f.calls.length === 2);
            }
            if (when === "kill" || when === "stop") {
              yield* f.end(when);
              expect(p.released).toHaveLength(1);
              expect(yield* f.process.whereis(f.address)).toEqual(Option.none());
            } else wire.respond("eof");
          }
          yield* settle;
          if (when !== "kill" && when !== "stop") {
            expect(Option.getOrThrow(yield* f.process.whereis(f.address)).id).toBe(f.origin.start);
            expect(yield* f.state(ref)).toBe("closed");
            yield* f.send();
            yield* settle;
          }
          expect(p.started).toHaveLength(1);
          expect(f.prompts()).toHaveLength(when === "open" ? 0 : 1);
          expect((yield* all(f.local)).filter((r) => r.type === "claimed")).toHaveLength(
            when === "open" ? 0 : 1,
          );
          expect(f.replies.filter((r) => r.outcome === "ended")).toHaveLength(
            when === "idle" ? 1 : 0,
          );
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "T1 queued work rechecks start authority before dispatch",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = hold();
      const p = peer(draw.n, [...handshake(draw.n), first.receive, normal]);
      const f = yield* fixture(draw, p);
      const ref = yield* f.send();
      const wire = yield* first.wire;
      yield* f.send();
      yield* until(() => f.calls.length === 2);
      f.grants.start = false;
      wire.respond(normal);
      yield* until(() => f.replies.length >= 2 || f.prompts().length > 1);
      expect(f.prompts()).toHaveLength(1);
      expect(f.replies.map((r) => r.outcome)).toEqual(["ended", "refused"]);
      expect(yield* f.state(ref)).toBe("idle");
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T5 an admitted new job waits in opening until its own session opens",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = hold();
      let opens = 0;
      const p = peer(draw.n, [
        ...handshake(draw.n),
        (wire) => (opens++ === 0 ? first.receive(wire) : wire.respond(normal)),
      ]);
      const f = yield* fixture(draw, p);
      const original = yield* f.send();
      const wire = yield* first.wire;
      const next = yield* f.send(f.prompt, { ...f.work, job: "other-" + draw.n });
      yield* until(() => f.calls.length === 2);
      yield* settle;
      expect((yield* all(f.local)).filter((row) => row.type === "admitted")).toHaveLength(2);
      expect(yield* f.state(original)).toBe("turn");
      expect(yield* f.state(next)).toBe("opening");
      expect(p.started).toHaveLength(1);
      wire.respond(normal);
      yield* until(() => f.replies.length === 2);
      expect(yield* f.state(next)).toBe("idle");
      expect(p.started).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T6 denied first config opens neither transport nor harness",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, handshake(draw.n));
      const f = yield* fixture(draw, p);
      f.grants.config = false;
      const reference = yield* f.send({ _tag: "config", effort: "effort-" + draw.n });
      yield* until(() => f.replies.length > 0);
      expect(f.replies).toMatchObject([{ reference, outcome: "refused" }]);
      expect(f.clients).toHaveLength(0);
      expect(p.started).toHaveLength(0);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: let the control tool call its provider once, without the wait, and the process ends on a defect.
it.effect.prop(
  "T9 a turn's hand-off, cancel and consume each wait for an absent provider, reach it once with one delivery, and leave the process running",
  { ...inputs, away: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })) },
  ({ away, ...draw }) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p);
      const live = Option.getOrThrow(yield* f.process.whereis(f.address));
      f.cut.away = away;
      /** Give the waits time, and stop when they are over or never will be. */
      const passed = (ready: () => boolean) =>
        Effect.gen(function* () {
          // The hand-off also signs and stores in real time, so each turn of the loop gives that time too.
          for (let i = 0; i < 400 && !ready(); i++) {
            yield* TestClock.adjust("5 seconds");
            yield* settle;
            yield* Effect.promise(() => new Promise<void>((done) => setTimeout(done, 5)));
          }
          return ready();
        });
      const reference = yield* f.send();
      const tags = (tag: string) => f.calls.filter((c) => c._tag === tag);
      expect(
        yield* passed(() => f.replies.length === 1 && tags("consume").length === away + 1),
      ).toBe(true);
      const turn = TurnId.make("tool-1:" + reference);
      yield* f.send({ _tag: "cancel", turn });
      expect(yield* passed(() => tags("cancel").length === away + 1)).toBe(true);
      yield* settle;
      for (const tag of ["prompt", "consume", "cancel"]) {
        const all = tags(tag);
        expect(all).toHaveLength(away + 1);
        expect(new Set(all.map((c) => JSON.stringify(c))).size).toBe(1);
      }
      expect(f.prompts()).toHaveLength(1);
      expect(yield* f.process.whereis(f.address)).toEqual(Option.some(live));
    }).pipe(Effect.provide(services)),
  runs,
);
