import { Context, Effect, Exit, Layer, Scope } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcessSpawner } from "effect/process";

import * as Client from "./internal/client.ts";
import {
  type Ended,
  type Harness,
  type HarnessFailed,
  NoSession,
  type Open,
  type Permissions,
  Session,
  SessionId,
  UnknownHarness,
} from "./values.ts";

interface Live {
  readonly scope: Scope.Closeable;
  readonly permissions: Permissions;
  readonly send: (text: string) => Effect.Effect<Ended, HarnessFailed>;
}

const make = Effect.fnUntraced(function* (rows: Readonly<Record<string, Harness>>) {
  const parent = yield* Scope.Scope;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const sessions = new Map<SessionId, Live>();

  const open = Effect.fn("agents.open")(function* (value: Open) {
    const { harness, folder, permissions } = value;
    const row = Object.hasOwn(rows, harness) ? rows[harness] : undefined;
    if (!row) return yield* new UnknownHarness();
    const id = SessionId.make(SecureRandom.uuidV4Unsafe());
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(parent);
        const send = yield* restore(
          Client.connect(row, value, id).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Scope.provide(scope),
          ),
        ).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))));
        sessions.set(id, { scope, permissions, send });
        return Session.make({ id, harness, folder });
      }),
    );
  });

  const prompt = Effect.fn("agents.prompt")(function* (
    id: SessionId,
    { text }: { readonly text: string },
  ) {
    const live = sessions.get(id);
    if (!live) return yield* new NoSession();
    return yield* live.send(text);
  });

  const close = Effect.fn("agents.close")(function* (id: SessionId) {
    const live = sessions.get(id);
    if (!live) return;
    sessions.delete(id);
    yield* Scope.close(live.scope, Exit.void);
  }, Effect.uninterruptible);

  return { open, prompt, close };
});

export class Agents extends Context.Service<
  Agents,
  {
    readonly open: (value: Open) => Effect.Effect<Session, UnknownHarness | HarnessFailed>;
    readonly prompt: (
      id: SessionId,
      turn: { readonly text: string },
    ) => Effect.Effect<Ended, NoSession | HarnessFailed>;
    readonly close: (id: SessionId) => Effect.Effect<void>;
  }
>()("@kalfa/agents/Agents") {
  static readonly layer = (
    rows: Readonly<Record<string, Harness>>,
  ): Layer.Layer<Agents, never, ChildProcessSpawner.ChildProcessSpawner> =>
    Layer.effect(Agents, make(rows));
}
