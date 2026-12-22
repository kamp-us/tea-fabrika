import { expect, it } from "@effect/vitest";
import { AgentName, Sender } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { reasons } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { reach, settle } from "./ProgramTurn.test-support.ts";
import { quiet, rest, world } from "./ProgramTurnStart.test-support.ts";

const cost = (n: number) => (n % 4096) / 8 + 0.125;

it.effect.prop(
  "A5 four endings stay apart: every stop reason",
  { ...inputs, reason: Schema.Literals(reasons) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const reference = yield* w.send();
      yield* w.answer(yield* w.next, { stopReason: draw.reason });
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual([draw.reason]);
      expect(w.paid.shown(reference).ends).toEqual([draw.reason]);
    }).pipe(Effect.provide(services)),
  runs,
);

const shapes = [
  {},
  null,
  { stopReason: "other" },
  { stopReason: 1 },
  { stopReason: "end_turn", usage: { inputTokens: "many", outputTokens: 1 } },
];
for (const [kind, how] of [
  ["another shape", "malformed"],
  ["an error answer", "stuck"],
  ["a closed connection", undefined],
] as const) {
  it.effect.prop(
    "A5 four endings stay apart: " + kind,
    { ...inputs, shape: Schema.Literals(shapes.map((_, i) => i)) },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        const amount = cost(draw.n);
        w.spend(wire, amount);
        yield* settle;
        if (kind === "a closed connection") yield* w.hangUp;
        else yield* w.answer(wire, kind === "an error answer" ? "reject" : shapes[draw.shape]!);
        if (how) yield* reach("how the turn went", () => w.told(reference).length > 0);
        yield* quiet;
        expect(w.told(reference)).toEqual(how ? [how] : []);
        expect(w.paid.shown(reference)).toMatchObject(
          how ? { ends: [how], cost: { amount, currency: "USD" } } : { ends: [], cost: undefined },
        );
        expect(w.prompts()).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

type Total = number | null | readonly [number, string];
interface Turn {
  readonly reopened?: true;
  /** Totals the harness reports before the prompt, during the turn and after its ending. */
  readonly before?: readonly Total[];
  readonly during: readonly Total[];
  readonly after?: readonly Total[];
  /** Worked out by hand, in the same unit. */
  readonly cost: Total;
}
const accounts: Readonly<Record<string, readonly Turn[]>> = {
  "two totals": [
    { during: [1], cost: 1 },
    { during: [2, 4], cost: 3 },
  ],
  "a missing total": [
    { during: [], cost: null },
    { during: [2], cost: null },
    { during: [5], cost: 3 },
  ],
  "a report without a cost": [
    { during: [1, null], cost: 1 },
    { during: [null], cost: null },
    { during: [4], cost: null },
  ],
  "a real zero": [
    { during: [0], cost: 0 },
    { during: [0], cost: 0 },
  ],
  "a falling total": [
    { during: [2], cost: 2 },
    { during: [1], cost: null },
    { during: [4], cost: 3 },
  ],
  "another currency": [
    { during: [1], cost: 1 },
    { during: [[2, "EUR"]], cost: null },
    { during: [[5, "EUR"]], cost: [3, "EUR"] },
  ],
  "a late total": [
    { during: [1], after: [2, 3], cost: 3 },
    { during: [7], cost: 4 },
  ],
  "only a late total": [
    { during: [], after: [2], cost: 2 },
    { during: [3], cost: 1 },
  ],
  "a reopened session": [
    { during: [1], cost: 1 },
    { reopened: true, during: [3], cost: null },
    { during: [4], cost: 1 },
  ],
  "a reopened session that says its total first": [
    { during: [1], cost: 1 },
    { reopened: true, before: [2], during: [5], cost: 3 },
  ],
};
for (const [name, turns] of Object.entries(accounts)) {
  it.effect.prop(
    "A7 the cost of a turn: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const unit = cost(draw.n);
        const w = yield* world(draw);
        const { host } = yield* w.life();
        const references: string[] = [];
        for (const turn of turns) {
          const last = references.at(-1);
          if (turn.reopened && last) {
            yield* w.hangUp;
            yield* settle;
            yield* host.reopen(w.origin, last);
          }
          const say = (totals: readonly Total[] = []) =>
            Effect.gen(function* () {
              for (const total of totals) {
                const [n, currency] = typeof total === "object" && total ? total : [total, "USD"];
                w.spend(w.connection(), n === null ? null : n * unit, currency);
              }
              yield* settle;
            });
          yield* say(turn.before);
          const reference = yield* w.send();
          references.push(reference);
          const wire = yield* w.next;
          yield* say(turn.during);
          yield* w.answer(wire);
          yield* w.hears(reference);
          yield* reach("a cost", () => w.paid.shown(reference).cost !== undefined);
          yield* say(turn.after);
        }
        yield* quiet;
        for (const [i, turn] of turns.entries()) {
          const [n, currency] =
            typeof turn.cost === "object" && turn.cost ? turn.cost : [turn.cost, "USD"];
          expect(w.paid.shown(references[i]!).cost).toEqual(
            n === null ? null : { amount: n * unit, currency },
          );
        }
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A15 the tools of a stopped job refuse while its harness finishes the cancel",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { host } = yield* w.life();
      host.bindPickup(() => Effect.succeed({ name: "land", text: draw.text, receipt: "one" }));
      const sender = Sender.cases.agent.make({
        id: w.work.agent,
        name: AgentName.make("helper"),
        actsFor: w.work.starter,
      });
      const script = {
        name: "land",
        issuer: Process.Id.make(crypto.randomUUID()),
        senders: [sender] as const,
      };
      yield* w.send({ ...w.prompt, script });
      const wire = yield* w.next;
      const [ordinary, pickup] = w.clients;
      if (!ordinary || !pickup) return expect.fail("no tools");
      const call = (client: typeof ordinary, name: string, args: { data?: { line: string } }) =>
        client.callTool({ name, arguments: args }).pipe(Effect.map((r) => r.structuredContent));
      const tools = Effect.all([
        call(ordinary, "note", { data: { line: draw.text } }),
        call(ordinary, "read", {}),
        call(pickup, "read", {}),
      ]);
      expect(yield* tools).toMatchObject([
        { _tag: "taken" },
        { _tag: "taken", output: { count: draw.n } },
        { _tag: "taken", output: { script: { available: true } } },
      ]);
      const sent = w.messages.length;
      yield* host.provider.retire(w.origin.start, "stop");
      yield* rest;
      // The harness is still there. It heard the cancel and has not answered.
      expect(w.p.notifications.map((n) => n.method)).toEqual(["session/cancel"]);
      expect(w.p.released).toEqual([]);
      const refused = { _tag: "refused", reason: "not_allowed" };
      expect(yield* tools).toEqual([refused, refused, refused]);
      expect(w.messages).toHaveLength(sent);
      yield* w.answer(wire, { stopReason: "cancelled" });
    }).pipe(Effect.provide(services)),
  runs,
);

const Wait = Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 200 }));
it.effect.prop(
  "A16 a host sets both waits after a stop",
  { ...inputs, cancel: Wait, cost: Wait, answers: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const waits = { cancel: Duration.seconds(draw.cancel), cost: Duration.seconds(draw.cost) };
      const { host } = yield* w.life({ changes: { waits } });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const amount = cost(draw.n);
      w.spend(wire, amount);
      yield* rest;
      yield* host.provider.retire(w.origin.start, "stop");
      yield* rest;
      const passes = (seconds: number) =>
        Effect.andThen(TestClock.adjust(Duration.seconds(seconds)), rest);
      yield* passes(draw.cancel - 1);
      expect(w.p.released).toEqual([]);
      if (draw.answers) {
        // The other wait starts at the ending.
        yield* w.answer(wire, { stopReason: "cancelled" });
        yield* rest;
        yield* passes(draw.cost - 1);
        expect(w.p.released).toEqual([]);
        w.spend(wire, amount + 1);
        yield* rest;
        expect(w.paid.shown(reference).cost).toEqual({ amount: amount + 1, currency: "USD" });
      }
      yield* passes(1);
      expect(w.p.released).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);
