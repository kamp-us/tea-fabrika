// The change request writer: one lasting process per change request, and the only one that may move its branch. It saves the change,
// its patch sets, the commit the next write must build on, and at most one publish in flight. A request it can refuse by itself never
// reaches the host.
//
// The first half is the rules: what the writer saves, and how one message changes it. `step` does its outside work only through the
// ports it is given, so the shell below hands it the real publish and events, and a law hands it recording ones. The pack imports
// only `@kalfa/program`, so both halves live in this one entry.
import { Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Words = Program.NonBlankString;

/** Who asked, as the asker names itself. The request's own id is never sent: it is the message's delivery id. */
const from = { job: Words, turn: Words };

/**
 * The commits of one accepted edit, by id: all of it, or its last ones when the branch holds the ones before them already, as after a fix.
 * The host reads the files from the project's own repository, so a request holds none. An id says nothing about who may name it: the host checks that.
 */
const named = Schema.Array(Program.CommitId);

/**
 * Opens the change request. With no commits it only opens it, on the commit the branch is at: one an earlier try left there, or one a person
 * pushed. `base` names that commit, and a pushed branch that no process has claimed is then taken over: this process is its one writer.
 */
const Propose = Schema.Struct({
  ...from,
  base: Program.CommitId,
  /** Left out, it is the first line with words of the first commit's message, which the host reads, or the branch's name when there are no commits. */
  title: Schema.optionalKey(Words),
  /** Left out, it is empty. */
  description: Schema.optionalKey(Schema.String),
  /** Left out, there are none. A prompt has no way to write a list, so a typed request leaves it out. */
  commits: Schema.optionalKey(named),
});

/** Adds commits to the open change request, on top of `parent`. */
const Push = Schema.Struct({
  ...from,
  parent: Program.CommitId,
  /** Never empty. Its type is any list, so a caller may hand over one it made first. */
  commits: Program.CommitIds,
});

/** The request a publish carries, in the shape it was sent in. */
const Message = Schema.TaggedUnion({ propose: { data: Propose }, push: { data: Push } });
export type Message = typeof Message.Type;

/** Why a request was refused. */
const Why = Schema.Literals([
  /** A commit of the edit needs an executable bit or a symlink. */
  "mode",
  /** A `propose` on a branch that has a change request already, one that ended too. */
  "exists",
  /** A `push` before there is a change request. */
  "none",
  /** Another publish is in flight. */
  "busy",
  /** The request builds on another commit than the branch's own, or on other files than the edit was made on. */
  "stale",
  /** The commits are no verified edit that this sender may name. Every such edit gets this one answer. */
  "edit",
  /** The accepted edit is not in the repository any more. */
  "gone",
  /** The branch moved off this writer's own commit, and nobody has answered that yet. */
  "moved",
  /** Nothing to publish. */
  "empty",
  "path",
  "denied",
  /** A change from a branch to itself. */
  "target",
  "host",
]);
export type Why = typeof Why.Type;

const asker = { ...from, request: Program.DeliveryId };

/** What a push receipt proves: one patch set, for one job, request and turn. */
const PushReceipt = Schema.Struct({
  repository: Words,
  change: Positive,
  patchSet: Positive,
  commit: Program.CommitId,
  ...asker,
});
export type PushReceipt = typeof PushReceipt.Type;

const Moved = Schema.Struct({
  ...asker,
  expected: Schema.NullOr(Program.CommitId),
  found: Schema.NullOr(Program.CommitId),
});
/** The first seven characters of a commit: all of it that a room shows. */
const short = (commit: string) => commit.slice(0, 7);
/** Each reason as a room shows it. */
const reasons = {
  mode: "an edit needs an executable file or a symlink",
  exists: "the branch already has a change request",
  none: "there is no change request yet",
  busy: "another publish is still running",
  stale: "it builds on an older commit of the branch",
  moved: "the branch was moved, and nobody has answered that yet",
  edit: "this is not a verified edit of this job",
  gone: "the accepted edit can no longer be read",
  empty: "there is nothing to publish",
  path: "a file path is not allowed",
  denied: "this program may not write that branch",
  target: "a change cannot go from a branch to itself",
  host: "the code host refused it",
} satisfies Record<Why, string>;
const failed = (reason: string) =>
  ({ _tag: "step", result: "failed", text: "failed to publish: " + reason }) as const;
/** A new patch set of the change request, whoever made it. */
const Pushed = Schema.Struct({
  repository: Words,
  change: Positive,
  patchSet: Positive,
  commit: Program.CommitId,
  /** Whose request made it. Null when no request of this writer did, as for a push by hand. */
  asker: Schema.NullOr(
    // Plain text, and not a `DeliveryId`: a script hands the event to a step that writes these fields itself, and a named type inside a
    // struct fits only the very same schema.
    Schema.Struct({ ...from, request: Words }),
  ),
  /** The account the code host says pushed it, never the commit's author. Null when the host does not say. */
  account: Schema.NullOr(Words),
});
/** An account's name shows here as it does for a canceled check: the host gave it, and nobody can write it into a commit. */
const saidOf = ({ commit, patchSet, change, asker, account }: typeof Pushed.Type) =>
  asker !== null
    ? "pushed " + short(commit) + ", patch set " + patchSet + " of change " + change
    : (account ?? "Someone") +
      " pushed " +
      short(commit) +
      " to change " +
      change +
      ". It is patch set " +
      patchSet +
      ". No job here asked for it" +
      (account === null ? ", and the code host does not say who did." : ".");
const events = {
  /**
   * Any new patch set, also one that nobody here asked for. So it proves nothing by itself: a script that passes it on, as in
   * `@writer: pushed -> pushed`, must first check `isReceiptFor`, or a person's push goes on as the job's own.
   */
  pushed: Program.say(Pushed, (event) => ({ _tag: "notice", text: saidOf(event) })),
  /** `head` is the last commit this writer knows of its own on the branch: one it put there, or the one it took the branch over at. After a move
   * the branch is at another one. */
  refused: Program.say(
    Schema.Struct({ ...asker, why: Why, head: Schema.NullOr(Program.CommitId) }),
    ({ why }) => failed(reasons[why]),
  ),
  // The commit a request names may never have been on the branch, so the words say where it is and blame nobody.
  moved: Program.say(Moved, ({ expected, found }) =>
    failed(
      found === null
        ? "the branch is gone"
        : expected === null
          ? "the branch is there already, at " + short(found)
          : "the branch is at " + short(found) + ", not at " + short(expected),
    ),
  ),
};
const Event = Schema.TaggedUnion({
  pushed: events.pushed.fields,
  refused: events.refused.fields,
  moved: events.moved.fields,
});
export type Event = typeof Event.Type;

const isSame = Schema.toEquivalence(Schema.Struct({ ...PushReceipt.fields, request: Words }));
/** Whether a `pushed` event is the receipt for this one request: it has an asker, and every field of the receipt agrees. */
export const isReceiptFor = (event: typeof Pushed.Type, want: PushReceipt): boolean =>
  event.asker !== null && isSame({ ...event, ...event.asker }, want);

const Writer = Schema.Struct({
  change: Schema.NullOr(Positive),
  /** The commit the next write must build on: the last one this writer knows of its own on the branch. */
  head: Schema.NullOr(Program.CommitId),
  patchSets: Schema.Array(
    Schema.Struct({
      patchSet: Positive,
      commit: Program.CommitId,
      parent: Program.CommitId,
      ...asker,
    }),
  ),
  /** The publish in flight. It stays until its own answer comes, or until the next request learns from the host how it ended. */
  unsettled: Schema.NullOr(Schema.Struct({ ...asker, parent: Program.CommitId })),
  /** The move that took this writer's own commit off the branch and so stopped it, with the exact commit found. */
  moved: Schema.NullOr(Moved),
});
export type Writer = typeof Writer.Type;

/** The writer before its first request. */
export const empty: Writer = {
  change: null,
  head: null,
  patchSets: [],
  unsettled: null,
  moved: null,
};

/** Each may be left out. The app that publishes then says it, and a branch gets the ticket of the request's job and this process in its name. */
const args = {
  repository: Schema.optionalKey(Words),
  branch: Schema.optionalKey(Words),
  target: Schema.optionalKey(Words),
};
const Args = Schema.Struct(args);
export type Args = typeof Args.Type;

/** One accepted request, handed to the host whole. */
const Ask = Schema.Struct({
  args: Args,
  id: Program.DeliveryId,
  change: Schema.NullOr(Positive),
  message: Message,
});
export type Ask = typeof Ask.Type;

/** How a publish ended. `head` is the last commit the host confirmed on the branch, or null when this publish confirmed none. */
const Answer = Schema.TaggedUnion({
  pushed: {
    /** Where the host published it: the args may name no repository. */
    repository: Words,
    change: Positive,
    patchSet: Positive,
    commit: Program.CommitId,
    account: Words,
  },
  refused: { why: Why, head: Schema.NullOr(Program.CommitId) },
  moved: {
    expected: Schema.NullOr(Program.CommitId),
    found: Schema.NullOr(Program.CommitId),
    head: Schema.NullOr(Program.CommitId),
  },
});
export type Answer = typeof Answer.Type;

type DeliveryId = typeof Program.DeliveryId.Type;

/** One thing that happened to the writer: a request arrived, or the answer to a request did. */
export type Msg =
  | { readonly _tag: "Asked"; readonly request: DeliveryId; readonly message: Message }
  | { readonly _tag: "Answered"; readonly request: DeliveryId; readonly answer: Answer };

/** What `step` may do outside: the shell gives the real ones, a law gives recording ones. */
export interface Ports<R> {
  readonly publish: (ask: Ask) => Program.Effect<void, never, R>;
  readonly emit: (event: Event) => Program.Effect<void, never, R>;
}

/** The commit a request builds on. */
const parentOf = (message: Message) =>
  Message.match(message, { propose: ({ data }) => data.base, push: ({ data }) => data.parent });

/** Why this writer refuses a request by itself, or nothing when the host may have it. */
const refusal = ({ branch, target }: Args, writer: Writer, message: Message): Why | undefined => {
  const proposing = Message.guards.propose(message);
  if (proposing && branch !== undefined && branch === target) return "target";
  if (proposing && writer.change !== null) return "exists";
  if (!proposing && writer.change === null) return "none";
  if (writer.unsettled !== null) return "busy";
  if (writer.moved !== null) return "moved";
  // With no commit of its own there, only the host can see what the branch holds.
  return writer.head === null || parentOf(message) === writer.head ? undefined : "stale";
};

const asked = <R>(
  ports: Ports<R>,
  args: Args,
  writer: Writer,
  { request, message }: Extract<Msg, { _tag: "Asked" }>,
) =>
  Program.gen(function* () {
    const { job, turn } = message.data;
    const why = refusal(args, writer, message);
    if (why !== undefined) {
      yield* ports.emit({ _tag: "refused", job, turn, request, why, head: writer.head });
      return writer;
    }
    yield* ports.publish({ args, id: request, change: writer.change, message });
    return { ...writer, unsettled: { job, turn, request, parent: parentOf(message) } };
  });

/** The writer once its unsettled request has ended, and the one event that tells its asker. None when the answer is for another request. */
const settle = (
  writer: Writer,
  request: DeliveryId,
  answer: Answer,
): { readonly writer: Writer; readonly event: Event } | undefined => {
  const { unsettled } = writer;
  if (unsettled?.request !== request) return undefined;
  const { parent, ...asker } = unsettled;
  const settled = { ...writer, unsettled: null };
  return Answer.match(answer, {
    pushed: ({ repository, change, patchSet, commit, account }) => ({
      writer: {
        ...settled,
        change,
        head: commit,
        patchSets: [...writer.patchSets, { patchSet, commit, parent, ...asker }],
      },
      event: { _tag: "pushed", repository, change, patchSet, commit, asker, account } as const,
    }),
    refused: ({ why, head: confirmed }) => {
      const head = confirmed ?? writer.head;
      return {
        writer: { ...settled, head },
        event: { _tag: "refused", ...asker, why, head } as const,
      };
    },
    moved: ({ expected, found, head: confirmed }) => {
      const moved = { ...asker, expected, found };
      const head = confirmed ?? writer.head;
      return {
        // Where this writer has no commit the move took none of its own, so the asker may name the right one and ask again.
        writer: { ...settled, head, moved: head === null ? null : moved },
        event: { _tag: "moved", ...moved } as const,
      };
    },
  });
};

const answered = <R>(
  ports: Ports<R>,
  writer: Writer,
  { request, answer }: Extract<Msg, { _tag: "Answered" }>,
) =>
  Program.gen(function* () {
    const ended = settle(writer, request, answer);
    if (!ended) return writer;
    yield* ports.emit(ended.event);
    return ended.writer;
  });

/** One message, applied to the saved writer: the new writer, after the outside work the rules ask. */
export const step = <R>(
  ports: Ports<R>,
  args: Args,
  writer: Writer,
  msg: Msg,
): Program.Effect<Writer, never, R> => {
  switch (msg._tag) {
    case "Asked":
      return asked(ports, args, writer, msg);
    case "Answered":
      return answered(ports, writer, msg);
  }
};

/** An event that waits for the answer to its request. Only that answer sends it, so it goes to the one who asked and to nobody else. */
const Late = Schema.Struct({ request: Program.DeliveryId, event: Event });

/** A watch for patch sets of the change that no request of this writer made. It runs under the job that pushed last. */
const Watching = Schema.Struct({
  /** The request of that push, and the patch set it made. */
  id: Program.DeliveryId,
  own: Positive,
  repository: Words,
  change: Positive,
});
const Told = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** What the host is asked: which patch sets came `after` the last one told, or after 0. */
const Question = Schema.Struct({ ...Watching.fields, args: Args, after: Told });

/** What a watch found: every such patch set after the last one told, oldest first. `over` says that the change has ended, or that a newer watch runs. */
const Found = Schema.Struct({
  own: Positive,
  sets: Schema.Array(
    Schema.Struct({ patchSet: Positive, commit: Program.CommitId, account: Schema.NullOr(Words) }),
  ),
  over: Schema.Boolean,
});
export type Watched = { readonly _tag: "Watched" } & typeof Found.Type;

/** The writer, with each event whose request was settled before its own answer came, and how far the change's other patch sets are told. */
export interface Turning {
  readonly writer: Writer;
  readonly kept: ReadonlyArray<typeof Late.Type>;
  /** The last patch set told that no request of ours made, or 0. It outlives its watch, so the next one goes on from here. */
  readonly told: number;
  /** The one watch that may tell something. An answer to any other is dropped. */
  readonly watch: typeof Watching.Type | null;
}

export const starting: Turning = { writer: empty, kept: [], told: 0, watch: null };

/**
 * `step`, for a writer whose answers can fail to come: an asker who lost access is given none, for as long as that lasts. So a request that
 * finds another one unsettled first asks the host how that one ended. The writer takes that in, and the event waits for its own answer.
 *
 * Each push of ours also starts a watch for the patch sets that others push. A newer push takes the watch over, so that a job without access
 * never keeps the news from the next one. What the watch finds is told and saved here alone: `writer` stays as it was, and so its next write
 * still ends as moved.
 */
export const turn = <R>(
  ports: Ports<R> & {
    readonly outcome: (request: DeliveryId) => Program.Effect<Answer | null, never, R>;
    readonly watch: (question: typeof Question.Type) => Program.Effect<void, never, R>;
  },
  args: Args,
  state: Turning,
  msg: Msg | Watched,
): Program.Effect<Turning, never, R> =>
  Program.gen(function* () {
    const { writer, kept, watch } = state;
    if (msg._tag === "Watched") {
      if (watch?.own !== msg.own) return state;
      const { repository, change } = watch;
      const fresh = msg.sets.filter(({ patchSet }) => patchSet > state.told);
      for (const set of fresh)
        yield* ports.emit({ _tag: "pushed", repository, change, asker: null, ...set });
      const told = fresh.at(-1)?.patchSet ?? state.told;
      if (msg.over) return { ...state, told, watch: null };
      yield* ports.watch({ ...watch, args, after: told });
      return { ...state, told };
    }
    if (msg._tag === "Answered") {
      const late = kept.find(({ request }) => request === msg.request);
      const event = late?.event ?? settle(writer, msg.request, msg.answer)?.event;
      if (late) yield* ports.emit(late.event);
      const next = {
        ...state,
        writer: late ? writer : yield* step(ports, args, writer, msg),
        kept: kept.filter((one) => one !== late),
      };
      // A push whose answer came late is older than the one that is watched, and its asker may lose access again.
      if (event?._tag !== "pushed" || (watch && watch.own > event.patchSet)) return next;
      const { repository, change, patchSet: own } = event;
      const started = { id: msg.request, own, repository, change };
      yield* ports.watch({ ...started, args, after: state.told });
      return { ...next, watch: started };
    }
    const request = writer.unsettled?.request;
    const answer = request === undefined ? null : yield* ports.outcome(request);
    const ended =
      request === undefined || answer === null ? undefined : settle(writer, request, answer);
    return {
      ...state,
      writer: yield* step(ports, args, ended?.writer ?? writer, msg),
      kept: ended && request !== undefined ? [...kept, { request, event: ended.event }] : kept,
    };
  });

// ---- the shell: the declared program, which runs `step` on its saved state with the real ports

const Settled = Schema.Struct({ request: Program.DeliveryId, answer: Answer });

/** One publish, handed to the host. Its answer comes back later as `@published`, naming the request it is for. */
export const published: Tool.Deferred<
  "changerequest.publish",
  typeof Ask,
  typeof Settled,
  typeof Schema.Never,
  Publish
> = Tool.deferred("changerequest.publish", {
  parameters: Ask,
  success: Settled,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Publish).call({ ...input, token });
    }),
});

export const publish = {
  role: "codehost",
  path: [],
  operation: "publish",
  version: "4",
  input: Schema.Struct({ ...Ask.fields, token: published.token }),
  answer: Schema.Void,
  events: {},
} as const;
export class Publish extends Program.Service<Publish, Program.Provider<typeof publish>>()(
  "@kalfa/fabrika/changerequest/Publish",
) {}

/** Asks the host how one of this process's own requests ended. Null while nobody can say yet. */
export const outcome = {
  role: "codehost",
  path: [],
  operation: "outcome",
  version: "2",
  input: Schema.Struct({ request: Program.DeliveryId }),
  answer: Schema.NullOr(Answer),
  events: {},
} as const;
export class Outcome extends Program.Service<Outcome, Program.Provider<typeof outcome>>()(
  "@kalfa/fabrika/changerequest/Outcome",
) {}

const ended = Tool.make("changerequest.outcome", {
  parameters: outcome.input,
  success: outcome.answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* Outcome).call(input);
    }),
});

/** Waits for patch sets that no request of this process made. The answer comes back as `@watched`. */
export const watched: Tool.Deferred<
  "changerequest.watch",
  typeof Question,
  typeof Found,
  typeof Schema.Never,
  Watch
> = Tool.deferred("changerequest.watch", {
  parameters: Question,
  success: Found,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Watch).call({ ...input, token });
    }),
});

export const watch = {
  role: "codehost",
  path: [],
  operation: "watch",
  version: "1",
  input: Schema.Struct({ ...Question.fields, token: watched.token }),
  answer: Schema.Void,
  events: {},
} as const;
export class Watch extends Program.Service<Watch, Program.Provider<typeof watch>>()(
  "@kalfa/fabrika/changerequest/Watch",
) {}

export const declaration = Program.make("changerequest", {
  args,
  inputs: {
    propose: Propose.annotate({ actions: ["propose"] }),
    push: Push.annotate({ actions: ["push"] }),
    "@published": published.answer.annotate({ actions: [] }),
    "@watched": watched.answer.annotate({ actions: [] }),
  },
  events,
  outputs: Writer.fields,
  startup: { actions: [] },
  needs: [
    { service: Publish, contract: publish },
    { service: Outcome, contract: outcome },
    { service: Watch, contract: watch },
  ],
});

const Saved = State.make("writer", { schema: Writer, defaultValue: () => empty });

/** Not an output: these are for the ones who asked. */
const Kept = State.make("kept", { schema: Schema.Array(Late), defaultValue: () => [] });
/** Not outputs either: they are about what others pushed, and a reader of the writer must never take that for ours. */
const ToldTo = State.make("told", { schema: Told, defaultValue: () => 0 });
const Watches = State.make("watch", {
  schema: Schema.NullOr(Watching),
  defaultValue: () => null,
});

const ports: Parameters<
  typeof turn<
    | Program.Step
    | Publish
    | Outcome
    | Watch
    | Program.Listed<typeof published.answer.Type>
    | Program.Listed<typeof watched.answer.Type>
  >
>[0] = {
  publish: published,
  watch: watched,
  outcome: (request) => ended({ request }),
  emit: (event) =>
    Event.match(event, {
      pushed: ({ _tag, ...body }) => Program.emit(declaration, "pushed", body),
      refused: ({ _tag, ...body }) => Program.emit(declaration, "refused", body),
      moved: ({ _tag, ...body }) => Program.emit(declaration, "moved", body),
    }),
};

const run = (args: Args, msg: Msg | Watched) =>
  Program.gen(function* () {
    const state = {
      writer: yield* Saved,
      kept: yield* Kept,
      told: yield* ToldTo,
      watch: yield* Watches,
    };
    const { writer, kept, told, watch } = yield* turn(ports, args, state, msg);
    yield* Saved.set(writer);
    yield* Kept.set(kept);
    yield* ToldTo.set(told);
    yield* Watches.set(watch);
  });

const ask = (args: Args, message: Message) =>
  Program.gen(function* () {
    yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
  });

export const implementation = Program.implement(declaration, {
  inputs: {
    propose: (data, { args }) => ask(args, { _tag: "propose", data }),
    push: (data, { args }) => ask(args, { _tag: "push", data }),
    "@published": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
      }),
    "@watched": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* run(args, { _tag: "Watched", ...result.value });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return yield* Saved;
    }),
});
