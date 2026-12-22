import { expect, it } from "@effect/vitest";
import { AgentName, Sender } from "@kalfa/identity";
import { Ledger, TooBig } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Duration, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { AgentsUnavailable } from "./ledger.ts";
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
  /** Totals that could not be used, by hand too. */
  readonly seen?: {
    readonly lowerTotal?: Total;
    readonly otherCurrency?: Total;
    unreadable?: true;
  };
}
const money = (total: Total, unit: number) => {
  const [n, currency] = typeof total === "object" && total ? total : [total, "USD"];
  return n === null ? null : { amount: n * unit, currency };
};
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
    { during: [1], cost: null, seen: { lowerTotal: 1 } },
    { during: [4], cost: 3 },
  ],
  "another currency": [
    { during: [1], cost: 1 },
    { during: [[2, "EUR"]], cost: null, seen: { otherCurrency: [2, "EUR"] } },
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
  "a falling total after a known cost": [
    { during: [3, 1], cost: 3, seen: { lowerTotal: 1 } },
    { during: [4], cost: 3 },
  ],
  "another currency after a known cost": [
    { during: [3, [1, "EUR"]], cost: 3, seen: { otherCurrency: [1, "EUR"] } },
  ],
  "a lower total after the ending": [
    { during: [2], after: [3, 1], cost: 3, seen: { lowerTotal: 1 } },
    { during: [5], cost: 4 },
  ],
  "another currency after the ending": [
    { during: [3], after: [[4, "EUR"]], cost: 3, seen: { otherCurrency: [4, "EUR"] } },
  ],
  "a higher total after both": [
    {
      during: [2],
      after: [1, [4, "EUR"], 5],
      cost: 5,
      seen: { lowerTotal: 1, otherCurrency: [4, "EUR"] },
    },
  ],
  "a total nobody can read": [
    { during: [2], after: [[3, ""]], cost: 2, seen: { unreadable: true } },
    { during: [-1], after: [[9, "x".repeat(33)], 6], cost: 4, seen: { unreadable: true } },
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
          const { lowerTotal, otherCurrency, unreadable } = turn.seen ?? {};
          expect(w.paid.shown(references[i]!).seen).toEqual(
            turn.seen && {
              ...(lowerTotal === undefined ? {} : { lowerTotal: money(lowerTotal, unit) }),
              ...(otherCurrency === undefined ? {} : { otherCurrency: money(otherCurrency, unit) }),
              ...(unreadable ? { unreadable } : {}),
            },
          );
        }
      }).pipe(Effect.provide(services)),
    runs,
  );
}

const Said = Schema.Struct({
  units: Schema.Literals([-1, 0, 1, 2, 3, 4, 5, 6]),
  currency: Schema.Literals(["USD", "EUR", ""]),
});
type Said = typeof Said.Type;
/** The rule, written a second time from the plan: the first readable currency is the turn's. */
const rule = (all: readonly Said[], unit: number) => {
  const usable = all.filter((s) => s.units >= 0 && s.currency !== "");
  const own = usable.filter((s) => s.currency === usable[0]?.currency);
  const lower = own.filter((s, i) => own.slice(0, i).some((earlier) => earlier.units > s.units));
  const other = usable.filter((s) => s.currency !== usable[0]?.currency).at(-1);
  const plain = (s: Said) => ({ amount: s.units * unit, currency: s.currency });
  const seen = {
    ...(lower.length ? { lowerTotal: plain(lower.at(-1)!) } : {}),
    ...(other ? { otherCurrency: plain(other) } : {}),
    ...(usable.length < all.length ? { unreadable: true } : {}),
  };
  const most = own.toSorted((a, b) => b.units - a.units)[0];
  return {
    cost: most ? plain(most) : null,
    seen: Object.keys(seen).length ? seen : undefined,
  };
};
it.effect.prop(
  "A7 a known cost never goes back, whatever is said and whenever the project hears it",
  {
    ...inputs,
    during: Schema.Array(Said).check(Schema.isMaxLength(4)),
    after: Schema.Array(Said).check(Schema.isMaxLength(6)),
    lost: Schema.Literals([0, 1, 2, 3]),
  },
  (draw) =>
    Effect.gen(function* () {
      const unit = cost(draw.n);
      const w = yield* world(draw);
      let left = draw.lost;
      w.paid.parts.before = (report) =>
        report._tag === "cost" && left-- > 0
          ? new AgentsUnavailable({ reason: w.outage })
          : Effect.void;
      yield* w.life();
      const reference = yield* w.send();
      const wire = yield* w.next;
      const say = Effect.fnUntraced(function* (all: readonly Said[]) {
        for (const { units, currency } of all) {
          w.spend(wire, units * unit, currency);
          yield* settle;
        }
      });
      yield* say(draw.during);
      yield* w.answer(wire);
      yield* w.shows(reference);
      yield* say(draw.after);
      yield* quiet;
      expect(w.paid.shown(reference)).toMatchObject({
        ends: ["end_turn"],
        ...rule([...draw.during, ...draw.after], unit),
      });
      // In the order of their counts, no report takes away what an earlier one said.
      const told = w.paid.reports.flatMap((r) => (r._tag === "cost" ? [r] : []));
      told.sort((a, b) => a.count - b.count);
      for (const [i, report] of told.entries()) {
        const before = told[i - 1];
        if (!before) continue;
        if (before.cost) {
          expect(report.cost?.currency).toBe(before.cost.currency);
          expect(report.cost?.amount).toBeGreaterThanOrEqual(before.cost.amount);
        }
        expect(Object.keys(report.seen ?? {})).toEqual(
          expect.arrayContaining(Object.keys(before.seen ?? {})),
        );
      }
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 40 } },
);

for (const end of ["a crash", "a closed connection"] as const) {
  it.effect.prop(
    "A7 a cost seen before the turn was lost still counts: " + end,
    { ...inputs, said: Schema.Array(Said).check(Schema.isMaxLength(4)) },
    (draw) =>
      Effect.gen(function* () {
        const unit = cost(draw.n);
        const w = yield* world(draw);
        const proof = { exited: () => w.load.running === 0 };
        const one = yield* w.life(proof);
        const reference = yield* w.send();
        const wire = yield* w.next;
        const expected = rule(draw.said, unit);
        let rows = 0;
        for (const [i, { units, currency }] of draw.said.entries()) {
          w.spend(wire, units * unit, currency);
          // Each total that says something new is a row of its own.
          const [was, now] = [i, i + 1].map((n) =>
            JSON.stringify(rule(draw.said.slice(0, n), unit)),
          );
          if (was !== now) yield* w.landed("spending", ++rows);
        }
        // A saved amount is no ending, so nothing is told while the turn runs.
        expect(w.paid.reports).toEqual([]);
        if (end === "a crash") {
          yield* one.crash;
          yield* (yield* w.life(proof)).again;
        } else wire.respond("eof");
        // Nor does it hold another job once the turn is lost.
        const beside = yield* w.send(undefined, { ...w.work, job: "beside" });
        yield* w.answer(yield* w.next);
        yield* w.hears(beside);
        expect(w.told(reference)).toEqual([]);
        w.load.running--;
        yield* w.hears(reference);
        yield* quiet;
        expect(w.told(reference)).toEqual(["stuck"]);
        expect(w.paid.shown(reference)).toMatchObject({ ends: ["stuck"], ...expected });
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A7 a cost still being saved when its turn is given up becomes a later cost of that turn",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({
        at: "before spending",
        only: true,
        exited: () => w.load.running === 0,
      });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const amount = cost(draw.n);
      w.spend(wire, amount);
      yield* one.reached;
      wire.respond("eof");
      w.load.running--;
      yield* w.hears(reference);
      expect(w.paid.shown(reference)).toMatchObject({ ends: ["stuck"], cost: null });
      yield* one.letGo;
      yield* reach("the cost", () => w.paid.shown(reference).cost !== null);
      expect(w.paid.shown(reference).cost).toEqual({ amount, currency: "USD" });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A7 an older amount whose save was held never lands on a newer one",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({ at: "before spending", only: true });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const unit = cost(draw.n);
      w.spend(wire, unit);
      yield* one.reached;
      w.spend(wire, 4 * unit);
      yield* w.answer(wire);
      yield* w.hears(reference);
      yield* one.letGo;
      // Totals are saved in order, so once this one is told the held one was saved too.
      w.spend(wire, 5 * unit);
      yield* reach("the last cost", () => w.paid.shown(reference).cost?.amount === 5 * unit);
      const told = w.paid.reports.flatMap((r) => (r._tag === "cost" ? [r.cost?.amount] : []));
      expect(told).toEqual([4 * unit, 5 * unit]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A7 one amount that no row takes hides none of the others",
  { ...inputs, refused: Schema.Literals([1, 2, 3]) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let tries = 0;
      const refusal = Result.fail(new TooBig({ bytes: 2, limit: 1 }));
      const book = Ledger.of({
        ...w.local,
        transaction: (step) =>
          w.local.transaction((tx) =>
            step({
              ...tx,
              append: (name, id, row) =>
                row.type === "spending" && ++tries === draw.refused
                  ? refusal
                  : tx.append(name, id, row),
            }),
          ),
      });
      yield* w.life({ book, exited: () => w.load.running === 0 });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const unit = cost(draw.n);
      for (const n of [1, 2, 3]) {
        w.spend(wire, n * unit);
        yield* reach("the save", () => tries >= n);
      }
      const kept = draw.refused === 3 ? 2 : 3;
      yield* w.landed("spending", 2);
      wire.respond("eof");
      w.load.running--;
      yield* w.hears(reference);
      expect(w.paid.shown(reference).cost).toEqual({ amount: kept * unit, currency: "USD" });
    }).pipe(Effect.provide(services)),
  runs,
);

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
