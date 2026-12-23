// The delivery of one commit: `ready` asks for it to land, `observe` only follows it. The program decides nothing about the host. It asks
// one question, what is it now, with what it saw last, and its host answers when that has changed. So what it shows survives a restart in
// its own journal, and a lost answer is asked for again.
//
// The rules come first, as in `changerequest`: `step` does its outside work only through the ports it is given. The shell is below it.
import { Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
// A full commit id, as git prints it. The pack depends on the program package alone, so the form is written here.
const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).annotate({
  identifier: "commit",
});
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
/** Where a delivery stands. */
const Look = Schema.TaggedUnion({
  /** Outside the queue. `more` counts what was left out of `missing` so that it fits in a message. */
  waiting: {
    missing: Schema.Array(Missing),
    more: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  },
  queued: { commit: Commit, missing: Schema.Array(Missing) },
  landed: events.landed.fields,
  /** Somebody outside this delivery's job put another commit in its place. Its entry is out of the queue. */
  replaced: events.replaced.fields,
  /** Its own job did. That push has told what comes next, so nothing is told here. */
  own: CommitBody.fields,
  withdrawn: events.withdrawn.fields,
  failed: events.failed.fields,
});
export type Look = typeof Look.Type;
export const isSameLook = Schema.toEquivalence(Look);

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

/** Asks again for a request that is still followed. For one that is over it tells the end, or nothing after a push of its own job. */
const tell = <R>(ports: Ports<R>, question: Question): Program.Effect<void, never, R> =>
  Program.gen(function* () {
    const { seen } = question;
    if (seen?._tag === "landed") yield* ports.landed({ commit: seen.commit });
    else if (seen?._tag === "replaced") yield* ports.replaced({ commit: seen.commit });
    else if (seen?._tag === "withdrawn") yield* ports.withdrawn({ account: seen.account });
    else if (seen?._tag === "failed") yield* ports.failed({ why: seen.why });
    else if (seen?._tag !== "own") yield* ports.follow(question);
  });

/** One message, applied to the requests this process holds: those still followed, and the last one, over or not. */
export const step = <R>(
  ports: Ports<R>,
  requests: ReadonlyArray<Question>,
  msg: Msg,
): Program.Effect<ReadonlyArray<Question>, never, R> =>
  Program.gen(function* () {
    if (msg._tag === "Asked") {
      const question = { id: msg.id, message: msg.message, seen: null };
      yield* ports.follow(question);
      return [...requests.filter((each) => !isOver(each)), question];
    }
    const { id, commit, look } = msg;
    const asked = requests.find((each) => each.id === id && !isOver(each));
    if (!asked) return requests;
    const next = commit === asked.message.data.commit ? { ...asked, seen: look } : asked;
    // The answer comes under the sender who asked, so this event leaves under that sender too.
    yield* tell(ports, next);
    return requests.map((each) => (each === asked ? next : each));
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
    ready: CommitBody.annotate({ actions: ["ready"] }),
    observe: CommitBody.annotate({ actions: ["observe"] }),
    "@followed": followed.answer.annotate({ actions: [] }),
  },
  events,
  /** The commit asked for last, and where it stands. */
  outputs: { commit: Schema.NullOr(Commit), look: Schema.NullOr(Look) },
  startup: { actions: [] },
  needs: [{ service: Follow, contract: follow }],
});

const Requests = State.make("requests", {
  schema: Schema.Array(Question),
  defaultValue: () => [],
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
    yield* Requests.set(yield* step(ports, yield* Requests, msg));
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
      const last = (yield* Requests).at(-1);
      return { commit: last?.message.data.commit ?? null, look: last?.seen ?? null };
    }),
});
