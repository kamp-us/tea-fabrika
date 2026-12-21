import { Process, Program, State } from "@kalfa/program";

const Last = State.make("last", {
  schema: Process.Name,
  defaultValue: () => Process.Name.make("empty"),
});
export const remember = Program.make("remember").pipe(
  Program.inputs(Process.Name, (name) => Last.set(name)),
  Program.outputs(Process.Name, function* () {
    return yield* Last;
  }),
);

const Started = State.make("started", {
  schema: Process.StartAnswer,
  defaultValue: () => Process.StartAnswer.make({ _tag: "already_present" }),
});
export const root = Program.make("root").pipe(
  Program.inputs(Process.Name, function* (name) {
    yield* Started.set(yield* Process.startChild({ name, program: remember }));
  }),
  Program.outputs(Process.StartAnswer, function* () {
    return yield* Started;
  }),
);
