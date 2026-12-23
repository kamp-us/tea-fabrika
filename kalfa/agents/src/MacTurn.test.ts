import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { zero } from "./Ledger.test-support.ts";
import { fixture } from "./Mac.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
/** Long enough for one look at the turns that wait. */
const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
const looks = Effect.gen(function* () {
  for (let i = 0; i < 4; i++) yield* look;
});

/** The real guard, with one turn that waits for the project's yes. */
const waiting = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* fixture(draw);
  const { parts } = f.paid;
  let yes = false;
  let wake: (() => void) | undefined;
  parts.decide = () =>
    Effect.sync(() =>
      yes ? { _tag: "yes" } : { _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } },
    );
  parts.changed = () =>
    Effect.callback<void>((resume) => {
      wake = () => resume(Effect.void);
    });
  const reference = yield* f.send();
  yield* reach("a wait for news", () => wake !== undefined);
  yield* rest;
  return {
    ...f,
    says: (next: boolean) => {
      yes = next;
    },
    reference,
    /** The project changed. It may say yes now. */
    news: Effect.gen(function* () {
      const ring = wake;
      wake = undefined;
      ring?.();
      yield* rest;
    }),
    outcomes: () => f.replies.filter((r) => r.reference === reference).map((r) => r.outcome),
    prompts: () => f.p.calls.filter((c) => c.method === "session/prompt").length,
  };
});
type World = Effect.Success<ReturnType<typeof waiting>>;

it.effect.prop(
  "A24 a turn that waits for news asks who may, and leaves its container alone",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      const calls = f.box.calls.length;
      f.parts.at = () => Effect.fail(new Refused({ reason: "failed", detail: "" }));
      yield* looks;
      expect(f.box.calls).toHaveLength(calls);
      expect(f.outcomes()).toEqual([]);
      expect(f.refusals).toEqual([]);
      f.parts.at = () => Effect.void;
      f.says(true);
      yield* f.news;
      yield* looks;
      expect(f.outcomes()).toEqual(["ended"]);
      expect(f.prompts()).toBe(1);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

const lost: Readonly<Record<string, (f: World) => Effect.Effect<unknown>>> = {
  "another payer": (f) =>
    Effect.sync(() => {
      f.change.current = (o) => ({ ...f.current(o), payer: f.other });
    }),
  "a revoked key": (f) => Effect.orDie(f.revoke()),
  "the room": (f) =>
    Effect.sync(() => {
      f.contributors.push(f.senders[0]!);
      f.grants.room = false;
    }),
};
for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "A24 lost access refuses a waiting turn once: " + name,
    { ...inputs, news: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* waiting(draw);
        yield* lose(f);
        f.says(true);
        if (draw.news) yield* f.news;
        yield* looks;
        expect(f.outcomes()).toEqual(["refused"]);
        expect(f.refusals).toEqual(["access"]);
        expect(f.prompts()).toBe(0);
        expect(f.paid.asks).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
