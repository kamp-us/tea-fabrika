// The C16 startup checkpoints and the original stuck catch-up scenes.
import type { CommitId } from "@kalfa/git/CommitId";
import { StorageFailed } from "@kalfa/ledger";
import {
  Array as Arr,
  Context,
  Deferred,
  Effect,
  Exit,
  type Fiber,
  Redacted,
  Scheduler,
} from "effect";

import { buildText } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import { copyOf, sharedWorld } from "./CI.catchup.test-support.ts";
import { recording, Watched } from "./CI.test-support.ts";
import { ask, get, request, said, tagSaid } from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import type { RawSettings } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";

/** Every fiber in a scene shares one dispatcher, so a checkpoint runs all the work that is not held. */
export const startupScene = <A, E, R>(
  play: (drain: Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    const scheduler = new Scheduler.MixedScheduler("sync");
    const dispatcher = scheduler.makeDispatcher();

    return Effect.scoped(play(Effect.sync(() => dispatcher.flush()))).pipe(
      Effect.provideService(Scheduler.Scheduler, {
        ...scheduler,
        shouldYield: (fiber) => scheduler.shouldYield(fiber),
        makeDispatcher: () => dispatcher,
      }),
    );
  });

/** Records entry before holding work. The scope releases the hold even if a checkpoint fails. */
export const hold = Effect.gen(function* () {
  const entered = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  const release = Deferred.succeed(released, undefined).pipe(Effect.asVoid);
  yield* Effect.addFinalizer(() => release);

  return {
    entered: Deferred.isDone(entered),
    wait: Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(released))),
    release,
  };
});

/** Takes the answer at a drained checkpoint, without joining a fiber that might be held. */
export const answered = <A, E>(fiber: Fiber.Fiber<A, E>, label: string) =>
  fiber.pollUnsafe() ?? Effect.die(new Error(`${label}: still pending`));

export const storageFailure = () => new StorageFailed({ cause: Redacted.make(new Error("disk")) });

export const STUCK = ["list fails", "list hangs", "read fails"] as const;

type Stuck = (typeof STUCK)[number];

/** Plays a stuck start: an old layer seats a build and closes, then a new layer is asked a request and a get. */
export const stuckRun = (
  stuck: Stuck,
  raw: RawSettings,
  values: Settings.Values,
  commit: CommitId,
  name: string,
) =>
  startupScene((drain) =>
    Effect.gen(function* () {
      const shared = yield* sharedWorld(values, [commit]);
      const host = Context.get(shared, BuildHost);
      const watched = Context.get(shared, Watched);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const controls = Context.get(shared, MemoryBuildHost.MemoryBuildHost);

      const seating = yield* Effect.forkScoped(
        Effect.scoped(
          Effect.flatMap(copyOf(values, shared), (old) =>
            request(ask(commit, klass), `${name}.old`).pipe(Effect.provide(old)),
          ),
        ),
      );
      yield* drain;
      yield* answered(seating, "old layer's request");

      const listHold = yield* hold;
      const logs = recording();
      const list: BuildHost["Service"]["list"] =
        stuck === "list hangs"
          ? (since) => listHold.wait.pipe(Effect.andThen(host.list(since)))
          : stuck === "list fails"
            ? () => listHold.wait.pipe(Effect.andThen(Effect.fail(new HostError({}))))
            : host.list;

      if (stuck === "read fails") {
        yield* watched.trouble({ read: storageFailure() });
      } else if (stuck === "list fails") {
        yield* listHold.release;
      }

      const changesBefore = (yield* controls.calls).filter(
        (each) => each.call === "changes",
      ).length;
      const building = yield* Effect.forkScoped(
        copyOf(values, Context.add(shared, BuildHost, BuildHost.of({ ...host, list }))).pipe(
          Effect.provide(logs.layer),
        ),
      );
      yield* drain;
      const built = building.pollUnsafe();
      const reached =
        stuck === "read fails"
          ? (yield* watched.log).some(
              (each) => each.kind === "read" && each.outcome === "StorageFailed",
            )
          : yield* listHold.entered;
      const warned = logs.lines.filter((line) => line.level === "Warn").length;
      yield* watched.trouble({});

      if (built === undefined || !Exit.isSuccess(built)) {
        return {
          built: false,
          requested: "not asked",
          read: "not asked",
          asked: "",
          reached,
          warned,
          passes: 0,
        };
      }

      const asked = buildText(`${name}.new`);
      const asking = yield* Effect.forkScoped(
        request(ask(commit, klass), `${name}.new`).pipe(Effect.provide(built.value)),
      );
      yield* drain;
      const requested = asking.pollUnsafe();
      const reading = yield* Effect.forkScoped(get(asked).pipe(Effect.provide(built.value)));
      yield* drain;
      const read = reading.pollUnsafe();
      const changesAfter = (yield* controls.calls).filter((each) => each.call === "changes").length;

      return {
        built: true,
        requested:
          requested === undefined
            ? "still asking"
            : Exit.isSuccess(requested)
              ? requested.value
              : said(requested),
        read: read === undefined ? "still reading" : tagSaid(read),
        asked,
        reached,
        warned,
        passes: changesAfter - changesBefore,
      };
    }),
  );
