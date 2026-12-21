import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Context, Effect, Exit, Result, Schema, Stream } from "effect";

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
      const recover = <A>(
        first: Effect.Effect<A, Program.InvalidProgram, Journal>,
        retry: Effect.Effect<A, Program.InvalidProgram, Journal>,
        expected: unknown,
        result: unknown,
      ) =>
        Effect.gen(function* () {
          const stopped = yield* Effect.exit(first);
          const resumed = yield* retry;
          expect(calls.splice(0)).toEqual([expected, expected]);
          expect(Exit.isFailure(stopped) && Cause.hasDies(stopped.cause)).toBe(true);
          expect(resumed).toEqual([{ answer: result }]);
        }).pipe(Effect.provide(Journal.layerMemory));
      const pending = { _tag: "unavailable" } as const;
      const held = { _tag: "held", brief: value } as const;
      const reserveOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(step)).pipe(
          take(args),
          Stream.runCollect,
          Effect.provideService(reserve.Reserve, {
            contract: reserve.reserve,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return retry ? held : pending;
              }),
          }),
        );
      yield* recover(
        reserveOnce(false),
        reserveOnce(true),
        { ...delivery, args, brief: value },
        held,
      );
      const assignOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(direct)).pipe(
          give(),
          Stream.runCollect,
          Effect.provideService(assign.AssignTicket, {
            contract: assign.assign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return retry ? assigned : pending;
              }),
          }),
        );
      yield* recover(
        assignOnce(false),
        assignOnce(true),
        { ...delivery, change: { _tag: "assign", ...fields, assignee } },
        assigned,
      );
      const clearOnce = (retry: boolean) =>
        (retry ? Stream.empty : Stream.make(input)).pipe(
          clear(),
          Stream.runCollect,
          Effect.provideService(unassign.UnassignTicket, {
            contract: unassign.unassign,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
                return retry ? answer : pending;
              }),
          }),
        );
      yield* recover(
        clearOnce(false),
        clearOnce(true),
        { ...delivery, change: { _tag: "unassign", ...fields } },
        answer,
      );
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
