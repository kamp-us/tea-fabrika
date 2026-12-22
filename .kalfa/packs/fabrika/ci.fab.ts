import { Program, Tool } from "@kalfa/program";

const { Schema } = Program;
// A full commit id, as git prints it. The pack depends on the program package alone, so the form is written here.
const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).annotate({
  identifier: "commit",
});
// Null means the host could not say who canceled.
const Account = Schema.NullOr(Schema.NonEmptyString).annotate({ identifier: "account" });
const CommitBody = Schema.Struct({ commit: Commit });
/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);
const exits = /^[A-Za-z0-9][\w.-]* exit -?\d+(?:, [A-Za-z0-9][\w.-]* exit -?\d+)*$/u;
/**
 * The names of the failed jobs. A `why` opens with each job's name and exit, then an empty line, then the ends of their logs. Only that first
 * part is read, and only when all of it is names and exits, so no log text can reach a room.
 */
const failedJobs = (why: string) => {
  const head = why.split("\n\n", 1)[0]!;
  return exits.test(head) ? head.replaceAll(/ exit -?\d+/gu, "") : "required checks";
};
const events = {
  passed: Program.say(CommitBody, ({ commit }) => ({
    _tag: "step",
    result: "passed",
    text: "passed " + short(commit),
  })),
  failed: Program.say(Schema.Struct({ why: Schema.NonEmptyString }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    text: "failed " + failedJobs(why),
  })),
  canceled: Program.say(Schema.Struct({ account: Account }), ({ account }) => ({
    _tag: "step",
    result: "canceled",
    text:
      account === null
        ? "canceled. The code host does not say who did it."
        : "canceled by " + account,
  })),
};
const observations = {
  ...events,
  unchecked: Program.say(CommitBody, ({ commit }) => ({
    _tag: "notice",
    text: "no check found for " + short(commit),
  })),
};
const Input = Schema.Struct({ commit: Commit, id: Program.DeliveryId });
const outcomes = {
  passed: events.passed.fields,
  failed: events.failed.fields,
  canceled: events.canceled.fields,
};
const Verdict = Schema.TaggedUnion(outcomes);
const Observation = Schema.TaggedUnion({ ...outcomes, unchecked: observations.unchecked.fields });

export const checked: Tool.Deferred<
  "ci.check",
  typeof Input,
  typeof Verdict,
  typeof Schema.Never,
  Check
> = Tool.deferred("ci.check", {
  parameters: Input,
  success: Verdict,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Check).call({ ...input, token });
    }),
});
export const observed: Tool.Deferred<
  "ci.observe",
  typeof Input,
  typeof Observation,
  typeof Schema.Never,
  Observe
> = Tool.deferred("ci.observe", {
  parameters: Input,
  success: Observation,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Observe).call({ ...input, token });
    }),
});

const request = { role: "ci", path: [], version: "3", answer: Schema.Void } as const;
export const observe = {
  ...request,
  operation: "observe",
  events: observations,
  input: Schema.Struct({ ...Input.fields, token: observed.token }),
} as const;
export const check = {
  ...request,
  operation: "check",
  events,
  input: Schema.Struct({ ...Input.fields, token: checked.token }),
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
    observe: CommitBody.annotate({
      actions: ["observe"],
      description: "Watch this commit's checks.",
    }),
    check: CommitBody.annotate({ actions: ["check"], description: "Read this commit's checks." }),
    "@observed": observed.answer.annotate({ actions: [] }),
    "@checked": checked.answer.annotate({ actions: [] }),
  },
  events: observations,
  outputs: {},
  startup: { actions: [] },
  needs: [
    { service: Observe, contract: observe },
    { service: Check, contract: check },
  ],
});

const report = (answer: typeof observed.answer.Type | typeof checked.answer.Type) =>
  Program.gen(function* () {
    const { result } = answer;
    if (result._tag === "success")
      yield* Observation.match(result.value, {
        passed: ({ commit }) => Program.emit(declaration, "passed", { commit }),
        failed: ({ why }) => Program.emit(declaration, "failed", { why }),
        canceled: ({ account }) => Program.emit(declaration, "canceled", { account }),
        unchecked: ({ commit }) => Program.emit(declaration, "unchecked", { commit }),
      });
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    observe: ({ commit }) =>
      Program.gen(function* () {
        yield* observed({ commit, id: (yield* Program.Step).id });
      }),
    check: ({ commit }) =>
      Program.gen(function* () {
        yield* checked({ commit, id: (yield* Program.Step).id });
      }),
    "@checked": report,
    "@observed": report,
  },
});
