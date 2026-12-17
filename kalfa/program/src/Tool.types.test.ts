// U9, the types of a tool: what a use is, what `execute` gets, which schemas a tool takes, and what a step that uses one adds to its program. They
// are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path, in the form of
// `Program.types.test.ts`: the lines that must compile are in helpers, and each line that must not compile sits in a thunk the helper never
// calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused directive. The tools are
// made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Schema, Stream } from "effect";

import { type Journal, Program, Tool } from "./index.ts";
import { type Stepped, step } from "./ProgramTest.test-support.ts";

class Comment extends Schema.Class<Comment, { readonly brand: unique symbol }>("Comment")({
  id: Schema.Int,
}) {}

class ThreadLocked extends Schema.TaggedError<ThreadLocked, { readonly brand: unique symbol }>()(
  "ThreadLocked",
  {
    thread: Schema.String,
  },
) {}

class Conversation extends Context.Service<
  Conversation,
  {
    readonly post: (
      thread: string,
      text: string,
      key: Tool.Key,
    ) => Effect.Effect<Comment, ThreadLocked>;
  }
>()("test/Conversation") {}

/** A service a schema may need, which a saved answer must not. */
interface Needs {
  readonly needs: true;
}

/** A schema that needs a service to decode, and one that needs it to encode. */
type Decodes = Schema.Codec<string, string, Needs, never>;

type Encodes = Schema.Codec<string, string, never, Needs>;

const PostReply = Tool.make("PostReply", {
  parameters: Schema.Struct({ thread: Schema.String, text: Schema.String }),
  success: Comment,
  error: ThreadLocked,
  execute: ({ thread, text }, key) =>
    Effect.flatMap(Effect.service(Conversation), (found) => found.post(thread, text, key)),
});

const Ask = Schema.TaggedStruct("ask", { thread: Schema.String, text: Schema.String });

// U9. Plant: type `execute`'s key as `string`, and the key line is red; let `R` carry an internal service, and the first line is red.
const toolTypes = () => {
  const use = PostReply({ thread: "t1", text: "hi" });

  expectTypeOf(use).toEqualTypeOf<Effect.Effect<Comment, ThreadLocked, Conversation>>();
  expectTypeOf(PostReply.name).toEqualTypeOf<"PostReply">();

  Tool.make("Keyed", {
    parameters: Schema.Struct({}),
    execute: (_params, key) => {
      expectTypeOf(key).toEqualTypeOf<Tool.Key>();

      return Effect.void;
    },
  });

  // @ts-expect-error a parameter missing
  const missing = () => PostReply({ thread: "t1" });
  // @ts-expect-error a parameter of another type
  const wrong = () => PostReply({ thread: "t1", text: 1 });
  // @ts-expect-error a key is not any text
  const plainKey = (): Tool.Key => "tool-1:press";

  const needy = (needs: Decodes) =>
    Tool.make("Needy", {
      // @ts-expect-error a parameters schema that needs a service to decode
      parameters: needs,
      execute: () => Effect.void,
    });

  const needySuccess = (needs: Encodes) =>
    Tool.make("Needy", {
      parameters: Schema.Struct({}),
      // @ts-expect-error a success schema that needs a service to encode
      success: needs,
      execute: () => Effect.succeed(""),
    });

  return [missing, wrong, plainKey, needy, needySuccess];
};

/** A step that uses the tool: its program needs `Conversation` and its steps fail with `ThreadLocked`. */
const helper = Program.make("helper").pipe(
  Program.inputs(Ask, function* (ask) {
    yield* PostReply({ thread: ask.thread, text: ask.text });
  }),
);

const stepTypes = () => {
  const stream = Stream.make(Ask.make({ thread: "t1", text: "hi" })).pipe(helper());
  const alone = step(helper, Ask.make({ thread: "t1", text: "hi" }));

  expectTypeOf<Stream.Services<typeof stream>>().toEqualTypeOf<Conversation | Journal>();
  expectTypeOf(alone).toEqualTypeOf<Effect.Effect<Stepped<ThreadLocked>, never, Conversation>>();
};

it("U9 type: a tool use is Effect<Success, Error, Requirements>: its parameters are checked, `execute` gets a Tool.Key, a schema that needs a service does not compile, and a step that yields it adds its service to the run's requirements and its error to the step's errors", () => {
  expectTypeOf(toolTypes).toBeFunction();
  expectTypeOf(stepTypes).toBeFunction();
});
