import { expect, it } from "@effect/vitest";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import type { TurnId } from "./index.ts";
import { memory, zero } from "./Ledger.test-support.ts";
import { AgentsUnavailable } from "./ledger.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, reach, idle } from "./ProgramTurn.test-support.ts";
import {
  away,
  copy,
  older,
  type Point,
  quiet,
  rest,
  world,
} from "./ProgramTurnStart.test-support.ts";

// Amounts a double holds exactly, so a difference of two totals is exact too.
const cost = (n: number) => (n % 4096) / 8 + 0.125;
const usd = (amount: number) => ({ amount, currency: "USD" });

const unsent: readonly Point[] = [
  "before ready",
  "after ready",
  "ask on its way",
  "answer on its way",
  "before dispatch",
];
const saved: readonly Point[] = ["after ended", "report on its way", "report saved", "step told"];

const cuts = [...unsent, "after dispatch", "running", "before ended", ...saved] as const;
for (const at of cuts) {
  it.effect.prop(
    "A1 one start, one ending, one cost across a restart: " + at,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const paid = usd(cost(draw.n));
        const first = yield* w.life(at === "running" ? {} : { at });
        const reference = yield* w.send();
        const finish = Effect.gen(function* () {
          const wire = yield* w.next;
          w.spend(wire, paid.amount);
          yield* w.landed("spending");
          yield* w.answer(wire);
        });
        if (at === "running") yield* w.next;
        if (at === "before ended" || saved.some((p) => p === at)) yield* finish;
        if (at !== "running") yield* first.reached;
        yield* first.crash;
        const lost = at === "after dispatch" || at === "running" || at === "before ended";
        if (lost) {
          const second = yield* w.life({ exited: () => w.load.running === 0 });
          yield* second.again;
          if (at === "running") {
            yield* quiet;
            expect(w.told(reference)).toEqual([]);
            expect(w.paid.shown(reference).ends).toEqual([]);
            w.load.running--;
          }
        } else {
          const second = yield* w.life();
          yield* second.again;
          if (unsent.some((p) => p === at)) yield* finish;
        }
        yield* w.hears(reference);
        yield* reach("the cost", () => w.paid.shown(reference).cost !== undefined);
        yield* w.host.provider.call(w.calls[0]!);
        yield* quiet;
        const how = lost ? "stuck" : "end_turn";
        expect(w.told(reference)).toEqual([how]);
        expect(w.prompts()).toHaveLength(at === "after dispatch" ? 0 : 1);
        const shown = w.paid.shown(reference);
        expect(shown.ends).toEqual([how]);
        // The harness said a cost in all but two cases. Whoever reports the turn knows it.
        const silent = at === "after dispatch" || at === "running";
        expect(shown.cost).toEqual(silent ? null : paid);
        expect(new Set(shown.counts).size).toBe(1);
        // Whatever the project hears twice, it hears under the same three ids.
        const started = w.paid.reports.filter((r) => r._tag !== "refused");
        expect(new Set(started.map((r) => r.attempt)).size).toBe(1);
        expect(w.paid.asks.map((a) => a.attempt)).toContain(started[0]?.attempt);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A1 one start, one ending, one cost across a restart: the old yes arrives late",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({ at: "answer on its way", only: true });
      const reference = yield* w.send();
      yield* one.reached;
      const two = yield* w.life({ at: "after life", only: true });
      yield* Effect.forkScoped(two.again);
      yield* two.reached;
      yield* one.letGo;
      yield* quiet;
      expect(w.prompts()).toHaveLength(0);
      yield* two.letGo;
      const paid = usd(cost(draw.n));
      const wire = yield* w.next;
      w.spend(wire, paid.amount);
      yield* idle;
      yield* w.answer(wire);
      yield* w.hears(reference);
      yield* quiet;
      expect(w.prompts()).toHaveLength(1);
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.paid.shown(reference)).toMatchObject({ ends: ["end_turn"], cost: paid });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A2 a late yes to a retired attempt starts nothing",
  {
    ...inputs,
    by: Schema.Literals(["cancel", "restart"]),
    at: Schema.Literals(["answer on its way", "before dispatch"]),
    yesFirst: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const first = yield* w.life({ at: draw.at, only: true });
      const reference = yield* w.send();
      yield* first.reached;
      const retire =
        draw.by === "restart"
          ? Effect.gen(function* () {
              yield* (yield* w.life()).again;
              // The first life took nothing back. This row is the second one's.
              yield* draw.yesFirst ? idle : w.landed("retired");
            })
          : Effect.gen(function* () {
              const call = w.calls[0]!;
              if (call._tag !== "prompt") return expect.fail("no request");
              yield* w.send({ _tag: "cancel", turn: call.turn });
              yield* reach("the cancel", () => w.calls.some((c) => c._tag === "cancel"));
              if (!draw.yesFirst) yield* w.landed("cancel");
            });
      yield* draw.yesFirst
        ? Effect.andThen(first.letGo, retire)
        : Effect.andThen(retire, first.letGo);
      yield* reach("a prompt or a refusal", () => w.queued() > 0 || w.told(reference).length > 0);
      const old = w.paid.asks[0]!.attempt;
      const used = () =>
        all(w.local).pipe(
          Effect.map((rows) =>
            rows.filter((r) => r.type === "dispatch").map((r) => Object(r.body).attempt as unknown),
          ),
        );
      if (!draw.yesFirst) expect(yield* used()).not.toContain(old);
      if (draw.by === "cancel" && w.queued() === 0) {
        yield* w.hears(reference);
        yield* w.shows(reference);
        expect(w.prompts()).toHaveLength(0);
        expect(yield* used()).toEqual([]);
        expect(w.told(reference)).toEqual(["refused"]);
        expect(w.paid.shown(reference).ends).toEqual(["refused"]);
        return;
      }
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      yield* quiet;
      expect(w.prompts()).toHaveLength(1);
      expect(yield* used()).toHaveLength(1);
      expect(w.told(reference)).toEqual(["end_turn"]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const at of ["answer on its way", "before dispatch"] as const) {
  // The third order, after the two above: the yes lands once the new life has begun, before that life
  // does anything else. A law of its own, so every run of the suite meets it.
  it.effect.prop(
    "A2 a late yes to a retired attempt starts nothing: the new life has only begun, " + at,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const first = yield* w.life({ at, only: true });
        const reference = yield* w.send();
        yield* first.reached;
        const second = yield* w.life({ at: "after life", only: true });
        yield* Effect.forkScoped(second.again);
        yield* second.reached;
        const used = all(w.local).pipe(
          Effect.map((rows) =>
            rows.filter((r) => r.type === "dispatch").map((r) => Object(r.body).attempt as unknown),
          ),
        );
        yield* first.letGo;
        yield* quiet;
        // The turn is the second life's now, and that one has not started it yet.
        expect(yield* used).toEqual([]);
        expect(w.prompts()).toHaveLength(0);
        expect(w.told(reference)).toEqual([]);
        yield* second.letGo;
        yield* w.answer(yield* w.next);
        yield* w.hears(reference);
        yield* quiet;
        expect(w.prompts()).toHaveLength(1);
        const [attempt, ...more] = yield* used;
        expect(more).toEqual([]);
        expect(attempt).not.toBe(w.paid.asks[0]!.attempt);
        expect(w.told(reference)).toEqual(["end_turn"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const kind of ["a crash before the claim", "no session", "a no"] as const) {
  it.effect.prop(
    "A3 a turn that never started never hangs: " + kind,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        if (kind === "a no") w.grants.start = false;
        const first = yield* w.life({
          only: true,
          ...(kind === "a crash before the claim" ? { at: "before dispatch" } : {}),
          ...(kind === "no session" ? { at: "after dispatch" } : {}),
        });
        const reference = yield* w.send();
        if (kind === "a crash before the claim") {
          yield* first.reached;
          yield* first.crash;
          const second = yield* w.life();
          yield* second.again;
          yield* w.answer(yield* w.next);
        }
        if (kind === "no session") {
          yield* first.reached;
          yield* w.hangUp;
          yield* idle;
          yield* first.letGo;
        }
        yield* w.hears(reference);
        const started = kind === "a crash before the claim";
        expect(w.told(reference)).toEqual([started ? "end_turn" : "refused"]);
        expect(w.prompts()).toHaveLength(started ? 1 : 0);
        expect(new Set(w.paid.asks.map((a) => a.attempt)).size).toBe(started ? 2 : 1);
        yield* w.shows(reference);
        expect(w.paid.shown(reference).ends).toEqual([started ? "end_turn" : "refused"]);
        if (kind === "no session") {
          // It had its session, so the next prompt cannot start on it after a restart.
          yield* first.crash;
          const second = yield* w.life();
          yield* second.again;
          const next = yield* w.send({ ...w.prompt, text: "again" });
          yield* idle;
          expect(w.told(next)).toEqual(["refused"]);
          expect(w.prompts()).toEqual([]);
        }
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A3 an unknown turn holds its own job and no other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const first = yield* w.life();
      const lost = yield* w.send();
      yield* w.next;
      yield* first.crash;
      const second = yield* w.life({ exited: () => false });
      yield* second.again;
      const same = yield* w.send({ ...w.prompt, text: "same job" });
      const other = yield* w.send({ ...w.prompt, text: "other job" }, { ...w.work, job: "other" });
      const wire = yield* w.next;
      expect(w.prompts().at(-1)).toBe("other job");
      yield* w.answer(wire);
      yield* w.hears(other);
      yield* quiet;
      expect(w.told(other)).toEqual(["end_turn"]);
      expect(w.told(lost)).toEqual([]);
      expect(w.told(same)).toEqual([]);
      expect(w.prompts()).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A4 nothing refuses between the claim and the prompt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const first = yield* w.life({ at: "after dispatch", only: true });
      const reference = yield* w.send();
      yield* first.reached;
      w.grants.access = false;
      yield* first.letGo;
      const wire = yield* w.next;
      w.grants.access = true;
      yield* w.answer(wire);
      yield* w.hears(reference);
      expect(w.prompts()).toEqual([w.prompt.text]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const ended of [false, true])
  for (const exited of [undefined, false, true])
    it.effect.prop(
      `A6 a lost turn waits for proof and reports it once: ${ended ? "ended, not saved" : "still running"}, exited ${exited ?? "absent"}`,
      { ...inputs, more: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })) },
      (draw) =>
        Effect.gen(function* () {
          const w = yield* world(draw);
          const first = yield* w.life(ended ? { at: "before ended" } : {});
          const reference = yield* w.send();
          const wire = yield* w.next;
          if (ended) {
            yield* w.answer(wire);
            yield* first.reached;
          }
          yield* first.crash;
          let gone = false;
          const second = yield* w.life(
            exited === undefined ? {} : { exited: () => exited && gone && w.load.running === 0 },
          );
          yield* second.again;
          yield* reach("the project hears it is unknown", () =>
            w.paid.reports.some((r) => r._tag === "unknown"),
          );
          for (let i = 0; i < draw.more; i++) yield* second.again;
          yield* quiet;
          expect(w.told(reference)).toEqual([]);
          expect(w.paid.shown(reference).ends).toEqual([]);
          gone = true;
          if (!ended) {
            // The proof is asked for again and again while the harness still works.
            yield* quiet;
            expect(w.told(reference)).toEqual([]);
            w.load.running--;
          }
          yield* quiet;
          if (exited !== true) {
            expect(w.told(reference)).toEqual([]);
            expect(w.paid.shown(reference)).toEqual({ ends: [], cost: undefined, counts: [] });
            expect(w.prompts()).toHaveLength(1);
            return;
          }
          yield* w.hears(reference);
          yield* reach("the cost", () => w.paid.shown(reference).cost !== undefined);
          expect(w.paid.shown(reference)).toMatchObject({ ends: ["stuck"], cost: null });
          // The script asks for the work again. That is a new request with every check.
          const retry = yield* w.send(undefined, { ...w.work, job: "retry" });
          yield* w.answer(yield* w.next);
          yield* w.hears(retry);
          yield* quiet;
          expect(w.told(reference)).toEqual(["stuck"]);
          expect(w.told(retry)).toEqual(["end_turn"]);
          expect(w.load.overlap).toBe(false);
          expect(w.prompts()).toHaveLength(2);
          expect(w.paid.reports.filter((r) => r._tag === "unknown")).toHaveLength(1);
        }).pipe(Effect.provide(services)),
      runs,
    );

for (const when of ["queued", "no attempt yet", "waiting", "claimed", "running"] as const) {
  it.effect.prop(
    "A8 a cancel lands at any moment: " + when,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const at = {
          "no attempt yet": "before ready",
          waiting: "answer on its way",
          claimed: "after dispatch",
        } as const;
        const first = yield* w.life(
          when in at ? { at: at[when as keyof typeof at], only: true } : {},
        );
        const ahead = when === "queued" ? yield* w.send() : undefined;
        const front = ahead ? yield* w.next : undefined;
        const reference = yield* w.send();
        const call = () => w.calls.find((c) => c._tag === "prompt" && c.reference === reference);
        yield* reach("the request", () => call() !== undefined);
        const wire = when === "running" ? yield* w.next : undefined;
        if (when in at) yield* first.reached;
        const { turn } = Object(call()) as { turn: TurnId };
        const cancel = yield* w.send({ _tag: "cancel", turn });
        yield* reach("the cancel", () => w.calls.some((c) => c.reference === cancel));
        yield* w.landed("cancel");
        yield* first.letGo;
        if (front) yield* w.answer(front);
        const sent = when === "claimed" || when === "running";
        if (sent) {
          const harness = wire ?? (yield* w.next);
          yield* reach("the harness hears the cancel", () => w.p.notifications.length > 0);
          expect(w.p.notifications.map((n) => n.method)).toEqual(["session/cancel"]);
          yield* w.answer(harness, { stopReason: "cancelled" });
        }
        yield* w.hears(reference);
        yield* quiet;
        const how = sent ? "cancelled" : "refused";
        const asked = sent || when === "waiting";
        expect(w.told(reference)).toEqual([how]);
        // The project is told nothing about a turn it was never asked for.
        expect(w.paid.shown(reference).ends).toEqual(asked ? [how] : []);
        expect(w.prompts()).toHaveLength(when === "queued" || sent ? 1 : 0);
        expect(w.paid.asks.filter((a) => a.reference === reference)).toHaveLength(asked ? 1 : 0);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

const stands: readonly Point[] = [
  "no worker",
  "opening",
  "before ready",
  "ask on its way",
  "answer on its way",
  "before dispatch",
  "after dispatch",
];
for (const save of ["before cancel", "after cancel"] as const)
  for (const stand of stands) {
    it.effect.prop(
      `A8 an accepted cancel ends or refuses the turn: held ${save}, the turn ${stand}`,
      { ...inputs, first: Schema.Literals(["turn", "cancel", "both"]) },
      (draw) =>
        Effect.gen(function* () {
          const w = yield* world(draw);
          const one = yield* w.life({ at: save, only: true, prompt: stand });
          const answers: boolean[] = [];
          w.route.to = {
            ...one.host.provider,
            call: (input) =>
              Effect.tap(one.host.provider.call(input), (taken) =>
                Effect.sync(() => {
                  if (input._tag === "cancel") answers.push(taken);
                }),
              ),
          };
          const reference = yield* w.send();
          yield* one.start.reached;
          const call = w.calls.find((c) => c._tag === "prompt" && c.reference === reference);
          const { turn } = Object(call) as { turn: TurnId };
          yield* w.send({ _tag: "cancel", turn });
          yield* one.reached;
          if (draw.first !== "cancel") yield* one.start.letGo;
          const far = reach(
            "as far as the turn can go",
            () => w.queued() > 0 || w.told(reference).length > 0,
          );
          // The turn goes there while the cancel is still held.
          const refused = save === "after cancel" && stand !== "after dispatch";
          if (draw.first === "turn") yield* refused ? w.landed("closed") : far;
          yield* one.letGo;
          if (draw.first === "cancel") {
            yield* reach("the cancel's answer", () => answers.length > 0);
            yield* one.start.letGo;
          }
          yield* reach("the cancel's answer", () => answers.length > 0);
          yield* far;
          if (w.queued() > 0) {
            const wire = yield* w.next;
            yield* reach("the harness hears the cancel", () => w.p.notifications.length > 0);
            yield* w.answer(wire, { stopReason: "cancelled" });
          }
          yield* w.hears(reference);
          yield* quiet;
          const sent = w.prompts().length;
          expect(answers).toEqual([true]);
          expect(w.told(reference)).toEqual([sent ? "cancelled" : "refused"]);
          expect(w.p.notifications.map((n) => n.method)).toEqual(sent ? ["session/cancel"] : []);
          // A saved cancel lets no claim through after it.
          if (save === "after cancel") expect(sent).toBe(stand === "after dispatch" ? 1 : 0);
          if (save === "before cancel" && draw.first === "turn") expect(sent).toBe(1);
        }).pipe(Effect.provide(services)),
      runs,
    );
  }

for (const runner of ["older", "newer"] as const) {
  it.effect.prop(
    "A8 a worker does not accept a cancel for a turn that another one runs: the " + runner,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        // The older worker stands right before its claim, and the newer one takes the turn from it.
        const older = yield* w.life(runner === "newer" ? { prompt: "before dispatch" } : {});
        const reference = yield* w.send();
        if (runner === "newer") yield* older.start.reached;
        const newer = runner === "newer" ? yield* w.life() : undefined;
        if (newer) yield* newer.again;
        const wire = yield* w.next;
        const call = w.calls.find((c) => c._tag === "prompt" && c.reference === reference);
        const { turn } = Object(call) as { turn: TurnId };
        const [one, two] = newer ? [newer, older] : [older, yield* w.life()];
        const { data } = yield* w.issue({ _tag: "cancel", turn });
        const origin = w.calls[0]!;
        const input = {
          _tag: "cancel" as const,
          agent: origin.agent,
          delivery: Program.DeliveryId.make(crypto.randomUUID()),
          reference: data.reference,
        };
        expect(yield* two.host.provider.call(input)).toBe(false);
        expect(w.p.notifications).toEqual([]);
        // The worker that runs it still can.
        const { data: again } = yield* w.issue({ _tag: "cancel", turn });
        const next = { ...input, reference: again.reference };
        expect(yield* one.host.provider.call(next)).toBe(true);
        yield* reach("the harness hears the cancel", () => w.p.notifications.length > 0);
        yield* w.answer(wire, { stopReason: "cancelled" });
        yield* w.hears(reference);
        // A turn that is over has nothing left to end, so a cancel holds for whoever is asked.
        for (const life of [one, two]) {
          const { data: late } = yield* w.issue({ _tag: "cancel", turn });
          expect(yield* life.host.provider.call({ ...input, reference: late.reference })).toBe(
            true,
          );
        }
        expect(w.p.notifications).toHaveLength(1);
        yield* older.start.letGo;
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A9 a wait is not a no and holds no other job",
  {
    ...inputs,
    waits: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    yes: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const wakes: (() => void)[] = [];
      let left = draw.waits;
      let waiting: string | undefined;
      w.paid.parts.changed = () =>
        Effect.callback<void>((resume) => {
          wakes.push(() => resume(Effect.void));
        });
      w.paid.parts.decide = (ask) => {
        waiting ??= ask.reference;
        if (ask.reference !== waiting) return Effect.succeed({ _tag: "yes" });
        if (left-- > 0)
          return Effect.succeed({
            _tag: "wait",
            after: { pauses: zero, turns: zero, budgets: zero },
          });
        return Effect.succeed({ _tag: draw.yes ? "yes" : "no" });
      };
      yield* w.life();
      const reference = yield* w.send();
      const mine = () => w.paid.asks.filter((a) => a.reference === reference);
      yield* reach("the first ask", () => mine().length === 1);
      if (draw.waits) {
        const beside = yield* w.send(undefined, { ...w.work, job: "beside" });
        yield* w.answer(yield* w.next);
        yield* w.hears(beside);
        expect(w.told(beside)).toEqual(["end_turn"]);
      }
      for (let i = 1; i <= draw.waits; i++) {
        yield* reach("a wait for news", () => wakes.length > 0);
        expect(w.told(reference)).toEqual([]);
        for (const wake of wakes.splice(0)) wake();
        yield* reach("the next ask", () => mine().length > i);
      }
      if (draw.yes) yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual([draw.yes ? "end_turn" : "refused"]);
      expect(new Set(mine().map((a) => a.attempt)).size).toBe(1);
      expect(mine().length).toBeGreaterThanOrEqual(draw.waits + 1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A9 a lost answer is asked again under the same attempt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let lost = 1 + (draw.n % 3);
      w.paid.parts.decide = () =>
        lost-- > 0 ? new AgentsUnavailable({ reason: w.outage }) : Effect.succeed({ _tag: "yes" });
      yield* w.life();
      const reference = yield* w.send();
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.paid.asks).toHaveLength(2 + (draw.n % 3));
      expect(new Set(w.paid.asks.map((a) => a.attempt)).size).toBe(1);
      expect(w.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const act of ["none", "access", "stop", "kill"] as const) {
  it.effect.prop(
    "A11 the project hears the ending and the last cost: " + act,
    {
      ...inputs,
      first: Schema.Literals(["harness", "caller"]),
      silent: Schema.Boolean,
      restart: Schema.Boolean,
      proof: Schema.Boolean,
      late: Schema.Boolean,
    },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const { first: before, late, restart, proof } = draw;
        // Only a stop asks the harness to cancel, so only there can it stay silent.
        const silent = draw.silent && act === "stop" && before === "caller";
        const one = yield* w.life(proof ? { exited: () => w.load.running === 0 } : {});
        const reference = yield* w.send();
        const wire = yield* w.next;
        const total = cost(draw.n);
        w.spend(wire, total);
        yield* idle;
        const stop = Effect.gen(function* () {
          if (act === "access") w.grants.access = false;
          if (act === "stop" || act === "kill") {
            // The job ends inside the bounds stop already has. No clock moves here.
            let done = false;
            yield* Effect.forkScoped(
              Effect.andThen(
                w.route.to.retire(w.origin.start, act),
                Effect.sync(() => (done = true)),
              ),
            );
            for (let i = 0; i < 10; i++) yield* idle;
            expect(done).toBe(true);
          }
        });
        const cut = act === "kill" && before === "caller";
        const answer = Effect.gen(function* () {
          if (cut || silent) {
            yield* quiet;
            w.load.running--;
            return;
          }
          yield* w.answer(wire, {
            stopReason: act === "stop" && before === "caller" ? "cancelled" : "end_turn",
          });
          yield* w.shows(reference);
          if (act === "access" && before === "harness") yield* w.hears(reference);
        });
        yield* before === "harness" ? answer : stop;
        yield* before === "harness" ? stop : answer;
        // A kill after the ending closes the connection, so nothing later can be heard.
        const heard = late && !cut && !silent && act !== "kill";
        if (heard) {
          w.spend(wire, total + 1);
          yield* reach("the late cost", () => w.paid.shown(reference).cost?.amount === total + 1);
        }
        if (act === "stop" && before === "caller")
          expect(w.p.notifications.map((n) => n.method)).toContain("session/cancel");
        yield* quiet;
        if (act === "stop") expect(w.p.released).toHaveLength(1);
        if (restart) {
          yield* one.crash;
          const two = yield* w.life(proof ? { exited: () => w.load.running === 0 } : {});
          yield* two.again;
          yield* quiet;
        }
        const shown = w.paid.shown(reference);
        if (cut || silent) {
          expect(shown.ends).toEqual(proof ? ["stuck"] : []);
          expect(shown.cost).toEqual(proof ? usd(total) : undefined);
          expect(w.load.stuckEarly).toBe(false);
        } else {
          expect(shown.ends).toEqual([
            act === "stop" && before === "caller" ? "cancelled" : "end_turn",
          ]);
          expect(shown.cost).toEqual(usd(heard ? total + 1 : total));
        }
        if (act === "access") {
          expect(w.told(reference)).toEqual(before === "harness" ? ["end_turn"] : []);
          w.grants.access = true;
          yield* w.hears(reference);
          expect(w.told(reference)).toEqual(["end_turn"]);
        }
        expect(w.prompts()).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

const holds: readonly Point[] = [...unsent, "opening", "after dispatch"];
for (const at of holds) {
  it.effect.prop(
    "A12 only the newest life starts turns: " + at,
    { ...inputs, early: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life({ at });
        const reference = yield* w.send();
        yield* one.reached;
        const attempts = Effect.map(
          all(w.local),
          (rows) => rows.filter((r) => r.type === "ready").length,
        );
        const claimed = at === "after dispatch";
        // The older worker is let go before the newer one has an attempt, or while its turn runs.
        const early = draw.early && !claimed;
        const two = yield* w.life(early ? { at: "after life" } : {});
        if (early) {
          yield* Effect.forkScoped(two.again);
          yield* two.reached;
          const count = yield* attempts;
          yield* one.letGo;
          yield* quiet;
          expect(yield* attempts).toBe(count);
          expect(w.prompts()).toHaveLength(0);
          yield* two.letGo;
          yield* w.answer(yield* w.next);
        } else {
          yield* two.again;
          if (claimed) {
            // The older worker claimed before the newer one began, so its turn is a fact.
            yield* quiet;
            expect(w.told(reference)).toEqual([]);
            yield* one.letGo;
            yield* w.answer(yield* w.next);
          } else {
            const wire = yield* w.next;
            const count = yield* attempts;
            yield* one.letGo;
            yield* quiet;
            expect(yield* attempts).toBe(count);
            yield* w.answer(wire);
          }
        }
        yield* w.hears(reference);
        yield* quiet;
        expect(w.prompts()).toHaveLength(1);
        expect(w.told(reference)).toEqual(["end_turn"]);
        expect(w.paid.shown(reference).ends).toEqual(["end_turn"]);
        expect(one.counts.sent).toBe(0);
        expect(
          w.paid.reports.filter((r) => r.reference === reference && r._tag === "ended"),
        ).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

const orders = [
  "the older one gets no request",
  "the older one begins first",
  "the older one begins during the newer one's turn",
  "both begin at the same moment",
] as const;
for (const order of orders) {
  it.effect.prop(
    "A12 the worker made last is the newest life: " + order,
    {
      ...inputs,
      // Storage can be away while a worker is made, and come back before it begins.
      out: Schema.Literals(["neither", "older", "newer", "both"]),
      swap: Schema.Boolean,
    },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const make = Effect.fnUntraced(function* (which: "older" | "newer") {
          const book = away(w.local, w.outage);
          book.at.away = draw.out === which || draw.out === "both";
          const life = yield* w.life({ book: book.book });
          yield* rest;
          book.at.away = false;
          return life;
        });
        const one = yield* make("older");
        const two = yield* make("newer");
        const sent: string[] = [];
        // Whichever worker a turn started on, its harness answers it.
        const over = Effect.gen(function* () {
          yield* quiet;
          while (w.queued() > 0) {
            yield* w.answer(yield* w.next);
            yield* quiet;
          }
        });
        if (order === "the older one begins first") {
          w.route.to = one.host.provider;
          sent.push(yield* w.send());
          yield* w.answer(yield* w.next);
          yield* w.hears(sent[0]!);
          yield* one.crash;
        }
        if (order === "the older one begins during the newer one's turn") {
          w.route.to = two.host.provider;
          sent.push(yield* w.send());
          const wire = yield* w.next;
          yield* one.again;
          yield* quiet;
          expect(w.told(sent[0]!)).toEqual([]);
          yield* w.answer(wire);
          yield* w.hears(sent[0]!);
          expect(w.told(sent[0]!)).toEqual(["end_turn"]);
        }
        if (order === "both begin at the same moment") {
          // The request reaches both at once, as when Program sends it again to a new worker.
          const both = draw.swap ? [two, one] : [one, two];
          w.route.to = {
            ...two.host.provider,
            call: (input) =>
              Effect.all(
                both.map((l) => l.host.provider.call(input)),
                { concurrency: "unbounded" },
              ).pipe(Effect.map((taken) => taken.some(Boolean))),
          };
          sent.push(yield* w.send());
          yield* over;
        }
        w.route.to = two.host.provider;
        sent.push(yield* w.send());
        yield* over;
        for (const reference of sent) expect(w.told(reference)).toHaveLength(1);
        expect(w.prompts().length).toBeLessThanOrEqual(sent.length);
        expect(w.load.overlap).toBe(false);
        expect(two.counts.sent).toBeGreaterThan(0);
        // A job of its own shows that the newest worker still starts turns.
        const fresh = yield* w.send(undefined, { ...w.work, job: "fresh" });
        yield* over;
        expect(w.told(fresh)).toEqual(["end_turn"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A12 a worker made after the machine's clock went back still takes over",
  {
    ...inputs,
    ahead: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1e9 })),
    seen: Schema.NullOr(Schema.Literal(0)),
  },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      // An earlier worker began before this one was made, and its clock was far ahead.
      yield* w.local.append("agents/lives", EntryId.make(crypto.randomUUID()), {
        type: "life",
        body: { made: Number.MAX_SAFE_INTEGER - draw.ahead, seen: draw.seen },
      });
      yield* w.life();
      const reference = yield* w.send();
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual(["end_turn"]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const older of ["had begun", "had begun, made without storage", "had not begun"] as const) {
  it.effect.prop(
    "A12 a worker gives way to one that saw a later life, though the clock went back: " + older,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const begun = older !== "had not begun";
        const book = away(w.local, w.outage);
        book.at.away = older === "had begun, made without storage";
        const one = yield* w.life({ book: book.book });
        yield* rest;
        book.at.away = false;
        // Another process saves its rows by hand here. The clock reads less than when `one` was made.
        const begins = Effect.fnUntraced(function* (seen: number) {
          const body = { made: 0, seen };
          const id = EntryId.make(crypto.randomUUID());
          yield* w.local.append("agents/lives", id, { type: "life", body });
        });
        if (begun) {
          const first = yield* w.send();
          yield* w.answer(yield* w.next);
          yield* w.hears(first);
        } else yield* begins(0);
        const count = (type: string) =>
          Effect.map(all(w.local), (rows) => rows.filter((r) => r.type === type).length);
        expect(yield* count("life")).toBe(1);
        yield* begins(1);
        const [attempts, prompts, told] = [
          yield* count("ready"),
          w.prompts().length,
          one.counts.sent,
        ];
        const reference = yield* w.send(undefined, { ...w.work, job: "after" });
        yield* quiet;
        expect(yield* count("ready")).toBe(attempts);
        expect(w.prompts()).toHaveLength(prompts);
        expect(one.counts.sent).toBe(told);
        expect(w.told(reference)).toEqual([]);
        expect(yield* count("life")).toBe(2);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

/** A cost row as another worker on this book would write one. */
const costRow = (book: Effect.Success<ReturnType<typeof world>>["local"]) =>
  book.append("agents/costs", EntryId.make(crypto.randomUUID()), {
    type: "cost",
    body: { session: crypto.randomUUID(), turn: "elsewhere", cost: null, count: 0 },
  });

it.effect.prop(
  "A14 a worker that has not begun looks again only at something new, whatever another one writes",
  { ...inputs, rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let looks = 0;
      const look = <A>(found: A) => {
        looks++;
        return found;
      };
      yield* w.life({
        book: Ledger.of({
          ...w.local,
          read: (...args) => look(w.local.read(...args)),
          wait: (...args) => look(w.local.wait(...args)),
          streams: (name) => look(w.local.streams(name)),
          transaction: (step) => look(w.local.transaction(step)),
        }),
      });
      yield* rest;
      const settled = looks;
      for (let i = 0; i < draw.rows; i++) yield* costRow(w.local);
      yield* rest;
      expect(looks).toBe(settled);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A14 the clock takes over after one interval though another worker keeps writing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const lives = Effect.map(
        all(w.local),
        (rows) => rows.filter((r) => r.type === "life").length,
      );
      yield* rest;
      for (let second = 0; second < 5; second++) {
        expect(yield* lives).toBe(0);
        yield* costRow(w.local);
        yield* rest;
        yield* TestClock.adjust("1 second");
      }
      yield* w.landed("life");
      expect(yield* lives).toBe(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A14 a cost saved while a worker waited is told once it took over",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      // The older worker ends the turn, and stops before the project has any of it. No wait here
      // moves the clock, so the newer one stands by until the law lets its interval pass.
      const one = yield* w.life({ at: "report on its way" });
      const reference = yield* w.send();
      const wire = yield* w.next;
      yield* w.life();
      w.route.to = one.host.provider;
      const amount = (draw.n % 4096) / 8 + 0.125;
      w.spend(wire, amount);
      yield* w.answer(wire);
      yield* w.landed("cost");
      yield* one.crash;
      expect(w.paid.reports).toEqual([]);
      yield* TestClock.adjust("5 seconds");
      yield* reach("the cost", () => w.paid.shown(reference).cost !== undefined);
      expect(w.paid.shown(reference)).toMatchObject({
        ends: ["end_turn"],
        cost: { amount, currency: "USD" },
      });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A14 a worker that a request made begin reads a later cost row without the clock",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const reference = yield* w.send();
      const wire = yield* w.next;
      const amount = (draw.n % 4096) / 8 + 0.125;
      w.spend(wire, amount);
      yield* w.answer(wire);
      yield* w.hears(reference);
      // The newer worker begins for a turn of another job, which goes on.
      yield* w.life();
      yield* w.send(undefined, { ...w.work, job: "next" });
      yield* w.next;
      yield* rest;
      // The older one still hears a higher total for its turn, and saves it.
      w.spend(wire, 2 * amount);
      const cost = () => w.paid.shown(reference).cost?.amount;
      for (let i = 0; i < 20 && cost() !== 2 * amount; i++) yield* rest;
      expect(cost()).toBe(2 * amount);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const left of ["claimed", "asked"] as const) {
  it.effect.prop(
    "A14 a new worker takes over with no request: " + left,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const claimed = left === "claimed";
        const one = yield* w.life(claimed ? {} : { at: "answer on its way" });
        const reference = yield* w.send();
        if (claimed) yield* w.next;
        else yield* one.reached;
        yield* one.crash;
        w.load.running = 0;
        const two = yield* w.life({ exited: () => true });
        const retired = Effect.map(
          all(w.local),
          (rows) => rows.filter((r) => r.type === "retired").length,
        );
        // Until then an older worker may still be the one that answers.
        yield* TestClock.adjust("4 seconds");
        yield* rest;
        expect(w.paid.reports).toEqual([]);
        expect(yield* retired).toBe(0);
        yield* TestClock.adjust("1 second");
        yield* rest;
        if (claimed) {
          expect(w.paid.reports.map((r) => r._tag)).toEqual(["unknown", "stuck", "cost"]);
          yield* two.again;
          yield* w.hears(reference);
          expect(w.told(reference)).toEqual(["stuck"]);
          expect(w.prompts()).toHaveLength(1);
          return;
        }
        expect(yield* retired).toBe(1);
        expect(w.paid.reports).toEqual([]);
        yield* two.again;
        yield* w.answer(yield* w.next);
        yield* w.hears(reference);
        expect(w.told(reference)).toEqual(["end_turn"]);
        expect(w.prompts()).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const left of ["answered", "ended", "claimed", "dispatched"] as const) {
  it.effect.prop(
    "A13 a book from before attempts keeps its turns: " + left,
    { ...inputs, proof: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const ran = left === "answered" || left === "ended";
        // An answer can be saved while its step could not take it yet.
        w.grants.answers = left !== "answered";
        const one = yield* w.life(
          left === "answered" ? {} : { at: ran ? "after ended" : "after dispatch" },
        );
        const reference = yield* w.send();
        if (ran) yield* w.answer(yield* w.next);
        yield* left === "answered"
          ? reach("the saved answer", () => w.replies.length > 0)
          : one.reached;
        yield* one.crash;
        const rows = older(
          yield* all(w.local),
          left === "dispatched" ? ["attached", "claimed"] : [],
        );
        const book = yield* memory();
        yield* copy(book, rows);
        w.paid.asks.length = 0;
        w.paid.reports.length = 0;
        w.grants.answers = true;
        const two = yield* w.life({ book, ...(draw.proof ? { exited: () => true } : {}) });
        yield* two.again;
        yield* quiet;
        const how = {
          answered: ["end_turn"],
          ended: ["end_turn"],
          claimed: draw.proof ? ["stuck"] : [],
          dispatched: ["refused"],
        };
        expect(w.told(reference)).toEqual(how[left]);
        expect(w.prompts()).toHaveLength(ran ? 1 : 0);
        // The project never heard of this turn, so it is neither asked nor told.
        expect(w.paid.asks).toEqual([]);
        expect(w.paid.reports).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}
