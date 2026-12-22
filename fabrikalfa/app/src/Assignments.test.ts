import { expect, it } from "@effect/vitest";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Journal, Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";

import { connectCriteria, first, proof, verified } from "./Criteria.test-support.ts";
import { agent, key, request, runWithJournal, wrap } from "./Tracker.test-support.ts";
import { tracker } from "./Tracker.ts";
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
      const missing = { ...assign, ticket: 2 };
      const absent = yield* edit("missing", missing);
      expect(absent).toEqual({ _tag: "rejected", why: "No local ticket" });
      const rows = yield* env.api.rows;
      expect(rows.some((row) => row.id === key(request("missing")))).toBe(false);
      expect(
        rows.flatMap((row) => {
          const body = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
          return body.pending ? [body.pending] : [];
        }),
      ).toMatchObject([1, 2, 3, 4, 5].map((revision) => ({ ticket, revision })));
      expect(yield* env.api.fileTicket(request("later"))).toMatchObject({
        _tag: "filed",
        ticket: 2,
      });
      // Nothing was saved for a ticket that was not there, so the same request works now, and then its answer stands.
      const later = { _tag: "assigned", ticket: 2, revision: 2, assignee: first };
      expect(yield* edit("missing", missing)).toEqual(later);
      const fresh = operations(env, { ...env.db, host: tracker() });
      expect(yield* fresh.edit("missing", missing)).toEqual(later);
      expect(yield* edit("missing", { ...missing, assignee: last })).toMatchObject({
        _tag: "rejected",
      });
      expect(yield* env.read(2)).toEqual({
        ...env.before,
        ticket: 2,
        revision: 2,
        assignmentVersion: 2,
        status: "in_progress",
        assignee: first,
      });
    }),
  depth,
);

it.effect.prop(
  "R2 closing takes precedence over assignment and reopening restores the active status",
  { id: HumanId, byEvidence: Schema.Boolean },
  ({ id, byEvidence }) =>
    Effect.gen(function* () {
      const env = yield* setup(false);
      const { edit, take } = operations(env, env.db);
      const { drop, reopen, meet } = connectCriteria(env, env.db);
      const assignee = { _tag: "human", id } as const;
      const close = Effect.fnUntraced(function* (opening: number) {
        const target = { ...first, opening };
        const evidence = proof(target);
        const result = byEvidence
          ? yield* meet(
              "met" + opening,
              target,
              evidence,
              verified(evidence, env.before.criteria[0]!.words),
            )
          : yield* drop("drop" + opening, target);
        expect(result._tag).toBe("closed");
      });
      yield* close(1);
      const done = yield* env.read();
      const assign = { _tag: "assign", ticket: 1, expected: empty, assignee } as const;
      yield* edit("start", assign);
      const assigned = yield* env.read();
      expect(assigned).toEqual({
        ...done,
        status: "done",
        revision: 3,
        assignmentVersion: 2,
        assignee,
      });
      const job = yield* startJob(env.db, env.origin, 20);
      expect(yield* take("hold", job, assigned)).toEqual({ _tag: "held", brief: assigned });
      yield* reopen("again", first);
      expect(yield* env.read()).toMatchObject({ status: "in_progress", assignee, revision: 4 });
      yield* close(2);
      yield* edit("clear", {
        _tag: "unassign",
        ticket: 1,
        expected: { assignmentVersion: 2, assignee },
      });
      expect(yield* env.read()).toMatchObject({
        status: "done",
        assignmentVersion: 3,
        revision: 6,
      });
      yield* reopen("last", { ...first, opening: 2 });
      expect(yield* env.read()).toMatchObject({ status: "triage", revision: 7 });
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
      const current = order ? { ...origin, senders: [agent] as const } : origin;
      const op = operations(env, db, current);
      yield* api.record(request("plan"), 1, 1);
      const planned = yield* env.read();
      const assignee: typeof before.assignee = order
        ? { _tag: "human", id: "author" }
        : { _tag: "agent", id: agent.id, owner: agent.actsFor };
      const winner: typeof before = {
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
      const resume = (
        ledger: Ledger["Service"],
        local: string,
        value: typeof before,
        after: typeof before,
      ) =>
        Effect.gen(function* () {
          const tried = yield* Deferred.make<void>();
          const observed = Ledger.of({
            ...ledger,
            transaction: (step) =>
              ledger.transaction(step).pipe(Effect.ensuring(Deferred.succeed(tried, undefined))),
          });
          const child = yield* Effect.forkChild(
            operations(env, { ...db, ledger: observed }, current).deliver(local, job, value),
          );
          yield* Deferred.await(tried);
          yield* TestClock.adjust("1 second");
          expect(child.pollUnsafe()).toBeUndefined();
          yield* Fiber.interrupt(child);
          const failed = yield* Fiber.await(child);
          expect(yield* env.read()).toEqual(after);
          const recovered = yield* op.deliver(local, job, value, true);
          expect(recovered).toMatchObject([{ answer: { _tag: "assigned" } }]);
          expect(Exit.isFailure(failed) && Cause.hasInterruptsOnly(failed.cause)).toBe(true);
          return recovered;
        }).pipe(Effect.provide(Journal.layerMemory));
      expect(yield* resume(silent, "start", before, winner)).toEqual([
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
      expect(yield* resume(cut, "cut", now, now)).toMatchObject([{ answer: { _tag: "assigned" } }]);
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
      // The room's record of a refusal is the bare end: no output, and nothing that says why.
      const failed = { _tag: "failed", reason: "denied" };
      const refused = Effect.fnUntraced(function* (
        op: ReturnType<typeof operations>,
        value: typeof before,
      ) {
        const { outputs, events } = yield* runWithJournal(
          "assign_ticket",
          op.deliver("go", job, value),
        );
        expect(outputs).toEqual([]);
        expect(events).toEqual([{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }]);
      });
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
        expect(yield* assigning.call({ ...input, ...patch })).toEqual(failed);
      }
      for (const patch of [
        { computer: Process.Place.make("elsewhere") },
        { project: ProjectId.make("wrong") },
        { senders: [agent] as const },
      ]) {
        const bad = operations(env, db, origin, env.door({ ...origin, ...patch }));
        expect(yield* bad.take("take", job, before)).toMatchObject({ _tag: "failed" });
        yield* refused(bad, before);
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
        expect(yield* bound.assigning.call(input)).toEqual(failed);
      }
      for (const room of [origin.room, env.origin.room]) {
        for (const action of ["use", "read", "write"] as const) {
          deny(action, origin.senders[0], room);
          // Without use or read of the ticket's own room, the ticket is not there for this asker.
          if (room === env.origin.room && action !== "write")
            expect(yield* op.land("go", job, before)).toEqual([
              { answer: { _tag: "failed", why: "No local ticket" } },
            ]);
          else yield* refused(op, before);
          expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "failed" });
          clear();
        }
      }
      for (const fault of ["stamp", "missing", "room", "owner"]) {
        const ledger = wrap(db.ledger, (tx) => ({
          ...tx,
          read: (name, ...args) => {
            const page = tx.read(name, ...args);
            if (name !== "os/steps") return page;
            if (fault === "missing") return { ...page, entries: [] };
            return {
              ...page,
              entries: page.entries.map((entry) => {
                if (fault === "stamp") return { ...entry, metadata: {} };
                const body = Schema.decodeUnknownSync(Schema.JsonObject)(entry.body);
                const to = Schema.decodeUnknownSync(Schema.JsonObject)(body.to);
                const patch =
                  fault === "room"
                    ? { to: { ...to, id: job.helper.id } }
                    : {
                        result: {
                          _tag: "started",
                          to: { ...to, name: job.owner.name, id: job.helper.id },
                        },
                      };
                return { ...entry, body: { ...body, ...patch } };
              }),
            };
          },
        }));
        const bad = yield* operations(env, { ...db, ledger }, origin).prepare(
          "go",
          { _tag: "if_empty", brief: before },
          job,
        );
        expect(yield* bad.assigning.call(bad.input)).toEqual({ _tag: "unavailable" });
      }
      expect(yield* op.rows).toEqual([]);
      expect(yield* env.read()).toEqual(before);
      expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "held" });
      expect(yield* op.land("go", job, before)).toMatchObject([{ answer: { _tag: "assigned" } }]);
      const now = yield* env.read();
      expect(yield* op.take("take", job, now)).toMatchObject({ _tag: "failed" });
      expect(yield* op.land("go", job, now)).toMatchObject([{ answer: { _tag: "failed" } }]);
      deny("read", origin.senders[0], env.origin.room);
      expect(yield* op.take("take", job, before)).toMatchObject({ _tag: "failed" });
      yield* refused(op, before);
    }),
  depth,
);

// A6. Plants: read the whole history in one operation instead of what the asker may see, and that operation's answer differs. Save a row for
// a ticket that is not there, and the rows differ.
it.effect.prop(
  "R5 a ticket the asker may not read and one that is not there give the same answer, rows and reads",
  { ...draws, action: Schema.Literals(["use", "read"]), extra: Schema.Boolean },
  ({ order, text, action, extra }) =>
    Effect.gen(function* () {
      const lookAt = (hidden: boolean) =>
        Effect.gen(function* () {
          const env = yield* setup(order);
          const { origin, db, before } = env;
          const elsewhere = { ...origin, room: "elsewhere" };
          // A second room the asker may read, so its tickets are found in both projects.
          if (extra)
            yield* env.connect(db, { ...origin, room: "open" }).fileTicket(request("open"));
          const ticket = extra ? 3 : 2;
          const job = yield* startJob(db, origin, 20);
          const own = yield* env.api.rows;
          if (hidden) yield* env.connect(db, elsewhere).fileTicket(request("hidden"));
          env.deny(action, origin.senders[0], "elsewhere");
          const reads: string[] = [];
          const store = {
            ...db,
            ledger: wrap(db.ledger, (tx) => ({
              ...tx,
              read: (name, ...args) => {
                // One entry for each stream read. How many pages it takes follows from its length, whoever wrote it.
                if (args[0] === 0) reads.push(name);
                return tx.read(name, ...args);
              },
            })),
          };
          const target = { ...first, ticket };
          const evidence = proof(target);
          const each = Effect.fnUntraced(function* (host = store.host) {
            const db = { ...store, host };
            const op = operations(env, db);
            const line = connectCriteria(env, db);
            const read = yield* env.connect(db).readTicket(ticket);
            const dropped = yield* line.drop("drop", target, "why" + text);
            const reopened = yield* line.reopen("reopen", target);
            const met = yield* line.meet("meet", target, evidence, verified(evidence, "one"));
            const assigned = yield* op.edit("assign", {
              _tag: "assign",
              ticket,
              expected: empty,
              assignee: member,
            });
            const cleared = yield* op.edit("clear", {
              _tag: "unassign",
              ticket,
              expected: { assignmentVersion: 1, assignee: member },
            });
            const landed = yield* op.land("land", job, { ...before, ticket });
            // What the job leaves in the room's record, which every member of the room can read.
            const room = yield* runWithJournal(
              "assign_ticket",
              op.deliver("room", job, { ...before, ticket }),
            );
            return { read, dropped, reopened, met, assigned, cleared, landed, room };
          });
          const once = yield* each();
          const again = yield* each();
          // The project starts again: a new installation over the same record.
          const later = yield* each(tracker());
          const rows = (yield* env.api.rows).map(({ id }) => id);
          return { once, again, later, reads, own: own.length, rows: rows.length };
        });
      const [absent, hidden] = [yield* lookAt(false), yield* lookAt(true)];
      const why = "No local ticket";
      const rejected = { _tag: "rejected", why };
      expect(absent.once).toEqual({
        read: { _tag: "missing", why },
        dropped: rejected,
        reopened: rejected,
        met: rejected,
        assigned: rejected,
        cleared: rejected,
        landed: [{ answer: { _tag: "failed", why } }],
        room: {
          outputs: [{ answer: { _tag: "failed", why } }],
          events: [{ _tag: "ending", name: "failed", data: { why } }],
        },
      });
      expect(absent.rows).toBe(absent.own);
      expect(hidden.rows).toBe(hidden.own + 1);
      expect({ ...hidden, own: 0, rows: 0 }).toEqual({ ...absent, own: 0, rows: 0 });
    }),
  depth,
);
