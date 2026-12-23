import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { HumanId } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import { Cause, Deferred, Effect, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { type SessionId, type TurnId, type Update } from "./index.ts";
import { zero } from "./Ledger.test-support.ts";
import { AgentsUnavailable } from "./ledger.ts";
import { idOf, read, rowsOf } from "./ledger/history.ts";
import type { Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { key } from "./program/work.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { away, type Point, quiet, rest, world } from "./ProgramTurnStart.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
const cost = (n: number) => (n % 4096) / 8 + 0.125;
const usd = (amount: number) => ({ amount, currency: "USD" });
const few = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }));

for (const at of ["ask on its way", "answer on its way", "before dispatch"] as const) {
  it.effect.prop(
    "A17 a cancel reaches only its own job: " + at,
    { ...inputs, other: Schema.Literals(["job", "room", "role", "starter"]) },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life({ at, only: true });
        const reference = yield* w.send();
        yield* one.reached;
        const { turn } = Object(w.calls[0]) as { turn: TurnId };
        const other = draw.other === "starter" ? HumanId.make(draw.human) : "other";
        const cancel = yield* w.send({ _tag: "cancel", turn }, {
          ...w.work,
          [draw.other]: other,
        } as World["work"]);
        yield* reach("the cancel", () => w.calls.some((c) => c.reference === cancel));
        yield* rest;
        yield* one.letGo;
        yield* w.answer(yield* w.next);
        yield* w.hears(reference);
        yield* quiet;
        expect(w.told(reference)).toEqual(["end_turn"]);
        expect(w.paid.shown(reference).ends).toEqual(["end_turn"]);
        expect(w.prompts()).toHaveLength(1);
        expect(new Set(w.paid.asks.map((a) => a.attempt)).size).toBe(1);
        expect(w.p.notifications).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A17 a turn whose attempt was taken back in this life gets another one",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({ at: "answer on its way", only: true });
      const reference = yield* w.send();
      yield* one.reached;
      const { attempt } = w.paid.asks[0]!;
      const id = child(EntryName.make("retired"), EntryId.make(attempt));
      yield* w.local.append("agents/attempts", id, { type: "retired", body: { attempt } });
      yield* one.letGo;
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      yield* quiet;
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.prompts()).toHaveLength(1);
      expect(new Set(w.paid.asks.map((a) => a.attempt)).size).toBe(2);
    }).pipe(Effect.provide(services)),
  runs,
);

const cuts: readonly Point[] = [
  "before ready",
  "ask on its way",
  "answer on its way",
  "before dispatch",
];
for (const at of cuts) {
  it.effect.prop(
    "A18 a turn that never started is refused once access is gone: a restart, " + at,
    { ...inputs, back: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life({ at });
        const reference = yield* w.send();
        yield* one.reached;
        yield* one.crash;
        w.grants.access = false;
        const two = yield* w.life({ exited: () => true });
        yield* two.again;
        yield* quiet;
        if (draw.back) {
          // It was refused for good. Access that comes back later starts nothing.
          w.grants.access = true;
          yield* two.again;
          yield* quiet;
        }
        expect(w.told(reference)).toEqual(["refused"]);
        // Nothing was asked before there was an attempt, so there is nothing to tell the project.
        expect(w.paid.reports.map((r) => r._tag)).toEqual(at === "before ready" ? [] : ["refused"]);
        expect(w.prompts()).toHaveLength(0);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const behind of ["another job", "its own job", "an unknown turn", "a setting"] as const) {
  it.effect.prop(
    "A18 a turn that never started is refused once access is gone: behind " + behind,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const lost = behind === "an unknown turn";
        const one = yield* w.life({ exited: () => false });
        const first = yield* w.send();
        const wire = yield* w.next;
        const work = behind === "another job" ? { ...w.work, job: "behind" } : w.work;
        if (behind === "a setting") yield* w.send({ _tag: "config", model: "any" });
        const second = yield* w.send(undefined, work);
        yield* reach("the second request", () =>
          w.calls.some((c) => c._tag === "prompt" && c.reference === second),
        );
        yield* rest;
        if (lost) yield* w.hangUp;
        yield* rest;
        w.grants.access = false;
        if (!lost) yield* w.answer(wire);
        yield* quiet;
        expect(w.told(second)).toEqual(["refused"]);
        expect(w.paid.asks.map((a) => a.reference)).toEqual([first]);
        expect(w.paid.reports.filter((r) => r.reference === second)).toEqual([]);
        // The first turn was claimed. Its ending waits for access, and the project has it already.
        expect(w.told(first)).toEqual([]);
        expect(w.paid.shown(first).ends).toEqual(lost ? [] : ["end_turn"]);
        w.grants.access = true;
        yield* one.again;
        yield* quiet;
        expect(w.told(first)).toEqual(lost ? [] : ["end_turn"]);
        expect(w.told(second)).toEqual(["refused"]);
        expect(w.prompts()).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A18 a canceled turn is refused though an unknown turn holds its job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life({ exited: () => false });
      const first = yield* w.send();
      yield* w.next;
      const second = yield* w.send();
      const call = () => w.calls.find((c) => c._tag === "prompt" && c.reference === second);
      yield* reach("the second request", () => call() !== undefined);
      yield* rest;
      yield* w.hangUp;
      yield* rest;
      yield* w.send({ _tag: "cancel", turn: (Object(call()) as { turn: TurnId }).turn });
      yield* quiet;
      expect(w.told(second)).toEqual(["refused"]);
      expect(w.told(first)).toEqual([]);
      expect(w.paid.asks.map((a) => a.reference)).toEqual([first]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const news of [false, true]) {
  it.effect.prop(
    "A18 a turn that never started is refused once access is gone: a wait, " +
      (news ? "with news" : "with no news"),
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        let wake: (() => void) | undefined;
        w.paid.parts.changed = () =>
          Effect.callback<void>((resume) => {
            wake = () => resume(Effect.void);
          });
        w.paid.parts.decide = () =>
          Effect.succeed({ _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } });
        yield* w.life();
        const reference = yield* w.send();
        yield* reach("a wait for news", () => wake !== undefined);
        yield* quiet;
        // With access it simply waits, and nothing asks for it again and again.
        expect(w.told(reference)).toEqual([]);
        expect(w.paid.asks).toHaveLength(1);
        w.grants.access = false;
        if (news) wake?.();
        yield* quiet;
        expect(w.told(reference)).toEqual(["refused"]);
        expect(w.paid.reports.map((r) => r._tag)).toEqual(["refused"]);
        expect(w.paid.asks).toHaveLength(1);
        expect(w.prompts()).toHaveLength(0);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A18 a turn that never started waits out an outage",
  { ...inputs, held: Schema.Literals(["queued", "waiting"]) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let out = false;
      let wake: (() => void) | undefined;
      const queued = draw.held === "queued";
      if (!queued) {
        w.paid.parts.changed = () =>
          Effect.callback<void>((resume) => {
            wake = () => resume(Effect.void);
          });
        w.paid.parts.decide = () =>
          Effect.succeed(
            wake
              ? { _tag: "yes" }
              : { _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } },
          );
      }
      yield* w.life({
        changes: {
          lookup: (input) =>
            Effect.suspend(() =>
              out ? new AgentsUnavailable({ reason: w.outage }) : w.callbacks.lookup(input),
            ),
        },
      });
      const first = queued ? yield* w.send() : undefined;
      const wire = first ? yield* w.next : undefined;
      const reference = yield* w.send(undefined, { ...w.work, job: "held" });
      if (queued) yield* rest;
      else yield* reach("a wait for news", () => wake !== undefined);
      out = true;
      if (wire) yield* w.answer(wire);
      yield* quiet;
      expect(w.told(reference)).toEqual([]);
      out = false;
      wake?.();
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual(["end_turn"]);
    }).pipe(Effect.provide(services)),
  runs,
);

const marker = "private-update";
const chunk = (text: string) => ({
  sessionUpdate: "agent_message_chunk" as const,
  content: { type: "text" as const, text },
});
/** Updates the book cannot keep, each written as its own line on the wire. */
const updates = {
  "too large": () => JSON.stringify(chunk(marker + "x".repeat(2_100_000))),
  "a number JSON has no word for": () =>
    `{"sessionUpdate":"tool_call","toolCallId":"one","title":"${marker}","rawInput":1e999}`,
} as const;
for (const kind of Object.keys(updates) as (keyof typeof updates)[]) {
  it.effect.prop(
    "A19 an update that cannot be saved costs a turn nothing else: " + kind,
    { ...inputs, before: few, after: few, times: few },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const { host } = yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        w.spend(wire, 5);
        for (let i = 0; i < draw.before; i++) wire.notify(chunk("before " + i));
        for (let i = 0; i < draw.times; i++)
          wire.raw(
            () =>
              `{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"${w.p.remote}","update":${updates[kind]()}}}`,
          );
        for (let i = 0; i < draw.after; i++) wire.notify(chunk("after " + i));
        yield* w.answer(wire);
        yield* w.hears(reference);
        yield* quiet;
        expect(w.told(reference)).toEqual(["end_turn"]);
        expect(w.paid.shown(reference)).toMatchObject({ ends: ["end_turn"], cost: usd(5) });
        expect(w.errors).toHaveLength(1);
        expect(inspect(w.errors, { depth: 20 }) + w.errors.map(Cause.pretty)).not.toContain(marker);
        const rows = yield* all(w.local);
        const texts = rows
          .filter((r) => r.type === "updated")
          .flatMap((r) => Object(r.body).item.update.content?.text ?? []);
        expect(texts).toEqual([
          ...Array.from({ length: draw.before }, (_, i) => "before " + i),
          ...Array.from({ length: draw.after }, (_, i) => "after " + i),
        ]);
        const said = { how: "ended", reason: "end_turn" };
        expect(yield* host.said(reference)).toEqual({
          ...said,
          text: texts.join(""),
          whole: false,
        });
        const session = rows.find((r) => r.type === "opened")!.stream.slice("session/".length);
        const saved = yield* read(w.local, session as SessionId);
        expect(Array.from(saved.turns.values(), (t) => t.end?.reason)).toEqual(["end_turn"]);
        // The same session goes on with its next turn.
        const next = yield* w.send();
        yield* w.answer(yield* w.next);
        yield* w.hears(next);
        expect(w.told(next)).toEqual(["end_turn"]);
        expect(yield* host.said(next)).toEqual({ ...said, text: "", whole: true });
      }).pipe(Effect.provide(services)),
    { arbitrary: { runs: 4 } },
  );
}

it.effect.prop(
  "A19 an update the history could not read back is not saved",
  { ...inputs, size: Schema.Literals([-1, 1.5]) },
  (draw) =>
    Effect.gen(function* () {
      const turn = "turn-" + draw.n;
      const rows = yield* rowsOf(turn as TurnId);
      const save = (used: number) =>
        rows.update(0, {
          _tag: "update",
          turn,
          update: { sessionUpdate: "usage_update", used, size: draw.n },
        } as Update);
      expect(Result.isSuccess(save(draw.n))).toBe(true);
      expect(Result.isFailure(save(draw.size))).toBe(true);
    }),
  runs,
);

it.effect.prop(
  "A19 a cost too large to save costs a turn nothing else",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const reference = yield* w.send();
      const wire = yield* w.next;
      w.spend(wire, 5);
      w.spend(wire, 6, "x".repeat(2_100_000));
      yield* w.answer(wire);
      yield* w.hears(reference);
      yield* quiet;
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.paid.shown(reference)).toMatchObject({ ends: ["end_turn"], cost: usd(5) });
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 3 } },
);

const unfit: Readonly<Record<string, object>> = {
  "no result and no error": {},
  "a result and an error": { result: {}, error: { code: -32603, message: "no" } },
  "a code that is no whole number": { error: { code: 1.5, message: "no" } },
  "a code that is text": { error: { code: "one", message: "no" } },
  "an error with no message": { error: { code: -32603 } },
  "an error that is nothing": { error: null },
  "another version": { jsonrpc: "1.0", result: { stopReason: "end_turn" } },
};
for (const [kind, frame] of Object.entries(unfit)) {
  it.effect.prop(
    "A5 a reply that does not fit the protocol is malformed: " + kind,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        w.spend(wire, 5);
        w.load.running--;
        wire.raw((id) => JSON.stringify({ jsonrpc: "2.0", id, ...frame }));
        yield* w.hears(reference);
        yield* quiet;
        expect(w.told(reference)).toEqual(["malformed"]);
        expect(w.paid.shown(reference)).toMatchObject({ ends: ["malformed"], cost: usd(5) });
      }).pipe(Effect.provide(services)),
    runs,
  );
}
it.effect.prop(
  "A5 an error answer is stuck, whatever it says",
  { ...inputs, code: Schema.Literals([-32603, -32600, -32700, -32000, 0, 7]) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const reference = yield* w.send();
      const wire = yield* w.next;
      w.load.running--;
      // The words the protocol library uses for a reply that does not fit.
      const error = { code: draw.code, message: "Invalid request" };
      wire.raw((id) =>
        JSON.stringify({ jsonrpc: "2.0", id, error: { ...error, data: { jsonrpc: "2.0", id } } }),
      );
      yield* w.hears(reference);
      yield* quiet;
      expect(w.told(reference)).toEqual(["stuck"]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const act of ["none", "stop"] as const) {
  it.effect.prop(
    "A20 a lost report is sent until the project has it: " + act,
    { ...inputs, ending: few, cost: few },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const left = { ended: draw.ending, cost: draw.cost };
        w.paid.parts.before = (report) =>
          (report._tag === "ended" || report._tag === "cost") && left[report._tag]-- > 0
            ? new AgentsUnavailable({ reason: w.outage })
            : Effect.void;
        yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        const amount = cost(draw.n);
        w.spend(wire, amount);
        yield* rest;
        if (act === "stop") yield* w.route.to.retire(w.origin.start, "stop");
        const reason = act === "stop" ? "cancelled" : "end_turn";
        yield* w.answer(wire, { stopReason: reason });
        yield* quiet;
        expect(w.paid.shown(reference)).toMatchObject({ ends: [reason], cost: usd(amount) });
        expect(left.ended).toBeLessThan(0);
        expect(left.cost).toBeLessThan(0);
        if (act === "none") expect(w.told(reference)).toEqual([reason]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

const answers = {
  end_turn: { stopReason: "end_turn" },
  malformed: {},
  stuck: "reject",
} as const;
it.effect.prop(
  "A20 the step hears, and the next turn is asked for, once the project has the ending and its cost",
  {
    ...inputs,
    how: Schema.Literals(["end_turn", "malformed", "stuck"]),
    ending: Schema.Literals([0, 1, 2]),
    cost: Schema.Literals([0, 1, 2]),
    spent: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const left = { end: draw.ending, cost: draw.cost };
      w.paid.parts.before = (report) =>
        left[report._tag === "cost" ? "cost" : "end"]-- > 0
          ? new AgentsUnavailable({ reason: w.outage })
          : Effect.void;
      const seen: { by: string; ends: readonly string[]; cost: unknown }[] = [];
      let first: string | undefined;
      const look = (by: string) => {
        if (first) seen.push({ by, ...w.paid.shown(first) });
      };
      w.paid.parts.decide = (ask) => {
        if (first !== undefined && ask.reference !== first) look("ask");
        return Effect.succeed({ _tag: "yes" });
      };
      yield* w.life({
        changes: {
          send: (receipt, message) =>
            Effect.suspend(() => {
              if (receipt.reference === first) look("step");
              return w.callbacks.send(receipt, message);
            }),
        },
      });
      first = yield* w.send();
      const wire = yield* w.next;
      if (draw.spent) w.spend(wire, 5);
      const second = yield* w.send(undefined, { ...w.work, job: "next" });
      yield* rest;
      yield* w.answer(wire, answers[draw.how]);
      yield* w.answer(yield* w.next);
      yield* w.hears(second);
      // The step can hear a moment after the next turn, never before the project.
      yield* w.hears(first);
      expect(w.told(first)).toEqual([draw.how]);
      expect(seen.map((s) => s.by).sort()).toEqual(["ask", "step"]);
      for (const s of seen)
        expect(s).toMatchObject({ ends: [draw.how], cost: draw.spent ? usd(5) : null });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A21 an ending waits out a storage outage",
  { ...inputs, stop: Schema.Boolean, words: Schema.Boolean, seconds: Schema.Literals([1, 4, 20]) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const book = away(w.local, w.outage);
      book.at.away = false;
      const one = yield* w.life({ book: book.book });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const amount = cost(draw.n);
      w.spend(wire, amount);
      yield* rest;
      if (draw.stop) yield* one.host.provider.retire(w.origin.start, "stop");
      book.at.away = true;
      // Without words the ending itself is the first row that meets the outage.
      if (draw.words) wire.notify(chunk("late words"));
      yield* w.answer(wire);
      yield* rest;
      yield* TestClock.adjust((draw.seconds + " seconds") as "1 seconds");
      yield* rest;
      expect(w.paid.shown(reference).ends).toEqual([]);
      book.at.away = false;
      yield* quiet;
      expect(w.paid.shown(reference)).toMatchObject({ ends: ["end_turn"], cost: usd(amount) });
      if (!draw.stop) expect(w.told(reference)).toEqual(["end_turn"]);
      expect((yield* all(w.local)).filter((r) => r.type === "updated")).toHaveLength(
        draw.words ? 2 : 1,
      );
    }).pipe(Effect.provide(services)),
  runs,
);

const kinds = {
  "agents/costs": "cost",
  "agents/told": "told",
  "agents/closings": "closed",
  "agents/stops": "stopped",
  "agents/attempts": "ready",
} as const;
for (const [stream, type] of Object.entries(kinds)) {
  it.effect.prop(
    "A22 one unreadable row holds no other turn's report: " + stream,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        let steps = 0;
        const book = Ledger.of({
          ...w.local,
          transaction: (step) =>
            Effect.suspend(() => {
              steps++;
              return w.local.transaction(step);
            }),
        });
        yield* w.life({ book });
        const reference = yield* w.send();
        const wire = yield* w.next;
        w.spend(wire, 5);
        yield* rest;
        const id = EntryId.make(crypto.randomUUID());
        yield* w.local.append(stream, id, { type, body: { [marker]: 1 } });
        // Wake the loop, as a late cost of an earlier turn would.
        yield* w.local.append("agents/costs", EntryId.make(crypto.randomUUID()), {
          type: "cost",
          body: { session: crypto.randomUUID(), turn: "earlier", cost: null, count: 0 },
        });
        yield* rest;
        const before = steps;
        yield* rest;
        expect(steps - before).toBeLessThan(3);
        yield* w.answer(wire);
        yield* quiet;
        expect(w.told(reference)).toEqual(["end_turn"]);
        expect(w.paid.shown(reference)).toMatchObject({ ends: ["end_turn"], cost: usd(5) });
        expect(w.errors).toHaveLength(1);
        expect(inspect(w.errors, { depth: 20 }) + w.errors.map(Cause.pretty)).not.toContain(marker);
        const next = yield* w.send(undefined, { ...w.work, job: "next" });
        yield* w.answer(yield* w.next);
        yield* w.hears(next);
        expect(w.told(next)).toEqual(["end_turn"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const name of ["agents/dispatch", "agents/closings", "agents/stops"] as const) {
  it.effect.prop(
    "A22 the project still hears of a turn when a row of its own cannot be read: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        w.grants.start = name !== "agents/closings";
        const book = Ledger.of({
          ...w.local,
          transaction: (step) =>
            w.local.transaction((tx) =>
              step({
                ...tx,
                read: (stream, after, options) => {
                  const page = tx.read(stream, after, options);
                  if (stream !== name) return page;
                  return { ...page, entries: page.entries.map((r) => ({ ...r, body: { x: 1 } })) };
                },
              }),
            ),
        });
        const stops = name === "agents/stops";
        const one = yield* w.life({
          book,
          ...(stops ? { at: "answer on its way", only: true } : {}),
        });
        const reference = yield* w.send();
        if (stops) {
          yield* one.reached;
          yield* one.host.provider.retire(w.origin.start, "stop");
          yield* one.letGo;
        }
        const ran = name === "agents/dispatch";
        if (ran) yield* w.answer(yield* w.next);
        yield* w.shows(reference);
        yield* quiet;
        expect(w.paid.shown(reference).ends).toEqual([ran ? "end_turn" : "refused"]);
        if (!stops) expect(w.told(reference)).toEqual([ran ? "end_turn" : "refused"]);
        expect(w.errors).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A22 a claimed turn whose own attempt cannot be read is told to nobody",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let broken = false;
      const book = Ledger.of({
        ...w.local,
        transaction: (step) =>
          w.local.transaction((tx) =>
            step({
              ...tx,
              read: (name, after, options) => {
                const page = tx.read(name, after, options);
                if (!broken || name !== "agents/attempts") return page;
                return { ...page, entries: page.entries.map((r) => ({ ...r, body: { x: 1 } })) };
              },
            }),
          ),
      });
      yield* w.life({ book });
      const reference = yield* w.send();
      const wire = yield* w.next;
      broken = true;
      yield* w.answer(wire);
      yield* quiet;
      expect(w.paid.reports).toEqual([]);
      expect(w.told(reference)).toEqual([]);
      expect(w.errors).toHaveLength(1);
      broken = false;
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.paid.shown(reference).ends).toEqual(["end_turn"]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A22 a life row nobody can read stops the worker, says so once and spins nothing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let steps = 0;
      const book = Ledger.of({
        ...w.local,
        transaction: (step) =>
          Effect.suspend(() => {
            steps++;
            return w.local.transaction(step);
          }),
      });
      yield* w.life({ book });
      const id = EntryId.make(crypto.randomUUID());
      yield* w.local.append("agents/lives", id, { type: "life", body: { [marker]: 1 } });
      yield* w.local.append("agents/costs", id, {
        type: "cost",
        body: { session: crypto.randomUUID(), turn: "earlier", cost: null, count: 0 },
      });
      yield* TestClock.adjust("5 seconds");
      yield* rest;
      const before = steps;
      yield* rest;
      expect(steps - before).toBeLessThan(3);
      yield* quiet;
      expect(w.errors).toHaveLength(1);
      expect(inspect(w.errors, { depth: 20 }) + w.errors.map(Cause.pretty)).not.toContain(marker);
      expect(w.prompts()).toHaveLength(0);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A23 a turn that ends while it is looked at is never reported unknown",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let armed: Wire | undefined;
      const book = Ledger.of({
        ...w.local,
        read: (name, after, options) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const rows = w.local.read(name, after, options);
              const wire = armed;
              if (!wire || !name.startsWith("session/")) return rows;
              armed = undefined;
              // The rows are read, and the turn ends before anyone looks at them.
              const old = yield* Stream.runCollect(rows).pipe(Effect.orDie);
              yield* w.answer(wire);
              yield* w.landed("ended");
              yield* rest;
              return Stream.fromIterable(old);
            }),
          ),
      });
      yield* w.life({ book });
      const reference = yield* w.send();
      const wire = yield* w.next;
      yield* rest;
      armed = wire;
      yield* w.local.append("agents/costs", EntryId.make(crypto.randomUUID()), {
        type: "cost",
        body: { session: crypto.randomUUID(), turn: "earlier", cost: null, count: 0 },
      });
      for (let i = 0; i < 6; i++) yield* rest;
      if (armed) {
        armed = undefined;
        yield* w.answer(wire);
      }
      yield* w.hears(reference);
      yield* quiet;
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.paid.reports.map((r) => r._tag)).toEqual(["ended", "cost"]);
    }).pipe(Effect.provide(services)),
  runs,
);

/** A book where one saved row can no longer be read. Writing it again is a different row. */
const damaged = (base: World["local"], hurt: (stream: string, id: EntryId) => boolean) => {
  let n = 0;
  return Ledger.of({
    ...base,
    transaction: (step) =>
      base.transaction((tx) =>
        step({
          ...tx,
          append: (stream, id, entry) =>
            tx.append(stream, id, hurt(stream, id) ? { ...entry, body: { [marker]: n++ } } : entry),
        }),
      ),
  });
};
const own = (name: string, parent: string) =>
  child(EntryName.make(name), EntryId.make(parent)).toString();

for (const what of ["end-0", "cost-0", "unknown-0"] as const) {
  it.effect.prop(
    "A25 the project gets a report once, though the row that says so cannot be read: " + what,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const unknown = what === "unknown-0";
        const book = damaged(
          w.local,
          (stream, id) =>
            stream === "agents/told" && w.paid.asks.some((a) => own(what, a.attempt) === id),
        );
        let gone = false;
        const life = w.life({ book, exited: () => gone });
        const one = yield* life;
        const reference = yield* w.send();
        const wire = yield* w.next;
        w.spend(wire, 5);
        yield* rest;
        if (unknown) yield* w.hangUp;
        else yield* w.answer(wire);
        yield* quiet;
        gone = true;
        w.load.running = 0;
        yield* quiet;
        const how = unknown ? "stuck" : "end_turn";
        expect(w.told(reference)).toEqual([how]);
        if (draw.restart) {
          yield* one.crash;
          yield* life;
        }
        const next = yield* w.send(undefined, { ...w.work, job: "next" });
        yield* reach("the next job's prompt", () => w.queued() > 0);
        yield* quiet;
        expect(w.paid.asks.map((a) => a.reference)).toEqual([reference, next]);
        expect(w.paid.reports.map((r) => r._tag)).toEqual(
          unknown ? ["unknown", "stuck", "cost"] : ["ended", "cost"],
        );
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const name of [
  "agents/costs",
  "agents/whole",
  "agents/closings",
  "agents/cancels",
  "agents/dispatch",
]) {
  it.effect.prop(
    "A25 an unreadable row where a turn writes its own holds no other job: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life({ at: "answer on its way", only: true });
        const reference = yield* w.send();
        yield* one.reached;
        const opened = (yield* all(w.local)).find((r) => r.type === "opened")!;
        const { turn } = Object(w.calls[0]) as { turn: TurnId };
        const session = opened.stream.slice("session/".length);
        const id = {
          "agents/costs": child(EntryName.make("cost-0"), yield* idOf(session, turn)),
          "agents/whole": yield* idOf(session, turn),
          "agents/cancels": yield* idOf(key(w.origin), turn),
        }[name];
        yield* w.local.append(name, id ?? EntryId.make(reference), {
          type: "damaged",
          body: { [marker]: 1 },
        });
        yield* one.letGo;
        const ran = name === "agents/costs" || name === "agents/whole";
        if (ran) {
          const wire = yield* w.next;
          w.spend(wire, 5);
          yield* w.answer(wire);
        }
        yield* quiet;
        // Nothing says how a turn went whose own claim cannot be read.
        if (name !== "agents/dispatch")
          expect(w.told(reference)).toEqual([ran ? "end_turn" : "refused"]);
        if (ran)
          expect(yield* one.host.said(reference)).toMatchObject({ whole: name === "agents/costs" });
        const next = yield* w.send(undefined, { ...w.work, job: "next" });
        yield* w.answer(yield* w.next);
        yield* w.hears(next);
        expect(w.told(next)).toEqual(["end_turn"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "A25 an unreadable row where an attempt is taken back stops no later worker",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({ at: "ask on its way" });
      const reference = yield* w.send();
      yield* one.reached;
      yield* one.crash;
      const ready = (yield* all(w.local)).find((r) => r.type === "ready")!;
      yield* w.local.append(ready.stream, EntryId.make(own("retired", ready.id)), {
        type: "damaged",
        body: { [marker]: 1 },
      });
      const two = yield* w.life();
      yield* two.again;
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A25 a session nobody can read holds its own job and no other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const ends = new Set<string>();
      const book = damaged(
        w.local,
        (stream, id) => stream.startsWith("session/") && ends.has(id.toString()),
      );
      yield* w.life({ book });
      const reference = yield* w.send();
      const wire = yield* w.next;
      const { turn } = Object(w.calls[0]) as { turn: TurnId };
      ends.add((yield* rowsOf(turn)).over[0]!.toString());
      w.spend(wire, 5);
      yield* w.answer(wire);
      yield* quiet;
      expect(w.told(reference)).toEqual([]);
      const next = yield* w.send(undefined, { ...w.work, job: "next" });
      yield* w.answer(yield* w.next);
      yield* w.hears(next);
      expect(w.told(next)).toEqual(["end_turn"]);
      expect(w.paid.shown(next).ends).toEqual(["end_turn"]);
      expect(w.paid.shown(reference).ends).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A18 a turn that never started waits out an outage while its worker opens",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let out = false;
      let tries = 0;
      yield* w.life({
        changes: {
          transport: (server) =>
            Effect.tap(w.callbacks.transport(server), () =>
              Effect.sync(() => {
                out = tries++ === 0;
              }),
            ),
          authorize: (origin, action) =>
            Effect.suspend(() =>
              out ? Effect.die(new Error("offline")) : w.callbacks.authorize(origin, action),
            ),
        },
      });
      const reference = yield* w.send();
      yield* reach("the outage", () => out);
      yield* quiet;
      expect(w.told(reference)).toEqual([]);
      expect(w.prompts()).toHaveLength(0);
      out = false;
      yield* w.answer(yield* w.next);
      yield* w.hears(reference);
      expect(w.told(reference)).toEqual(["end_turn"]);
      expect(w.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const act of ["nothing more", "a cancel", "a stop"] as const) {
  it.effect.prop(
    "A26 a claimed turn is never refused, though access is gone: " + act,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        let wake: (() => void) | undefined;
        w.paid.parts.changed = () =>
          Effect.callback<void>((resume) => {
            wake = () => resume(Effect.void);
          });
        let gone = false;
        const one = yield* w.life({ exited: () => gone });
        const reference = yield* w.send();
        yield* w.next;
        const { turn } = Object(w.calls[0]) as { turn: TurnId };
        yield* w.hangUp;
        yield* rest;
        w.paid.parts.decide = () =>
          Effect.succeed({ _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } });
        yield* w.send(undefined, { ...w.work, job: "waits" });
        yield* reach("a wait for news", () => wake !== undefined);
        yield* rest;
        if (act === "a cancel") {
          const cancel = yield* w.send({ _tag: "cancel", turn });
          yield* reach("the cancel", () => w.calls.some((c) => c.reference === cancel));
          yield* rest;
        }
        w.grants.access = false;
        // The other job's news makes the worker look past this turn.
        wake?.();
        yield* rest;
        if (act === "a stop") yield* one.host.provider.retire(w.origin.start, "stop");
        yield* quiet;
        const mine = () =>
          w.paid.reports.filter((r) => r.reference === reference).map((r) => r._tag);
        expect(w.told(reference)).toEqual([]);
        expect(mine()).toEqual(["unknown"]);
        gone = true;
        w.load.running = 0;
        yield* quiet;
        expect(mine()).toEqual(["unknown", "stuck", "cost"]);
        w.grants.access = true;
        if (act !== "a stop") yield* one.again;
        yield* quiet;
        expect(w.told(reference)).toEqual(act === "a stop" ? [] : ["stuck"]);
        expect(w.prompts()).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const act of ["no cancel", "a cancel"] as const) {
  it.effect.prop(
    "A26 a claimed turn is never refused when another job's cancel is looked at first: " + act,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        let gone = false;
        yield* w.life({ exited: () => gone });
        const reference = yield* w.send();
        yield* w.next;
        const turnOf = (of: string) =>
          (
            Object(w.calls.find((c) => c._tag === "prompt" && c.reference === of)) as {
              turn: TurnId;
            }
          ).turn;
        const cancel = Effect.fnUntraced(function* (of: string, work = w.work) {
          const sent = yield* w.send({ _tag: "cancel", turn: turnOf(of) }, work);
          yield* reach("a cancel", () => w.calls.some((c) => c.reference === sent));
          yield* rest;
        });
        yield* w.hangUp;
        yield* rest;
        w.paid.parts.decide = () =>
          Effect.succeed({ _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } });
        const waits = { ...w.work, job: "waits" };
        const second = yield* w.send(undefined, waits);
        yield* reach("the second ask", () => w.paid.asks.length === 2);
        yield* rest;
        // The third ask takes long, so what comes in meanwhile is looked at in its own order.
        const slow = yield* Deferred.make<void>();
        w.paid.parts.decide = () => Effect.as(Deferred.await(slow), { _tag: "no" });
        yield* w.send(undefined, { ...w.work, job: "slow" });
        yield* reach("the third ask", () => w.paid.asks.length === 3);
        if (act === "a cancel") yield* cancel(reference);
        yield* cancel(second, waits);
        w.grants.access = false;
        gone = true;
        w.load.running = 0;
        yield* TestClock.adjust("5 seconds");
        yield* rest;
        expect(w.paid.shown(reference).ends).toEqual(["stuck"]);
        yield* Deferred.succeed(slow, undefined);
        yield* quiet;
        expect(w.told(reference)).toEqual(["stuck"]);
        expect(w.paid.shown(reference).ends).toEqual(["stuck"]);
        expect(w.told(second)).toEqual(["refused"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}
