// T12 (the plan's T1 for `step`) and A2's type line: what one step alone accepts at compile time and what it requires. They are checked by the
// compiler (`tsc`, and the root `typecheck`); each line that must not compile sits in a thunk the helper never calls, with its `@ts-expect-error`
// above it, so a refusal that stops being a compile error fails `tsc` as an unused directive. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { Console, Effect, Schema } from "effect";
import { HttpClient } from "effect/http";

import { Program, State } from "./index.ts";
import { type Stepped, step } from "./ProgramTest.test-support.ts";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

const octocat = Lookup.make({ user: "octocat" });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const Label = State.make("label", { schema: Schema.String, defaultValue: () => "" });

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

/** Two states, each with a value of its type. */
const both = [
  [Seen, 3],
  [Label, "x"],
] as const;

/** Two states, the second with a value of the first one's type. */
const crossedPairs = [
  [Seen, 3],
  [Label, 3],
] as const;

class No extends Schema.TaggedError<No, { readonly brand: unique symbol }>()("No", {}) {}

const failing = Program.make("failing").pipe(
  Program.inputs(Schema.Finite, function* (by) {
    yield* Seen.update((n) => n + by);

    return yield* new No();
  }),
);

const withArgs = Program.make("with-args", { args: Schema.Struct({ size: Schema.Finite }) }).pipe(
  Program.inputs(Schema.Finite, function* (by, given) {
    yield* Seen.update((n) => n + by + given.args.size);
  }),
);

// T12. Plant: type `message` as `unknown`, and the message line compiles; leave `R` whole, and the requirement line is red; drop the pairs'
// check, and the value line compiles.
const stepTypes = () => {
  const ran = step(github, Lookup.make({ user: "octocat" }), { states: [[Seen, 3]] });
  const two = step(github, octocat, { states: both });
  const sized = step(withArgs, 1, { args: { size: 2 } });
  const failed = step(failing, 1);

  // A2: the step's own services, and no journal, no state and no write.
  expectTypeOf<Effect.Services<typeof ran>>().toEqualTypeOf<HttpClient.HttpClient>();
  expectTypeOf<Effect.Services<typeof two>>().toEqualTypeOf<HttpClient.HttpClient>();
  expectTypeOf<Effect.Error<typeof ran>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<typeof sized>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Success<typeof failed>>().toEqualTypeOf<Stepped<No>>();

  // @ts-expect-error a message that is not the program's input
  const wrongMessage = () => step(github, { user: "octocat" });
  const wrongValue = () =>
    // @ts-expect-error a value that is not its state's type
    step(github, Lookup.make({ user: "octocat" }), { states: [[Seen, "x"]] });
  // @ts-expect-error a value of another state's type, beside a right one
  const crossed = () => step(github, octocat, { states: crossedPairs });
  // @ts-expect-error a program with args, run with none
  const noArgs = () => step(withArgs, 1);
  // @ts-expect-error a program with no args, handed some
  const extraArgs = () => step(failing, 1, { args: { size: 2 } });

  return [wrongMessage, wrongValue, crossed, noArgs, extraArgs];
};

it("T12 type: one step alone takes only the program's input, values of each state's own type, and the args exactly when the program declares them; it requires the step's services and no journal, state or write, and its exit carries the step's errors", () => {
  expectTypeOf(stepTypes).toBeFunction();
});
