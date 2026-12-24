import { Journal, Program, State, Tool } from "@kalfa/program";
import { Context, Deferred, Effect, Fiber, Queue, Schema, Stream } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import { fault } from "./internal/location.ts";
import { answerLine, read } from "./internal/read.ts";
import { Fault, Line, Range } from "./Syntax.ts";

/** Who takes an answer: the end of a job, the restart of a service, or a script's own question. */
const Kind = Schema.Literals(["job", "restart", "script"]);
export type Kind = typeof Kind.Type;
const Submission = Schema.Struct({
  source: Schema.String,
  question: Schema.optionalKey(Schema.NonEmptyString),
  /** Whose question it is. An id alone does not say, so a typed input that answers one needs this. */
  kind: Schema.optionalKey(Kind),
});
const Choice = Schema.Struct({ name: Schema.String, room: Schema.String, origin: Range });
const Choices = Schema.Array(Choice);
const Question = Schema.Struct({
  id: Schema.NonEmptyString,
  line: Schema.NonEmptyString,
  details: Schema.NonEmptyArray(Schema.NonEmptyString),
});
export type Question = typeof Question.Type;
/** What waits at a typed input. A look only reads, so none of these says that something was sent. */
const Looked = Schema.TaggedUnion({
  open: { question: Question },
  choose: { why: Schema.NonEmptyString, questions: Schema.NonEmptyArray(Question) },
  /** Nothing waits here for this person any more. */
  over: { why: Schema.NonEmptyString },
  /** Nobody can say right now. */
  away: { why: Schema.NonEmptyString },
});
export type Looked = typeof Looked.Type;
export type Look = (
  input: Pick<typeof Submission.Type, "source" | "question">,
) => Effect.Effect<Looked>;
/** One private line for the asker. A later line with the same id takes its place. */
const Said = Schema.Struct({ id: Schema.NonEmptyString, text: Schema.NonEmptyString });
const Receipt = {
  actor: Schema.optionalKey(Schema.NonEmptyString),
  risks: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  entry: Schema.NonEmptyString,
  position: Schema.Int,
  revision: Schema.Int,
  action: Schema.Literals(["stop", "kill"]),
  name: Schema.NonEmptyString,
};
const Reply = Schema.TaggedUnion({
  /** With `said`, the line was answered to this person alone. The room gets no row of it, so their prompt shows both. */
  local: { said: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)) },
  /**
   * The line did what it could here and sent nothing, and this is what its sender reads: a launch that waited was canceled before it left,
   * or `disconnect` alone says what is connected. It is no refusal. Each line of the text is a row of its own.
   */
  canceled: Said.fields,
  accepted: {
    stream: Schema.String,
    entry: Schema.String,
    revision: Schema.Int,
    position: Schema.Int,
  },
  refused: { fault: Fault, questions: Schema.optionalKey(Schema.NonEmptyArray(Question)) },
  confirmationRequired: { question: Schema.optionalKey(Question) },
  ending: Receipt,
  ended: Receipt,
  /** With a request, this computer keeps the launch and nothing has left yet. */
  pending: { request: Schema.optionalKey(Said) },
});
export type Reply = typeof Reply.Type;
const Ref = Schema.Struct({
  id: Program.DeliveryId,
  ...Submission.fields,
  post: Schema.optionalKey(Schema.Literal(true)),
});
const Request = Schema.Struct({
  ...Ref.fields,
  entry: Schema.Literals(["prompt", "exec"]),
  choices: Choices,
});
const Plan = Schema.Union([Reply, Schema.TaggedStruct("dispatch", { request: Schema.Json })]);

/** Only the host sees declarations, room access and the authenticated accepting computer. */
export class LineHost extends Context.Service<
  LineHost,
  {
    readonly post?: (id: Program.DeliveryId, words?: string) => Effect.Effect<Reply>;
    readonly prepare: (
      line: typeof Request.Type,
      node: Line | undefined,
    ) => Effect.Effect<typeof Plan.Type>;
    readonly admit: (local: Program.DeliveryId, request: Schema.Json) => Effect.Effect<Reply>;
    /** Read what waits at a typed input. */
    readonly look?: (line: typeof Request.Type, node: Line) => Effect.Effect<Looked>;
  }
>()("@kalfa/fabsh/LineHost") {}

const refused = (fault: Fault): Reply => ({ _tag: "refused", fault });
const local = { _tag: "local" } as const;
const prepare = Tool.make("select", {
  parameters: Request,
  success: Schema.Struct({ choices: Choices, plan: Plan }),
  execute: Effect.fnUntraced(function* (line) {
    if (line.post) {
      const { post } = yield* LineHost;
      return {
        choices: line.choices,
        plan: post
          ? yield* post(line.id)
          : refused(fault("unsupported", "This prompt cannot post.", { start: 0, end: 0 })),
      };
    }
    const { faults, nodes } = read(line.source, line.entry);
    const node = nodes[0];
    let choices = line.choices;
    if (faults[0]) return { choices, plan: refused(faults[0]) };

    if (node && Line.guards.imports(node)) {
      const names = new Map<string, Range>();
      for (const { text, range } of node.names) {
        const earlier = names.get(text);
        if (earlier)
          return {
            choices,
            plan: refused(
              fault("duplicate", "Import this name only once.", range, { related: [earlier] }),
            ),
          };
        names.set(text, range);
      }
      // Keep the intended source even when this check cannot open it.
      choices = [
        ...choices.filter((c) => !names.has(c.name)),
        ...node.names.map(({ text, range }) => ({
          name: text,
          room: node.room.text,
          origin: range,
        })),
      ];
    }
    const plan = yield* (yield* LineHost).prepare({ ...line, choices }, node);
    return { choices, plan };
  }),
});
const admit = Tool.make("admit", {
  parameters: Schema.Struct({ id: Program.DeliveryId, request: Schema.Json }),
  success: Reply,
  execute: ({ id, request }) => LineHost.use((host) => host.admit(id, request)),
});

const Retry = Schema.TaggedUnion({
  prepare: { choices: Choices },
  dispatch: { request: Schema.Json },
});
const Message = Schema.Struct({
  ...Ref.fields,
  entry: Request.fields.entry,
  retry: Schema.optionalKey(Retry),
});
const Answer = Schema.Struct({
  id: Program.DeliveryId,
  reply: Reply,
  /** The imports that the next line sees. */
  choices: Schema.optionalKey(Choices),
  retry: Schema.optionalKey(Retry),
});
const selections = State.make("imports", { schema: Choices, defaultValue: () => [] });
const last = State.make("reply", {
  schema: Answer,
  defaultValue: () => ({ id: Program.DeliveryId.make("initial"), reply: local }),
});
const fabsh = Program.make("fabsh").pipe(
  Program.inputs(Message, function* ({ retry, ...line }) {
    // A pending check retains its own choices. Resuming it cannot replace a newer import.
    const before = retry?._tag === "prepare" ? retry.choices : yield* selections;
    const { choices, plan } =
      retry?._tag === "dispatch"
        ? { choices: before, plan: retry }
        : yield* prepare({ ...line, choices: before });
    if (!retry) yield* selections.set(choices);
    const reply =
      plan._tag === "dispatch" ? yield* admit({ id: line.id, request: plan.request }) : plan;
    const resume =
      plan._tag === "dispatch"
        ? plan
        : plan._tag === "pending" ||
            plan._tag === "ending" ||
            plan._tag === "ended" ||
            (plan._tag === "confirmationRequired" && !!plan.question)
          ? Retry.cases.prepare.make({ choices: before })
          : undefined;
    yield* last.set({
      id: (yield* Program.Step).id,
      reply,
      choices: yield* selections,
      ...(resume ? { retry: resume } : {}),
    });
  }),
  Program.outputs(Answer, function* () {
    return yield* last;
  }),
);
const fresh = () => Program.DeliveryId.make(SecureRandom.uuidV4Unsafe());
const decode = Schema.decodeUnknownOption(Submission, { onExcessProperty: "error" });

/** One private journal and stream per prompt. The optional caller key identifies retries in this prompt only. */
export const openPrompt = Effect.fn("fabsh.openPrompt")(function* (
  entry: typeof Message.fields.entry.Type,
) {
  const host = yield* LineHost;
  const live = new Map<Program.DeliveryId, string>();
  yield* Effect.addFinalizer(() => Effect.sync(() => live.clear()));
  const queue = yield* Queue.unbounded<Program.Delivery<typeof Message.Type>>();
  const waiting = new Map<Program.DeliveryId, Deferred.Deferred<typeof Answer.Type>>();
  const worker = yield* Stream.fromQueue(queue).pipe(
    fabsh(),
    Stream.runForEach((answer) => {
      const waiter = waiting.get(answer.id);
      waiting.delete(answer.id);
      return waiter ? Deferred.succeed(waiter, answer) : Effect.void;
    }),
    Effect.provideService(LineHost, {
      ...host,
      post: (id) =>
        Effect.suspend(() => {
          const words = live.get(id);
          live.delete(id);
          return host.post
            ? host.post(id, words)
            : Effect.succeed(
                refused(fault("unsupported", "This prompt cannot post.", { start: 0, end: 0 })),
              );
        }),
    }),
    Effect.provide(Journal.layerMemory),
    Effect.forkScoped,
  );
  const offers = new Map<string, string>();
  let choices: typeof Choices.Type = [];
  const look: Look = Effect.fnUntraced(function* ({ source, question }) {
    const { nodes, faults } = read(source, entry);
    const node = nodes[0];
    if (faults[0] || node?._tag !== "input" || !host.look)
      return {
        _tag: "away",
        why: faults[0]?.explanation ?? "The accepting computer refused this request.",
      };
    const line = { id: fresh(), source, entry, choices, ...(question ? { question } : {}) };
    return yield* host.look(line, node);
  });
  const attempts = new Map<
    Program.DeliveryId,
    {
      question: string | undefined;
      kind: Kind | undefined;
      post: boolean;
      source: string;
      id: Program.DeliveryId;
      answer: Deferred.Deferred<typeof Answer.Type>;
    }
  >();
  const send = Effect.fnUntraced(function* (
    input: typeof Submission.Type,
    key: Program.DeliveryId | undefined,
    /** Whether the caller read what the last reply asked. If not, a remembered question goes out with no kind, as a guess. */
    asked: boolean,
  ): Effect.fn.Return<Reply> {
    const decoded = decode(input);
    if (decoded._tag === "None")
      return refused(fault("invalid", "Submit a single line.", { start: 0, end: 0 }));
    const { source, kind: given } = decoded.value;
    const parsed = read(source, entry);
    const post = parsed.nodes[0];
    const posting = post?._tag === "post" && !parsed.faults.length;
    const reference = posting
      ? yield* Digest.Digest.use((d) =>
          d.digestHex(Digest.sha256, new TextEncoder().encode(JSON.stringify(source))),
        ).pipe(Effect.provide(Digest.layerWebCrypto), Effect.orDie)
      : source;
    const prior = key === undefined ? undefined : attempts.get(key);
    const line = answerLine(parsed);
    // A person chooses the question that a typed input answers. The prompt never remembers one for it.
    const typed = post?._tag === "input";
    const question = prior
      ? prior.question
      : (decoded.value.question ?? (typed ? undefined : offers.get(line)));
    const kind = typed
      ? given
      : prior
        ? prior.kind
        : (given ?? (question && asked ? "job" : undefined));
    if (
      (decoded.value.question && prior && question !== decoded.value.question) ||
      (prior && prior.source !== reference) ||
      (prior && prior.post !== posting)
    )
      return refused(
        fault("conflict", "This request already has another line.", {
          start: 0,
          end: source.length,
        }),
      );
    const wait = (answer: Deferred.Deferred<typeof Answer.Type>) =>
      Deferred.await(answer).pipe(
        Effect.raceFirst(Fiber.join(worker).pipe(Effect.andThen(Effect.interrupt))),
      );
    const saved = prior ? yield* wait(prior.answer) : undefined;
    if (!posting && saved && !saved.retry) return saved.reply;
    // Sending the same typed input again reads its question again. Only a new line answers it.
    const again =
      typed && saved?.reply._tag === "confirmationRequired" ? saved.reply.question?.id : undefined;
    if (again) {
      const looked = yield* look({ source, question: again });
      if (looked._tag === "open")
        return { _tag: "confirmationRequired", question: looked.question };
      const { why } = looked;
      return refused(fault("question", why, { start: 0, end: source.length }));
    }
    const answer = yield* Deferred.make<typeof Answer.Type>();
    const id = prior?.id ?? fresh();
    const delivery = fresh();
    if (key !== undefined)
      attempts.set(key, { question, kind, post: posting, source: reference, id, answer });
    waiting.set(delivery, answer);
    if (posting && !prior) live.set(id, post.text);
    yield* Queue.offer(
      queue,
      Program.deliver(
        {
          ...(posting ? { source: "", post: true as const } : { source }),
          entry,
          id,
          ...(question ? { question } : {}),
          ...(kind ? { kind } : {}),
          ...(saved?.retry ? { retry: saved.retry } : {}),
        },
        { id: delivery },
      ),
    );
    const answered = yield* wait(answer).pipe(Effect.ensuring(Effect.sync(() => live.delete(id))));
    const { reply } = answered;
    choices = answered.choices ?? choices;
    if (reply._tag === "confirmationRequired" && reply.question)
      offers.set(answerLine(read(reply.question.line, entry)), reply.question.id);
    else if (
      question &&
      reply._tag !== "pending" &&
      !(reply._tag === "refused" && reply.fault.code === "offline") &&
      offers.get(line) === question
    )
      offers.delete(line);
    return reply;
  });
  // The caller's retry key is prompt-local. The room knows the post's own id.
  const postId = (key: Program.DeliveryId) => {
    const attempt = attempts.get(key);
    return attempt?.post ? attempt.id : undefined;
  };
  /** The id that a line's own send carries. */
  const lineId = (key: Program.DeliveryId) => {
    const attempt = attempts.get(key);
    return attempt?.post === false ? attempt.id : undefined;
  };
  return {
    /**
     * Answers the question that it names. A `--yes` that names none carries the one this prompt was last asked at that
     * line, so it is no fresh command, but with no kind: nobody says that its person saw it.
     */
    submit: (input: typeof Submission.Type, key?: Program.DeliveryId) => send(input, key, false),
    look,
    /** For a caller that reads each reply before it sends the next line. A `--yes` answers what the last reply asked. */
    line: (source: string, key?: Program.DeliveryId) => send({ source }, key, true),
    postId,
    lineId,
  };
});
