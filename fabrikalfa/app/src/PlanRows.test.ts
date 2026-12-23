import { expect, it } from "@effect/vitest";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { type Entry, EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { first, proof, verified } from "./Criteria.test-support.ts";
import { readAnswer } from "./PlanAnswer.ts";
import {
  planning,
  reads,
  sections,
  setup,
  stopping,
  stops,
  STREAM,
  turned,
  withRows,
} from "./PlanRows.test-support.ts";
import { unavailable } from "./TicketHistory.ts";
import { agent, help, memory, project, request } from "./Tracker.test-support.ts";
import { tracker } from "./Tracker.ts";
import { empty, member, operations } from "./Work.test-support.ts";

type Plan = NonNullable<(typeof brief.Type)["plan"]>;
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
const upTo = (most: number, least = 0) =>
  Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most }));
/** Short, so that a section stays under a part. It may hold anything. */
const Text = Schema.String.check(Schema.isMaxLength(20));
const rejected = (why: string) => ({ _tag: "rejected", why });
const recorded = (revision = 2) => ({ _tag: "recorded", ticket: 1, revision });
const unverified = { _tag: "wait", reason: "unverified" };
const json = Schema.decodeUnknownSync(Schema.JsonObject);

it.effect.prop(
  "A5 only the installation's own append writes a plan's rows",
  { other: Schema.String, saved: Schema.Boolean },
  ({ other, saved }) =>
    Effect.gen(function* () {
      const store = yield* memory;
      const calls = yield* setup(store);
      if (saved) expect(yield* calls.save(sections(2).join(""))).toEqual(recorded());
      const before = yield* calls.saved;
      const bodies = [
        { _tag: "planned", ticket: 1 },
        { _tag: "part", plan: "v", number: 1, of: 1, text: "forged" + other },
        { _tag: "correction", plan: "v", text: "forged" + other },
        ...before.map(({ body }) => json(body)),
      ];
      for (const [i, body] of bodies.entries())
        for (const stream of [STREAM, "plans/other", "plans/"]) {
          const entry = { type: String(body._tag), body };
          const refusal = yield* Effect.flip(
            store.ledger.append(stream, EntryId.make("forged-" + i), entry),
          );
          expect(refusal._tag).toBe("AdmissionRefused");
          const inside = yield* Effect.flip(
            store.ledger.transaction((tx) =>
              Result.getOrThrow(tx.append(stream, EntryId.make("forged-" + i), entry)),
            ),
          );
          expect(inside._tag).toBe("AdmissionRefused");
        }
      expect(yield* calls.saved).toEqual(before);
      yield* store.ledger.append("plans-of-another", EntryId.make("ok"), { type: "x", body: null });
      // Without the guard in its Ledger, an installation saves no row at all.
      const open = {
        host: tracker(),
        ledger: yield* Ledger.pipe(Effect.provide(Memory.layer())),
      };
      for (const { stream, id, type, body } of (yield* calls.rows).slice(0, 1))
        yield* open.ledger.append(stream, id, { type, body });
      const bare = planning(calls.env, open);
      expect(yield* bare.brief()).toMatchObject({ ticket: 1, revision: 1 });
      expect(yield* Effect.flip(bare.save("# Plan\nx"))).toMatchObject({ reason: "unavailable" });
      expect(yield* bare.saved).toEqual([]);
    }),
  depth,
);

/** What the project saves for a plan, written by hand from the text's own sections. */
const expected = (parts: readonly string[], value = turned()) => {
  const base = value.request.issuer + ":" + value.request.local;
  const plan = "planned:" + base;
  const source = "ticket/" + value.ticket + "/plan/" + plan;
  const { request: asked, turn, result, ...rest } = value;
  return {
    plan,
    source,
    ids: [plan, ...parts.map((_, i) => "part-" + (i + 1) + ":" + base)],
    bodies: [
      {
        _tag: "planned",
        plan,
        ...rest,
        origin: { _tag: "planned", request: asked, turn, source, result },
      },
      ...parts.map((text, i) => ({
        _tag: "part",
        plan,
        number: i + 1,
        of: parts.length,
        text,
      })),
    ],
  };
};
const linked = (ids: readonly string[], source: string, texts: readonly string[], at = 0) =>
  texts.map((text, i) => ({
    text,
    publication: {
      id: ids[i],
      address: source + "/part/" + (i + 1),
      createdAt: at,
      updatedAt: at,
    },
  }));

it.effect.prop(
  "A3 whatever stops a save, its repeat gives each row once and one recorded plan",
  { count: upTo(5, 1), text: Text },
  ({ count, text }) =>
    Effect.gen(function* () {
      const parts = sections(count, text);
      const whole = parts.join("");
      const want = expected(parts);
      for (const how of stops) {
        let done = false;
        for (let at = 1; !done; at++) {
          const store = yield* memory;
          const calls = yield* setup(store);
          const cut = stopping(store, at, how);
          const exit = yield* Effect.exit(planning(calls.env, cut.store).save(whole));
          done = !cut.state.hit;
          expect(Exit.isSuccess(exit)).toBe(done);
          const midway = yield* calls.saved;
          // The rows come in order, and the ticket has no plan before its last part.
          expect(midway.map(({ id }) => id)).toEqual(want.ids.slice(0, midway.length));
          if ((yield* calls.brief()).plan) expect(midway).toHaveLength(count + 1);
          else expect(yield* calls.check()).toEqual({ _tag: "absent" });
          yield* TestClock.adjust("1 second");
          expect(yield* calls.save(whole)).toEqual(recorded());
          const rows = yield* calls.saved;
          expect(rows.slice(0, midway.length)).toEqual(midway);
          expect(rows.map(({ id }) => id)).toEqual(want.ids);
          expect(rows.map(({ body }) => body)).toEqual(want.bodies);
          expect(rows.map(({ type, body }) => type === json(body)._tag)).not.toContain(false);
          // Again, from the same step and from a later one: nothing new.
          const tickets = yield* calls.rows;
          expect(tickets).toHaveLength(2);
          expect(yield* calls.save(whole)).toEqual(recorded());
          expect(yield* calls.save(whole, { step: request("answer") })).toEqual(recorded());
          expect(yield* calls.saved).toEqual(rows);
          expect(yield* calls.rows).toEqual(tickets);
          expect(yield* calls.check()).toMatchObject({
            _tag: "ready",
            plan: {
              version: want.plan,
              source: want.source,
              accepted: 1,
              parts: parts.map((text) => ({ text })),
              corrections: [],
            },
          });
        }
      }
    }),
  depth,
);

it.effect.prop(
  "A3 a request that comes back with other content changes nothing",
  { count: upTo(4, 2), text: Text, before: upTo(5, 1) },
  ({ count, text, before }) =>
    Effect.gen(function* () {
      const parts = sections(count, text);
      for (const at of [before, Infinity]) {
        const store = yield* memory;
        const calls = yield* setup(store);
        yield* calls.fileTicket(request("second"));
        yield* Effect.exit(
          planning(calls.env, stopping(store, at, "reply").store).save(parts.join("")),
        );
        const rows = yield* calls.saved;
        const tickets = yield* calls.rows;
        const value = turned();
        const changed = rejected("Request changed");
        // Each of these differs in the first row.
        for (const patch of [
          { inputs: "other" },
          { turn: "other" },
          { result: "other" },
          { ticket: 2 },
          { reads: { ...reads, commit: "other" } },
          { files: { _tag: "unknown", why: "missing" } as const },
        ])
          expect(yield* calls.save(parts.join(""), { value: { ...value, ...patch } })).toEqual(
            changed,
          );
        if (rows.length > 1)
          for (const other of [
            [...parts, parts[0]!],
            parts.slice(0, -1),
            [parts[1]!, parts[0]!, ...parts.slice(2)],
          ])
            expect(yield* calls.save(other.join(""))).toEqual(changed);
        expect(yield* calls.saved).toEqual(rows);
        expect(yield* calls.rows).toEqual(tickets);
        expect(yield* calls.save(parts.join(""))).toEqual(recorded());
      }
    }),
  depth,
);

it.effect.prop(
  "A3 a ticket that moves is read again, and one with new words gets no plan",
  { count: upTo(3, 1) },
  ({ count }) =>
    Effect.gen(function* () {
      const text = sections(count).join("");
      // Before each transaction of the save, and once after the last one.
      const moments = Array.from({ length: count + 4 }, (_, i) => i + 1);
      for (const [at, kind] of moments.flatMap((at) =>
        (["assigned", "twice", "words"] as const).map((kind) => [at, kind] as const),
      )) {
        const words = kind === "words";
        const store = yield* memory;
        const { env, ...calls } = yield* setup(store);
        const op = operations(env, store);
        const move = Effect.gen(function* () {
          if (words) return yield* calls.drop("drop", first);
          yield* op.edit("assign", {
            _tag: "assign",
            ticket: 1,
            expected: empty,
            assignee: member,
          });
          if (kind === "twice")
            yield* calls.meet("met", first, proof(), verified(proof(), help.criteria[0]!));
        });
        let transactions = 0;
        const moving = Ledger.of({
          ...store.ledger,
          transaction: (step) =>
            Effect.suspend(() =>
              ++transactions === at
                ? Effect.andThen(Effect.orDie(move), store.ledger.transaction(step))
                : store.ledger.transaction(step),
            ),
        });
        const answer = yield* planning(env, { ...store, ledger: moving }).save(text);
        const done = transactions < at;
        expect(done).toBe(at === count + 4);
        const later = done ? 0 : kind === "twice" ? 2 : 1;
        const plan = (yield* calls.brief()).plan;
        const ids = (yield* calls.saved).map(({ id }) => id);
        if (words && !done) {
          expect(answer).toEqual(rejected("Ticket or criterion changed"));
          expect(plan).toBeUndefined();
          expect(yield* calls.check()).toEqual({ _tag: "absent" });
          // No row is written once the words are new, and a repeat writes none either.
          expect(ids).toHaveLength(Math.min(at - 1, count + 1));
          expect(yield* calls.save(text)).toEqual(answer);
          expect((yield* calls.saved).map(({ id }) => id)).toEqual(ids);
        } else {
          expect(answer).toEqual(recorded(2 + later));
          expect(plan).toMatchObject({ accepted: 1 + later });
          expect(ids).toEqual(expected(sections(count)).ids);
          expect(yield* calls.check()).toMatchObject({ _tag: "ready", plan });
        }
      }
      // The words the planner read have to be the ticket's at some time.
      const calls = yield* setup(yield* memory);
      expect(yield* calls.save(text, { value: { ...turned(), revision: 2 } })).toEqual(
        rejected("Ticket or criterion changed"),
      );
      expect(yield* calls.saved).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "A3 a late save never pushes out a newer plan",
  { count: upTo(3, 1), text: Text },
  Effect.fnUntraced(function* ({ count, text }) {
    const whole = sections(count, text).join("");
    const newer = { step: request("newer"), value: turned("2", request("newer")) };
    const refused = rejected("A newer plan is recorded");
    // Its transactions: the planned row, each part, the look before the record, and the record.
    const last = count + 3;
    // The newer plan is saved while the older save runs, or between the older save's stop and its repeat.
    for (const how of ["during", "between"] as const)
      for (let at = 1; at <= last + 1; at++) {
        const store = yield* memory;
        const { env, ...calls } = yield* setup(store);
        const other = Effect.orDie(calls.save(sections(2).join(""), newer));
        let transactions = 0;
        const ledger = Ledger.of({
          ...store.ledger,
          transaction: (step) =>
            Effect.suspend(() => {
              const run = store.ledger.transaction(step);
              if (++transactions !== at) return run;
              return how === "during" ? Effect.andThen(other, run) : Effect.die("stopped");
            }),
        });
        const saving = planning(env, { ...store, ledger }).save(whole);
        if (how === "during") yield* saving;
        else yield* Effect.exit(saving);
        if (how === "between" || at > last) yield* other;
        const before = yield* calls.saved;
        const answer = yield* calls.save(whole);
        const { plan } = yield* calls.brief();
        const mine = before.filter(({ body }) => json(body).plan === expected([]).plan);
        if (at === 1) {
          // Its first row came after the newer plan, so nothing here says that it is the older one.
          expect(answer).toEqual(recorded(3));
          expect(plan).toMatchObject({ result: "result" });
        } else {
          expect(answer).toEqual(at > last ? recorded(2) : refused);
          expect(plan).toMatchObject({ result: "result2" });
          expect(mine).toHaveLength(Math.min(at - 1, count + 1));
          expect(yield* calls.saved).toEqual(before);
          expect(yield* calls.rows).toHaveLength(at > last ? 3 : 2);
          expect(yield* calls.check()).toMatchObject({ _tag: "ready", plan });
        }
        const revision = at > last ? 3 : 2;
        expect(yield* calls.save(sections(2).join(""), newer)).toEqual(recorded(revision));
      }
  }),
  depth,
);

it.effect.prop(
  "A7 each write needs the right to write in the ticket's room, and a hidden ticket is a missing one",
  { count: upTo(3, 1), at: upTo(6, 1) },
  Effect.fnUntraced(function* ({ count, at }) {
    for (const action of ["use", "read", "write"] as const) {
      const store = yield* memory;
      const { env, ...calls } = yield* setup(store);
      const text = sections(count).join("");
      const denied = { reason: "denied" };
      // The right goes away while the save runs.
      let transactions = 0;
      const losing = Ledger.of({
        ...store.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            if (++transactions === at) env.deny(action, agent);
            return store.ledger.transaction(step);
          }),
      });
      const exit = yield* Effect.result(planning(env, { ...store, ledger: losing }).save(text));
      if (transactions >= at && Result.isFailure(exit)) {
        expect(exit.failure).toMatchObject(denied);
        expect(yield* calls.saved).toHaveLength(Math.min(at - 1, count + 1));
        expect(yield* calls.rows).toHaveLength(1);
      } else {
        // Reading the last time needs no right to write.
        expect(yield* calls.rows).toHaveLength(2);
      }
      if (at === 1) expect(Result.isFailure(exit)).toBe(true);
      env.clear();

      const elsewhere = planning(env, store, { ...env.origin, room: "elsewhere" });
      const from = request("elsewhere");
      const value = turned("", from);
      const rows = yield* calls.saved;
      const tickets = yield* calls.rows;
      const missing = yield* elsewhere.save(text, {
        step: from,
        value: { ...value, ticket: 9 },
      });
      expect(missing).toEqual(rejected("No local ticket"));
      env.deny(action, agent);
      const hidden = Effect.result(elsewhere.save(text, { step: from, value }));
      if (action === "write") expect(yield* hidden).toMatchObject({ failure: denied });
      else expect(yield* hidden).toMatchObject({ success: missing });
      expect(yield* calls.saved).toEqual(rows);
      expect(yield* calls.rows).toEqual(tickets);
      env.clear();

      // The check says as little of a hidden ticket with a plan as of a ticket that is not there.
      expect(yield* calls.save(text)).toMatchObject({ _tag: "recorded" });
      const offered = yield* calls.brief();
      if (action === "write") continue;
      let asked = 0;
      const today = () => {
        asked++;
        return Result.succeed(reads);
      };
      env.deny(action, agent);
      const answers = [
        yield* elsewhere.check({ today, offered }),
        yield* elsewhere.check({ today, offered: { ...offered, ticket: 9 } }),
      ];
      expect(answers).toEqual([
        { _tag: "wait", reason: "denied" },
        { _tag: "wait", reason: "denied" },
      ]);
      expect(asked).toBe(0);
    }
  }),
  depth,
);

it.effect.prop(
  "A4 only the exact parts and corrections hold, in their order",
  { count: upTo(5, 2), notes: upTo(3), text: Text, pick: upTo(4) },
  ({ count, notes, text, pick }) =>
    Effect.gen(function* () {
      const store = yield* memory;
      const calls = yield* setup(store);
      const parts = sections(count, text);
      yield* TestClock.adjust("5 seconds");
      expect(yield* calls.save(parts.join(""))).toEqual(recorded());
      const { ids, plan: version, source } = expected(parts);
      const plan = (yield* calls.brief()).plan!;
      const originals = linked(ids.slice(1), source, parts, 5_000);
      expect(plan).toEqual({
        source,
        version,
        inputs: "inputs",
        result: "result",
        parts: originals,
        corrections: [],
        project,
        ticket: 1,
        accepted: 1,
        request: request("prepare"),
      });
      // No program adds a correction yet, so its rows are put into the reader's view.
      const texts = Array.from({ length: notes }, (_, i) => "Instead " + i + text);
      const corrections = texts.map((text, i) => ({
        text,
        publication: {
          id: "correction-" + i,
          address: source + "/correction/" + (i + 1),
          createdAt: 9_000 + i,
          updatedAt: 9_000 + i,
        },
      }));
      const added = (rows: readonly Entry[]) => [
        ...rows,
        ...texts.map((text, i) => ({
          ...rows[0]!,
          id: EntryId.make("correction-" + i),
          type: "correction",
          arrivedAt: 9_000 + i,
          body: { _tag: "correction", plan: version, text },
        })),
      ];
      const {
        project: _project,
        ticket: _ticket,
        accepted: _accepted,
        request: _request,
        ...value
      } = plan;
      const record = Effect.fnUntraced(function* (id: string, patch: Partial<Plan>) {
        const { revision } = yield* calls.brief();
        expect(
          yield* calls.record(request(id), 1, revision, { ...value, corrections, ...patch }),
        ).toMatchObject({ _tag: "recorded" });
      });
      const seen = (alter: (rows: readonly Entry[]) => readonly Entry[]) =>
        planning(
          calls.env,
          withRows(store, (rows) => alter(added(rows))),
        ).check();
      if (notes) {
        yield* record("corrected", {});
        // The recorded plan alone is no proof: its corrections have no rows here.
        expect(yield* calls.check()).toMatchObject(unverified);
      }
      const fits = {
        _tag: "ready",
        plan: { parts: originals, corrections, version, accepted: notes ? 2 : 1 },
      };
      expect(yield* seen((rows) => rows)).toMatchObject(fits);

      // Rows of another plan, before or after, are not this one's.
      const foreign = (rows: readonly Entry[], name = "another") =>
        rows.map((row) => ({
          ...row,
          id: EntryId.make("x" + row.id),
          body: { ...json(row.body), plan: name },
        }));
      expect(yield* seen((rows) => [...foreign(rows), ...rows])).toMatchObject(fits);
      expect(yield* seen((rows) => [...rows, ...foreign(rows)])).toMatchObject(fits);

      const at = 1 + (pick % count);
      const other = 1 + ((pick + 1) % count);
      const last = count + notes;
      const edit =
        (index: number, patch: (row: Entry) => Partial<Entry>) => (rows: readonly Entry[]) =>
          rows.map((row, i) => (i === index ? { ...row, ...patch(row) } : row));
      const body = (index: number, patch: object) =>
        edit(index, (row) => ({ body: { ...json(row.body), ...patch } }));
      const trade = (a: number, b: number) => (rows: readonly Entry[]) =>
        rows.map((row, i) => (i === a ? rows[b]! : i === b ? rows[a]! : row));
      const without = (index: number) => (rows: readonly Entry[]) =>
        rows.filter((_, i) => i !== index);
      const faults: Record<string, (rows: readonly Entry[]) => readonly Entry[]> = {
        "no rows": () => [],
        "no planned row": without(0),
        "the planned row of another plan": body(0, { plan: "another" }),
        "the planned row of another ticket": body(0, { ticket: 2 }),
        "a planned row for other words": body(0, { revision: 9 }),
        "a planned row with other inputs": body(0, { inputs: "other" }),
        "a planned row under another id": edit(0, () => ({ id: EntryId.make("other") })),
        "a second planned row": (rows) => [rows[0]!, ...rows],
        "a part missing": without(at),
        "a part with other text": body(at, { text: "other" }),
        "a part of another plan": (rows) =>
          rows.map((row, i) => (i === at ? foreign([row])[0]! : row)),
        "two parts swapped": trade(at, other),
        "the texts of two parts swapped": (rows) =>
          body(at, { text: parts[other - 1] })(body(other, { text: parts[at - 1] })(rows)),
        "a part twice": (rows) => [...rows, rows[at]!],
        "a part too many": (rows) => [
          ...rows,
          {
            ...rows[at]!,
            id: EntryId.make("more"),
            body: { ...json(rows[at]!.body), number: count + 1 },
          },
        ],
        "a part of a longer plan": body(at, { of: count + 1 }),
        "a part with another number": body(at, { number: count + 1 }),
        "a part under another id": edit(at, () => ({ id: EntryId.make("other") })),
        "a part from a later time": edit(at, () => ({ arrivedAt: 5_001 })),
        "a part of another type": edit(at, () => ({ type: "correction" })),
        "a part nobody can read": body(at, { more: true }),
        "a row nobody can read beside them": (rows) => [...rows, { ...rows[0]!, body: {} }],
        ...(notes
          ? {
              "a correction missing": without(last),
              "a correction with other text": body(last, { text: "other" }),
              "a correction from a later time": edit(last, () => ({ arrivedAt: 1 })),
            }
          : {}),
        ...(notes > 1 ? { "two corrections swapped": trade(last - 1, last) } : {}),
      };
      for (const [fault, alter] of Object.entries(faults))
        expect([fault, yield* seen(alter)]).toMatchObject([fault, unverified]);

      // The recorded plan has to say the same as the rows, too.
      for (const [i, patch] of [
        { parts: [originals[1]!, originals[0]!, ...originals.slice(2)] as const },
        { parts: [originals[0]!, ...originals.slice(2)] as const },
        { corrections: [...corrections, { text: "more" }] },
        { inputs: "other" },
        { result: "other" },
        { source: "elsewhere" },
        { version: "another" },
      ].entries()) {
        yield* record("wrong-" + i, patch as Partial<Plan>);
        expect([i, yield* seen((rows) => rows)]).toMatchObject([i, unverified]);
      }
      yield* record("right", {});
      expect(yield* seen((rows) => rows)).toMatchObject({ _tag: "ready" });
      // Recorded once more, on words that the planner did not read.
      yield* calls.drop("drop", first);
      yield* record("late", {});
      expect(yield* seen((rows) => rows)).toMatchObject(unverified);
    }),
  depth,
);

it.effect.prop(
  "A4 the saved inputs are compared with today's, for the plan the ticket has now",
  { count: upTo(3, 1), field: Schema.Literals(["commit", "model", "planning"]) },
  ({ count, field }) =>
    Effect.gen(function* () {
      const store = yield* memory;
      const { env, ...calls } = yield* setup(store);
      expect(yield* calls.check()).toEqual({ _tag: "absent" });
      const text = sections(count).join("");
      const asked: unknown[] = [];
      const today = (changes: object) => (view: object, subject: object) => {
        asked.push([Object.keys(view).sort(), subject]);
        return Result.succeed({ ...reads, ...changes });
      };
      yield* calls.save(text);
      expect(yield* calls.check({ today: today({}) })).toMatchObject({ _tag: "ready" });
      expect(asked).toEqual([[["head", "read"], { project, ticket: 1, revision: 2 }]]);
      expect(yield* calls.check({ today: today({ [field]: "new" }) })).toMatchObject({
        _tag: "stale",
        differences: [{ _tag: "read", field }],
      });
      expect(yield* calls.check({ today: () => Result.fail(unavailable()) })).toEqual({
        _tag: "unavailable",
      });
      // A later plan that was never recorded is not the ticket's plan.
      const next = {
        step: request("again"),
        value: {
          ...turned("2", request("again")),
          revision: 2,
          reads: { ...reads, [field]: "new" },
        },
      };
      yield* Effect.exit(
        planning(env, stopping(store, count + 2, "before").store).save(text, next),
      );
      expect(yield* calls.saved).toHaveLength(count + 2 + count);
      expect(yield* calls.check()).toMatchObject({ _tag: "ready", plan: { result: "result" } });
      expect(yield* calls.save(text, next)).toEqual(recorded(3));
      expect(yield* calls.check()).toMatchObject({ _tag: "stale", plan: { result: "result2" } });
      expect(yield* calls.check({ today: today({ [field]: "new" }) })).toMatchObject({
        _tag: "ready",
        plan: { result: "result2" },
      });
      // A repeat of the older one finds its record, and the newer one stays.
      expect(yield* calls.save(text)).toEqual(recorded(2));
      expect((yield* calls.brief()).plan).toMatchObject({ result: "result2" });
      // New words after the plan make it stale. The rows still hold.
      yield* calls.drop("drop", first);
      expect(yield* calls.check({ today: today({ [field]: "new" }) })).toMatchObject({
        _tag: "stale",
        differences: [{ _tag: "criterion", id: 1, field: "counts" }],
      });
      // A plan that no rows stand for.
      yield* calls.fileTicket(request("second"));
      yield* calls.record(request("supplied"), 2, 1);
      const offered = yield* calls.brief(2);
      expect(yield* calls.check({ offered })).toMatchObject(unverified);
    }),
  depth,
);

it.effect("vector: a text that no row can hold saves nothing", () =>
  Effect.gen(function* () {
    const calls = yield* setup(yield* memory);
    for (const text of ["", " \n\t", " ".repeat(200) + "x"])
      expect(yield* Effect.flip(calls.save(text))).toMatchObject({ reason: "invalid" });
    const twice = { path: turned().files } as never;
    expect(
      yield* Effect.flip(calls.save("x", { value: { ...turned(), files: twice } })),
    ).toMatchObject({ reason: "invalid" });
    expect(yield* calls.saved).toEqual([]);
    expect(yield* calls.rows).toHaveLength(1);
  }),
);

it.effect("scenario: a planner's message is read, saved in parts, recorded and checked", () =>
  Effect.gen(function* () {
    const calls = yield* setup(yield* memory);
    const plan = "# Plan\n\n" + sections(3).join("\n") + "\n";
    const text = plan + "# Files this plan relies on\n\n- src/help.ts\n- new: src/support.ts\n";
    const answer = readAnswer("I read the ticket.\n\n" + text);
    if (answer._tag !== "plan") return yield* Effect.die("expected a plan");
    expect(yield* calls.save(answer.text)).toEqual(recorded());
    const checked = yield* calls.check();
    if (checked._tag !== "ready") return yield* Effect.die("expected ready");
    expect(checked.plan.parts.map(({ text }) => text).join("")).toBe(text);
    expect(checked.plan.parts.length).toBeGreaterThan(2);
  }),
);
