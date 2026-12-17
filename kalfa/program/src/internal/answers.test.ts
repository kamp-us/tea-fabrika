import { Cmd, Machine, run } from "@demlik/tea/effect";
import { eventSourcedStore, type FencedJournal } from "@demlik/tea/persistence";
// U13 and U15: where a tool's answer lives on the log. U13: the Model keeps the answers of the last answered step only. U15: the engine
// keeps an answer before the cell goes on. Both run in memory on every pull request, on a stand-in text journal that notes what is appended.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Option, Schema } from "effect";

import { Program } from "../index.ts";
import { between, live, pick, placeIn, SEED } from "../laws/support.test-support.ts";
import { Job, jobId, makeDesk, makeFar, runOf, toolDraws } from "../laws/tools.test-support.ts";
import { memoryText } from "./journal.ts";

/** A text journal in memory that hands each record it appends, parsed, to `note`. */
const noting = (note: (record: unknown) => void): FencedJournal => {
  const memory = memoryText();
  const noted = (records: ReadonlyArray<string>) => {
    for (const text of records) {
      note(Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(text));
    }
  };

  return {
    fenced: true,
    read: (stream, after) => memory.read(stream, after),
    append: (stream, records) => {
      noted(records);

      return memory.append(stream, records);
    },
    appendFenced: (stream, records, expected) => {
      noted(records);

      return memory.appendFenced(stream, records, expected);
    },
    close: () => memory.close(),
  };
};

/** The parts of a line of the log U13 reads: a message with its id and body, or a fold with the message it folded and the Model after. */
const Line = Schema.Struct({
  record: Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal("message"),
      id: Schema.String,
      msg: Schema.Struct({
        _tag: Schema.String,
        cmd: Schema.optionalKey(Schema.Struct({ id: Schema.String })),
      }),
    }),
    Schema.Struct({
      _tag: Schema.Literal("applied"),
      sourceId: Schema.String,
      state: Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)) }),
    }),
  ]),
});

// U13. Plant: never drop an answer, and this is red, the earlier steps' answers stay; drop every answer at each step's answer, and U14 is red;
// fold a step's typed error with the Model as it was, and this is red after a step that ends with `Halted`.
it.effect.prop(
  "U13 property: answers are dropped once a later step answers: for every drawn run of several steps with and without tools, some ending with a typed error after their uses, the Model after each step's answer, a typed error among them, holds the answers of that step only, one per use, and a step with no tools leaves none",
  {
    draw: toolDraws,
    failing: Arbitrary.array(pick([false, true]), { minLength: 8, maxLength: 8 }),
  },
  ({ draw, failing }) =>
    Effect.gen(function* () {
      const desk = yield* makeDesk;
      const far = yield* makeFar;
      const jobs = [...draw.before, draw.uses, ...draw.later].map((uses, id) =>
        Job.make({ id, uses, side: false, fails: failing[id] === true }),
      );
      const bodies = new Map<string, string>();
      const after: Array<readonly [string, ReadonlyArray<readonly [string, number]>]> = [];

      const journal = noting((raw) => {
        const line = Schema.decodeUnknownOption(Line)(raw);

        if (Option.isNone(line)) {
          return;
        }

        const record = line.value.record;

        if (record._tag === "message") {
          if (record.msg._tag === "step_ok" || record.msg._tag === "step_err") {
            bodies.set(record.id, record.msg.cmd?.id ?? "");
          }

          return;
        }

        const step = bodies.get(record.sourceId);

        if (step !== undefined) {
          after.push([
            step,
            Object.entries(record.state.answers).map(
              ([id, answers]) => [id, answers.length] as const,
            ),
          ]);
        }
      });

      const life = yield* live(
        runOf(desk, far),
        yield* placeIn(journal, "journal/answers"),
        jobs.map((job) => Program.deliver(job, { id: jobId(job.id) })),
      );

      expect(Exit.isSuccess(life.exit), "the life ends well").toBe(true);
      expect(after, "after each step's answer, the answers of that step alone").toEqual(
        jobs.map((job) => [
          jobId(job.id),
          job.uses.length === 0 ? [] : [[jobId(job.id), job.uses.length]],
        ]),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// ---- U15: the engine's in-cell answers, on a machine of its own

const Note = Schema.TaggedStruct("note", { part: Schema.Int });

const Go = Schema.TaggedStruct("go", { parts: Schema.Array(Schema.Int), again: Schema.Boolean });

const Work = Cmd.make("work", {
  input: Schema.Struct({ parts: Schema.Array(Schema.Int), again: Schema.Boolean }),
  ok: Schema.Struct({}),
  err: [],
});

const machine = Machine.make({
  model: Schema.Array(Schema.Int),
  msg: Schema.Union([Go, Note]),
  cmds: [Work],
  init: () => [[], []],
  update: {
    go: (model, m) => [model, [Work({ parts: m.parts, again: m.again })]],
    note: (model, m) => [[...model, m.part], []],
    work_ok: (model) => [model, []],
    work_err: (model) => [model, []],
  },
});

/** A schema as the log reads it: a check, which gives the value back as the log wrote it. U15 is about the engine's writes, not the shapes. */
const reader = <A>(schema: Schema.Codec<A, unknown>) => ({
  safeParse: (
    raw: unknown,
  ): { readonly success: true; readonly data: A } | { readonly success: false } =>
    Schema.is(schema)(raw) ? { success: true, data: raw } : { success: false },
});

const Tagged = Schema.Struct({ _tag: Schema.String });

// U15. Plant: pin the catalog's engine to 0.39.0, which has no `Cmd.answers`, and this is red at type and run; build the id below without
// "part", and this is red for every drawn part; read `kept` one part past the one saved, and this is red for the last part.
// Delivery 1 is the run's first message, the one `go` below.
it.effect.prop(
  'U15 property: the engine keeps an answer before the cell goes on: in a cell of a logged run, `Cmd.answers(ctx).save(msg, n)` succeeds only once the journal holds the line with id ["answer", <delivery>, "part", n]; `kept(n)` then gives msg back; the same part again appends nothing; and part 0 is refused with a defect',
  {
    parts: Arbitrary.array(between(1, 5), { minLength: 1, maxLength: 5 }),
    again: pick([false, true]),
  },
  ({ parts, again }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const distinct = [...new Set(parts)];
        const ids: Array<string> = [];
        const journal = noting((raw) => {
          const line = Schema.decodeUnknownOption(
            Schema.Struct({
              record: Schema.Struct({ _tag: Schema.Literal("message"), id: Schema.String }),
            }),
          )(raw);

          if (Option.isSome(line)) {
            ids.push(line.value.record.id);
          }
        });
        const seen: Array<readonly [number, boolean, number, unknown]> = [];
        let zero: Exit.Exit<void> | undefined;

        const booted = yield* run(machine, {
          store: eventSourcedStore(journal, {
            state: reader(Schema.Array(Schema.Int)),
            message: reader(Tagged),
            command: reader(Tagged),
            key: "u15",
          }),
          interpret: {
            work: (cmd, ctx) =>
              Effect.gen(function* () {
                const answers = Cmd.answers<typeof Note.Type>(ctx);

                if (answers === undefined) {
                  return yield* Effect.die(new Error("the cell has no way to answer"));
                }

                for (const part of cmd.parts) {
                  yield* answers.save(Note.make({ part }), part);

                  const kept = yield* answers.kept(part);
                  const before = ids.length;

                  if (cmd.again) {
                    yield* answers.save(Note.make({ part }), part);
                  }

                  seen.push([
                    part,
                    ids.includes(JSON.stringify(["answer", 1, "part", part])),
                    ids.length - before,
                    kept,
                  ]);
                }

                zero = yield* Effect.exit(answers.save(Note.make({ part: 0 }), 0));

                return {};
              }),
          },
          onError: () => {},
        });
        const ready = yield* booted.ready;

        yield* ready.dispatch(Go.make({ parts: distinct, again }));

        expect(
          seen,
          "each part's line is kept when its answer returns, kept gives it back, and a resend appends nothing",
        ).toEqual(distinct.map((part) => [part, true, 0, Note.make({ part })]));
        expect(zero !== undefined && Exit.isFailure(zero), "part 0 is refused").toBe(true);
        expect(ready.getState(), "each kept answer folds once, in the order it was kept").toEqual(
          distinct,
        );
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);
