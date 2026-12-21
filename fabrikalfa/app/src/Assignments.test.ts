import { expect, it } from "@effect/vitest";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import { agent, request, wrap } from "./Tracker.test-support.ts";
import { empty, member, operations, setup, startJob } from "./Work.test-support.ts";

const draws = { id: HumanId, worker: AgentId, order: Schema.Boolean, text: Schema.String };
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
it.effect.prop(
  "R2 only an exact field match changes responsibility and queues an update",
  draws,
  ({ id, worker, order, text }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { edit } = operations(env, env.db);
      const human = { _tag: "human", id } as const;
      const bot = { _tag: "agent", id: worker, owner: id } as const;
      const first = order ? human : bot;
      const last = order ? bot : human;
      const ticket = 1;
      yield* env.api.record(request("plan"), ticket, 1);
      const planned = yield* env.read();
      const assign = { _tag: "assign", ticket, expected: empty, assignee: first } as const;
      const assigned = { _tag: "assigned", revision: 3, ticket, assignee: first };
      expect(yield* edit("start", assign)).toEqual(assigned);
      const expected = { assignmentVersion: 2, assignee: first };
      expect(yield* env.read()).toEqual({
        ...planned,
        ...expected,
        status: "in_progress",
        revision: 3,
      });
      for (const [index, wrong] of [
        { ...expected, assignmentVersion: 1 },
        { ...expected, assignee: last },
        { assignmentVersion: 2 },
      ].entries()) {
        expect(yield* edit("bad" + index, { _tag: "unassign", ticket, expected: wrong })).toEqual({
          _tag: "changed",
          ticket,
          revision: 3,
        });
      }
      expect(yield* edit("again", { ...assign, expected })).toEqual(assigned);
      expect(yield* edit("swap", { ...assign, assignee: last, expected })).toEqual({
        ...assigned,
        revision: 4,
        assignee: last,
      });
      const clear = {
        _tag: "unassign",
        ticket,
        expected: { assignmentVersion: 3, assignee: last },
      } as const;
      expect(yield* edit("clear", clear)).toEqual({ _tag: "unassigned", ticket, revision: 5 });
      expect(yield* edit("start", assign)).toEqual(assigned);
      expect(
        yield* edit("start", { ...assign, assignee: { ...human, id: "other" + text } }),
      ).toMatchObject({ _tag: "rejected" });
      expect(yield* edit("retry", assign)).toEqual({ _tag: "changed", ticket, revision: 5 });
      expect(yield* env.read()).toEqual({ ...planned, revision: 5, assignmentVersion: 4 });
      const rows = yield* env.api.rows;
      expect(
        rows.flatMap((row) => {
          const body = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
          return body.pending ? [body.pending] : [];
        }),
      ).toMatchObject([1, 2, 3, 4, 5].map((revision) => ({ ticket, revision })));
    }),
  depth,
);

it.effect.prop(
  "R3 landing keeps the winner and waits on uncertainty",
  draws,
  ({ order, text }) =>
    Effect.gen(function* () {
      const env = yield* setup();
      const { api, db, before, origin } = env;
      const who = order ? origin : { ...origin, senders: [agent, origin.senders[0]] as const };
      const job = yield* startJob(db, who, 20);
      const op = operations(env, db, who);
      yield* api.record(request("plan"), 1, 1);
      const planned = yield* env.read();
      const assignee = order
        ? { _tag: "human", id: "author" }
        : { _tag: "agent", id: agent.id, owner: agent.actsFor };
      const winner = {
        ...planned,
        assignee,
        status: "in_progress",
        assignmentVersion: 2,
        revision: 3,
      };
      const silent = Ledger.of({
        ...db.ledger,
        transaction: (step) =>
          db.ledger.transaction(step).pipe(Effect.andThen(Effect.die("lost reply"))),
      });
      expect(
        yield* operations(env, { ...db, ledger: silent }, who).land("start", job, before),
      ).toEqual([]);
      expect(yield* env.read()).toEqual(winner);
      expect(yield* op.land("start", job, before)).toEqual([
        { answer: { _tag: "assigned", brief: winner } },
      ]);
      const occupied = yield* env.read();
      yield* op.edit("race", {
        _tag: "assign",
        ticket: 1,
        expected: { assignmentVersion: 2, assignee: occupied.assignee! },
        assignee: member,
      });
      const kept = [{ answer: { _tag: "kept", brief: yield* env.read() } }];
      expect(yield* op.land("late", job, before)).toEqual(kept);
      expect(yield* op.land("occupied", job, occupied)).toEqual(kept);
      yield* op.edit("remove", {
        _tag: "unassign",
        ticket: 1,
        expected: { assignmentVersion: 3, assignee: member },
      });
      for (const [n, brief] of [occupied, before, { ...before, title: "wrong" + text }].entries())
        expect(yield* op.land("stale" + n, job, brief)).toMatchObject([
          { answer: { _tag: "failed" } },
        ]);
      expect(yield* op.land("late", job, before)).toEqual(kept);
      expect(yield* env.read()).toEqual({ ...planned, revision: 5, assignmentVersion: 4 });
      expect(
        (yield* api.rows).filter(
          (row) => "pending" in Schema.decodeUnknownSync(Schema.JsonObject)(row.body),
        ),
      ).toHaveLength(5);
      const cut = wrap(db.ledger, (tx) => ({
        ...tx,
        append: (...args) => {
          tx.append(...args);
          throw new Error("rollback");
        },
      }));
      const now = yield* env.read();
      expect(yield* operations(env, { ...db, ledger: cut }, who).land("cut", job, now)).toEqual([]);
      expect(yield* env.read()).toEqual(now);
      expect(yield* op.land("cut", job, now)).toMatchObject([{ answer: { _tag: "assigned" } }]);
      expect(yield* op.land("stale1", job, before)).toMatchObject([{ answer: { _tag: "failed" } }]);
    }),
  depth,
);

it.effect.prop(
  "R4 delivery, source, parent chain and room access guard changes and receipts",
  draws,
  ({ order, text }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, before, deny, clear } = env;
      const origin = { ...env.origin, room: "work" };
      const job = yield* startJob(db, origin, 20);
      const op = operations(env, db, origin);
      const { input, assigning, activation } = yield* op.prepare(
        "go",
        { _tag: "if_empty", brief: before },
        job,
      );
      const failed = { _tag: "landing", answer: { _tag: "failed" } };
      for (const patch of [
        { id: Program.DeliveryId.make("wrong") },
        { metadata: {} },
        {
          metadata: {
            ...input.metadata,
            tickets: { ...input.metadata.tickets, operation: "reserve" },
          },
        },
        { change: { ...input.change, holder: text } },
        { change: { _tag: "if_empty" as const, brief: { ...before, body: "wrong" + text } } },
      ]) {
        expect(yield* assigning.call({ ...input, ...patch })).toMatchObject(failed);
      }
      for (const patch of [
        { computer: Process.Place.make("elsewhere") },
        { project: ProjectId.make("wrong") },
        { senders: [agent] as const },
      ]) {
        const bad = operations(env, db, origin, env.door({ ...origin, ...patch }));
        expect(yield* bad.take("take", job, before)).toMatchObject({ _tag: "failed" });
        expect(yield* bad.land("go", job, before)).toMatchObject([{ answer: failed.answer }]);
      }
      const { live } = env.connect(db, origin);
      for (const patch of [
        { id: job.helper.id },
        { step: job.step.name },
        { revision: 2 },
        { project: ProjectId.make("other") },
      ]) {
        const bound = yield* db.host
          .bind({ ...activation, job: { ...activation.job!, ...patch } })
          .pipe(Effect.provide(live));
        expect(yield* bound.assigning.call(input)).toMatchObject(failed);
      }
      for (const room of [origin.room, env.origin.room]) {
        for (const action of ["use", "read", "write"] as const) {
          deny(action, origin.senders[0], room);
          expect(yield* op.land("go", job, before)).toMatchObject([{ answer: failed.answer }]);
          expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "failed" });
          clear();
        }
      }
      expect(yield* op.rows).toEqual([]);
      expect(yield* env.read()).toEqual(before);
      expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "held" });
      expect(yield* op.land("go", job, before)).toMatchObject([{ answer: { _tag: "assigned" } }]);
      const now = yield* env.read();
      expect(yield* op.take("take", job, now)).toMatchObject({ _tag: "failed" });
      expect(yield* op.land("go", job, now)).toMatchObject([{ answer: failed.answer }]);
      deny("read", origin.senders[0], env.origin.room);
      expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "failed" });
      expect(yield* op.land("go", job, before)).toMatchObject([{ answer: failed.answer }]);
    }),
  depth,
);
