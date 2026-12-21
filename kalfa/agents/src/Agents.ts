import { Context, Effect, Exit, Layer, Match, Option, Scope, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcessSpawner } from "effect/process";

import * as Client from "./internal/client.ts";
import {
  applyUpdate,
  type Ended,
  type Harness,
  HarnessFailed,
  NoSession,
  type Open,
  type RequestId,
  NoSuchRequest,
  type Session,
  startSession,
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
  value: Session;
  readonly cancel: (turn: TurnId) => Effect.Effect<void>;
  readonly send: (
    input: Input,
    publish: (item: Update | Ended) => void,
  ) => Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused>;
}

const make = Effect.fnUntraced(function* (rows: Readonly<Record<string, Harness>>) {
  const parent = yield* Scope.Scope;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const sessions = new Map<SessionId, Live>();

  const open = Effect.fn("agents.open")(function* (value: Open) {
    const { harness, folder } = value;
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
        const initial = startSession({ id, harness, folder });
        sessions.set(id, { scope, ...connection, value: initial });
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(id)),
        );
        return initial;
      }),
    );
  });

  const session = Effect.fn("agents.session")(function* (id: SessionId) {
    const live = sessions.get(id);
    if (!live) return yield* new NoSession();
    return live.value;
  });

  const turn = (
    id: SessionId,
    input: Input,
  ): Stream.Stream<Update | Ended, NoSession | HarnessFailed | TurnIdReused> =>
    Stream.suspend(() => {
      const live = sessions.get(id);
      if (!live) return Stream.fail(new NoSession());
      return live.send(input, (item) => {
        live.value = applyUpdate(live.value, item);
      });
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

  return { open, session, turn, prompt, answer, cancel, close };
});

export class Agents extends Context.Service<
  Agents,
  {
    readonly open: (value: Open) => Effect.Effect<Session, UnknownHarness | HarnessFailed>;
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
