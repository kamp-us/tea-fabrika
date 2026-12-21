import { expect, expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Exit, Layer, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { Journal, Process, Program, Tool } from "./index.ts";
import { deliverEncoded } from "./internal/delivery.ts";
import { storeFor } from "./internal/journal.ts";
import { cursorOf, logged } from "./internal/machine.ts";
import { partsOf } from "./internal/parts.ts";
import { bootLife } from "./internal/process.ts";
import { Add, Ask, at, book, Busy, desk } from "./laws/deferred.test-support.ts";
import { between, live, on, SEED, tracing } from "./laws/support.test-support.ts";
import { step } from "./ProgramTest.test-support.ts";

const draw = { n: between(1, 999), delta: between(1, 50) };
const check = { arbitrary: { runs: 10, seed: SEED } };
const open = () =>
  Effect.gen(function* () {
    const layer = Journal.layerMemory;
    return yield* Context.get(yield* Layer.build(layer), Journal).open("desk");
  });

/** Feed the same encoded deliveries as a host. The program's erased step needs only the receiver and the scope here. */
const closed = <A, E>(effect: Effect.Effect<A, E, unknown>, made: ReturnType<typeof desk>) =>
  effect.pipe(
    Effect.updateContext((given: Context.Context<never>) =>
      Context.add(
        Context.merge(Context.makeUnsafe<unknown>(new Map()), given),
        made.Receiver,
        made.service,
      ),
    ),
  );

const feed = (
  made: ReturnType<typeof desk>,
  opened: Effect.Success<ReturnType<typeof open>>,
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

it.effect.prop(
  "D5 property: only the first matching answer runs and ignored inbox entries advance the cursor",
  draw,
  ({ n, delta }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* open();
        const foreign = yield* open();
        const record = book();
        const other = book();
        const made = desk(record, { parallel: true });
        const ask = Program.deliver(Ask.make({ n }), { id: Program.DeliveryId.make("equal") });
        yield* live(made.run, opened, [ask]);
        yield* live(desk(other).run, foreign, [ask]);
        const calls = record.attempts.slice().sort((a, b) => a.n - b.n);
        const token = Schema.decodeUnknownSync(made.Check.token)(at(calls, 0).token);
        const answer = Tool.succeed(token, delta);
        const json = Schema.encodeSync(Schema.toCodecJson(made.Check.answer))(answer);
        const send = (body: Schema.Json, inbox: number) =>
          deliverEncoded(body, { metadata: {}, id: "entry-" + inbox, inbox });
        const forged = (id: string, tool: string, inbox: number, value = String(delta)) =>
          send(
            { _tag: "tool_answer", token: { id, tool }, result: { _tag: "success", value } },
            inbox,
          );
        const bad = yield* Effect.exit(feed(made, opened, [forged(token.id, "check", 1, "bad")]));
        expect(Exit.isFailure(bad)).toBe(true);
        const events = yield* feed(made, opened, [
          forged(SecureRandom.uuidV4Unsafe(), "check", 1),
          forged(at(other.attempts, 0).token.id, "check", 2),
          forged(token.id, "other", 3),
          send(json, 4),
          send(json, 5),
          send(
            Schema.encodeSync(Schema.toCodecJson(made.Check.answer))(
              Tool.fail(token, Busy.make({ at: n })),
            ),
            6,
          ),
          send(Add.make({ n: delta }), 7),
        ]);
        expect(events.map((e) => e.cursor)).toEqual([1, 2, 3, 4, 5, 6, 7]);
        expect(events.flatMap((e) => e.shown)).toEqual([
          { _tag: "shown", answers: "entry-4", value: n + delta },
          { _tag: "shown", answers: "entry-7", value: n + delta * 2 },
        ]);
        expect(record.steps.length).toBe(3);
        const read = logged.state.safeParse(yield* Effect.promise(() => storeFor(opened).load()));
        expect(read.success && cursorOf(read.data)).toBe(7);
        const sent = record.attempts.length;
        yield* live(desk(record).run, opened, [answer]);
        expect(record.steps.length).toBe(3);
        expect(record.attempts.slice(sent).sort((a, b) => a.n - b.n)).toEqual(calls.slice(1));
      }),
    ),
  check,
);

for (const kind of ["delivered", "encoded", "typed"]) {
  it.effect.prop(
    `D6 property: a ${kind} answer links to the requesting step across lives and keeps its own delivery`,
    draw,
    ({ n, delta }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const record = book();
          const opened = yield* open();
          const trace = tracing();
          const made = desk(record);
          yield* live(made.run, opened, [Ask.make({ n })], trace);
          const token = Schema.decodeUnknownSync(made.Check.token)(at(record.attempts, 0).token);
          const reply = Tool.fail(token, Busy.make({ at: delta }));
          const id = Program.DeliveryId.make("reply-" + n);
          const metadata = { n };
          const link = { traceId: "f".repeat(32), spanId: "a".repeat(16) };
          if (kind === "encoded") {
            const json = Schema.encodeSync(Schema.toCodecJson(made.Check.answer))(reply);
            yield* feed(made, opened, [
              deliverEncoded(json, { id, metadata, link, inbox: 1 }),
            ]).pipe(Effect.withTracer(trace.tracer));
          } else {
            const typed = kind === "typed";
            const next = desk(record, { answer: typed ? Effect.fail("refused") : Effect.void });
            const life = yield* live(
              next.run,
              opened,
              [Program.deliver(reply, { id, metadata }), Add.make({ n })],
              trace,
            );
            expect(life.outputs).toEqual(typed ? [2 * n] : [n - delta, 2 * n - delta]);
            expect(life.heard.length).toBe(typed ? 1 : 0);
          }
          expect(record.steps[1]).toEqual({ id, metadata });
          const [request, answer] = trace.spans().filter((span) => span.name === "program.step");
          expect(request).toBeDefined();
          expect(answer?.links.toSorted()).toEqual(
            [request?.spanId, ...(kind === "encoded" ? [link.spanId] : [])].sort(),
          );
          expect(
            trace
              .spans()
              .filter((span) => span.name === "check")
              .map((span) => span.parent),
          ).toEqual([request?.spanId, request?.spanId]);
          expect((yield* live(desk(record).run, opened, [])).outputs).toEqual([]);
          expect(record.attempts.length).toBe(2);
        }),
      ),
    check,
  );
}

it.effect.prop(
  "D4 property: an annotated answer still needs its receiver to retry on a cold run",
  draw,
  ({ n }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* open();
        const record = book();
        yield* live(desk(record).run, opened, [Ask.make({ n })]);
        const made = desk(record);
        const documented = made.Check.answer.annotate({ description: "Result for this check" });
        const program = Program.make("desk").pipe(Program.inputs(documented, () => Effect.void));
        const wake = Stream.empty.pipe(program(), Stream.runDrain);
        expectTypeOf<Effect.Services<typeof wake>>().toEqualTypeOf<
          Journal | typeof made.Receiver.Identifier
        >();
        yield* wake.pipe(
          Effect.provide(on(opened)),
          Effect.provideService(made.Receiver, made.service),
        );
        expect(record.attempts).toEqual(Array(2).fill(at(record.attempts, 0)));
        expect(record.steps).toHaveLength(1);
      }),
    ),
  check,
);

it.effect.prop(
  "D7 property: declarations are local and required, and bad parameters stop the use before outside work",
  draw,
  ({ n, delta }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* open();
        const record = book();
        const made = desk(record);
        const ask = Ask.make({ n });
        const other = desk(book());
        const alone = yield* step(made.program, ask).pipe(
          Effect.provideService(made.Receiver, made.service),
        );
        expect(Exit.isSuccess(alone.exit)).toBe(true);
        expect(record.attempts.length).toBe(1);
        const bad = desk(record, { changed: n + 0.5 });
        const invalid = yield* step(bad.program, ask).pipe(
          Effect.provideService(bad.Receiver, bad.service),
        );
        expect(Exit.isFailure(invalid.exit)).toBe(true);
        const duplicate = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Ask, made.Check.answer, other.Check.answer]), () =>
            made.Check(n),
          ),
        );
        const unbound = Program.make("desk").pipe(
          Program.inputs(Schema.Union([Ask, other.Check.answer]), () => made.Check(n)),
        );
        for (const problem of [duplicate, unbound]) {
          const out = yield* step(problem, ask).pipe(
            Effect.provideService(made.Receiver, made.service),
          );
          expect(Exit.isFailure(out.exit)).toBe(true);
        }
        expect(record.attempts.length).toBe(1);
        const first = desk(record, { after: Effect.die("cut") });
        expect(Exit.isFailure((yield* live(first.run, opened, [ask])).exit)).toBe(true);
        const changed = desk(record, { changed: n + delta });
        expect(Exit.isFailure((yield* live(changed.run, opened, [])).exit)).toBe(true);
        expect(record.attempts.length).toBe(2);
        const clean = yield* open();
        yield* live(made.run, clean, [ask]);
        const missing = Program.make("desk").pipe(Program.inputs(Ask, () => Effect.void));
        expect(Exit.isFailure((yield* live(missing(), clean, [])).exit)).toBe(true);
        const calls: Array<string> = [];
        const renamed = Tool.deferred("check", {
          parameters: Schema.Boolean,
          execute: () =>
            Effect.sync(() => {
              calls.push("sent");
            }),
        });
        const changedType = Program.make("desk").pipe(
          Program.inputs(renamed.answer, () => Effect.void),
        );
        expect(Exit.isFailure((yield* live(changedType(), clean, [])).exit)).toBe(true);
        expect(calls).toEqual([]);
        const only = Program.make("desk").pipe(
          Program.inputs(made.Check.answer, () => Effect.void),
        );
        yield* Stream.empty.pipe(
          only(),
          Stream.runDrain,
          Effect.provide(on(clean)),
          Effect.provideService(made.Receiver, made.service),
        );
        expect(record.attempts.length).toBe(4);
      }),
    ),
  check,
);

it.effect.prop(
  "D7 property: defaults transport a void answer, an outside use dies, and quick journals open unchanged",
  draw,
  ({ n }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const tokens: Array<Tool.Token<"default", void, never>> = [];
        const Default = Tool.deferred("default", {
          parameters: Schema.Int,
          execute: (_value, _key, token) =>
            Effect.sync(() => {
              tokens.push(token);
            }),
        });
        const outside = yield* Effect.exit(Default(n)).pipe(
          Effect.updateContext((_given: Context.Context<never>) =>
            Context.makeUnsafe<Program.Listed<typeof Default.answer.Type>>(new Map()),
          ),
        );
        expect(Exit.isFailure(outside)).toBe(true);
        expect(tokens).toEqual([]);
        const quick = Tool.make("quick", { parameters: Schema.Int, execute: () => Effect.void });
        const legacy = Program.make("legacy").pipe(Program.inputs(Ask, (ask) => quick(ask.n)));
        const opened = yield* open();
        yield* live(legacy(), opened, [Ask.make({ n })]);
        const answers: Array<void> = [];
        const modern = Program.make("legacy").pipe(
          Program.inputs(Schema.Union([Ask, Default.answer]), function* (message) {
            if (message._tag === "ask") return yield* Default(message.n);
            if (message.result._tag === "success") answers.push(message.result.value);
          }),
        );
        yield* live(modern(), opened, [Ask.make({ n })]);
        const token = Schema.decodeUnknownSync(Default.token)(tokens[0]);
        expect(Object.keys(token).sort()).toEqual(["id", "tool"]);
        yield* live(modern(), opened, [Tool.succeed(token, undefined)]);
        expect(answers).toEqual([undefined]);
      }),
    ),
  check,
);

it.effect.prop(
  "D7 property: an ordinary tool_answer input still runs without a deferred declaration",
  draw,
  ({ n }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const Plain = Schema.TaggedStruct("tool_answer", {
          token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
          n: Schema.Int,
        });
        const seen: Array<number> = [];
        const program = Program.make("plain").pipe(
          Program.inputs(Plain, (message) =>
            Effect.sync(() => {
              seen.push(message.n);
            }),
          ),
        );
        yield* live(program(), yield* open(), [
          Plain.make({ token: { tool: "check", id: SecureRandom.uuidV4Unsafe() }, n }),
        ]);
        expect(seen).toEqual([n]);
      }),
    ),
  check,
);

for (const mismatch of ["missing", "unreadable"]) {
  it.effect.prop(
    `D7 property: ${mismatch} later tool prevents all earlier retries`,
    draw,
    ({ n }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open();
          const record = book();
          const made = desk(record);
          const original = Program.make("desk").pipe(
            Program.inputs(made.Input, function* () {
              yield* made.Check(n);
              yield* made.Other(n);
            }),
          );
          yield* Stream.make(Ask.make({ n })).pipe(
            original(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(made.Receiver, made.service),
          );
          expect(record.attempts.map((a) => a.token.tool)).toEqual(["check", "other"]);
          const broken = Tool.deferred("other", {
            parameters: Schema.Boolean,
            execute: () => Effect.die("wrong parameters"),
          });
          const schema =
            mismatch === "missing"
              ? made.Check.answer
              : Schema.Union([made.Check.answer, broken.answer]);
          const next = Program.make("desk").pipe(Program.inputs(schema, () => Effect.void));
          const exit = yield* Stream.empty.pipe(
            next(),
            Stream.runDrain,
            Effect.provide(on(opened)),
            Effect.provideService(made.Receiver, made.service),
            Effect.exit,
          );
          expect(Exit.isFailure(exit)).toBe(true);
          expect(record.attempts.length).toBe(2);
        }),
      ),
    check,
  );
}

for (const source of ["plain", "encoded", "malformed"]) {
  it.effect.prop(
    `D5 property: ${source} lookalike beside a listed answer keeps its own meaning`,
    draw,
    ({ n }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* open();
          const record = book();
          const made = desk(record);
          const Plain = Schema.TaggedStruct("tool_answer", {
            token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
            n: Schema.Int,
            result: Schema.optionalKey(Schema.Json),
          });
          const seen: Array<number> = [];
          const program = Program.make("desk").pipe(
            Program.inputs(Schema.Union([made.Check.answer, Plain]), (message) =>
              Effect.sync(() => {
                if ("n" in message) seen.push(message.n);
              }),
            ),
          );
          yield* live(made.run, opened, [Ask.make({ n })]);
          const token = at(record.attempts, 0).token;
          const ordinary = Plain.make({
            token: { tool: "another", id: SecureRandom.uuidV4Unsafe() },
            n,
          });
          if (source === "plain") {
            yield* Stream.make(
              ordinary,
              Plain.make({
                token: ordinary.token,
                n: n + 1,
                result: { _tag: "success", value: n },
              }),
            ).pipe(
              program(),
              Stream.runDrain,
              Effect.provide(on(opened)),
              Effect.provideService(made.Receiver, made.service),
            );
          } else {
            const body =
              source === "encoded"
                ? Plain.make({ token, n })
                : Plain.make({ token, n, result: { _tag: "success", value: "wrong" } });
            const value = deliverEncoded(body, { id: "delivery", inbox: 1, metadata: {} });
            const out = yield* Effect.exit(feed(made, opened, [value], program));
            if (source === "malformed") {
              expect(Exit.isFailure(out)).toBe(true);
              expect(seen).toEqual([]);
              return;
            }
            expect(Exit.isSuccess(out) && out.value[0]?.cursor).toBe(1);
          }
          expect(seen).toEqual(source === "plain" ? [n, n + 1] : [n]);
          yield* live(made.run, opened, []);
          expect(record.attempts.length).toBe(3);
        }),
      ),
    check,
  );
}
