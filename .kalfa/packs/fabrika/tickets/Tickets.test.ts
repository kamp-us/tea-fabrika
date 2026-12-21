import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Result, Schema, Stream } from "effect";

import * as file from "./file_ticket.fab.ts";
import * as read from "./read_ticket.fab.ts";

const wake = { _tag: "@wake", data: {} } as const;
const startFile = Result.getOrThrow(
  Program.bind({ declaration: file.declaration, implementation: file.implementation }),
);
const startRead = Result.getOrThrow(
  Program.bind({ declaration: read.declaration, implementation: read.implementation }),
);

it("T1 type: the host supplies the matching service for each operation", () => {
  const run = Stream.make(wake);
  const filing = run.pipe(startFile({ title: "A", body: "", criteria: [] }), Stream.runDrain);
  const reading = run.pipe(startRead({ ticket: 1 }), Stream.runDrain);
  expectTypeOf(filing).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, Journal | file.FileTicket>
  >();
  expectTypeOf(reading).toEqualTypeOf<
    Effect.Effect<void, Program.InvalidProgram, Journal | read.ReadTicket>
  >();
});

it.effect.prop(
  "T2 only a valid activation reaches the exact service and ends once",
  {
    id: Program.DeliveryId,
    text: Schema.String,
    number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100000 })),
  },
  ({ id, text, number }) =>
    Effect.gen(function* () {
      const calls: unknown[] = [];
      const delivery = { id, metadata: { stamp: text } };
      const input = Program.deliver(wake, delivery);
      const pair = Stream.make(input, input);
      const filing = { title: "☀" + text, body: text, criteria: ["x" + text, "x" + text] };
      const reading = { ticket: number };
      const filed = { _tag: "filed", ticket: number, revision: 1 } as const;
      const missing = { _tag: "missing", why: "absent" } as const;
      const fileService = file.FileTicket.of({
        contract: file.file,
        call: (request) =>
          Effect.sync(() => {
            calls.push(request);
            return filed;
          }),
      });
      const readService = read.ReadTicket.of({
        contract: read.read,
        call: (request) =>
          Effect.sync(() => {
            calls.push(request);
            return missing;
          }),
      });
      const runFile = (args: Parameters<typeof startFile>[0], stream = pair) =>
        stream.pipe(startFile(args), Stream.runCollect, Effect.provide(Journal.layerMemory));
      const runRead = (args: typeof reading, stream = pair) =>
        stream.pipe(startRead(args), Stream.runCollect, Effect.provide(Journal.layerMemory));
      for (const [entry, operation, events] of [
        [file.declaration, "file_ticket", ["filed", "rejected"]],
        [read.declaration, "read_ticket", ["found", "missing"]],
      ] as const) {
        const description = Result.getOrThrow(Program.inspect(entry));
        expect(description).toMatchObject({
          name: operation,
          startup: { actions: [] },
          inputs: { "@wake": { actions: [operation] } },
          needs: [{ role: "tracker", operation, version: "1" }],
          outputs: { answer: {} },
        });
        expect(Object.keys(description.events).sort()).toEqual(events);
        for (const name of events) expect(description.events[name]?.final).toBe(true);
        expect(Schema.is(entry.inputs["@wake"])({ sender: text })).toBe(false);
      }
      for (const wrong of [undefined, { ...fileService, contract: { ...file.file } }]) {
        expect(
          (yield* Effect.flip(
            Effect.provideService(
              runFile(filing),
              Context.Service<file.FileTicket, unknown>(file.FileTicket.key),
              wrong,
            ),
          )).reason,
        ).toBe("service");
        expect(
          (yield* Effect.flip(
            Effect.provideService(
              runRead(reading),
              Context.Service<read.ReadTicket, unknown>(read.ReadTicket.key),
              wrong && { ...readService, contract: { ...read.read } },
            ),
          )).reason,
        ).toBe("service");
      }
      const provideFile = Effect.provideService(file.FileTicket, fileService);
      const provideRead = Effect.provideService(read.ReadTicket, readService);
      expect(yield* provideFile(runFile(filing, Stream.empty))).toEqual([]);
      expect(yield* provideRead(runRead(reading, Stream.empty))).toEqual([]);
      for (const bad of [
        { title: " \t" },
        { criteria: ["good", " "] },
        { criteria: "[" + text + "!" },
        { criteria: "[1]" },
        { criteria: '[" "]' },
        { issuer: id },
      ])
        expect((yield* Effect.flip(provideFile(runFile({ ...filing, ...bad })))).reason).toBe(
          "args",
        );
      for (const bad of [
        { ticket: 0 },
        { ticket: -number },
        { ticket: number + 0.5 },
        { ticket: 2 ** 53 },
        { room: text },
      ])
        expect((yield* Effect.flip(provideRead(runRead({ ...reading, ...bad })))).reason).toBe(
          "args",
        );
      expect(calls).toEqual([]);
      for (const criteria of [filing.criteria, [], JSON.stringify(filing.criteria)]) {
        const args = { ...filing, criteria };
        expect(yield* provideFile(runFile(args))).toEqual([{ answer: filed }]);
        expect(calls.splice(0)).toEqual([{ ...delivery, args }]);
      }
      expect(yield* provideRead(runRead(reading))).toEqual([{ answer: missing }]);
      expect(calls).toEqual([{ ...delivery, args: reading }]);
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } },
);
