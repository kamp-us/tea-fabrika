import { Context, Effect, Exit, Layer, Match, Option, Redacted, Scope, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcessSpawner } from "effect/process";

import * as Client from "./internal/client.ts";
import * as Servers from "./internal/servers.ts";
import * as SystemPrompt from "./internal/system-prompt.ts";
import {
  CannotReopen,
  ServersDiffer,
  type SignedOut,
  type Selection,
  type NotOffered,
  type Ended,
  type Harness,
  HarnessFailed,
  NoSession,
  type Open,
  type RequestId,
  NoSuchRequest,
  type Session,
  type TurnId,
  type TurnIdReused,
  type Update,
  SessionId,
  SystemPromptDiffers,
  type SystemPromptUnsupported,
  UnknownHarness,
} from "./values.ts";

interface Input {
  readonly text: string;
  readonly id?: TurnId;
}

interface Live {
  readonly scope: Scope.Closeable;
  readonly signal: AbortSignal;
  readonly answer: (request: RequestId, reply: "allow" | "reject") => boolean;
  readonly session: () => Session;
  readonly set: (to: Selection) => Effect.Effect<Session, NotOffered | HarnessFailed | NoSession>;
  readonly cancel: (turn: TurnId) => Effect.Effect<void>;
  readonly observe: (observer: Client.Observer) => void;
  readonly send: (
    input: Input,
  ) => Stream.Stream<Update | Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused>;
}

// A native span keeps its success value. Reveal the typed words only to the caller.
const reveal =
  <Args extends unknown[], E>(
    call: (...args: Args) => Effect.Effect<Redacted.Redacted<Session>, E>,
  ) =>
  (...args: Args) =>
    Effect.map(call(...args), Redacted.value);

const make = Effect.fnUntraced(function* (rows: Readonly<Record<string, Harness>>) {
  const parent = yield* Scope.Scope;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const sessions = new Map<SessionId, Live>();
  const opening = new Set<SessionId>();
  const find = (name: string) => (Object.hasOwn(rows, name) ? rows[name] : undefined);
  const attach = (row: Harness, start: Client.Start, id: SessionId, given: Client.Given) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(parent);
        const connection = yield* restore(
          Client.connect(row, start, id, given).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Scope.provide(scope),
          ),
        ).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))));
        sessions.set(id, { scope, ...connection });
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            if (sessions.get(id)?.scope === scope) sessions.delete(id);
          }),
        );
        return Redacted.make(connection.session());
      }),
    );

  const open = Effect.fn("agents.open")(function* (input: Open) {
    const row = find(input.harness);
    if (!row) return yield* new UnknownHarness();
    const servers = yield* Servers.snapshot(input.servers);
    const told = yield* SystemPrompt.snapshot(input.systemPrompt);
    const id = SessionId.make(SecureRandom.uuidV4Unsafe());
    // Only the restore branch can report missing history.
    return yield* attach(row, { input }, id, { ...servers, ...told }).pipe(
      Effect.catchTag("CannotReopen", Effect.die),
    );
  });

  const reopen = Effect.fn("agents.reopen")(function* (
    session: Session,
    again: Pick<Open, "servers" | "systemPrompt">,
  ) {
    const { id } = session;
    const row = find(session.harness);
    if (!row) return yield* new CannotReopen();
    return yield* Effect.acquireUseRelease(
      Effect.suspend(() => {
        const old = sessions.get(id);
        if (opening.has(id) || (old && !old.signal.aborted)) return new CannotReopen();
        opening.add(id);
        return Effect.succeed(old);
      }),
      (old) =>
        Effect.gen(function* () {
          const servers = yield* Servers.snapshot(again.servers);
          if (servers.serversHash !== session.serversHash) return yield* new ServersDiffer();
          const told = yield* SystemPrompt.snapshot(again.systemPrompt);
          if (told.systemPromptHash !== session.systemPromptHash)
            return yield* new SystemPromptDiffers();
          if (old) yield* Effect.uninterruptible(Scope.close(old.scope, Exit.void));
          return yield* attach(row, { session }, id, { ...servers, ...told });
        }),
      () => Effect.sync(() => opening.delete(id)),
    );
  });

  const session = Effect.fn("agents.session")(function* (id: SessionId) {
    const live = sessions.get(id);
    if (!live) return yield* new NoSession();
    return Redacted.make(live.session());
  });

  const set = Effect.fn("agents.set")(function* (id: SessionId, to: Selection) {
    const live = sessions.get(id);
    if (!live) return yield* new NoSession();
    return Redacted.make(yield* live.set(to));
  });

  const turn = (
    id: SessionId,
    input: Input,
  ): Stream.Stream<Update | Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused> =>
    Stream.suspend(() => {
      const live = sessions.get(id);
      if (!live) return Stream.fail(new NoSession());
      return live.send(input);
    });

  const prompt = Effect.fn("agents.prompt")(function* (id: SessionId, input: Input) {
    const last = yield* Stream.runLast(turn(id, input));
    const missing = () => new HarnessFailed({ operation: "prompt" });
    if (Option.isNone(last)) return yield* missing();
    return yield* Match.valueTags(last.value, {
      ended: Effect.succeed,
      update: missing,
      permission_request: missing,
      permission_answered: missing,
    });
  });

  const answer = (id: SessionId, request: RequestId, reply: "allow" | "reject") =>
    Effect.suspend(() =>
      sessions.get(id)?.answer(request, reply) ? Effect.void : new NoSuchRequest(),
    );

  const cancel = (id: SessionId, turn: TurnId) =>
    Effect.suspend(() => sessions.get(id)?.cancel(turn) ?? Effect.void);

  const observe = (id: SessionId, observer: Client.Observer) =>
    Effect.suspend(() => {
      const live = sessions.get(id);
      if (!live) return new NoSession();
      live.observe(observer);
      return Effect.void;
    });

  const closed = (id: SessionId) => Effect.sync(() => sessions.get(id)?.signal.aborted ?? true);
  const close = Effect.fn("agents.close")(function* (id: SessionId) {
    const live = sessions.get(id);
    if (!live) return;
    yield* Scope.close(live.scope, Exit.void);
  }, Effect.uninterruptible);

  return {
    open: reveal(open),
    reopen: reveal(reopen),
    session: reveal(session),
    set: reveal(set),
    turn,
    prompt,
    answer,
    cancel,
    observe,
    close,
    closed,
  };
});

export class Agents extends Context.Service<
  Agents,
  {
    readonly open: (
      value: Open,
    ) => Effect.Effect<
      Session,
      UnknownHarness | SystemPromptUnsupported | SignedOut | NotOffered | HarnessFailed
    >;
    readonly reopen: (
      session: Session,
      again: Pick<Open, "servers" | "systemPrompt">,
    ) => Effect.Effect<
      Session,
      | CannotReopen
      | ServersDiffer
      | SystemPromptDiffers
      | SystemPromptUnsupported
      | SignedOut
      | NotOffered
      | HarnessFailed
    >;
    readonly set: (
      id: SessionId,
      to: Selection,
    ) => Effect.Effect<Session, NoSession | NotOffered | HarnessFailed>;
    readonly session: (id: SessionId) => Effect.Effect<Session, NoSession>;
    readonly turn: (
      id: SessionId,
      input: Input,
    ) => Stream.Stream<Update | Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused>;
    readonly prompt: (
      id: SessionId,
      turn: Input,
    ) => Effect.Effect<Ended, NoSession | SignedOut | HarnessFailed | TurnIdReused>;
    readonly answer: (
      id: SessionId,
      request: RequestId,
      reply: "allow" | "reject",
    ) => Effect.Effect<void, NoSuchRequest>;
    readonly cancel: (id: SessionId, turn: TurnId) => Effect.Effect<void>;
    /** Watch one open connection. The newest observer replaces the one before it. */
    readonly observe: (id: SessionId, observer: Client.Observer) => Effect.Effect<void, NoSession>;
    readonly closed: (id: SessionId) => Effect.Effect<boolean>;
    readonly close: (id: SessionId) => Effect.Effect<void>;
  }
>()("@kalfa/agents/Agents") {
  static readonly layer = (
    rows: Readonly<Record<string, Harness>>,
  ): Layer.Layer<Agents, never, ChildProcessSpawner.ChildProcessSpawner> =>
    Layer.effect(Agents, make(rows));
}
