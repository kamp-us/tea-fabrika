import { expect, expectTypeOf, it } from "@effect/vitest";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Journal, Program } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Layer, Result, Schema, Stream } from "effect";

import * as file from "./file_ticket.fab.ts";
import * as read from "./read_ticket.fab.ts";

const wake = { _tag: "@wake", data: {} } as const;
const startFile = Result.getOrThrow(
  Program.bind({ declaration: file.declaration, implementation: file.implementation }),
);
const startRead = Result.getOrThrow(
  Program.bind({ declaration: read.declaration, implementation: read.implementation }),
);

const step = Schema.decodeUnknownResult(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        value: Schema.Struct({ events: Schema.optionalKey(Schema.Array(Schema.JsonObject)) }),
      }),
    }),
  }),
);
const runWithJournal = Effect.fnUntraced(function* <A, E, R>(
  program: string,
  run: Effect.Effect<A, E, R>,
) {
  const ledger = yield* RemoteLedger.pipe(Effect.provide(Memory.layer()));
  const journal = JournalLedger.layer().pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger)));
  const outputs = yield* run.pipe(Effect.provide(journal));
  const rows = yield* Stream.runCollect(ledger.read("journal/" + program, Revision.make(0)));
  const events = rows.flatMap(({ body }) => {
    const saved = step(body);
    return Result.isSuccess(saved) ? (saved.success.record.msg.value.events ?? []) : [];
  });
  return { outputs, events };
});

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
      const activation = Stream.make(input);
      const pair = Stream.make(input, input);
      const filing = { title: "☀" + text, body: text, criteria: ["x" + text, "x" + text] };
      const reading = { ticket: number };
      const filed = { _tag: "filed", ticket: number, revision: 1 } as const;
      const rejected = { _tag: "rejected", why: "rejected " + text } as const;
      const missing = { _tag: "missing", why: "absent" } as const;
      const found = {
        _tag: "found",
        brief: {
          ticket: number,
          revision: 1,
          title: filing.title,
          titleVersion: 1,
          body: filing.body,
          bodyVersion: 1,
          criteria: filing.criteria.map((words, index) => ({
            id: index + 1,
            words,
            version: 1,
            opening: 1,
            state: "open",
            evidence: [],
          })),
          status: "triage",
          assignmentVersion: 1,
          links: [],
        },
      } satisfies typeof read.read.answer.Type;
      let fileAnswer: typeof file.file.answer.Type = filed;
      let readAnswer: typeof read.read.answer.Type = missing;
      const fileService = file.FileTicket.of({
        contract: file.file,
        call: (request) =>
          Effect.sync(() => {
            calls.push(request);
            return fileAnswer;
          }),
      });
      const readService = read.ReadTicket.of({
        contract: read.read,
        call: (request) =>
          Effect.sync(() => {
            calls.push(request);
            return readAnswer;
          }),
      });
      const runFile = (args: Parameters<typeof startFile>[0], stream = pair) =>
        stream.pipe(startFile(args), Stream.runCollect);
      const runRead = (args: typeof reading, stream = pair) =>
        stream.pipe(startRead(args), Stream.runCollect);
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
      const empty = { outputs: [], events: [] };
      expect(
        yield* runWithJournal("file_ticket", provideFile(runFile(filing, Stream.empty))),
      ).toEqual(empty);
      expect(
        yield* runWithJournal("read_ticket", provideRead(runRead(reading, Stream.empty))),
      ).toEqual(empty);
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
        expect(yield* runWithJournal("file_ticket", provideFile(runFile(args)))).toEqual({
          outputs: [{ answer: filed }],
          events: [{ _tag: "ending", name: "filed", data: { ticket: number, revision: 1 } }],
        });
        expect(calls.splice(0)).toEqual([{ ...delivery, args }]);
      }
      fileAnswer = rejected;
      expect(yield* runWithJournal("file_ticket", provideFile(runFile(filing)))).toEqual({
        outputs: [{ answer: rejected }],
        events: [{ _tag: "ending", name: "rejected", data: { why: rejected.why } }],
      });
      expect(calls.splice(0)).toEqual([{ ...delivery, args: filing }]);
      for (const answer of [missing, found]) {
        readAnswer = answer;
        const { _tag: name, ...data } = answer;
        expect(yield* runWithJournal("read_ticket", provideRead(runRead(reading)))).toEqual({
          outputs: [{ answer }],
          events: [{ _tag: "ending", name, data }],
        });
        expect(calls.splice(0)).toEqual([{ ...delivery, args: reading }]);
      }
      for (const reason of ["denied", "invalid", "unavailable"] as const) {
        fileAnswer = readAnswer = { _tag: "failed", reason };
        expect(
          yield* runWithJournal("file_ticket", provideFile(runFile(filing, activation))),
        ).toEqual(empty);
        expect(
          yield* runWithJournal("read_ticket", provideRead(runRead(reading, activation))),
        ).toEqual(empty);
        expect(calls.splice(0)).toEqual([
          { ...delivery, args: filing },
          { ...delivery, args: reading },
        ]);
      }
    }).pipe(Effect.provide(Journal.layerMemory)),
  { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } },
);
