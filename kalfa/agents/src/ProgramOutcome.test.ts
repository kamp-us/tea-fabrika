// E3: how a private turn ended, as the computer that ran it answers from its own book. The project hears nothing of a turn that is
// refused before its first saved attempt, so no other place can answer for every turn.
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { HarnessFailed, NoSession } from "./index.ts";
import { reasons } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { idle } from "./ProgramTurn.test-support.ts";
import { away, quiet, world } from "./ProgramTurnStart.test-support.ts";

const failed = new HarnessFailed({ operation: "start" });

/** Refused before the first saved attempt: what goes wrong, and when. */
const early = {
  "its access is gone": { at: "no worker" },
  "its session may not open": { changes: { transport: () => new NoSession() } },
  "its harness does not start": { changes: { transport: () => failed } },
} as const satisfies Record<string, object>;

// Plants: read the end from what the project was told; answer nothing for a refused reply.
for (const [why, how] of Object.entries(early))
  it.effect.prop(
    "E3 a turn refused before its first saved attempt is refused, though the project never hears of it: " +
      why,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life({ only: true, ...(how as Parameters<typeof w.life>[0]) });
        const reference = yield* w.send();
        if (why === "its access is gone") {
          yield* one.reached;
          expect(yield* one.host.outcome(reference)).toBeUndefined();
          w.grants.access = false;
          yield* one.letGo;
        }
        yield* w
          .hears(reference)
          .pipe(Effect.ensuring(Effect.sync(() => (w.grants.access = true))));
        yield* quiet;
        expect(yield* one.host.outcome(reference)).toEqual({ how: "refused" });
        expect(w.paid.asks).toEqual([]);
        expect(w.paid.reports).toEqual([]);
        expect(w.prompts()).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plant: leave the reason out, or answer "ended" for a malformed reply.
for (const how of [...reasons, "malformed", "stuck", "a no"] as const)
  it.effect.prop(
    "E3 the end of a turn is read back as it was saved, also after a restart and with no access left: " +
      how,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        if (how === "a no") w.grants.start = false;
        const one = yield* w.life();
        const reference = yield* w.send();
        if (how !== "a no") {
          const wire = yield* w.next;
          yield* idle;
          expect(yield* one.host.outcome(reference)).toBeUndefined();
          if (how === "malformed") {
            w.load.running--;
            wire.raw((id) => JSON.stringify({ jsonrpc: "2.0", id }));
          } else if (how === "stuck") {
            yield* one.crash;
            w.load.running--;
          } else yield* w.answer(wire, { stopReason: how });
        }
        if (how === "stuck") yield* (yield* w.life({ exited: () => true })).again;
        yield* w.hears(reference);
        yield* one.crash;
        const two = yield* w.life();
        w.grants.access = false;
        expect(yield* two.host.outcome(reference)).toEqual(
          how === "a no"
            ? { how: "refused" }
            : how === "malformed" || how === "stuck"
              ? { how }
              : { how: "ended", reason: how },
        );
        expect(yield* two.host.origin(reference)).toEqual(w.origin);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plant: answer "refused" when there is no reply yet.
for (const stand of ["not sent", "waiting", "end not known"] as const)
  it.effect.prop(
    "E3 a turn has no outcome while its end is not known: " + stand,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        if (stand === "waiting")
          w.paid.parts.decide = () =>
            Effect.succeed({ _tag: "wait", after: { pauses: 0, turns: 0, budgets: 0 } } as never);
        const one = yield* w.life();
        const reference =
          stand === "not sent" ? (yield* w.issue(w.prompt)).data.reference : yield* w.send();
        if (stand === "end not known") {
          yield* w.next;
          yield* one.crash;
          yield* (yield* w.life({ exited: () => false })).again;
        }
        yield* quiet;
        const two = yield* w.life();
        expect(yield* two.host.outcome(reference)).toBeUndefined();
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plants: count every refused prompt as one that used the session, at either place that counts.
for (const how of ["before it is delivered", "while it waits", "by the project"] as const)
  it.effect.prop(
    "E3 a prompt that was refused before it had a session leaves the session open for the next one: " +
      how,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const { parts } = w.paid;
        const { decide } = parts;
        let allowed = true;
        // Who asked is still known. They may only not use the agent now.
        const changes: NonNullable<Parameters<typeof w.life>[0]>["changes"] = {
          authorize: (...args) => (allowed ? w.callbacks.authorize(...args) : new NoSession()),
        };
        const one = yield* w.life({ changes });
        if (how === "by the project") w.grants.start = false;
        if (how === "while it waits")
          parts.decide = () =>
            Effect.succeed({ _tag: "wait", after: { pauses: 0, turns: 0, budgets: 0 } } as never);
        const message = yield* w.issue(w.prompt);
        const { reference } = message.data;
        if (how === "before it is delivered") allowed = false;
        yield* w.process.send(w.address, message, { id: reference });
        yield* quiet;
        if (how === "while it waits") {
          expect(yield* one.host.outcome(reference)).toBeUndefined();
          allowed = false;
          yield* quiet;
        }
        expect(yield* one.host.outcome(reference)).toEqual({ how: "refused" });
        expect(w.prompts()).toEqual([]);
        allowed = true;
        w.grants.start = true;
        parts.decide = decide;
        let { host } = one;
        if (draw.restart) {
          yield* one.crash;
          ({ host } = yield* w.life({ changes }));
        }
        const next = yield* w.send();
        yield* w.answer(yield* w.next, { stopReason: "end_turn" });
        yield* w.hears(next);
        expect(yield* host.outcome(next)).toEqual({ how: "ended", reason: "end_turn" });
        expect(yield* host.outcome(reference)).toEqual({ how: "refused" });
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plant: count a refused prompt as one that used the session, after its own step.
it.effect.prop(
  "E3 of two prompts that a new worker finds together, the one that was refused leaves the session open for the other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { parts } = w.paid;
      const { decide } = parts;
      parts.decide = () =>
        Effect.succeed({ _tag: "wait", after: { pauses: 0, turns: 0, budgets: 0 } } as never);
      const one = yield* w.life();
      const first = yield* w.send();
      const second = yield* w.send();
      yield* quiet;
      yield* one.crash;
      parts.decide = decide;
      let allowed = false;
      const two = yield* w.life({
        changes: {
          authorize: (...args) => (allowed ? w.callbacks.authorize(...args) : new NoSession()),
          // The first one's refusal is told, and the right is back before the second one's turn.
          failure: () => Effect.sync(() => (allowed = true)),
        },
      });
      yield* two.again;
      yield* w.answer(yield* w.next, { stopReason: "end_turn" });
      yield* w.hears(second);
      expect(yield* two.host.outcome(first)).toEqual({ how: "refused" });
      expect(yield* two.host.outcome(second)).toEqual({ how: "ended", reason: "end_turn" });
    }).pipe(Effect.provide(services)),
  runs,
);

/** What the turn did when its agent's own start was ended for good, and what the asker reads then. */
const stops = {
  "not sent": { how: "refused" },
  "before it left": { how: "refused" },
  "it answered the cancel": { how: "ended", reason: "cancelled" },
  "cut, and its harness is gone": { how: "stuck" },
  "cut, and nobody knows": undefined,
} as const;

// Plants: wait for a saved reply alone; call every turn of a stopped start refused.
for (const [when, outcome] of Object.entries(stops))
  it.effect.prop(
    "E3 a turn whose agent was stopped ends too, though no reply is ever saved: " + when,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const early = when === "before it left";
        const one = yield* w.life({
          only: true,
          ...(early ? { at: "ask on its way" as const } : {}),
          ...(when === "cut, and its harness is gone" ? { exited: () => true } : {}),
        });
        const unsent = when === "not sent";
        const reference = unsent ? (yield* w.issue(w.prompt)).data.reference : yield* w.send();
        const wire = early || unsent ? undefined : yield* w.next;
        if (early) yield* one.reached;
        yield* w.route.to.retire(w.origin.start, when.startsWith("cut") ? "kill" : "stop");
        if (when === "it answered the cancel") yield* w.answer(wire!, { stopReason: "cancelled" });
        yield* one.letGo;
        yield* quiet;
        expect(w.told(reference)).toEqual([]);
        let { host } = one;
        if (draw.restart) {
          yield* one.crash;
          ({ host } = yield* w.life());
        }
        expect(yield* host.outcome(reference)).toEqual(outcome);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plants: ask only the saved row whether an agent was stopped; save the stop once and give up.
it.effect.prop(
  "E3 a turn whose agent was stopped while the book was away ends too, at once and after a restart",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const storage = away(w.local, w.outage);
      storage.at.away = false;
      const one = yield* w.life({ book: storage.book });
      const { reference } = (yield* w.issue(w.prompt)).data;
      storage.at.away = true;
      yield* w.route.to.retire(w.origin.start, "stop");
      // The second try finds it away too, so nothing is saved until the clock moves.
      yield* idle;
      storage.at.away = false;
      expect(yield* one.host.outcome(reference)).toEqual({ how: "refused" });
      yield* quiet;
      yield* one.crash;
      const two = yield* w.life();
      expect(yield* two.host.outcome(reference)).toEqual({ how: "refused" });
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: answer a config's reply as the end of a turn.
it.effect.prop(
  "E3 only a prompt has an outcome, and only an issued reference has an origin",
  { ...inputs, other: Schema.String.check(Schema.isUUID(4)) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { host } = yield* w.life();
      const { reference } = (yield* w.issue({ _tag: "config", model: "m" })).data;
      expect(yield* Effect.flip(host.outcome(reference))).toBeInstanceOf(NoSession);
      expect(yield* host.origin(reference)).toEqual(w.origin);
      for (const none of [draw.other, "", draw.text]) {
        expect(yield* Effect.flip(host.outcome(none))).toBeInstanceOf(NoSession);
        expect(yield* Effect.flip(host.origin(none))).toBeInstanceOf(NoSession);
      }
    }).pipe(Effect.provide(services)),
  runs,
);
