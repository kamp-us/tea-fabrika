/** T10. Each `@ts-expect-error` is a mistake that does not compile. What a newcomer sees is in `errors/OUTPUT.md`. */
import { Process, Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";

const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const service = { role: "x", operation: "ask", path: [], version: "1", input: Schema.Struct({}), answer: Schema.Int, events: {} } as const;
class Ask extends Program.Service<Ask, Program.Provider<typeof service>>()("lab/types/Ask") {}
const base = {
  args: {},
  events: { did: Schema.Struct({ n: Schema.Int }) },
  outputs: { total: Schema.Int },
  startup: { actions: [] },
  inputs: { add: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
} as const;
const declaration = Program.make("counter", { ...base, needs: [] });
const outputs = () => Effect.map(total, (total) => ({ total }));

Program.implement(declaration, {
  inputs: { add: () => Effect.void },
  // @ts-expect-error read-only code cannot write
  outputs: () => Effect.as(total.set(1), { total: 1 }),
});

Program.implement(declaration, {
  outputs,
  inputs: {
    // @ts-expect-error a service that `needs` does not list
    add: () => Effect.gen(function* () { yield* (yield* Ask).call({}); }),
  },
});

// @ts-expect-error a timer in a program with no `timeout` handler
Program.implement(declaration, {
  outputs,
  inputs: {
    add: () => Effect.asVoid(Process.startTimer("1 second")),
  },
});

// @ts-expect-error an input with no handler
Program.implement(declaration, { outputs, inputs: {} });

// @ts-expect-error an event with the wrong data
Program.emit(declaration, "did", { n: "one" });

/** A library cannot name a state for its caller: the caller must write `State.make("literal", ...)` itself. */
export const named = <const N extends string>(name: N) =>
  // @ts-expect-error a state's name must be one literal word
  State.make(`${name}/next`, { schema: Schema.Int, defaultValue: () => 0 });

// Two states of one name and two types: found where the pair is bound, as a program that cannot be called.
const other = State.make("total", { schema: Schema.String, defaultValue: () => "" });
const clash = Program.implement(declaration, { outputs, inputs: { add: () => other.set("x") } });
const bound = Program.bind({ declaration, implementation: clash });
if (bound._tag === "Success") {
  // @ts-expect-error two states are named total
  bound.success();
}

/** The errors of a step are typed on the program. Nothing gives them to whoever sent the message. */
class No extends Schema.TaggedError<No>()("No", {}) {}
export const failing = Program.bind({
  declaration,
  implementation: Program.implement(declaration, { outputs, inputs: { add: () => Effect.fail(new No()) } }),
});
