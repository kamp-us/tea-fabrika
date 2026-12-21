import { expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Context, Duration, Effect, Exit, Fiber, Result, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { read, Reads, success, watch, Watches, WrongKey } from "./Declaration.test-support.ts";
import { Journal, Program, Tool } from "./index.ts";
import { deliverEncoded } from "./internal/delivery.ts";
import type { Setup } from "./internal/implementation.ts";
import { at, book, Busy, feed } from "./laws/deferred.test-support.ts";
import { between, on, SEED } from "./laws/support.test-support.ts";

const draw = { n: between(1, 999), value: between(1, 999) };
const check = { arbitrary: { runs: 10, seed: SEED } };
const empty = { args: {}, outputs: {}, events: {}, startup: { actions: [] }, needs: [] } as const;
const watching = { service: Watches, contract: watch };
const base = { ...empty, needs: [watching] } as const;
const whole = Schema.NumberFromString.check(Schema.isInt());
const Other = Tool.deferred("other", { parameters: Schema.Int, execute: () => Effect.void });

const mapped = (record: ReturnType<typeof book>, heard: Array<unknown>, busy?: number) => {
  const service = Watches.of({
    contract: watch,
    call: ({ ticket }) => Effect.succeed({ count: busy === undefined ? ticket : -busy }),
  });
  const Check = Tool.deferred("check", {
    parameters: whole,
    success: whole,
    error: Busy,
    execute: (n, key, token) =>
      Effect.gen(function* () {
        const receiver = yield* Watches;
        const { count } = yield* receiver.call({ ticket: n });
        record.attempts.push({ n, key, token });
        if (count < 0) return yield* Effect.fail(Busy.make({ at: -count }));
      }),
  });
  const declaration = Program.make("desk", {
    ...base,
    inputs: {
      ask: Schema.Int.annotate({ actions: [] }),
      checked: Check.answer.annotate({ actions: [] }),
      copy: Schema.Unknown.annotate({ actions: [] }),
    },
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      ask: (n) => Check(n),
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
  return { Check, program, Receiver: Watches, service };
};

it("D1 type: a named answer permits its tool and requires its receiver even on an empty wake", () => {
  const made = mapped(book(), []);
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
  const wrong = { inputs: { ordinary: () => Other(1), checked: () => Effect.void } };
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
        made.program(),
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
            first.program(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(first.Receiver, first.service),
          );
          const call = at(record.attempts, 0);
          expect(call.n).toBe(n);
          const cold = mapped(record, heard, kind === "retry" ? value : undefined);
          yield* Stream.empty.pipe(
            cold.program(),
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
            const kept = yield* feed(cold, opened, [copy, encoded, plain]);
            expect(kept.map((one) => one.cursor)).toEqual([0, 1, 1]);
          } else {
            yield* Stream.make(copy, plain, plain).pipe(
              cold.program(),
              Stream.runDrain,
              Effect.provide(on(opened)),
              Effect.provideService(cold.Receiver, cold.service),
            );
          }
          yield* Stream.empty.pipe(
            cold.program(),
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
      const made = mapped(book(), []);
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

it("D1 type: every receiver of a named answer must have a declared operation", () => {
  const { Check } = mapped(book(), []);
  const lookup = Tool.deferred("lookup", {
    parameters: Schema.Int,
    execute: () => Effect.asVoid(Reads),
  });
  const both = Tool.deferred("both", {
    parameters: Schema.Int,
    execute: () =>
      Effect.gen(function* () {
        yield* Reads;
        yield* Watches;
      }),
  });
  const checked = Check.answer.annotate({ actions: [] });
  const nested = Schema.Union([Schema.String, Schema.Union([Other.answer, checked])])
    .annotate({ description: "Result" })
    .annotate({ actions: [] });
  const multiple = {
    ...empty,
    args: { age: Schema.Duration },
    inputs: { done: both.answer.annotate({ actions: [] }) },
  };
  const reading = { service: Reads, contract: read };
  const negative = () => {
    const ask = Schema.Int.annotate({ actions: [] });
    const wrong = { service: WrongKey, contract: watch };
    const inputs = { lookup: lookup.answer.annotate({ actions: [] }), checked };
    // @ts-expect-error The request's receiver is absent from the declaration.
    Program.make("omit", { ...empty, inputs: { ask, checked } });
    // @ts-expect-error An answer-only handler still needs its receiver for retries.
    Program.make("cold", { ...empty, inputs: { checked } });
    // @ts-expect-error The right contract under a different service key cannot supply Watches.
    Program.make("wrong", { ...empty, inputs: { checked }, needs: [wrong] });
    // @ts-expect-error A nested, annotated union cannot hide a receiver.
    Program.make("nested", { ...empty, inputs: { nested } });
    // @ts-expect-error Listing one of two services is insufficient.
    Program.make("partial", { ...multiple, needs: [watching] });
    // @ts-expect-error A second field cannot add an unlisted receiver.
    Program.make("later", { ...multiple, inputs, needs: [reading] });
  };
  expectTypeOf(negative).toBeFunction();
  const declaration = Program.make("both", { ...multiple, needs: [reading, watching] });
  const implementation = Program.implement(declaration, { inputs: { done: () => Effect.void } });
  const bound = success(Program.bind({ declaration, implementation }));
  const wake = Stream.empty.pipe(bound({ age: Duration.seconds(2) }));
  expectTypeOf<Stream.Services<typeof wake>>().toEqualTypeOf<Journal | Reads | Watches>();
  const free = Program.make("free", {
    ...empty,
    inputs: { other: Other.answer.annotate({ actions: [] }) },
  });
  const start = success(
    Program.bind({
      declaration: free,
      implementation: Program.implement(free, { inputs: { other: () => Effect.void } }),
    }),
  );
  const idle = Stream.empty.pipe(start());
  expectTypeOf<Stream.Services<typeof idle>>().toEqualTypeOf<Journal>();
});

it.effect.prop(
  "D4 property: inspection names the receiver and an empty wake checks it before retrying",
  draw,
  ({ n }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const record = book();
        const { Check } = mapped(record, []);
        const checked = Check.answer.annotate({ actions: [] });
        const declaration = Program.make("desk", { ...base, inputs: { checked } });
        const description = success(Program.inspect(declaration));
        expect(description.needs).toEqual([
          {
            role: "changes",
            path: ["verify"],
            operation: "read",
            version: "1",
            input: { type: "Struct", fields: { ticket: { type: "Int" } } },
            answer: { type: "Struct", fields: { count: { type: "Int" } } },
            events: { updated: { type: "String" } },
            age: { _tag: "fixed", value: "3s" },
          },
        ]);
        expect(record.attempts).toEqual([]);
        const implementation = Program.implement(declaration, {
          inputs: { checked: () => Effect.void },
        });
        const bound = success(Program.bind({ declaration, implementation }));
        const opened = yield* Journal.use((journal) => journal.open("desk")).pipe(
          Effect.provide(Journal.layerMemory),
        );
        const calls: Array<number> = [];
        const service = Watches.of({
          contract: watch,
          call: ({ ticket }) =>
            Effect.sync(() => {
              calls.push(ticket);
              return { count: ticket };
            }),
        });
        const first = mapped(record, []);
        const request = Stream.make({ _tag: "ask", data: n } as const).pipe(
          first.program(),
          Stream.runDrain,
          Effect.provide(on(opened)),
        );
        const wake = Stream.empty.pipe(bound(), Stream.runDrain, Effect.provide(on(opened)));
        for (const run of [request, wake]) {
          for (const context of [
            Context.makeUnsafe<Watches>(new Map()),
            Context.make(Watches, { ...service, contract: { ...watch } }),
          ]) {
            const before = [...calls];
            const refused = yield* run.pipe(Effect.provide(context), Effect.result);
            expect(Result.isFailure(refused) && refused.failure.reason).toBe("service");
            expect(calls).toEqual(before);
          }
          yield* run.pipe(Effect.provideService(Watches, service));
        }
        expect(calls).toEqual([n, n]);
        expect(record.attempts).toEqual(Array(2).fill(at(record.attempts, 0)));
      }),
    ),
  check,
);

const Away = Schema.TaggedStruct("BindingUnavailable", { role: Schema.String });

// Plant: treat the failure as a hand-off, as any unlisted failure is, and the first half is red.
it.effect.prop(
  "D8 property: a hand-off whose provider is away asks again with the same token until the provider answers, can be interrupted and picked up by a later life, and a tool that lists the failure answers with it at once",
  { ...draw, misses: between(1, 5) },
  ({ n, value, misses }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const record = book();
        const heard: Array<unknown> = [];
        const made = mapped(record, heard);
        const opened = yield* Journal.use((journal) => journal.open("desk")).pipe(
          Effect.provide(Journal.layerMemory),
        );
        let asked = 0;
        const service = (times: number) =>
          Watches.of({
            contract: watch,
            call: ({ ticket }) =>
              Effect.suspend(() => {
                asked++;
                return asked <= times
                  ? Effect.fail(Away.make({ role: "changes" }))
                  : Effect.succeed({ count: ticket });
              }),
          });
        const life = (times: number, ...values: ReadonlyArray<unknown>) =>
          Stream.fromIterable(values as ReadonlyArray<{ _tag: "ask"; data: number }>).pipe(
            made.program(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(made.Receiver, service(times)),
          );
        const first = yield* Effect.forkChild(life(Infinity, { _tag: "ask", data: n }));
        for (let i = 0; i < 40 && asked < 3; i++) yield* TestClock.adjust("5 seconds");
        expect(asked).toBeGreaterThanOrEqual(3);
        expect(first.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(first);
        const stopped = yield* Fiber.await(first);
        expect(Exit.isFailure(stopped) && Cause.hasInterruptsOnly(stopped.cause)).toBe(true);
        expect(record.attempts).toEqual([]);
        asked = 0;
        const next = yield* Effect.forkChild(life(misses));
        for (let i = 0; i < 40 && !next.pollUnsafe(); i++) yield* TestClock.adjust("5 seconds");
        expect(next.pollUnsafe()).toEqual(Exit.void);
        expect(asked).toBe(misses + 1);
        expect(record.attempts).toHaveLength(1);
        const { token, n: sent } = at(record.attempts, 0);
        expect(sent).toBe(n);
        const reply = Tool.succeed(Schema.decodeUnknownSync(made.Check.token)(token), value);
        yield* life(0, { _tag: "checked", data: reply });
        expect(heard).toEqual([reply]);

        const listed = Tool.deferred("listed", {
          parameters: Schema.Int,
          error: Away,
          execute: (ticket) => Effect.asVoid(Watches.use((w) => w.call({ ticket }))),
        });
        const answers: Array<unknown> = [];
        const declaration = Program.make("listed", {
          ...base,
          inputs: {
            ask: Schema.Int.annotate({ actions: [] }),
            done: listed.answer.annotate({ actions: [] }),
          },
        });
        const program = success(
          Program.bind({
            declaration,
            implementation: Program.implement(declaration, {
              inputs: {
                ask: (ticket) => listed(ticket),
                done: ({ result }) =>
                  Effect.sync(() => {
                    answers.push(result);
                  }),
              },
            }),
          }),
        );
        asked = 0;
        yield* Stream.make({ _tag: "ask", data: n } as const).pipe(
          program(),
          Stream.runDrain,
          Effect.provide(Journal.layerMemory),
          Effect.provideService(Watches, service(misses)),
        );
        expect(asked).toBe(1);
        expect(answers).toEqual([
          { _tag: "failure", error: { _tag: "BindingUnavailable", role: "changes" } },
        ]);
      }),
    ),
  check,
);
