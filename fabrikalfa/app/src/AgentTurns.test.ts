import { expect, it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { TurnRefused } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Exit, Fiber, Schema } from "effect";

import { agentTurns, turnFor, turnHosts } from "./AgentTurns.ts";
import { versionOf } from "./RoleBriefs.test-support.ts";
import { member } from "./Work.test-support.ts";
import { empty, fact, operations, setup, startJob } from "./Work.test-support.ts";

// Plant (A9 of ticket 4442): answer with a version of the host's own.
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };

it.effect.prop(
  "AT1 a turn is for the holder and version its ticket was reserved under, and for the words it accepted",
  { order: Schema.Boolean, pid: Process.Pid, budget: Schema.Finite, words: Schema.String },
  ({ order, pid, budget, words }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before } = env;
      const op = operations(env, db);
      const hosts = turnHosts(db.host, budget);
      const roleBrief = versionOf(words);
      const job = yield* startJob(db, origin, 20);
      const next = yield* startJob(db, origin, 30, "build");
      const look = (reserved = { work: "land", version: 1 }, brief = before, more = {}) => {
        // Only these fields are read. The rest of the request is the OS's own business.
        const asked = {
          project: origin.project,
          computer: origin.computer,
          ...turnFor(brief, reserved, roleBrief),
          ...more,
        } as unknown as Parameters<typeof hosts.current>[1];
        return db.ledger
          .transaction((tx) => ({ found: hosts.current(tx, asked) }))
          .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
      };
      // A9: the answer names the brief the turn was asked with. No part here can see the files of today's build.
      const about = JSON.stringify({ ticket: 1, revision: before.revision, roleBrief });
      expect(yield* look()).toMatchObject({ reservation: null, same: true, about });
      yield* op.take("one", job, before);
      const held = { holder: job.owner.id, version: 1 };
      expect(yield* look()).toMatchObject({ reservation: held, same: true });
      expect(yield* look({ work: "translate", version: 1 })).toMatchObject({ reservation: null });
      // An assignment is a new revision of the ticket, and changes none of its words.
      yield* op.edit("assign", { _tag: "assign", ticket: 1, expected: empty, assignee: member });
      const assigned = yield* env.read();
      expect(assigned.revision).toBeGreaterThan(before.revision);
      expect(yield* look()).toMatchObject({
        same: true,
        about: JSON.stringify({ ticket: 1, revision: assigned.revision, roleBrief }),
      });
      yield* fact(
        db.ledger,
        { ...job.owner, pid },
        { _tag: "exited", pid: job.owner.pid, reason: { _tag: "killed" } },
      );
      expect(yield* look()).toMatchObject({ reservation: null });
      yield* op.take("two", next, assigned);
      expect(yield* look()).toMatchObject({ reservation: { holder: next.owner.id, version: 2 } });
      expect(yield* look(undefined, { ...before, revision: 99 })).toMatchObject({ same: false });
      expect(yield* look(undefined, { ...before, ticket: 9 })).toMatchObject({
        same: false,
        about: "no ticket",
      });
      // Work on one ticket never goes by the brief of another.
      const other = turnFor({ ...before, ticket: 2 }, { work: "land", version: 1 }, roleBrief);
      expect(yield* look(undefined, before, { about: other.about })).toMatchObject({ same: false });
    }),
  depth,
);

const uuid = "00000000-0000-4000-8000-000000000000";
const after = {
  pauses: Revision.make(1),
  turns: Revision.make(2),
  budgets: Revision.make(3),
};
// Plants: leave the wait out of one of the three; pass a refusal on as it is.
it.effect.each(
  (["admit", "changed", "record"] as const).flatMap((call) =>
    [true, false].flatMap((opens) => [true, false].map((fails) => ({ call, opens, fails }))),
  ),
)(
  "W1 the project's side of a worker answers no question before the project is open, and none when it never opens: %o",
  ({ call, opens, fails }) =>
    Effect.gen(function* () {
      const opened = yield* Deferred.make<void>();
      const asked: unknown[] = [];
      const answer = <A>(input: unknown, value: A) =>
        Effect.suspend(() => {
          asked.push(input);
          return fails ? Effect.fail(new TurnRefused({ reason: "ended" })) : Effect.succeed(value);
        });
      const project = agentTurns(
        {
          opened: Deferred.await(opened),
          turns: {
            own: {
              admit: (ask) => answer(ask, { _tag: "yes" } as const),
              changed: (row) => Effect.sync(() => void asked.push(row)),
              record: (report) => answer(report, undefined),
            },
          },
        },
        ({ reason }) => "again: " + reason,
      );
      const input = { reference: uuid };
      const run: Effect.Effect<unknown, string> =
        call === "changed" ? project.changed(after) : project[call](input);
      const waiting = yield* Effect.forkChild(run);
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
      expect([waiting.pollUnsafe(), asked]).toEqual([undefined, []]);
      yield* opens ? Deferred.succeed(opened, undefined) : Deferred.interrupt(opened);
      const said = yield* Fiber.await(waiting);
      if (!opens) {
        expect(said).toMatchObject({
          _tag: "Failure",
          cause: { reasons: [{ _tag: "Interrupt" }] },
        });
        expect(asked).toEqual([]);
        return;
      }
      expect(asked).toEqual([call === "changed" ? after : input]);
      if (call !== "changed" && fails) expect(said).toEqual(Exit.fail("again: ended"));
      else expect(said).toEqual(Exit.succeed(call === "admit" ? { _tag: "yes" } : undefined));
    }),
);
