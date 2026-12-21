import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Result, Schema, Stream } from "effect";

import * as drop from "./drop_criterion.fab.ts";
import * as record from "./record_evidence.fab.ts";
import * as reopen from "./reopen_criterion.fab.ts";

const meet = Result.getOrThrow(
  Program.bind({ declaration: record.declaration, implementation: record.implementation }),
);
const waive = Result.getOrThrow(
  Program.bind({ declaration: drop.declaration, implementation: drop.implementation }),
);
const retry = Result.getOrThrow(
  Program.bind({ declaration: reopen.declaration, implementation: reopen.implementation }),
);
const wake = { _tag: "@wake", data: {} } as const;

it.effect.prop(
  "C1 only the declared input reaches the matching criterion service",
  {
    id: Program.DeliveryId,
    text: Schema.String,
    ticket: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10000 })),
  },
  ({ id, text, ticket }) =>
    Effect.gen(function* () {
      const delivery = { id, metadata: { stamp: text } };
      const target = { ticket, criterion: 1, opening: 1 };
      const args = { ...target, reason: "why " + text };
      const evidence = {
        ...target,
        project: "p",
        version: 1,
        kind: "merge",
        source: "host",
        reference: "r" + text,
      };
      const input = Program.deliver({ _tag: "record", data: { evidence } } as const, delivery);
      const start = Stream.make(Program.deliver(wake, delivery));
      const recording = Stream.make(input).pipe(meet(target), Stream.runDrain);
      const dropping = start.pipe(waive(args), Stream.runDrain);
      const reopening = start.pipe(retry(args), Stream.runDrain);
      expectTypeOf(recording).toEqualTypeOf<
        Effect.Effect<void, Program.InvalidProgram, Journal | record.RecordEvidence>
      >();
      expectTypeOf(dropping).toEqualTypeOf<
        Effect.Effect<void, Program.InvalidProgram, Journal | drop.DropCriterion>
      >();
      expectTypeOf(reopening).toEqualTypeOf<
        Effect.Effect<void, Program.InvalidProgram, Journal | reopen.ReopenCriterion>
      >();
      expectTypeOf<typeof drop.drop.answer.Type>().toEqualTypeOf<
        typeof record.record.answer.Type
      >();
      for (const [entry, operation, message, endings] of [
        [record.declaration, "record_evidence", "record", ["closed", "rejected", "remaining"]],
        [drop.declaration, "drop_criterion", "@wake", ["closed", "rejected", "remaining"]],
        [reopen.declaration, "reopen_criterion", "@wake", ["rejected", "reopened"]],
      ] as const) {
        const description = Result.getOrThrow(Program.inspect(entry));
        expect(description).toMatchObject({
          name: operation,
          startup: { actions: [] },
          inputs: { [message]: { actions: [operation] } },
          needs: [{ role: "tracker", operation, version: "1" }],
        });
        expect(Object.keys(description.inputs)).toEqual([message]);
        expect(Object.keys(description.events).sort()).toEqual(endings);
        for (const name of endings) expect(description.events[name]?.final).toBe(true);
      }
      const calls: unknown[] = [];
      const call = (value: unknown) =>
        Effect.sync(() => {
          calls.push(value);
          return { _tag: "rejected", why: "unknown" } as const;
        });
      const run = Effect.provide(Journal.layerMemory);
      const withoutService = <A>(
        effect: Effect.Effect<void, Program.InvalidProgram, Journal | A>,
        key: string,
      ) =>
        Effect.flip(
          run(Effect.provideService(effect, Context.Service<A, unknown>(key), undefined)),
        );
      expect((yield* withoutService(recording, record.RecordEvidence.key)).reason).toBe("service");
      expect((yield* withoutService(dropping, drop.DropCriterion.key)).reason).toBe("service");
      expect((yield* withoutService(reopening, reopen.ReopenCriterion.key)).reason).toBe("service");
      const recordingWith = Effect.provideService(record.RecordEvidence, {
        contract: record.record,
        call,
      });
      const droppingWith = Effect.provideService(drop.DropCriterion, { contract: drop.drop, call });
      const reopeningWith = Effect.provideService(reopen.ReopenCriterion, {
        contract: reopen.reopen,
        call,
      });
      for (const bad of [
        { ticket: 0 },
        { criterion: -1 },
        { opening: 1.1 },
        { ticket: 2 ** 53 },
        { person: text },
      ]) {
        expect(
          (yield* Effect.flip(
            run(
              recordingWith(Stream.make(input).pipe(meet({ ...target, ...bad }), Stream.runDrain)),
            ),
          )).reason,
        ).toBe("args");
      }
      expect(
        (yield* Effect.flip(
          run(droppingWith(start.pipe(waive({ ...args, reason: " " }), Stream.runDrain))),
        )).reason,
      ).toBe("args");
      expect(
        (yield* Effect.flip(
          run(reopeningWith(start.pipe(retry({ ...args, reason: "" }), Stream.runDrain))),
        )).reason,
      ).toBe("args");
      for (const bad of [
        { commit: text },
        { ...evidence, version: 0 },
        { ...evidence, kind: " " },
        { ...evidence, source: "" },
        { ...evidence, reference: " " },
      ])
        expect(Schema.is(record.declaration.inputs.record)({ evidence: bad })).toBe(false);
      expect(calls).toEqual([]);
      yield* run(recordingWith(recording));
      yield* run(droppingWith(dropping));
      yield* run(reopeningWith(reopening));
      expect(calls).toEqual([
        { ...delivery, args: target, evidence },
        { ...delivery, args },
        { ...delivery, args },
      ]);
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } },
);
