import type { FencedJournal } from "@demlik/tea/persistence";
import { expect, it } from "@effect/vitest";
import { Cause, Exit, type Scope, Context, Deferred, Effect, Option, Schema, Stream } from "effect";

import { Process, Program, State, Tool } from "../index.ts";
import { logOf, memoryText } from "../internal/journal.ts";
import { partsOf } from "../internal/parts.ts";
import { bootLife } from "../internal/process.ts";
import type { Opened } from "../Journal.ts";
import { between, live, SEED } from "./support.test-support.ts";

export const Ask = Schema.TaggedStruct("ask", { n: Schema.Int });
export const Add = Schema.TaggedStruct("add", { n: Schema.Int });
const Arm = Schema.TaggedStruct("arm", {});
const Count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const Whole = Schema.NumberFromString.check(Schema.isInt());
export const Busy = Schema.TaggedStruct("busy", { at: Whole });
type Pass = Tool.Token<"check" | "other", number, typeof Busy.Type>;
interface Call {
  readonly token: Pass;
  readonly n: number;
  readonly key: Tool.Key;
}
class Receiver extends Context.Service<Receiver, (call: Call) => Effect.Effect<void, unknown>>()(
  "test/Receiver",
) {}

export const book = () => ({
  attempts: new Array<Call>(),
  quick: new Array<Tool.Key>(),
  steps: new Array<Program.Step["Service"]>(),
  work: new Map<string, Call>(),
});

type Book = ReturnType<typeof book>;
interface Options {
  readonly start?: (call: Call) => Effect.Effect<void, unknown>;
  readonly after?: Effect.Effect<void, string, Program.Step>;
  readonly answer?: Effect.Effect<void, string>;
  readonly parallel?: boolean;
  readonly changed?: number;
}

/** A fresh declaration and service for every life. Only the outside records survive. */
export const desk = (record: Book, options: Options = {}) => {
  const service = Receiver.of((call) =>
    Effect.gen(function* () {
      record.attempts.push(call);
      record.work.set(call.key, call);
      yield* options.start?.(call) ?? Effect.void;
    }),
  );
  const tool = <N extends "check" | "other">(name: N) =>
    Tool.deferred(name, {
      parameters: Whole,
      success: Whole,
      error: Busy,
      execute: (n, key, token) => Effect.flatMap(Receiver, (start) => start({ n, key, token })),
    });
  const Check = tool("check");
  const Other = tool("other");
  const Quick = Tool.make("quick", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (n, key) =>
      Effect.sync(() => {
        record.quick.push(key);
        return n;
      }),
  });
  const Input = Schema.Union([
    Ask,
    Add,
    Arm,
    Process.Timeout,
    Schema.Union([Check.answer, Other.answer]),
  ]);
  const program = Program.make("desk").pipe(
    Program.inputs(Input, function* (message) {
      record.steps.push(yield* Program.Step);
      switch (message._tag) {
        case "arm":
          yield* Process.startTimer(0);
          return;
        case "timeout":
          yield* Check(1);
          yield* Count.set(1);
          return;
        case "ask": {
          const n = yield* Quick(message.n);
          if (options.parallel) {
            yield* Effect.all([Check(n), Other(n + 1), Check(n + 2)], { concurrency: "unbounded" });
          } else {
            yield* Check(options.changed ?? n);
          }
          yield* Count.set(yield* Quick(n));
          yield* options.after ?? Effect.void;
          return;
        }
        case "add":
          yield* Count.update((total) => total + message.n);
          return;
        case "tool_answer": {
          const result = message.result;
          const delta = result._tag === "success" ? result.value : -result.error.at;
          yield* Count.update((total) => total + delta);
          yield* options.answer ?? Effect.void;
        }
      }
    }),
    Program.outputs(Schema.Int, function* () {
      return yield* Count;
    }),
  );
  const run = (input: Stream.Stream<typeof Input.Type | Program.Delivery<typeof Input.Type>>) =>
    input.pipe(program(), Stream.provideService(Receiver, service));
  return { Check, Other, Input, program, run, service, Receiver };
};

interface Host<I, S> {
  readonly Receiver: Context.Key<I, S>;
  readonly service: S;
  readonly program: Program.Plain;
}

/** Feed the same encoded deliveries as a host. The program's erased step needs only the receiver and the scope here. */
const closed = <A, E, I, S>(effect: Effect.Effect<A, E, unknown>, made: Host<I, S>) =>
  effect.pipe(
    Effect.updateContext((given: Context.Context<never>) =>
      Context.add(
        Context.merge(Context.makeUnsafe<unknown>(new Map()), given),
        made.Receiver,
        made.service,
      ),
    ),
  );

export const feed = <I, S>(
  made: Host<I, S>,
  opened: Opened,
  values: ReadonlyArray<unknown>,
  program: Program.Plain = made.program,
) =>
  closed(
    Effect.gen(function* () {
      const life = yield* bootLife(partsOf(program), { args: undefined, hasArgs: false }, opened, {
        self: { name: "desk", pid: Process.Pid.make("pid") },
        ready: Effect.void,
      });
      yield* life.recovered;
      yield* Stream.runDrain(life.pending);
      return yield* Effect.forEach(values, (value) =>
        Effect.map(life.handle(value), (shown) => ({ shown, cursor: life.cursor() })),
      );
    }),
    made,
  );

export const at = (calls: ReadonlyArray<Call>, index: number) => {
  const call = calls[index];
  if (call === undefined) throw new Error("missing attempt");
  return call;
};

/** The first pair wait until the next use returns. */
const reverse = Effect.gen(function* () {
  const first = yield* Deferred.make<void>();
  const second = yield* Deferred.make<void>();
  const ended: Array<number> = [];
  const start =
    (base: number) =>
    ({ n }: Call) =>
      Effect.gen(function* () {
        const index = n - base;
        if (index === 0) yield* Deferred.await(first);
        if (index === 1) yield* Deferred.await(second);
        ended.push(index);
        if (index === 2) yield* Deferred.succeed(second, undefined);
        if (index === 1) yield* Deferred.succeed(first, undefined);
      });
  return { start, ended };
});

const Frame = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({
      _tag: Schema.Literal("message"),
      msg: Schema.Struct({ _tag: Schema.String }),
    }),
  }),
);

/** Lose the process at a journal boundary. A write can fail before or just after reaching storage. */
export const stopped = (opened: Opened, tag: string, after: boolean) => {
  const log = logOf(opened);
  const journal = log.journal;
  return log.over({
    fenced: true,
    read: (...args) => journal.read(...args),
    append: (...args) => journal.append(...args),
    close: () => journal.close(),
    appendFenced: async (key, records, expected) => {
      const cut = records.some((text) =>
        Schema.decodeUnknownOption(Frame)(text).pipe(
          (option) => option._tag === "Some" && option.value.record.msg._tag === tag,
        ),
      );
      if (!cut || after) {
        const saved = await journal.appendFenced(key, records, expected);
        if (!cut) return saved;
      }
      throw new Error("cut");
    },
  });
};

/** The part of a line of the log these laws read: whether it confirms a delivery. */
const Line = Schema.fromJsonString(
  Schema.Struct({ record: Schema.Struct({ _tag: Schema.String }) }),
);

export const confirms = (text: string): boolean =>
  Option.exists(Schema.decodeUnknownOption(Line)(text), (line) => line.record._tag === "confirmed");

/** A text journal in memory that refuses, once, the append that carries the `nth` confirmation, and nothing else. */
export const losing = (nth: number): FencedJournal => {
  const memory = memoryText();
  let seen = 0;
  let refused = false;

  return {
    read: (stream, after) => memory.read(stream, after),
    fenced: true,
    append: (stream, records) => memory.append(stream, records),
    appendFenced: (stream, records, expected) => {
      const counted = records.filter(confirms).length;

      if (!refused && counted > 0 && seen + counted >= nth) {
        refused = true;

        return Promise.resolve({
          _tag: "journal_io",
          operation: "append",
          message: "lost",
          uncertain: false,
        });
      }

      seen += counted;

      return memory.appendFenced(stream, records, expected);
    },
    close: () => memory.close(),
  };
};

/** Run the same restart and cut laws on each journal. */
export const deferredLaws = <E>(openPlace: () => Effect.Effect<Opened, E, Scope.Scope>) => {
  const draw = { n: between(1, 999), delta: between(1, 50) };
  const check = { arbitrary: { runs: 10, seed: SEED } };
  for (const long of [false, true]) {
    it.effect.prop(
      `D2 property: distinct parallel uses keep their keys and tokens across wakes, ${long ? "maximum" : "short"} delivery`,
      draw,
      ({ n, delta }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* openPlace();
            const record = book();
            const gate = yield* reverse;
            const id = Program.DeliveryId.make(long ? "x".repeat(255) : "x");
            const first = desk(record, { parallel: true, start: gate.start(n) });
            const one = yield* live(first.run, opened, [
              Program.deliver(Ask.make({ n }), { id }),
              Add.make({ n: delta }),
            ]);
            expect(one.outputs).toEqual([n, n + delta]);
            expect(gate.ended).toEqual([2, 1, 0]);
            const calls = record.attempts.slice().sort((a, b) => a.n - b.n);
            expect(calls.map((c) => c.n)).toEqual([n, n + 1, n + 2]);
            expect(new Set(calls.map((c) => c.token.id)).size).toBe(3);
            const suffix = long ? record.quick[0]?.slice(6) : ":x";
            const keys = [record.quick[0], ...calls.map((c) => c.key), record.quick[1]];
            expect(keys).toEqual([1, 2, 3, 4, 5].map((i) => "tool-" + i + suffix));
            const next = desk(record);
            const answer = (i: number) =>
              Schema.decodeUnknownSync(next.Input)({
                _tag: "tool_answer",
                token: at(calls, i).token,
                result: { _tag: "success", value: String(i + 1) },
              });
            expect(
              (yield* live(next.run, opened, [answer(2), answer(0), answer(1)])).outputs,
            ).toEqual([n + delta + 3, n + delta + 4, n + delta + 6]);
            expect((yield* live(desk(record).run, opened, [])).outputs).toEqual([]);
            expect(record.quick.length).toBe(2);
            expect(record.attempts.slice(3).sort((a, b) => a.n - b.n)).toEqual(calls);
            expect(record.work.size).toBe(3);
            expect(record.steps.length).toBe(5);
          }),
        ),
      check,
    );
  }

  for (const source of ["request", "timer", "retry", "recovered", "parallel"]) {
    it.effect.prop(
      `D3 property: a listed failure starts a separate step after the ${source}`,
      draw,
      ({ n, delta }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* openPlace();
            const record = book();
            const busy = () => Effect.fail(Busy.make({ at: delta }));
            const timer = source === "timer";
            const retry = source === "retry";
            const recovered = source === "recovered";
            const parallel = source === "parallel";
            const one = yield* live(
              desk(record, {
                parallel,
                start: retry ? () => Effect.fail({ _tag: "busy", at: "unlisted" }) : busy,
                after: recovered ? Effect.die("cut") : Effect.void,
              }).run,
              opened,
              [timer ? Arm.make({}) : Ask.make({ n })],
            );
            const base = timer ? 1 : n;
            const outcomes = parallel ? [n - delta, n - 2 * delta, n - 3 * delta] : [base - delta];
            expect(one.outputs).toEqual(
              recovered ? [] : retry ? [n] : [...(timer ? [0] : []), base, ...outcomes],
            );
            const two = yield* live(desk(record, { start: busy }).run, opened, []);
            expect(two.outputs).toEqual(retry ? outcomes : recovered ? [n, ...outcomes] : []);
            expect((yield* live(desk(record).run, opened, [])).outputs).toEqual([]);
            expect(record.attempts.length).toBe(retry ? 2 : parallel ? 3 : 1);
            expect(new Set(record.steps.map((s) => s.id)).size).toBe(
              (timer ? 2 : 1) + outcomes.length,
            );
          }),
        ),
      check,
    );
  }

  for (const failure of ["defect", "interrupt", "mixed", "retry"]) {
    it.effect.prop(
      `D3 property: a ${failure} failure stops this life and leaves the hand-off to retry`,
      draw,
      ({ n }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* openPlace();
            const record = book();
            const retry = failure === "retry";
            if (retry) {
              const one = yield* live(
                desk(record, { start: () => Effect.fail("transient") }).run,
                opened,
                [Ask.make({ n })],
              );
              expect(one.outputs).toEqual([n]);
              expect(record.attempts.length).toBe(1);
            }
            const start = () =>
              failure === "interrupt"
                ? Effect.interrupt
                : failure === "mixed"
                  ? Effect.failCause(
                      Cause.combine(Cause.fail(Busy.make({ at: n })), Cause.die("boom")),
                    )
                  : Effect.die("boom");
            const failed = yield* live(
              desk(record, { start }).run,
              opened,
              retry ? [] : [Ask.make({ n })],
            );
            expect(Exit.isFailure(failed.exit)).toBe(true);
            expect(failed.outputs).toEqual([]);
            const result = yield* live(desk(record).run, opened, []);
            expect(result.outputs).toEqual(retry ? [] : [n]);
            expect(record.steps.length).toBe(retry ? 1 : 2);
            expect(record.attempts).toEqual(Array(retry ? 3 : 2).fill(at(record.attempts, 0)));
          }),
        ),
      check,
    );
  }

  for (const cut of [
    "before execute",
    "before return",
    "after return",
    "after admission",
    "inside answer",
    "after answer",
  ]) {
    it.effect.prop(
      `D4 property: recovery at a cut ${cut} keeps one job and stops resends on admission`,
      draw,
      ({ n, delta }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* openPlace();
            const record = book();
            const first = desk(record);
            const before = cut === "before execute";
            const during = cut === "before return";
            const after = cut === "after return";
            const requesting = before || during || after;
            const place = requesting
              ? stopped(opened, before ? "requested" : "returned", !during)
              : opened;
            const one = yield* live(first.run, place, [Ask.make({ n })]);
            expect(Exit.isFailure(one.exit)).toBe(requesting);
            expect(record.attempts.length).toBe(before ? 0 : 1);
            const two = yield* live(desk(record).run, opened, []);
            expect(two.outputs).toEqual(requesting ? [n] : []);
            const attempt = at(record.attempts, 0);
            expect(record.attempts).toEqual(Array(before ? 1 : 2).fill(attempt));
            const token = Schema.decodeUnknownSync(first.Check.token)(attempt.token);
            const admission = cut === "after admission";
            const inside = cut === "inside answer";
            const next = desk(record, { answer: inside ? Effect.die("cut") : Effect.void });
            const answered = yield* live(
              next.run,
              admission ? stopped(opened, "handoff_ok", true) : opened,
              [Tool.succeed(token, delta)],
            );
            expect(Exit.isFailure(answered.exit)).toBe(admission || inside);
            expect(answered.outputs).toEqual(admission || inside ? [] : [n + delta]);
            const last = yield* live(desk(record).run, opened, []);
            expect(last.outputs).toEqual(admission || inside ? [n + delta] : []);
            expect(record.attempts).toEqual(Array(before ? 2 : 3).fill(attempt));
            expect(record.work.size).toBe(1);
            expect(record.steps.length).toBe((requesting ? 2 : 1) + (inside ? 2 : 1));
            expect(record.quick.length).toBe(2);
          }),
        ),
      check,
    );
  }
  for (const source of ["input", "recovered", "timer", "second answer"]) {
    it.effect.prop(
      `D3 property: each confirmed output arrives before a local answer dies after ${source}`,
      draw,
      ({ n, delta }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const opened = yield* openPlace();
            const record = book();
            const start = () => Effect.fail(Busy.make({ at: delta }));
            let answers = 0;
            const second = source === "second answer";
            const timer = source === "timer";
            const replay = source === "recovered";
            const answer = Effect.suspend(() =>
              ++answers === (second ? 2 : 1) ? Effect.die("answer cut") : Effect.void,
            );
            const made = desk(record, { start, answer, parallel: second });
            const ask = Ask.make({ n });
            if (replay) {
              const cut = yield* live(
                desk(record, { start, after: Effect.die("request cut") }).run,
                opened,
                [ask],
              );
              expect(Exit.isFailure(cut.exit)).toBe(true);
            }
            const one = yield* live(made.run, opened, replay ? [] : [timer ? Arm.make({}) : ask]);
            expect(Exit.isFailure(one.exit)).toBe(true);
            expect(one.outputs).toEqual(timer ? [0, 1] : second ? [n, n - delta] : [n]);
            const two = yield* live(desk(record).run, opened, []);
            expect(two.outputs).toEqual(
              second ? [n - 2 * delta, n - 3 * delta] : [(timer ? 1 : n) - delta],
            );
            expect(record.attempts.length).toBe(second ? 3 : 1);
          }),
        ),
      check,
    );
  }
  it.effect.prop(
    `D3 property: a listed retry failure survives a later retry defect`,
    draw,
    ({ n, delta }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const record = book();
          const opened = yield* openPlace();
          yield* live(desk(record).run, opened, [Ask.make({ n }), Ask.make({ n: n + 1 })]);
          const retry = desk(record, {
            start: ({ n: value }) =>
              value === n ? Effect.fail(Busy.make({ at: delta })) : Effect.die("cut"),
          });
          const boot = yield* live(retry.run, opened, []);
          expect(Exit.isFailure(boot.exit)).toBe(true);
          expect(boot.outputs).toEqual([n + 1 - delta]);
          const recovered = yield* live(desk(record).run, opened, [Add.make({ n })]);
          expect(recovered.outputs).toEqual([2 * n + 1 - delta]);
          expect(record.attempts.map((call) => call.n)).toEqual([n, n + 1, n, n + 1, n + 1]);
        }),
      ),
    check,
  );
};
