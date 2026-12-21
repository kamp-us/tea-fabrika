import { expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { success } from "./Declaration.test-support.ts";
import { Journal, Program, Tool } from "./index.ts";
import { deliverEncoded } from "./internal/delivery.ts";
import type { Setup } from "./internal/implementation.ts";
import { at, book, Busy, desk, feed } from "./laws/deferred.test-support.ts";
import { between, on, SEED } from "./laws/support.test-support.ts";

const draw = { n: between(1, 999), value: between(1, 999) };
const check = { arbitrary: { runs: 10, seed: SEED } };
const base = { args: {}, outputs: {}, events: {}, startup: { actions: [] }, needs: [] } as const;

const mapped = (record: ReturnType<typeof book>, heard: Array<unknown>, busy?: number) => {
  const made = desk(
    record,
    busy === undefined ? {} : { start: () => Effect.fail(Busy.make({ at: busy })) },
  );
  const declaration = Program.make("desk", {
    ...base,
    inputs: {
      ask: Schema.Int.annotate({ actions: [] }),
      checked: made.Check.answer.annotate({ actions: [] }),
      copy: Schema.Unknown.annotate({ actions: [] }),
    },
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      ask: (n) => made.Check(n),
      checked: (answer) =>
        Effect.sync(() => {
          heard.push(answer);
        }),
      copy: () =>
        Effect.sync(() => {
          heard.push("copy");
        }),
    },
  });
  const program = success(Program.bind({ declaration, implementation }));
  return { ...made, bound: program };
};

it("D1 type: a named answer permits its tool and requires its receiver even on an empty wake", () => {
  const made = desk(book());
  const declaration = Program.make("desk", {
    ...base,
    inputs: {
      checked: Schema.Union([made.Check.answer, Schema.Int]).annotate({ actions: [] }),
      ordinary: Schema.Unknown.annotate({ actions: [] }),
    },
  });
  const implementation = Program.implement(declaration, {
    inputs: { checked: () => Effect.void, ordinary: () => Effect.void },
  });
  const program = success(Program.bind({ declaration, implementation }));
  const wake = Stream.empty.pipe(program(), Stream.runDrain);
  expectTypeOf<Effect.Services<typeof wake>>().toEqualTypeOf<
    Journal | typeof made.Receiver.Identifier
  >();
  const wrong = { inputs: { ordinary: () => made.Other(1), checked: () => Effect.void } };
  expectTypeOf(wrong).not.toExtend<Setup<typeof declaration>>();
});

it.effect.prop(
  "D5 property: a named answer with an unissued token never reaches its handler",
  draw,
  ({ value }) =>
    Effect.gen(function* () {
      const heard: Array<unknown> = [];
      const made = mapped(book(), heard);
      const token = Schema.decodeUnknownSync(made.Check.token)({
        tool: "check",
        id: SecureRandom.uuidV4Unsafe(),
      });
      yield* Stream.make({ _tag: "checked", data: Tool.succeed(token, value) } as const).pipe(
        made.bound(),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.provideService(made.Receiver, made.service),
      );
      expect(heard).toEqual([]);
    }),
  check,
);

for (const kind of ["plain", "encoded", "listed", "retry"]) {
  it.effect.prop(
    `D4 property: a named ${kind} answer settles only its own hand-off across wakes`,
    draw,
    ({ n, value }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* Journal.use((journal) => journal.open("desk")).pipe(
            Effect.provide(Journal.layerMemory),
          );
          const record = book();
          const heard: Array<unknown> = [];
          const first = mapped(record, heard, kind === "listed" ? value : undefined);
          yield* Stream.make({ _tag: "ask", data: n } as const).pipe(
            first.bound(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(first.Receiver, first.service),
          );
          const call = at(record.attempts, 0);
          expect(call.n).toBe(n);
          const cold = mapped(record, heard, kind === "retry" ? value : undefined);
          yield* Stream.empty.pipe(
            cold.bound(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(cold.Receiver, cold.service),
          );
          const token = Schema.decodeUnknownSync(cold.Check.token)(call.token);
          const busy = kind === "listed" || kind === "retry";
          expect(record.attempts).toEqual(Array(kind === "listed" ? 1 : 2).fill(call));
          const answer = Tool.succeed(token, value);
          const json = Schema.encodeSync(Schema.toCodecJson(cold.Check.answer))(answer);
          const plain = { _tag: "checked", data: answer } as const;
          const encoded = deliverEncoded(
            { _tag: "checked", data: json },
            { metadata: {}, id: "checked-1", inbox: 1 },
          );
          const copy = { _tag: "copy", data: json } as const;
          if (kind === "encoded") {
            const kept = yield* feed(cold, opened, [copy, encoded, plain], cold.bound);
            expect(kept.map((one) => one.cursor)).toEqual([0, 1, 1]);
          } else {
            yield* Stream.make(copy, plain, plain).pipe(
              cold.bound(),
              Stream.runDrain,
              Effect.provide(on(opened)),
              Effect.provideService(cold.Receiver, cold.service),
            );
          }
          yield* Stream.empty.pipe(
            cold.bound(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(cold.Receiver, cold.service),
          );
          expect(heard).toEqual(
            busy ? [Tool.fail(token, Busy.make({ at: value })), "copy"] : ["copy", answer],
          );
          expect(record.attempts).toEqual(Array(kind === "listed" ? 1 : busy ? 2 : 3).fill(call));
        }),
      ),
    check,
  );
}

it.effect.prop(
  "D7 property: two input names for one tool leave no unique destination for a listed failure",
  draw,
  ({ n }) =>
    Effect.gen(function* () {
      const made = desk(book());
      const answer = made.Check.answer.annotate({ actions: [] });
      const declaration = Program.make("desk", {
        ...base,
        inputs: { checked: answer, ["also" + n]: answer },
      });
      const implementation = Program.implement(declaration, {
        inputs: { checked: () => Effect.void, ["also" + n]: () => Effect.void },
      });
      const program = success(Program.bind({ declaration, implementation }));
      const result = yield* Stream.empty.pipe(
        program(),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.provideService(made.Receiver, made.service),
        Effect.exit,
      );
      expect(Exit.isFailure(result)).toBe(true);
    }),
  check,
);
