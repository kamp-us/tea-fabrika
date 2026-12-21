import { expect, it } from "@effect/vitest";
import { Journal, Program, Supervisor } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Fiber, Result, Schedule, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import * as assign from "../tickets/assign_ticket.fab.ts";
import { brief } from "../tickets/read_ticket.fab.ts";
import * as unassign from "../tickets/unassign_ticket.fab.ts";
import * as check from "./check_plan.fab.ts";
import * as reserve from "./reserve.fab.ts";

const policy = { restart: Schedule.recurs(1) };
const bound = {
  reserve: Result.getOrThrow(
    Program.bind({ declaration: reserve.declaration, implementation: reserve.implementation }),
  ),
  assign: Result.getOrThrow(
    Program.bind({ declaration: assign.declaration, implementation: assign.implementation }),
  ),
  unassign: Result.getOrThrow(
    Program.bind({ declaration: unassign.declaration, implementation: unassign.implementation }),
  ),
  check: Result.getOrThrow(
    Program.bind({ declaration: check.declaration, implementation: check.implementation }),
  ),
};

// Plant: retry only a pending answer in `Program.retryWhile`, and let the provider's failure through: every program ends on a defect.
it.effect.prop(
  "R2 each program that calls through retryWhile waits for an absent provider: one delivery id reaches it every time, the result lands once, and nothing restarts",
  {
    id: Program.DeliveryId,
    value: brief,
    stamp: Schema.String,
    away: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
  },
  ({ id, value, stamp, away }) =>
    Effect.gen(function* () {
      const delivery = { id, metadata: { stamp } };
      const person = { _tag: "human", id: "a" } as const;
      const expected = { assignmentVersion: value.assignmentVersion };
      const calls: unknown[] = [];
      /** Away for the drawn number of calls, then this answer. */
      const answering =
        <A>(answer: A) =>
        (input: unknown) =>
          Effect.suspend(() => {
            calls.push(input);
            return calls.length <= away
              ? Effect.fail({ _tag: "BindingUnavailable", role: "work" } as const)
              : Effect.succeed(answer);
          });
      const twice = <M>(message: M) => {
        const one = Program.deliver(message, delivery);
        return Stream.make(one, one);
      };
      const records: string[] = [];
      const settles = Effect.fnUntraced(function* <A>(
        run: Effect.Effect<A, Program.InvalidProgram, Journal | Supervisor>,
        request: object,
        answer: object,
      ) {
        calls.length = 0;
        const life = yield* run.pipe(
          Effect.provideService(Supervisor, {
            record: (record) =>
              Effect.sync(() => {
                records.push(record._tag);
              }),
          }),
          Effect.provide(Journal.layerMemory),
          Effect.forkChild,
        );
        for (let i = 0; i < 40 && !life.pollUnsafe(); i++) yield* TestClock.adjust("5 seconds");
        expect(life.pollUnsafe()).toBeDefined();
        expect(yield* Fiber.join(life)).toEqual([{ answer }]);
        expect(calls).toEqual(
          Array.from({ length: away + 1 }, () => ({ ...delivery, ...request })),
        );
        expect(records).toEqual([]);
      });

      const held = { _tag: "held", brief: value } as const;
      yield* settles(
        twice({ _tag: "take", data: { brief: value } } as const).pipe(
          Program.supervise(bound.reserve, policy)({ work: "land" }),
          Stream.runCollect,
          Effect.provideService(reserve.Reserve, {
            contract: reserve.reserve,
            call: answering(held),
          }),
        ),
        { args: { work: "land" }, brief: value },
        held,
      );
      const numbers = { ticket: value.ticket, revision: value.revision };
      const assigned = { _tag: "assigned", ...numbers, assignee: person } as const;
      const change = { ticket: value.ticket, expected, assignee: person };
      yield* settles(
        // A direct assignment ends with no final event, so its process would take the second copy as new work.
        Stream.make(Program.deliver({ _tag: "assign", data: change } as const, delivery)).pipe(
          Program.supervise(bound.assign, policy)(),
          Stream.runCollect,
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: answering(assigned),
          }),
        ),
        { change: { _tag: "assign", ...change } },
        assigned,
      );
      const kept = { _tag: "kept", brief: value } as const;
      yield* settles(
        twice({ _tag: "if_empty", data: { brief: value } } as const).pipe(
          Program.supervise(bound.assign, policy)(),
          Stream.runCollect,
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: answering({ _tag: "landing", answer: kept } as const),
          }),
        ),
        { change: { _tag: "if_empty", brief: value } },
        kept,
      );
      const unassigned = { _tag: "unassigned", ...numbers } as const;
      const field = { ticket: value.ticket, expected };
      yield* settles(
        twice({ _tag: "unassign", data: field } as const).pipe(
          Program.supervise(bound.unassign, policy)(),
          Stream.runCollect,
          Effect.provideService(unassign.UnassignTicket, {
            contract: unassign.unassign,
            call: answering(unassigned),
          }),
        ),
        { change: { _tag: "unassign", ...field } },
        unassigned,
      );
      const absent = { _tag: "absent" } as const;
      yield* settles(
        twice({ _tag: "check", data: { brief: value } } as const).pipe(
          Program.supervise(bound.check, policy)(),
          Stream.runCollect,
          Effect.provideService(check.CheckPlan, {
            contract: check.check,
            call: answering(absent),
          }),
        ),
        { brief: value },
        absent,
      );
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
