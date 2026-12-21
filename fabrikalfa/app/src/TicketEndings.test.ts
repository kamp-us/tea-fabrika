import { expect, it } from "@effect/vitest";
import * as file from "@kalfa/fabrika/tickets/file_ticket";
import * as read from "@kalfa/fabrika/tickets/read_ticket";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Program } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Layer, Result, Schema, Stream } from "effect";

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

it.effect.prop(
  "T2 an admitted wake publishes the exact public answer once",
  { id: Program.DeliveryId, text: Schema.String, brief: read.brief },
  ({ id, text, brief }) =>
    Effect.gen(function* () {
      const input = Program.deliver({ _tag: "@wake", data: {} } as const, {
        id,
        metadata: { stamp: text },
      });
      const activation = Stream.make(input);
      const duplicate = Stream.make(input, input);
      const { ticket, revision } = brief;
      const args = { title: "☀" + text, body: text, criteria: [] };
      const runFile = (answer: typeof file.file.answer.Type, inputs = duplicate) =>
        runWithJournal(
          "file_ticket",
          inputs.pipe(
            startFile(args),
            Stream.runCollect,
            Effect.provideService(file.FileTicket, {
              contract: file.file,
              call: () => Effect.succeed(answer),
            }),
          ),
        );
      const runRead = (answer: typeof read.read.answer.Type, inputs = duplicate) =>
        runWithJournal(
          "read_ticket",
          inputs.pipe(
            startRead({ ticket }),
            Stream.runCollect,
            Effect.provideService(read.ReadTicket, {
              contract: read.read,
              call: () => Effect.succeed(answer),
            }),
          ),
        );

      for (const answer of [
        { _tag: "filed", ticket, revision },
        { _tag: "rejected", why: "rejected " + text },
      ] as const) {
        const { _tag: name, ...data } = answer;
        expect(yield* runFile(answer)).toEqual({
          outputs: [{ answer }],
          events: [{ _tag: "ending", name, data }],
        });
      }
      for (const answer of [
        { _tag: "found", brief },
        { _tag: "missing", why: "absent " + text },
      ] as const) {
        const { _tag: name, ...data } = answer;
        expect(yield* runRead(answer)).toEqual({
          outputs: [{ answer }],
          events: [{ _tag: "ending", name, data }],
        });
      }
      for (const reason of ["denied", "invalid", "unavailable"] as const) {
        const failed = { _tag: "failed", reason } as const;
        expect(yield* runFile(failed, activation)).toEqual({ outputs: [], events: [] });
        expect(yield* runRead(failed, activation)).toEqual({ outputs: [], events: [] });
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } },
);
