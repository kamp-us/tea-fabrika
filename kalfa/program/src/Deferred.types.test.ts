import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Schema, Stream } from "effect";

import { type Journal, Program, Tool } from "./index.ts";

class Checks extends Context.Service<
  Checks,
  { start: (head: string) => Effect.Effect<void, number> }
>()("test/Checks") {}

const Ask = Schema.TaggedStruct("ask", { head: Schema.String });
const Busy = Schema.TaggedStruct("busy", { at: Schema.Int });
const Check = Tool.deferred("check", {
  parameters: Ask,
  success: Schema.Boolean,
  error: Busy,
  execute: ({ head }, key, token) => {
    expectTypeOf(key).toEqualTypeOf<Tool.Key>();
    expectTypeOf(token).toEqualTypeOf<Tool.Token<"check", boolean, typeof Busy.Type>>();
    return Effect.flatMap(Checks, (service) => service.start(head));
  },
});
const Other = Tool.deferred("other", { parameters: Schema.String, execute: () => Effect.void });

const types = (
  token: typeof Check.token.Type,
  other: typeof Other.token.Type,
  needs: Schema.Codec<string, string, Checks, Checks>,
) => {
  type Answer = typeof Check.answer.Type;
  const ask = Ask.make({ head: "main" });
  const use = Check(ask);
  expectTypeOf(use).toEqualTypeOf<Effect.Effect<void, never, Checks | Program.Listed<Answer>>>();
  expectTypeOf(Tool.succeed(token, true)).toMatchTypeOf<Answer>();
  expectTypeOf(Tool.fail(token, Busy.make({ at: 1 }))).toMatchTypeOf<Answer>();
  expectTypeOf(Tool.succeed(other, undefined)).toMatchTypeOf<typeof Other.answer.Type>();
  const listed = Program.make("listed").pipe(
    Program.inputs(Schema.Union([Ask, Check.answer]), () => use),
  );
  const missing = Program.make("missing").pipe(
    Program.inputs(Schema.Union([Ask, Other.answer]), () => use),
  );
  const cold = Stream.empty.pipe(listed());
  const short = Stream.empty.pipe(missing());
  const only = Program.make("cold").pipe(Program.inputs(Check.answer, () => Effect.void));
  const nested = Program.make("nested").pipe(
    Program.inputs(Schema.Union([Ask, Schema.Union([Check.answer, Other.answer])]), function* () {
      yield* Effect.void;
    }),
  );
  const described = Check.answer.annotate({ description: "Result for this check" });
  const twice = described.pipe(Schema.annotate({ title: "Result" }));
  const union = Schema.Union([Ask, Schema.Union([twice, Other.answer])]).annotate({
    title: "Inbox",
  });
  const annotated = Program.make("annotated").pipe(Program.inputs(twice, () => Effect.void));
  const grouped = Program.make("grouped").pipe(Program.inputs(union, () => Effect.void));
  const encoded = Program.make("encoded").pipe(
    Program.inputs(Schema.toCodecJson(union), () => Effect.void),
  );
  const composed = Program.make("composed").pipe(
    Program.inputs(Schema.Unknown.pipe(Schema.decodeTo(described)), () => Effect.void),
  );
  const discarded = Program.make("discarded").pipe(
    Program.inputs(described.pipe(Schema.decodeTo(Schema.Unknown)), () => Effect.void),
  );
  const ordinary = Stream.empty.pipe(discarded());
  expectTypeOf<Stream.Services<typeof ordinary>>().toEqualTypeOf<Journal>();
  expectTypeOf(twice).toMatchTypeOf<Schema.Codec<Answer, unknown>>();
  const afterTwo = Stream.empty.pipe(annotated());
  const inUnion = Stream.empty.pipe(grouped());
  const asJson = Stream.empty.pipe(encoded());
  const decoded = Stream.empty.pipe(composed());
  expectTypeOf<Stream.Services<typeof afterTwo>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof inUnion>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof asJson>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof decoded>>().toEqualTypeOf<Journal | Checks>();
  const alone = Stream.empty.pipe(only());
  const joined = Stream.empty.pipe(nested());
  expectTypeOf<Stream.Services<typeof alone>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof joined>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof cold>>().toEqualTypeOf<Journal | Checks>();
  expectTypeOf<Stream.Services<typeof short>>().toEqualTypeOf<
    Journal | Checks | Program.Listed<Answer>
  >();
  // @ts-expect-error a different tool's answer
  const wrong = (): Answer => Tool.succeed(other, undefined);
  // @ts-expect-error no string result
  const badSuccess = () => Tool.succeed(token, "ok");
  // @ts-expect-error no number error
  const badError = () => Tool.fail(token, 1);
  // @ts-expect-error no error by default
  const none = () => Tool.fail(other, "busy");
  // @ts-expect-error the wire fields alone are not a typed token
  const raw = () => Tool.succeed({ tool: "check", id: token.id }, true);
  // @ts-expect-error no head
  const badParams = () => Check({});
  // @ts-expect-error parameters must save without services
  const params = () => Tool.deferred("needs", { parameters: needs, execute: () => Effect.void });
  const success = () =>
    // @ts-expect-error success must save without services
    Tool.deferred("needs", { parameters: Ask, success: needs, execute: () => Effect.void });
  const failure = () =>
    // @ts-expect-error failure must save without services
    Tool.deferred("needs", { parameters: Ask, error: needs, execute: () => Effect.void });
  return [wrong, badSuccess, badError, none, raw, badParams, params, success, failure];
};

it("D1 type: a deferred use lists its exact answer and keeps the service on a cold run", () => {
  expectTypeOf(types).toBeFunction();
});
