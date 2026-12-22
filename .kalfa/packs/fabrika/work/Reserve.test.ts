import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program, Supervisor } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Context, Effect, Exit, Fiber, Result, Schedule, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import * as assign from "../tickets/assign_ticket.fab.ts";
import { brief } from "../tickets/read_ticket.fab.ts";
import * as unassign from "../tickets/unassign_ticket.fab.ts";
import * as reserve from "./reserve.fab.ts";

const take = Result.getOrThrow(
  Program.bind({ declaration: reserve.declaration, implementation: reserve.implementation }),
);
const give = Result.getOrThrow(
  Program.bind({ declaration: assign.declaration, implementation: assign.implementation }),
);
const clear = Result.getOrThrow(
  Program.bind({ declaration: unassign.declaration, implementation: unassign.implementation }),
);
it("R1 type: each entry requires its provider and the Journal", () => {
  const stream = Stream.empty;
  expectTypeOf(stream.pipe(give(), Stream.runDrain)).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, Journal | assign.AssignTicket>
  >();
  expectTypeOf(stream.pipe(clear(), Stream.runDrain)).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, Journal | unassign.UnassignTicket>
  >();
  expectTypeOf(stream.pipe(take({ work: "land" }), Stream.runDrain)).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, Journal | reserve.Reserve>
  >();
});

it.effect.prop(
  "R1 a bound entry delivers one checked request and only conclusive endings",
  { id: Program.DeliveryId, value: brief, text: Schema.String },
  ({ id, value, text }) =>
    Effect.gen(function* () {
      const delivery = { id, metadata: { stamp: text } };
      const args = { work: "a" + text };
      const calls: unknown[] = [];
      for (const [entry, endings] of [
        [reserve.declaration, ["busy", "failed", "held"]],
        [assign.declaration, ["assigned", "failed", "kept"]],
        [unassign.declaration, ["changed", "rejected", "unassigned"]],
      ] as const) {
        const description = Result.getOrThrow(Program.inspect(entry));
        expect(description.needs).toMatchObject([{ operation: entry.name, version: "1" }]);
        for (const input of Object.values(description.inputs))
          expect(input.actions).toEqual([entry.name]);
        expect(Object.keys(description.events).sort()).toEqual(endings);
        for (const ending of endings) expect(description.events[ending]?.final).toBe(true);
      }
      const change = { _tag: "if_empty", brief: value } as const;
      const step = Program.deliver({ _tag: "take", data: { brief: value } } as const, delivery);
      const stream = Stream.make(step, step);
      const invoke = (values = args, inputs = stream) =>
        inputs.pipe(take(values), Stream.runCollect, Effect.provide(Journal.layerMemory));
      for (const wrong of [
        undefined,
        { contract: assign.assign, call: () => Effect.die("wrong") },
      ]) {
        expect(
          (yield* Effect.flip(
            invoke().pipe(
              Effect.provideService(
                Context.Service<reserve.Reserve, unknown>(reserve.Reserve.key),
                wrong,
              ),
            ),
          )).reason,
        ).toBe("service");
      }
      for (const answer of [
        { _tag: "held", brief: value },
        { _tag: "busy", why: "busy" },
        { _tag: "failed", why: "denied" },
      ] as const) {
        const supply = Effect.provideService(reserve.Reserve, {
          contract: reserve.reserve,
          call: (input) =>
            Effect.sync(() => {
              calls.push(input);
              return answer;
            }),
        });
        expect(yield* supply(invoke(args, Stream.empty))).toEqual([]);
        expect((yield* Effect.flip(supply(invoke({ work: "" })))).reason).toBe("args");
        expect(yield* supply(invoke())).toEqual([{ answer }]);
        expect(calls.splice(0)).toEqual([{ ...delivery, args, brief: value }]);
      }
      for (const answer of [
        { _tag: "assigned", brief: value },
        { _tag: "kept", brief: value },
        { _tag: "failed", why: "stale" },
      ] as const) {
        const input = Program.deliver(
          { _tag: "if_empty", data: { brief: value } } as const,
          delivery,
        );
        expect(
          yield* Stream.make(input, input).pipe(
            give(),
            Stream.runCollect,
            Effect.provide(Journal.layerMemory),
            Effect.provideService(assign.AssignTicket, {
              contract: assign.assign,
              call: (input) =>
                Effect.sync(() => {
                  calls.push(input);
                  return { _tag: "landing", answer } as const;
                }),
            }),
          ),
        ).toEqual([{ answer }]);
        expect(calls.splice(0)).toEqual([{ ...delivery, change }]);
      }
      const fields = {
        ticket: value.ticket,
        expected: { assignmentVersion: value.assignmentVersion },
      };
      const assignee = { _tag: "human", id } as const;
      const assigned = {
        _tag: "assigned",
        assignee,
        ticket: value.ticket,
        revision: value.revision,
        brief: value,
      } as const;
      const direct = Program.deliver(
        { _tag: "assign", data: { ...fields, assignee } } as const,
        delivery,
      );
      expect(
        yield* Stream.make(direct).pipe(
          give(),
          Stream.runCollect,
          Effect.provide(Journal.layerMemory),
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: (request) =>
              Effect.sync(() => {
                calls.push(request);
                return assigned;
              }),
          }),
        ),
      ).toEqual([{ answer: assigned }]);
      expect(calls.splice(0)).toEqual([
        { ...delivery, change: { _tag: "assign", ...fields, assignee } },
      ]);
      const input = Program.deliver({ _tag: "unassign", data: fields } as const, delivery);
      const answer = {
        _tag: "unassigned",
        ticket: value.ticket,
        revision: value.revision,
      } as const;
      expect(
        yield* Stream.make(input, input).pipe(
          clear(),
          Stream.runCollect,
          Effect.provide(Journal.layerMemory),
          Effect.provideService(unassign.UnassignTicket, {
            contract: unassign.unassign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return answer;
              }),
          }),
        ),
      ).toEqual([{ answer }]);
      expect(calls.splice(0)).toEqual([{ ...delivery, change: { _tag: "unassign", ...fields } }]);
      const policy = { restart: Schedule.recurs(1) };
      const records: string[] = [];
      const recover = <A>(
        first: Effect.Effect<A, Program.InvalidProgram, Journal | Supervisor>,
        retry: Effect.Effect<A, Program.InvalidProgram, Journal | Supervisor>,
        expected: unknown,
        result: unknown,
      ) =>
        Effect.gen(function* () {
          const waiting = yield* Effect.forkChild(first);
          for (let n = 0; n < 40 && calls.length < 4 && !waiting.pollUnsafe(); n++)
            yield* TestClock.adjust("1 second");
          expect(records).toEqual([]);
          expect(waiting.pollUnsafe()).toBeUndefined();
          expect(calls.length).toBeGreaterThanOrEqual(4);
          yield* Fiber.interrupt(waiting);
          const stopped = yield* Fiber.await(waiting);
          expect(Exit.isFailure(stopped) && Cause.hasInterruptsOnly(stopped.cause)).toBe(true);
          const count = calls.length;
          const reopened = yield* Effect.forkChild(retry);
          for (let n = 0; n < 40 && !reopened.pollUnsafe(); n++)
            yield* TestClock.adjust("1 second");
          expect(reopened.pollUnsafe()).toBeDefined();
          const resumed = yield* Fiber.join(reopened);
          expect(records).toEqual([]);
          expect(calls.splice(0)).toEqual(Array.from({ length: count + 4 }, () => expected));
          expect(resumed).toEqual([{ answer: result }]);
        }).pipe(
          Effect.provideService(Supervisor, {
            record: (record) =>
              Effect.sync(() => {
                records.push(record._tag);
              }),
          }),
          Effect.provide(Journal.layerMemory),
        );
      let attempts = 0;
      const ready = (retry: boolean) => retry && ++attempts === 4;
      const pending = { _tag: "unavailable" } as const;
      const held = { _tag: "held", brief: value } as const;
      const reserveOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(step)).pipe(
          Program.supervise(take, policy)(args),
          Stream.runCollect,
          Effect.provideService(reserve.Reserve, {
            contract: reserve.reserve,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return ready(retry) ? held : pending;
              }),
          }),
        );
      attempts = 0;
      yield* recover(
        reserveOnce(false),
        reserveOnce(true),
        { ...delivery, args, brief: value },
        held,
      );
      const assignOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(direct)).pipe(
          Program.supervise(give, policy)(),
          Stream.runCollect,
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return ready(retry) ? assigned : pending;
              }),
          }),
        );
      attempts = 0;
      yield* recover(
        assignOnce(false),
        assignOnce(true),
        { ...delivery, change: { _tag: "assign", ...fields, assignee } },
        assigned,
      );
      const clearOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(input)).pipe(
          Program.supervise(clear, policy)(),
          Stream.runCollect,
          Effect.provideService(unassign.UnassignTicket, {
            contract: unassign.unassign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return ready(retry) ? answer : pending;
              }),
          }),
        );
      attempts = 0;
      yield* recover(
        clearOnce(false),
        clearOnce(true),
        { ...delivery, change: { _tag: "unassign", ...fields } },
        answer,
      );
      const landing = { _tag: "assigned", brief: value } as const;
      const start = Program.deliver(
        { _tag: "if_empty", data: { brief: value } } as const,
        delivery,
      );
      const landOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(start)).pipe(
          Program.supervise(give, policy)(),
          Stream.runCollect,
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return ready(retry) ? { _tag: "landing" as const, answer: landing } : pending;
              }),
          }),
        );
      attempts = 0;
      yield* recover(landOnce(false), landOnce(true), { ...delivery, change }, landing);
      for (const bad of [0, -1, 0.2, 2 ** 53]) {
        expect(Schema.is(unassign.declaration.inputs.unassign)({ ...fields, ticket: bad })).toBe(
          false,
        );
        expect(
          Schema.is(assign.declaration.inputs.assign)({
            ...fields,
            expected: { assignmentVersion: bad },
            assignee: { _tag: "human", id: "a" },
          }),
        ).toBe(false);
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
