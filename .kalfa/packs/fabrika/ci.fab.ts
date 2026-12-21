import { Program, Tool } from "@kalfa/program";

const { Schema } = Program;
const Commit = Schema.NonEmptyString.annotate({ identifier: "commit" });
const CommitBody = Schema.Struct({ commit: Commit });
const events = {
  passed: CommitBody,
  failed: Schema.Struct({ why: Schema.NonEmptyString }),
  canceled: Schema.Struct({ account: Schema.NonEmptyString.annotate({ identifier: "account" }) }),
};
const observations = { ...events, unchecked: CommitBody };
const request = {
  role: "ci",
  path: [],
  version: "1",
  input: Schema.Struct({ commit: Commit, id: Program.DeliveryId }),
} as const;
export const observe = {
  ...request,
  operation: "observe",
  events: observations,
  answer: Schema.TaggedUnion({
    passed: events.passed.fields,
    failed: events.failed.fields,
    canceled: events.canceled.fields,
    unchecked: observations.unchecked.fields,
  }),
} as const;
export const check = {
  ...request,
  operation: "check",
  events,
  answer: Schema.TaggedUnion({
    passed: events.passed.fields,
    failed: events.failed.fields,
    canceled: events.canceled.fields,
  }),
} as const;
export class Observe extends Program.Service<Observe, Program.Provider<typeof observe>>()(
  "@kalfa/fabrika/ci/Observe",
) {}
export class Check extends Program.Service<Check, Program.Provider<typeof check>>()(
  "@kalfa/fabrika/ci/Check",
) {}

export const declaration = Program.make("ci", {
  args: {},
  inputs: {
    observe: CommitBody.annotate({ actions: ["observe"] }),
    check: CommitBody.annotate({ actions: ["check"] }),
  },
  events: observations,
  outputs: {},
  startup: { actions: [] },
  needs: [
    { service: Observe, contract: observe },
    { service: Check, contract: check },
  ],
});

const inspect = Tool.make("ci.observe", {
  parameters: observe.input,
  success: observe.answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* Observe).call(input);
    }),
});
const requestCheck = Tool.make("ci.check", {
  parameters: check.input,
  success: check.answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* Check).call(input);
    }),
});

export const implementation = Program.implement(declaration, {
  inputs: {
    observe: ({ commit }) =>
      Program.gen(function* () {
        yield* inspect({ commit, id: (yield* Program.Step).id });
      }),
    check: ({ commit }) =>
      Program.gen(function* () {
        yield* requestCheck({ commit, id: (yield* Program.Step).id });
      }),
  },
});
