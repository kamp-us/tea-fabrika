// The way back to the work a ticket already has: `read` asks for the one change request the ticket's jobs made, and the program answers
// once. It decides nothing about the host. It asks one question, what is there now, with what it saw last, and its host answers when that
// has changed. So a wait survives a restart in its own journal, and a lost answer is asked for again.
//
// While the host cannot tell, there is no event. Only `absent` lets a job open a new change request, so a host that could not read all of
// it waits, and never says `absent`.
//
// What it does not say:
// - Whether the change was made for the ticket's plan. No saved row says which plan a push was made for, so an open change can be one of
//   an older plan. `finish_change` checks the review against the accepted plan before delivery:
//   https://github.com/kamp-us/tea-fabrika/issues/3847
// - Which ticket a branch belongs to when two tickets wrote to it. The step then ends with the reason `invalid`, so each `land` on such a
//   ticket stops there. A person has to sort it out. Nothing does that today.
// - What the ticket's jobs left under another repository name, after the project's repository was renamed. The host looks only where the
//   project's repository is now, so the step ends with the reason `invalid` in the same way.
// - That a person opened a change by hand on a branch no job of the ticket ever wrote. No record ties it to the ticket.
//
// The rules come first, as in `deliver`: `step` does its outside work only through the ports it is given. The shell is below it.
import { Program, State, Tool } from "@kalfa/program";

import { CommitId as Commit } from "../checks.ts";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Words = Program.NonBlankString;
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const subject = { ...target, project: Words, version: Positive };
const Evidence = Schema.Struct({
  ...subject,
  kind: Words,
  source: Words,
  reference: Words,
});
const line = { id: Positive, words: Words, version: Positive, opening: Positive };
const dropped = { person: Words, reason: Words };
const Open = Schema.Struct({ ...line, state: Schema.Literal("open"), evidence: Schema.Tuple([]) });
const Criterion = Schema.Union([
  Open,
  Schema.Struct({ ...line, state: Schema.Literal("met"), evidence: Schema.Tuple([Evidence]) }),
  Schema.Struct({
    ...line,
    state: Schema.Literal("dropped"),
    evidence: Schema.Tuple([]),
    ...dropped,
  }),
]);
const Id = Schema.NonEmptyString;
const Person = Schema.TaggedUnion({ human: { id: Id }, agent: { id: Id, owner: Id } });
const Link = Schema.TaggedUnion({
  parent: { ticket: Positive },
  child: { ticket: Positive },
  blockedBy: { ticket: Positive },
  blocks: { ticket: Positive },
  related: { ticket: Positive },
  provider: { provider: Id, id: Id, address: Id },
  change: { repository: Id, id: Id, address: Id },
});
const Part = Schema.Struct({
  text: Program.NonBlankString,
  publication: Schema.optionalKey(
    Schema.Struct({ id: Id, address: Id, createdAt: Schema.Int, updatedAt: Schema.Int }),
  ),
});
const plan = Schema.Struct({
  source: Id,
  version: Id,
  inputs: Id,
  result: Id,
  parts: Schema.NonEmptyArray(Part),
  corrections: Schema.Array(Part),
});
const Recorded = Schema.Struct({
  ...plan.fields,
  project: Id,
  ticket: Positive,
  accepted: Positive,
  request: Schema.Struct({ issuer: Id, local: Id }),
});
const brief = Schema.Struct({
  ticket: Positive,
  revision: Positive,
  author: Person,
  title: Id,
  titleVersion: Positive,
  body: Schema.String,
  bodyVersion: Positive,
  criteria: Schema.Array(Criterion),
  status: Schema.Literals(["triage", "in_progress", "done"]),
  assignmentVersion: Positive,
  assignee: Schema.optionalKey(Person),
  links: Schema.Array(Link),
  plan: Schema.optionalKey(Recorded),
});
/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);
const final = { final: true };
const found = Schema.Struct({ commit: Commit }).annotate(final);
const events = {
  /** Confirmed: every place the ticket's work could be was read, and none has any. The brief is the one that was asked with. */
  absent: Program.say(Schema.Struct({ brief }).annotate(final), ({ brief }) => ({
    _tag: "notice",
    text: "no change request for ticket " + brief.ticket + " yet",
  })),
  open: Program.say(found, ({ commit }) => ({
    _tag: "notice",
    text: "found an open change request at " + short(commit),
  })),
  queued: Program.say(found, ({ commit }) => ({
    _tag: "notice",
    text: "found " + short(commit) + " in the merge queue",
  })),
  /** The commit it was merged from, never the merge itself. */
  merged: Program.say(found, ({ commit }) => ({
    _tag: "notice",
    text: "found " + short(commit) + " merged already",
  })),
  closed: Program.say(Schema.Struct({ why: Words }).annotate(final), () => ({
    _tag: "notice",
    text: "the change request was closed without a merge",
  })),
};

/** `beside`: the ticket has a change request on another branch. */
const left = { branch: Words, beside: Schema.optionalKey(Schema.Literal(true)) };
/** Why nobody can say yet. Data, never a sentence. */
const Why = Schema.TaggedUnion({
  /** A request of this ticket, or of another one on our branch, is not surely over. */
  publishing: { writer: Words },
  /** An earlier job of this ticket has ended and is not closed yet, so a step of it can still send. */
  ending: { job: Words },
  /** The project's own records could not be read. */
  records: {},
  /** A branch has no change request, and it may hold commits that no job made. */
  branch: left,
  /** A branch has no change request, and every commit on it is one that an earlier job's push made. */
  leftover: left,
  /** The code host does not have a change request that a saved row names. */
  missing: { change: Positive },
  /** The code host did not answer, refused, or gave a part. */
  host: {},
});
export type Why = typeof Why.Type;
/** One change request at one commit, and the ticket's other ones by their numbers. */
const At = {
  change: Positive,
  patchSet: Positive,
  commit: Commit,
  others: Schema.Array(Positive),
};
/** What the ticket has. */
const Look = Schema.TaggedUnion({
  waiting: { why: Schema.NonEmptyArray(Why) },
  /** No waiting ends this. `denied`: this job does not hold the ticket. `invalid`: the change is shared with another ticket, or may be under another repository name. */
  refused: { reason: Schema.Literals(["denied", "invalid"]) },
  absent: {},
  open: At,
  queued: At,
  merged: At,
  closed: At,
});
export type Look = typeof Look.Type;
export const isSameLook = Schema.toEquivalence(Look);

const isBranch = Why.isAnyOf(["branch", "leftover"]);
/**
 * Each reason as a person reads it after "Waiting for". A number is the only detail shown: a writer, a job and a branch can be of a room or a
 * repository that the reader may not see. What is said of a branch depends on the other reasons. While a push may still write it nobody is told to
 * delete it, and this job builds again only when nothing else is waited for and the ticket has no change.
 */
const waitWords = (look: Look | null): readonly string[] => {
  if (look?._tag !== "waiting") return [];
  const { why } = look;
  const mayGoOn = why.some(Why.isAnyOf(["publishing", "ending"]));
  const isAlone = why.every(isBranch);
  const branch = (
    { beside }: Pick<Extract<Why, { readonly _tag: "branch" }>, "beside">,
    sentence: (which: string) => string,
  ) =>
    mayGoOn
      ? "a change request for a branch of this ticket"
      : beside
        ? sentence("another branch of this ticket")
        : sentence("this ticket's branch") +
          (isAlone ? ". After that this job builds again, which costs another agent run" : "");
  return why.map(
    Why.match({
      publishing: () => "a push to finish",
      ending: () => "an earlier job on this ticket to close",
      records: () => "the project's own records, which cannot be read right now",
      branch: (it) =>
        branch(
          it,
          (which) =>
            `a person to look at ${which}. It has no change request, and it may hold commits that no job made. Save what you need from it before you delete it`,
        ),
      leftover: (it) =>
        branch(
          it,
          (which) =>
            `a person to delete ${which}. An earlier job left it without a change request, and no job can go on with it`,
        ),
      missing: ({ change }) => "change request " + change + ", which the code host cannot find",
      host: () => "the code host to answer in full",
    }),
  );
};

/** One question about one request. `seen` is the last answer to it, or null before the first. */
const Question = Schema.Struct({
  id: Program.DeliveryId,
  brief,
  seen: Schema.NullOr(Look),
});
export type Question = typeof Question.Type;
const Answer = Schema.Struct({ id: Program.DeliveryId, look: Look });

/** One thing that happened: a request came, or the answer to a question did. */
export type Msg =
  | ({ readonly _tag: "Asked" } & Pick<Question, "id" | "brief">)
  | ({ readonly _tag: "Answered" } & typeof Answer.Type);

type Body = { readonly [K in keyof typeof events]: (typeof events)[K]["Type"] };
/** What `step` may do outside: the shell gives the real ones, a law gives recording ones. */
export interface Ports<R> {
  readonly follow: (question: Question) => Program.Effect<void, never, R>;
  readonly emit: <K extends keyof Body>(name: K, body: Body[K]) => Program.Effect<void, never, R>;
}

/** One message, applied to the questions this process holds. Its first event ends the process, and a refusal ends it with no event. */
export const step = <R>(
  { follow, emit }: Ports<R>,
  questions: ReadonlyArray<Question>,
  msg: Msg,
): Program.Effect<ReadonlyArray<Question>, Program.Refused, R> =>
  Program.gen(function* () {
    if (msg._tag === "Asked") {
      const question = { id: msg.id, brief: msg.brief, seen: null };
      yield* follow(question);
      return [...questions, question];
    }
    const { id, look } = msg;
    const asked = questions.find((each) => each.id === id);
    if (!asked) return questions;
    const next = { ...asked, seen: look };
    // The answer comes under the sender who asked, so its event leaves under that sender too.
    yield* Look.match(look, {
      waiting: (): Program.Effect<void, Program.Refused, R> => follow(next),
      refused: ({ reason }) =>
        Program.gen(function* () {
          return yield* new Program.Refused({ reason });
        }),
      absent: () => emit("absent", { brief: asked.brief }),
      open: ({ commit }) => emit("open", { commit }),
      queued: ({ commit }) => emit("queued", { commit }),
      merged: ({ commit }) => emit("merged", { commit }),
      closed: () => emit("closed", { why: "The change request was closed without a merge." }),
    });
    return questions.map((each) => (each === asked ? next : each));
  });

// ---- the shell: the declared program, which runs `step` on its saved state with the real ports

export const followed: Tool.Deferred<
  "read_change_request.follow",
  typeof Question,
  typeof Answer,
  typeof Schema.Never,
  Follow
> = Tool.deferred("read_change_request.follow", {
  parameters: Question,
  success: Answer,
  execute: (question, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Follow).call({ ...question, token });
    }),
});

export const follow = {
  role: "work",
  path: [],
  operation: "read_change_request",
  version: "2",
  input: Schema.Struct({ ...Question.fields, token: followed.token }),
  answer: Schema.Void,
  events: {},
} as const;
export class Follow extends Program.Service<Follow, Program.Provider<typeof follow>>()(
  "@kalfa/fabrika/work/read_change_request/Follow",
) {}

export const declaration = Program.make("read_change_request", {
  args: {},
  inputs: {
    read: Schema.Struct({ brief }).annotate({
      actions: ["read_change_request"],
      description: "Read the change request of a ticket.",
    }),
    "@followed": followed.answer.annotate({ actions: [] }),
  },
  events,
  /** What the last request was told last, with the reasons while it waits. */
  outputs: { answer: Program.sayWait(Schema.NullOr(Look), waitWords) },
  startup: { actions: [] },
  needs: [{ service: Follow, contract: follow }],
});

const Questions = State.make("questions", {
  schema: Schema.Array(Question),
  defaultValue: () => [],
});

const ports: Ports<Program.Step | Follow | Program.Listed<typeof followed.answer.Type>> = {
  follow: followed,
  emit: (name, body) => Program.emit(declaration, name, body),
};
const run = (msg: Msg) =>
  Program.gen(function* () {
    yield* Questions.set(yield* step(ports, yield* Questions, msg));
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    read: ({ brief }) =>
      Program.gen(function* () {
        yield* run({ _tag: "Asked", id: (yield* Program.Step).id, brief });
      }),
    "@followed": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* run({ _tag: "Answered", ...result.value });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: (yield* Questions).at(-1)?.seen ?? null };
    }),
});
