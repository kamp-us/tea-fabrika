// The delivery of one commit: `ready` asks for it to land, `observe` only follows it. The program decides nothing about the host. It asks
// one question, what is it now, with what it saw last, and its host answers when that has changed. So what it shows survives a restart in
// its own journal, and a lost answer is asked for again.
//
// The rules come first, as in `changerequest`: `step` does its outside work only through the ports it is given. The shell is below it.
import { Program, State, Tool } from "@kalfa/program";

import { CommitId as Commit } from "./checks.ts";

const { Schema } = Program;
const CommitBody = Schema.Struct({ commit: Commit });
const Names = Schema.Array(Schema.String);

/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);
/** Each way a delivery fails that a repair can answer, as the room reads it. */
const failures = {
  conflict: "it conflicts with the target branch",
  checks: "a required check failed after it was queued",
} as const;
/** Null means the host could not say who. */
const Withdrawn = Schema.Struct({
  account: Schema.NullOr(Schema.NonEmptyString).annotate({ identifier: "account" }),
});

const events = {
  /** The merge, verified on the target. It is not the commit that was asked for. */
  landed: Program.say(CommitBody, ({ commit }) => ({
    _tag: "notice",
    text: "landed as " + short(commit),
  })),
  failed: Program.say(
    Schema.Struct({ why: Schema.Literals(["conflict", "checks"]) }),
    ({ why }) => ({
      _tag: "step",
      result: "failed",
      text: "failed to deliver: " + failures[why],
    }),
  ),
  replaced: Program.say(CommitBody, ({ commit }) => ({
    _tag: "notice",
    text: "another commit took its place in the queue: " + short(commit),
  })),
  withdrawn: Program.say(Withdrawn, ({ account }) => ({
    _tag: "step",
    result: "canceled",
    text:
      account === null
        ? "canceled. The code host does not say who did it."
        : "canceled by " + account,
  })),
};

/** One thing that keeps the commit from landing. Data, never a sentence. */
const Missing = Schema.TaggedUnion({
  /** The host's rule asks no listed person for these CI paths, or cannot be read. */
  rule: { paths: Names },
  /** It is not the newest commit of one open change. */
  commit: {},
  /** It conflicts with the target branch. */
  merge: {},
  checks: { names: Names },
  review: { paths: Names, person: Schema.Boolean },
  /** A request was sent, or a merge was found, and what came of it is not verified. */
  proof: {},
  /** No reviewed row lets this program queue here. */
  permission: {},
  /** The host queued or merged another commit of the same change. */
  other: { commit: Commit, merged: Schema.Boolean },
});
/** One push to a change. A commit that is put back is a new one, with a number of its own. */
const PatchSet = Schema.Struct({
  change: Program.PositiveInt,
  patchSet: Program.PositiveInt,
});
/** Where a delivery stands. */
const Look = Schema.TaggedUnion({
  /** Outside the queue. `more` counts what was left out of `missing` so that it fits in a message. */
  waiting: {
    missing: Schema.Array(Missing),
    more: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  queued: { commit: Commit, missing: Schema.Array(Missing) },
  landed: events.landed.fields,
  /** Somebody outside this delivery's job put another commit in its place. No merge of the asked commit that has begun can still land. */
  replaced: { ...events.replaced.fields, ...PatchSet.fields },
  /** Its own job did. That push has told what comes next, so nothing is told here. */
  own: CommitBody.fields,
  withdrawn: events.withdrawn.fields,
  failed: events.failed.fields,
});
export type Look = typeof Look.Type;
export const isSameLook = Schema.toEquivalence(Look);

/** The names of all missing checks, or none of them when one is no plain name: a host can call a check anything. */
const checkNames = (names: readonly string[]) =>
  names.length > 0 && names.every((name) => /^[A-Za-z0-9][\w.-]{0,99}$/u.test(name))
    ? ": " + names.join(", ")
    : "";
/**
 * Each thing as a person reads it after "Waiting for" in the job list. A path, an account or the rule itself can be of a repository that the
 * reader may not see. A queued commit has no line here: it waits for its turn, and not for a person.
 */
const waitWords = (look: Look | null): readonly string[] =>
  look?._tag === "waiting"
    ? look.missing.map(
        Missing.match({
          rule: () => "a merge rule that names who reviews changes to CI",
          commit: () => "an open change request whose newest commit is this one",
          merge: () => "the conflict with the target branch to be fixed",
          checks: ({ names }) => "required checks to pass" + checkNames(names),
          review: ({ person }) =>
            person ? "a review by a person the merge rule names" : "a review the merge rule counts",
          proof: () => "the code host to confirm what became of this change",
          permission: () => "the right to queue changes here",
          other: ({ merged }) =>
            merged
              ? "a change request with this commit, since another one merged"
              : "the queue to finish with another commit of this change",
        }),
      )
    : [];

/** The request in the shape it was sent in. */
const Message = Schema.TaggedUnion({ ready: { data: CommitBody }, observe: { data: CommitBody } });
type Message = typeof Message.Type;

/** One question about one request. `seen` is the last answer to it, or null before the first. */
const Question = Schema.Struct({
  id: Program.DeliveryId,
  message: Message,
  seen: Schema.NullOr(Look),
});
export type Question = typeof Question.Type;
const Answer = Schema.Struct({ id: Program.DeliveryId, commit: Commit, look: Look });

/** One thing that happened: a request came, or the answer to a question did. */
export type Msg =
  | ({ readonly _tag: "Asked" } & Pick<Question, "id" | "message">)
  | ({ readonly _tag: "Answered" } & typeof Answer.Type);

/** What `step` may do outside: the shell gives the real ones, a law gives recording ones. */
export interface Ports<R> {
  readonly follow: (question: Question) => Program.Effect<void, never, R>;
  readonly landed: (body: typeof CommitBody.Type) => Program.Effect<void, never, R>;
  readonly replaced: (body: typeof CommitBody.Type) => Program.Effect<void, never, R>;
  readonly withdrawn: (body: typeof Withdrawn.Type) => Program.Effect<void, never, R>;
  readonly failed: (body: typeof events.failed.Type) => Program.Effect<void, never, R>;
}

const isOver = ({ seen }: Question) =>
  seen !== null && seen._tag !== "waiting" && seen._tag !== "queued";

/** What this process keeps. */
export interface Held {
  /** Those still followed, and the last one, over or not. */
  readonly requests: ReadonlyArray<Question>;
  /** The patch set that `replaced` was told of last. One push can take the place of several commits that are followed. */
  readonly told: typeof PatchSet.Type | null;
}

/**
 * Asks again for a request that is still followed. For one that is over it tells the end. It tells nothing after a push of its own job, or
 * when the last thing told is that same replacement.
 */
const tell = <R>(
  ports: Ports<R>,
  question: Question,
  told: Held["told"],
): Program.Effect<void, never, R> =>
  Program.gen(function* () {
    const { seen } = question;
    if (seen?._tag === "landed") yield* ports.landed({ commit: seen.commit });
    else if (seen?._tag === "replaced") {
      if (told?.change !== seen.change || told.patchSet !== seen.patchSet)
        yield* ports.replaced({ commit: seen.commit });
    } else if (seen?._tag === "withdrawn") yield* ports.withdrawn({ account: seen.account });
    else if (seen?._tag === "failed") yield* ports.failed({ why: seen.why });
    else if (seen?._tag !== "own") yield* ports.follow(question);
  });

/** One message, applied to what this process holds. */
export const step = <R>(ports: Ports<R>, held: Held, msg: Msg): Program.Effect<Held, never, R> =>
  Program.gen(function* () {
    const { requests, told } = held;
    if (msg._tag === "Asked") {
      const question = { id: msg.id, message: msg.message, seen: null };
      yield* ports.follow(question);
      return { requests: [...requests.filter((each) => !isOver(each)), question], told };
    }
    const { id, commit, look } = msg;
    const asked = requests.find((each) => each.id === id && !isOver(each));
    if (!asked) return held;
    const next = commit === asked.message.data.commit ? { ...asked, seen: look } : asked;
    // The answer comes under the sender who asked, so this event leaves under that sender too.
    yield* tell(ports, next, told);
    return {
      requests: requests.map((each) => (each === asked ? next : each)),
      told:
        next.seen?._tag === "replaced"
          ? { change: next.seen.change, patchSet: next.seen.patchSet }
          : told,
    };
  });

// ---- the shell: the declared program, which runs `step` on its saved state with the real ports

export const followed: Tool.Deferred<
  "deliver.follow",
  typeof Question,
  typeof Answer,
  typeof Schema.Never,
  Follow
> = Tool.deferred("deliver.follow", {
  parameters: Question,
  success: Answer,
  execute: (question, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Follow).call({ ...question, token });
    }),
});

export const follow = {
  role: "codehost",
  path: [],
  operation: "follow",
  version: "1",
  input: Schema.Struct({ ...Question.fields, token: followed.token }),
  answer: Schema.Void,
  events: {},
} as const;
export class Follow extends Program.Service<Follow, Program.Provider<typeof follow>>()(
  "@kalfa/fabrika/deliver/Follow",
) {}

export const declaration = Program.make("deliver", {
  args: {},
  inputs: {
    ready: CommitBody.annotate({ actions: ["ready"], description: "Queue this commit for merge." }),
    observe: CommitBody.annotate({
      actions: ["observe"],
      description: "Watch this commit's merge.",
    }),
    "@followed": followed.answer.annotate({ actions: [] }),
  },
  events,
  /** Of the commits that are still followed the one asked for last, else the last of all. Where it stands, with what it lacks while it waits. */
  outputs: { commit: Schema.NullOr(Commit), look: Program.sayWait(Schema.NullOr(Look), waitWords) },
  startup: { actions: [] },
  needs: [{ service: Follow, contract: follow }],
});

const Requests = State.make("requests", {
  schema: Schema.Array(Question),
  defaultValue: () => [],
});
const Told = State.make("told", {
  schema: Schema.NullOr(PatchSet),
  defaultValue: () => null,
});

const ports: Ports<Program.Step | Follow | Program.Listed<typeof followed.answer.Type>> = {
  follow: followed,
  landed: (body) => Program.emit(declaration, "landed", body),
  replaced: (body) => Program.emit(declaration, "replaced", body),
  withdrawn: (body) => Program.emit(declaration, "withdrawn", body),
  failed: (body) => Program.emit(declaration, "failed", body),
};
const run = (msg: Msg) =>
  Program.gen(function* () {
    const next = yield* step(ports, { requests: yield* Requests, told: yield* Told }, msg);
    yield* Requests.set(next.requests);
    yield* Told.set(next.told);
  });
const ask = (message: Message) =>
  Program.gen(function* () {
    yield* run({ _tag: "Asked", id: (yield* Program.Step).id, message });
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    ready: (data) => ask({ _tag: "ready", data }),
    observe: (data) => ask({ _tag: "observe", data }),
    "@followed": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* run({ _tag: "Answered", ...result.value });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      const requests = yield* Requests;
      // One that is over is not waited for, so it hides none that is.
      const last = requests.findLast((each) => !isOver(each)) ?? requests.at(-1);
      return { commit: last?.message.data.commit ?? null, look: last?.seen ?? null };
    }),
});
