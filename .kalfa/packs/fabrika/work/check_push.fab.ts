// The last step of a push: it hears what the change request writer said, and tells it on only when the project's own records say the same.
// What a report says of itself is never the proof, since any program could write the same words. So each input leaves out who asked: that
// comes from the records.
//
// A report that is not proven makes no event. `stuck` would buy one more paid fix, and no fix makes a wrong report true. The step says what
// it waits for instead, and there are two such waits. A push that has no record yet may still get one. A push that the records tell in
// another way needs a person.
import { Program, State, Tool } from "@kalfa/program";

import { CommitId as Commit } from "../checks.ts";

const { Schema } = Program;
const Words = Program.NonBlankString;
const Positive = Program.PositiveInt;

const reports = {
  pushed: Schema.Struct({
    repository: Words,
    change: Positive,
    patchSet: Positive,
    commit: Commit,
  }),
  /** `why` is any text, and is handed on. So a reason that the writer gets later breaks no script. */
  refused: Schema.Struct({ request: Program.DeliveryId, why: Schema.String }),
  moved: Schema.Struct({ request: Program.DeliveryId }),
};
/** What the writer said. */
const Report = Schema.TaggedUnion({
  pushed: reports.pushed.fields,
  refused: reports.refused.fields,
  moved: reports.moved.fields,
});
export type Report = typeof Report.Type;

/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);
const events = {
  pushed: Program.say(Schema.Struct({ commit: Commit }), ({ commit }) => ({
    _tag: "notice",
    text: "checked the push of " + short(commit),
  })),
  /** The writer has said why in the room already. */
  stuck: Program.say(Schema.Struct({ why: Schema.String }), () => "quiet"),
};

/** What the records say of a report. */
const Look = Schema.TaggedUnion({
  /** Nothing yet, or they cannot be read now. */
  unproven: {},
  /** Something else. No waiting ends that. */
  contradicted: {},
  /** The same, and it was told on before, or it is of no push that this step is asked about. */
  over: {},
  pushed: { commit: Commit },
  stuck: { why: Schema.String },
});
export type Look = typeof Look.Type;
export const isSameLook = Schema.toEquivalence(Look);

/** One question about one report. `seen` is the last answer to it, or null before the first. */
const Question = Schema.Struct({
  id: Program.DeliveryId,
  report: Report,
  seen: Schema.NullOr(Look),
});
type Question = typeof Question.Type;
const Answer = Schema.Struct({ id: Program.DeliveryId, look: Look });

export const reported: Tool.Deferred<
  "check_push.look",
  typeof Question,
  typeof Answer,
  typeof Schema.Never,
  Records
> = Tool.deferred("check_push.look", {
  parameters: Question,
  success: Answer,
  execute: (question, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Records).call({ ...question, token });
    }),
});
export const records = {
  role: "work",
  path: [],
  operation: "check_push",
  version: "1",
  events,
  input: Schema.Struct({ ...Question.fields, token: reported.token }),
  answer: Schema.Void,
} as const;
export class Records extends Program.Service<Records, Program.Provider<typeof records>>()(
  "@kalfa/fabrika/work/check_push/Records",
) {}

/** A push that is not proven, by its commit. */
const Waiting = Schema.Struct({ commit: Commit, records: Schema.Literals(["none", "other"]) });
const waitWords = (all: readonly (typeof Waiting.Type)[]) =>
  all.map(({ commit, records }) =>
    records === "none"
      ? "proof that " + short(commit) + " is this job's push"
      : "the project's records name another push than " + short(commit),
  );

export const declaration = Program.make("check_push", {
  args: {},
  inputs: {
    pushed: reports.pushed.annotate({ actions: [] }),
    refused: reports.refused.annotate({ actions: [] }),
    moved: reports.moved.annotate({ actions: [] }),
    "@reported": reported.answer.annotate({ actions: [] }),
  },
  events,
  outputs: { waiting: Program.sayWait(Schema.Array(Waiting), waitWords) },
  startup: { actions: [] },
  needs: [{ service: Records, contract: records }],
});

/** The reports with no end yet, oldest first. */
const Questions = State.make("questions", {
  schema: Schema.Array(Question),
  defaultValue: () => [],
});
const ask = (report: Report) =>
  Program.gen(function* () {
    const question = { id: (yield* Program.Step).id, report, seen: null };
    yield* reported(question);
    yield* Questions.set([...(yield* Questions), question]);
  });
const answered = ({ id, look }: typeof Answer.Type) =>
  Program.gen(function* () {
    const questions = yield* Questions;
    const asked = questions.find((each) => each.id === id);
    if (!asked) return;
    if (look._tag === "unproven" || look._tag === "contradicted") {
      const next = { ...asked, seen: look };
      yield* reported(next);
      yield* Questions.set(questions.map((each) => (each === asked ? next : each)));
      return;
    }
    if (look._tag === "pushed") yield* Program.emit(declaration, "pushed", { commit: look.commit });
    if (look._tag === "stuck") yield* Program.emit(declaration, "stuck", { why: look.why });
    yield* Questions.set(questions.filter((each) => each !== asked));
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    pushed: (data) => ask({ _tag: "pushed", ...data }),
    refused: (data) => ask({ _tag: "refused", ...data }),
    moved: (data) => ask({ _tag: "moved", ...data }),
    "@reported": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* answered(result.value);
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return {
        waiting: (yield* Questions).flatMap(({ report, seen }) =>
          report._tag === "pushed"
            ? [
                {
                  commit: report.commit,
                  records: seen?._tag === "contradicted" ? ("other" as const) : ("none" as const),
                },
              ]
            : [],
        ),
      };
    }),
});
