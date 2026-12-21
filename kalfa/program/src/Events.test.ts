import { expect, expectTypeOf, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Result, Schema } from "effect";

import { Program } from "./index.ts";
import { memoryText } from "./internal/journal.ts";
import { stopped } from "./laws/deferred.test-support.ts";
import { between, live, placeIn } from "./laws/support.test-support.ts";

const make = () =>
  Program.make("source", {
    args: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
    inputs: { go: Schema.Int.annotate({ actions: [] }) },
    events: {
      tick: Schema.Struct({ n: Schema.Int }),
      last: Schema.Struct({ n: Schema.Int }).annotate({ final: true }),
    },
  });
const declaration = make();
it("S5 type: the declaration owns the event name, body and Step", () => {
  expectTypeOf(Program.emit(declaration, "tick", { n: 1 })).toEqualTypeOf<
    Effect.Effect<void, never, Program.Step>
  >();
  // @ts-expect-error No such event
  void Program.emit(declaration, "other", { n: 1 });
  // @ts-expect-error Wrong type
  void Program.emit(declaration, "tick", { n: "1" });
  expectTypeOf(Program.emit(declaration, "tick", { n: 1 })).not.toMatchTypeOf<
    Effect.Effect<void>
  >();
});
const saved = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({ _tag: Schema.Literal("step_ok"), value: Schema.JsonObject }),
    }),
  }),
);
it.effect.prop(
  "S5 only a successful handler publishes a frozen batch",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      const message = { _tag: "go", data: n } as const;
      const emit = Program.emit(declaration, "tick", { n });
      const forged = emit.pipe(
        Effect.provideService(Program.Step, { id: Program.DeliveryId.make("fake"), metadata: {} }),
      );
      expect(Exit.isFailure(yield* Effect.exit(forged))).toBe(true);
      for (const mode of [
        "ok",
        "wrong",
        "bad",
        "late",
        "again",
        "typed",
        "defect",
        "before",
        "after",
        "init",
        "plain",
      ]) {
        const memory = memoryText();
        const stream = "journal/source";
        const opened = yield* placeIn(memory, stream);
        let value = n;
        const implementation = Program.implement(declaration, {
          init: () => (mode === "init" ? forged : Effect.void),
          inputs: {
            go: () =>
              Effect.gen(function* () {
                if (mode === "plain") return;
                const data = { n: value++ };
                yield* Program.emit(mode === "wrong" ? make() : declaration, "tick", data);
                data.n += 1;
                if (mode === "bad") yield* Program.emit(declaration, "tick", { n: 1.5 });
                yield* Program.emit(declaration, "last", data);
                if (mode === "late") yield* emit;
                if (mode === "again") yield* Program.emit(declaration, "last", data);
                if (mode === "typed") return yield* Effect.fail("no");
                if (mode === "defect") return yield* Effect.die("no");
              }),
          },
        });
        const program = Result.getOrThrow(Program.bind({ declaration, implementation }));
        const cut = mode === "before" || mode === "after";
        const run = yield* live(
          program(),
          cut ? stopped(opened, "step_ok", mode === "after") : opened,
          [message, message],
        );
        expect(Exit.isSuccess(run.exit), mode).toBe(["ok", "typed", "plain"].includes(mode));
        const read = Effect.promise(() => memory.read(JSON.stringify([stream, "log"]), 0)).pipe(
          Effect.map((rows) =>
            "entries" in rows
              ? rows.entries.flatMap((row) => {
                  const answer = Schema.decodeUnknownResult(saved)(row.record);
                  return Result.isSuccess(answer) ? [answer.success.record.msg.value] : [];
                })
              : [],
          ),
        );
        if (mode === "before") expect(yield* read).toEqual([]);
        if (cut) yield* live(program(), opened, []);
        const first = mode === "before" ? n + 1 : n;
        expect(yield* read, mode).toEqual(
          mode === "plain"
            ? [{ writes: {} }, { writes: {} }]
            : mode === "ok" || cut
              ? [
                  {
                    writes: {},
                    finish: true,
                    events: [
                      { _tag: "event", name: "tick", data: { n: first } },
                      { _tag: "ending", name: "last", data: { n: first + 1 } },
                    ],
                  },
                ]
              : [],
        );
      }
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
