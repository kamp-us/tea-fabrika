import { Process, Program, State } from "@kalfa/program";

const { Schema } = Program;

/** Which program or running process to inspect. A call names exactly one. */
export const Target = Schema.Struct({
  program: Schema.optionalKey(Schema.NonEmptyString),
  process: Schema.optionalKey(Process.Name),
});
export type Target = typeof Target.Type;
type Json = typeof Schema.Json.Type;

/** Answers `deps` and `help` for the caller of the current step. Its host binds it and checks the caller's read access. */
export class Inspector extends Program.Service<
  Inspector,
  {
    readonly deps: (target: Target, metadata: Program.Metadata) => Program.Effect<Json>;
    readonly help: (target: Target, metadata: Program.Metadata) => Program.Effect<Json>;
  }
>()("@kalfa/os/Inspector") {}

const Answer = State.make("inspect", {
  schema: Schema.NullOr(Schema.Json),
  defaultValue: () => null,
});
const Ask = Schema.Struct({ _tag: Schema.Literal("@wake") });

/** `deps --program p` lists each use of p, one row per path. */
export const deps = Program.make("deps", { args: Target }).pipe(
  Program.inputs(Ask, function* (_, { args }) {
    const { metadata } = yield* Program.Step;
    yield* Answer.set(yield* (yield* Inspector).deps(args, metadata));
  }),
  Program.outputs(Schema.NullOr(Schema.Json), function* () {
    return yield* Answer;
  }),
);

/** `help --program p` or `help --process @t` describes it and lists each role its caller supplies once. */
export const help = Program.make("help", { args: Target }).pipe(
  Program.inputs(Ask, function* (_, { args }) {
    const { metadata } = yield* Program.Step;
    yield* Answer.set(yield* (yield* Inspector).help(args, metadata));
  }),
  Program.outputs(Schema.NullOr(Schema.Json), function* () {
    return yield* Answer;
  }),
);
