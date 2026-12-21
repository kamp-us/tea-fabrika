import { Context, Effect, Exit, Layer, Match, Option, Redacted, Scope, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcessSpawner } from "effect/process";

import * as Client from "./internal/client.ts";
import {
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
  UnknownHarness,
} from "./values.ts";

interface Input {
  readonly text: string;
  readonly id?: TurnId;
}

interface Live {
  readonly scope: Scope.Closeable;
  readonly answer: (request: RequestId, reply: "allow" | "reject") => boolean;
  readonly session: () => Session;
  readonly set: (to: Selection) => Effect.Effect<Session, NotOffered | HarnessFailed | NoSession>;
  readonly cancel: (turn: TurnId) => Effect.Effect<void>;
  readonly send: (
    input: Input,
  ) => Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused>;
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

  const open = Effect.fn("agents.open")(function* (value: Open) {
    const { harness } = value;
    const row = Object.hasOwn(rows, harness) ? rows[harness] : undefined;
    if (!row) return yield* new UnknownHarness();
    const id = SessionId.make(SecureRandom.uuidV4Unsafe());
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(parent);
        const connection = yield* restore(
          Client.connect(row, value, id).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Scope.provide(scope),
          ),
        ).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))));
        sessions.set(id, { scope, ...connection });
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(id)),
        );
        return Redacted.make(connection.session());
      }),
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
  ): Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused> =>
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

  const close = Effect.fn("agents.close")(function* (id: SessionId) {
    const live = sessions.get(id);
    if (!live) return;
    yield* Scope.close(live.scope, Exit.void);
  }, Effect.uninterruptible);

  return {
    open: reveal(open),
    session: reveal(session),
    set: reveal(set),
    turn,
    prompt,
    answer,
    cancel,
    close,
  };
});

export class Agents extends Context.Service<
  Agents,
  {
    readonly open: (
      value: Open,
    ) => Effect.Effect<Session, UnknownHarness | NotOffered | HarnessFailed>;
    readonly set: (
      id: SessionId,
      to: Selection,
    ) => Effect.Effect<Session, NoSession | NotOffered | HarnessFailed>;
    readonly session: (id: SessionId) => Effect.Effect<Session, NoSession>;
    readonly turn: (
      id: SessionId,
      input: Input,
    ) => Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused>;
    readonly prompt: (
      id: SessionId,
      turn: Input,
    ) => Effect.Effect<Ended, NoSession | HarnessFailed | TurnIdReused>;
    readonly answer: (
      id: SessionId,
      request: RequestId,
      reply: "allow" | "reject",
    ) => Effect.Effect<void, NoSuchRequest>;
    readonly cancel: (id: SessionId, turn: TurnId) => Effect.Effect<void>;
    readonly close: (id: SessionId) => Effect.Effect<void>;
  }
>()("@kalfa/agents/Agents") {
  static readonly layer = (
    rows: Readonly<Record<string, Harness>>,
  ): Layer.Layer<Agents, never, ChildProcessSpawner.ChildProcessSpawner> =>
    Layer.effect(Agents, make(rows));
}
