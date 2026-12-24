import {
  type AnyMessage,
  client,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type SessionNotification,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Predicate,
  Queue,
  Result,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";

import {
  applyUpdate,
  CannotReopen,
  SignedOut,
  type Session,
  startSession,
  NotOffered,
  type Selection,
  Ended,
  type Harness,
  HarnessFailed,
  NoSession,
  type RequestId,
  type Update,
  type Open,
  type SessionId,
  StopReason,
  SystemPromptUnsupported,
  TurnId,
  TurnIdReused,
} from "../values.ts";
import * as Options from "./options.ts";
import * as Permission from "./permissions.ts";
import type * as Servers from "./servers.ts";
import type * as SystemPrompt from "./system-prompt.ts";

// The one shape that offers `auth/status`. Any other one offers nothing, and the session opens as before.
const OffersStatus = Schema.Struct({ status: Schema.Record(Schema.String, Schema.Unknown) });
const Initialized = Schema.Struct({
  protocolVersion: Schema.Literal(PROTOCOL_VERSION),
  agentCapabilities: Schema.optionalKey(
    Schema.Struct({
      auth: Schema.optionalKey(Schema.Unknown),
      loadSession: Schema.optionalKey(Schema.Boolean),
      sessionCapabilities: Schema.optionalKey(
        Schema.Struct({
          resume: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
          // An object offers it, also an empty one. Anything else offers nothing.
          systemPrompt: Schema.optionalKey(Schema.Unknown),
        }),
      ),
    }),
  ),
});
// Only these per-turn counts come from outside the stable protocol.
const Reply = Schema.Struct({
  stopReason: StopReason,
  usage: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        inputTokens: Schema.Natural,
        outputTokens: Schema.Natural,
        cachedReadTokens: Schema.optionalKey(Schema.NullOr(Schema.Natural)),
      }),
    ),
  ),
});

const signedOut = (cause: unknown) => cause instanceof RequestError && cause.code === -32000;

const request = <S extends Schema.ConstraintDecoder<unknown>>(
  operation: HarnessFailed["operation"],
  schema: S,
  send: () => Promise<unknown>,
) => {
  const failed = () => new HarnessFailed({ operation });
  return Effect.tryPromise({
    try: send,
    catch: (cause) => {
      if (signedOut(cause)) return new SignedOut();
      if (
        operation === "reopen" &&
        cause instanceof RequestError &&
        (cause.code === -32002 || cause.code === -32601)
      )
        return new CannotReopen();
      return failed();
    },
  }).pipe(
    Effect.flatMap((answer) =>
      Schema.decodeUnknownEffect(schema)(answer).pipe(Effect.mapError(failed)),
    ),
  );
};

const ended = (turn: TurnId, { stopReason, usage }: typeof Reply.Type): Ended =>
  Ended.make({
    turn,
    reason: stopReason,
    answer: null,
    usage: {
      tokens: usage
        ? {
            input: usage.inputTokens,
            output: usage.outputTokens,
            cached: usage.cachedReadTokens ?? null,
          }
        : null,
    },
  });

/** One child per tool id, including calls completed in their first update. */
const tools = () => {
  const calls = new Map<string, Effect.Effect<void>>();
  const observe = Effect.fnUntraced(function* (update: SessionUpdate) {
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
    const { toolCallId, status } = update;
    if (update.sessionUpdate === "tool_call" && !calls.has(toolCallId)) {
      const done = yield* Deferred.make<void>();
      const child = yield* Deferred.await(done).pipe(
        Effect.withSpan("agents.tool", {
          attributes: {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.call.id": toolCallId,
          },
        }),
        Effect.forkChild({ startImmediately: true }),
      );
      calls.set(toolCallId, Effect.andThen(Deferred.succeed(done, undefined), Fiber.join(child)));
    }
    if (status === "completed" || status === "failed") {
      const finish = calls.get(toolCallId);
      if (finish) {
        yield* finish;
        calls.set(toolCallId, Effect.void);
      }
    }
  });
  const finish = Effect.suspend(() => Effect.all(calls.values(), { discard: true }));
  return { observe, finish };
};

type Failure = SignedOut | HarnessFailed | NoSession | TurnIdReused;
type Reader = Queue.Enqueue<Update | Ended, Failure | Cause.Done>;
type Outcome = Exit.Exit<Ended, SignedOut | HarnessFailed | NoSession>;

/** What a host must see in wire order, even when nobody reads the turn. These run inside the
 * connection's own callbacks, so they may only write down what happened. */
export interface Observer {
  /** The prompt is on the wire. True sends a cancel right behind it. */
  readonly prompted: (turn: TurnId) => boolean;
  /** The harness answered the prompt. A lost connection never gets here. */
  readonly answered: (turn: TurnId, how: "ended" | "malformed" | "interrupted") => void;
  /** The session's cost so far, reported at any time. */
  readonly total: (cost: { readonly amount: number; readonly currency: string }) => void;
}

interface LiveTurn {
  readonly text: string;
  readonly readers: Set<Reader>;
  producer?: Fiber.Fiber<void>;
  reply?: Promise<Outcome>;
  abandoned: boolean;
}

const failed = () => new HarnessFailed({ operation: "prompt" });
const deliver = (reader: Reader, outcome: Outcome) => {
  if (Exit.isFailure(outcome)) return Queue.failCauseUnsafe(reader, outcome.cause);
  Queue.offerUnsafe(reader, outcome.value);
  return Queue.endUnsafe(reader);
};

/** What goes to the harness with each opening of a session, and the hashes that are saved of it. */
export type Given = Servers.Snapshot & SystemPrompt.Snapshot;
export type Start = { readonly input: Open } | { readonly session: Session };

export const connect = Effect.fnUntraced(function* (
  row: Harness,
  setup: Start,
  id: SessionId,
  { mcpServers, serversHash, systemPrompt: text, systemPromptHash }: Given,
) {
  const value = "input" in setup ? setup.input : setup.session;
  const rule = value.permissions;
  const { input, output } = yield* row.start(value.folder);
  const wire = ndJsonStream(output, input);
  const messages = new WeakSet<object>();
  // The library raises one kind of error for an error answer and for a reply it cannot read. Only
  // the second carries the whole message, the very object that came in here.
  const reader = wire.readable.getReader();
  const readable = new ReadableStream<AnyMessage>(
    {
      pull: async (controller) => {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        messages.add(value);
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
  const unfit = ({ data }: RequestError) =>
    typeof data === "object" && data !== null && messages.has(data);
  let configure: ((params: SessionNotification) => void) | undefined;
  let observer: Observer | undefined;
  let receive: ((params: SessionNotification) => void) | undefined;
  let active:
    | {
        readonly turn: TurnId;
        readonly sessionId: string;
        readonly permissions: Effect.Success<ReturnType<typeof Permission.make>>;
        readonly notify: () => Promise<void>;
      }
    | undefined;
  const turns = new Map<TurnId, LiveTurn | { readonly text: string; readonly outcome: Outcome }>();
  // Close the connection and wake its readers before interrupting the producers.
  const producers = yield* Scope.fork(yield* Scope.Scope);
  let closed = false;
  const { agent, signal } = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        client()
          .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
            active && params.sessionId === active.sessionId
              ? active.permissions.receive(params, signal)
              : Permission.cancelled,
          )
          .onNotification(methods.client.session.update, ({ params }) => {
            configure?.(params);
            receive?.(params);
          })
          .connect({ readable, writable: wire.writable }),
      catch: () => new HarnessFailed({ operation: "start" }),
    }),
    (connection) =>
      Effect.gen(function* () {
        closed = true;
        active?.permissions.finish("close");
        active = undefined;
        receive = undefined;
        configure = undefined;
        connection.close();
        for (const entry of turns.values()) {
          if ("outcome" in entry) continue;
          // Closing the SDK ends the dispatched prompt. Drain its permission
          // decisions in order before we fail the readers.
          if (entry.reply && entry.producer) yield* Fiber.await(entry.producer);
          const cause = Cause.fail(entry.reply ? failed() : new NoSession());
          for (const reader of entry.readers) Queue.failCauseUnsafe(reader, cause);
        }
        turns.clear();
      }),
  );
  const { agentCapabilities } = yield* request("initialize", Initialized, () =>
    agent.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION }),
  );
  // Without this look the harness would drop the text and work without it, and nobody would know.
  if (
    text !== undefined &&
    !Predicate.isObject(agentCapabilities?.sessionCapabilities?.systemPrompt)
  )
    return yield* new SystemPromptUnsupported();
  // A harness may open a session for someone who is signed out, and fail only at the prompt. So one that can say is asked.
  if (Schema.is(OffersStatus)(agentCapabilities?.auth)) {
    // Any other word and any error says nothing, and the open itself will tell.
    const state = yield* Effect.promise(() =>
      agent.request(methods.agent.auth.status, {}).then(
        (answer) => answer.state,
        () => "unknown",
      ),
    );
    if (state === "unauthenticated") return yield* new SignedOut();
  }
  const systemPrompt = text && {
    mode: "append" as const,
    content: [{ type: "text" as const, text }],
  };
  const params = { cwd: value.folder, mcpServers, ...(systemPrompt && { systemPrompt }) };
  const { seed, configOptions } = yield* Effect.gen(function* () {
    if ("input" in setup) {
      const opened = yield* request("open", Options.Opened, () =>
        agent.request(methods.agent.session.new, params),
      );
      return {
        seed: startSession({
          ...setup.input,
          id,
          remote: opened.sessionId,
          serversHash,
          ...(systemPromptHash && { systemPromptHash }),
        }),
        configOptions: opened.configOptions,
      };
    }
    const restore = { ...params, sessionId: setup.session.remote };
    const session = methods.agent.session;
    const send = agentCapabilities?.sessionCapabilities?.resume
      ? () => agent.request(session.resume, restore)
      : agentCapabilities?.loadSession
        ? () => agent.request(session.load, restore)
        : undefined;
    if (!send) return yield* new CannotReopen();
    const restored = yield* request("reopen", Options.Restored, send);
    return { seed: setup.session, configOptions: restored.configOptions };
  });
  const sessionId = seed.remote;
  let offers = Options.offers(configOptions ?? []);
  let current = Options.resolve(seed, offers);
  const session = () => current;
  const replace = (next: ReturnType<typeof Options.offers>) => {
    offers = next;
    current = Options.resolve(current, next);
  };
  // Observe fallbacks even between prompts and after the last reader leaves.
  configure = ({ sessionId: remote, update }) => {
    if (sessionId !== remote) return;
    if (update.sessionUpdate === "config_option_update")
      replace(Options.offers(update.configOptions));
    if (update.sessionUpdate === "usage_update" && update.cost) observer?.total(update.cost);
  };

  // A caller can leave before its write settles. Keep the answer in wire order
  // and wait for it before looking up the next choice or sending a prompt.
  const writes = yield* Semaphore.make(1);
  let change: Promise<Exit.Exit<void, HarnessFailed | SignedOut>> | undefined;
  const settled = Effect.suspend(() => {
    const reply = change;
    return reply ? Effect.promise(() => reply) : Effect.void;
  });
  const choose = Effect.fnUntraced(function* (to: Selection) {
    for (const option of ["model", "effort"] as const) {
      const word = to[option];
      if (word === undefined) continue;
      const offered = offers[option];
      if (!offered || !Options.includes(offered, word)) return yield* new NotOffered({ option });
      const failure = (cause?: unknown) =>
        Exit.fail(signedOut(cause) ? new SignedOut() : new HarnessFailed({ operation: "set" }));
      if (closed) return yield* failure();
      const reply = agent
        .request(methods.agent.session.setConfigOption, {
          sessionId,
          configId: offered.id,
          value: word,
        })
        .then((answer) => {
          const decoded = Schema.decodeUnknownResult(Options.Changed)(answer);
          if (closed || Result.isFailure(decoded)) return failure();
          replace(Options.offers(decoded.success.configOptions));
          current = { ...current, [option]: { ...current[option], typed: word } };
          return Exit.void;
        }, failure);
      change = reply;
      const outcome = yield* Effect.promise(() => reply);
      yield* outcome;
    }
    return current;
  });
  const selection =
    "input" in setup
      ? setup.input
      : {
          ...(seed.model.typed === null ? {} : { model: seed.model.typed }),
          ...(seed.effort.typed === null ? {} : { effort: seed.effort.typed }),
        };
  yield* choose(selection);
  const set = Effect.fnUntraced(function* (to: Selection) {
    yield* settled;
    if (closed) return yield* new NoSession();
    return yield* choose(to).pipe(
      Effect.catchTag("SignedOut", () => new HarnessFailed({ operation: "set" })),
    );
  }, writes.withPermit);

  // ACP routes by session alone. A reader can leave while its request is still on the wire.
  const gate = yield* Semaphore.make(1);
  let pending: Promise<void | Outcome> = Promise.resolve();

  // Claim and enqueue together. A late cancel must never reach a successor.
  const takeCancel = (turn: TurnId) => {
    if (closed || active?.turn !== turn) return;
    const current = active;
    active = undefined;
    current.permissions.finish("cancel");
    // A failed write shuts down the SDK connection and rejects the pending prompt.
    return current.notify().catch(() => undefined);
  };
  const answer = (request: RequestId, reply: "allow" | "reject") =>
    active?.permissions.answer(request, reply) ?? false;
  const cancel = (turn: TurnId) => Effect.promise(() => takeCancel(turn) ?? Promise.resolve());

  const run = Effect.fn("agents.turn")(function* (
    turn: TurnId,
    entry: LiveTurn,
    publish: (item: Update) => void,
  ) {
    yield* Effect.annotateCurrentSpan({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.conversation.id": id,
      "kalfa.agents.turn.id": turn,
    });
    const inbox = yield* Queue.unbounded<Update, Cause.Done>();
    const offer = (item: Update) => {
      Queue.offerUnsafe(inbox, item);
    };
    const permissions = yield* Permission.make(turn, rule, row.cancels, offer);
    const calls = tools();
    const span = yield* Effect.option(Effect.currentSpan);
    const waitForReply = yield* writes.withPermit(
      Effect.gen(function* () {
        yield* settled;
        if (closed || !entry.readers.size) return yield* Effect.interrupt;
        // Nothing can be sent any more, and nothing was.
        if (signal.aborted) {
          Queue.endUnsafe(inbox);
          return Effect.succeed(Exit.fail(new NoSession()));
        }
        if (Option.isSome(span)) {
          if (current.model.resolved !== null)
            span.value.attribute("gen_ai.request.model", current.model.resolved);
          if (current.effort.resolved !== null)
            span.value.attribute("kalfa.agents.effort", current.effort.resolved);
        }
        receive = (params) => {
          if (params.sessionId === sessionId)
            offer({ _tag: "update", turn, update: params.update });
        };
        active = {
          turn,
          sessionId,
          permissions,
          notify: () => {
            if (Option.isSome(span)) span.value.attribute("kalfa.agents.cancel_requested", true);
            return agent.notify(methods.agent.session.cancel, { sessionId });
          },
        };
        // Keep the validated outcome even if every reader leaves before the SDK settles.
        const settle = (outcome: Outcome, how?: "ended" | "malformed" | "interrupted") => {
          if (how) observer?.answered(turn, how);
          active = undefined;
          receive = undefined;
          permissions.finish("ended");
          Queue.endUnsafe(inbox);
          return outcome;
        };
        const reply = agent
          .request(methods.agent.session.prompt, {
            sessionId,
            prompt: [{ type: "text", text: entry.text }],
          })
          .then(
            (value) =>
              Result.match(Schema.decodeUnknownResult(Reply)(value), {
                onSuccess: (response) => settle(Exit.succeed(ended(turn, response)), "ended"),
                onFailure: () => settle(Exit.fail(failed()), "malformed"),
              }),
            // An error is an answer. A closed connection is not.
            (cause: unknown) =>
              settle(
                Exit.fail(signedOut(cause) ? new SignedOut() : failed()),
                cause instanceof RequestError
                  ? unfit(cause)
                    ? "malformed"
                    : "interrupted"
                  : undefined,
              ),
          );
        entry.reply = reply;
        pending = reply;
        if (observer?.prompted(turn)) void takeCancel(turn);
        return Effect.promise(() => reply);
      }),
    );
    yield* Stream.fromQueue(inbox).pipe(
      Stream.runForEach((item) =>
        Effect.map("update" in item ? calls.observe(item.update) : Effect.void, () =>
          publish(item),
        ),
      ),
      Effect.ensuring(calls.finish),
    );
    const outcome = yield* waitForReply;
    const end = yield* outcome;
    const { tokens } = end.usage;
    yield* Effect.annotateCurrentSpan("gen_ai.response.finish_reasons", [end.reason]);
    if (tokens) {
      yield* Effect.annotateCurrentSpan({
        "gen_ai.usage.input_tokens": tokens.input,
        "gen_ai.usage.output_tokens": tokens.output,
      });
      if (tokens.cached !== null)
        yield* Effect.annotateCurrentSpan("gen_ai.usage.cache_read.input_tokens", tokens.cached);
    }
    return end;
  });

  const finish = (turn: TurnId, entry: LiveTurn, outcome: Outcome) => {
    if (turns.get(turn) !== entry) return;
    turns.set(turn, { text: entry.text, outcome });
    for (const reader of entry.readers) deliver(reader, outcome);
    entry.readers.clear();
  };

  const detach = (turn: TurnId, entry: LiveTurn, reader: Reader) =>
    Effect.suspend(() => {
      if (!entry.readers.delete(reader) || turns.get(turn) !== entry) return Effect.void;
      void takeCancel(turn);
      if (entry.readers.size || entry.abandoned) return Effect.void;
      // An unsent turn can leave the queue. Once sent, only the SDK reply can free its readers.
      if (!entry.reply) turns.delete(turn);
      else {
        entry.abandoned = true;
        // The original drain and its spans stop here. Until the reply, a returning
        // stream can still read new updates without restarting the session fold.
        if (receive) {
          receive = ({ sessionId: remote, update }) => {
            if (remote !== sessionId) return;
            for (const output of entry.readers)
              Queue.offerUnsafe(output, { _tag: "update", turn, update });
          };
        }
        void entry.reply.then((outcome) => finish(turn, entry, outcome));
      }
      return entry.producer ? Fiber.interrupt(entry.producer) : Effect.void;
    });

  const start = Effect.fnUntraced(function* (turn: TurnId, entry: LiveTurn) {
    yield* Effect.promise(() => pending);
    if (closed || !entry.readers.size) return;
    const outcome = yield* Effect.exit(
      run(turn, entry, (item) => {
        if (entry.abandoned) return;
        // Config was already applied on receipt. The queue may hold an older list.
        if (!closed && !("update" in item && item.update.sessionUpdate === "config_option_update"))
          current = applyUpdate(current, item);
        for (const output of entry.readers) Queue.offerUnsafe(output, item);
      }),
    );
    if (entry.abandoned || closed) return;
    if (Exit.isSuccess(outcome)) current = applyUpdate(current, outcome.value);
    finish(turn, entry, outcome);
  }, gate.withPermit);

  const send = ({ id: supplied, text }: { readonly id?: TurnId; readonly text: string }) =>
    Stream.callback<Update | Ended, Failure>((reader) =>
      Effect.acquireRelease(
        Effect.gen(function* () {
          if (closed) return yield* new NoSession();
          const turn = supplied ?? TurnId.make(SecureRandom.uuidV4Unsafe());
          const old = turns.get(turn);
          if (old) {
            if (old.text !== text) return yield* new TurnIdReused();
            if ("outcome" in old) {
              deliver(reader, old.outcome);
              return Effect.void;
            }
            old.readers.add(reader);
            return detach(turn, old, reader);
          }
          const entry: LiveTurn = {
            text,
            readers: new Set([reader]),
            abandoned: false,
          };
          turns.set(turn, entry);
          entry.producer = yield* Effect.forkIn(start(turn, entry), producers, {
            startImmediately: true,
          });
          return detach(turn, entry, reader);
        }),
        (release) => release,
      ),
    );
  const observe = (next: Observer) => {
    observer = next;
  };
  return { session, set, send, answer, cancel, observe, signal };
});
