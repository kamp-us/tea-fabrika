// What the two-copies law shares (`CI.copies.test.ts`): the plan's classes (az) and (ba) as scenes, a Ledger that holds one copy's append or seat, and the
// run that plays a scene through two real CI layers over one memory ledger and one memory host. The world they share: `CI.catchup.test-support.ts`.
import type { CommitId } from "@kalfa/git/CommitId";
import type { Entry } from "@kalfa/ledger";
import { RemoteLedger as Ledger } from "@kalfa/ledger";
import { Array as Arr, Context, DateTime, Deferred, Effect, Exit, Fiber, Ref } from "effect";

import { asBuildId, buildText } from "./BuildHost.test-support.ts";
import { BuildHost, type HostBuild } from "./BuildHost.ts";
import {
  type CatchUpTexture,
  copyOf,
  quiet,
  reportOf,
  sharedWorld,
} from "./CI.catchup.test-support.ts";
import { entriesIn, follow, Watched } from "./CI.test-support.ts";
import { STREAM, ask, request, said } from "./CI.world.test-support.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import type { RawSettings } from "./Settings.test-support.ts";
import { settingsFrom } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";

/**
 * A hold on one copy's Ledger appends: armed, its first append, and its first seat, wait on the hold's gates. Holding the first append, not the read
 * before it, keeps each copy's read before the other's write: a held read could let one copy read after the other wrote.
 */
interface Hold {
  readonly armed: Ref.Ref<{ readonly append: boolean; readonly seat: boolean }>;
  readonly append: Effect.Effect<void>;
  readonly seat: Effect.Effect<void>;
}

/** A Ledger around another whose first append and first seat after arming wait on a hold. */
const heldLedger = (inner: Ledger["Service"], hold: Hold): Ledger["Service"] =>
  Ledger.of({
    ...inner,
    append: (name, id, entry, options) =>
      Effect.gen(function* () {
        const now = yield* Ref.getAndUpdate(hold.armed, (armed) => ({
          append: false,
          seat: entry.type === "Seated" ? false : armed.seat,
        }));

        if (now.append) {
          yield* hold.append;
        }

        if (entry.type === "Seated" && now.seat) {
          yield* hold.seat;
        }

        return yield* inner.append(name, id, entry, options);
      }),
  });

/** A gate two parties pass only together: each waits until both have come. */
const together = Effect.gen(function* () {
  const come = yield* Ref.make(0);
  const open = yield* Deferred.make<void>();

  return Effect.gen(function* () {
    if ((yield* Ref.updateAndGet(come, (count) => count + 1)) >= 2) {
      yield* Deferred.succeed(open, undefined);
    }

    yield* Deferred.await(open);
  });
});

/** One scene of two copies: the plan's (az), where the copies choose differently, or (ba), where they make the same choice. */
interface CopiesScene {
  readonly label: "(az) different choices" | "(ba) the same choice";
  readonly raw: RawSettings;
  readonly name: string;
}

/**
 * The scenes of two copies for one run: 1 to 3 slots, two classes at least, and the conflict bound drawn from 1 to 40 as the settings draw it. (az) runs
 * once more at bound 1, so every run reaches the bound a single conflict meets.
 */
export const copiesScenes = (texture: CatchUpTexture): ReadonlyArray<CopiesScene> => {
  const base = settingsFrom({
    ...texture.settings,
    classCount: Math.max(2, texture.settings.classCount),
  });
  const raw = { ...base, slots: Math.min(3, base.slots) };

  return [
    { label: "(az) different choices", raw, name: `${texture.pool.slice(80, 92)}.0` },
    {
      label: "(az) different choices",
      raw: { ...raw, conflicts: 1 },
      name: `${texture.pool.slice(80, 92)}.1`,
    },
    { label: "(ba) the same choice", raw, name: `${texture.pool.slice(80, 92)}.2` },
  ];
};

/** What a two-copies scene saw. */
interface CopiesSeen {
  readonly after: ReadonlyArray<Entry>;
  readonly log: ReadonlyArray<{
    readonly kind: string;
    readonly head: number;
    readonly id?: string;
    readonly type?: string;
    readonly expected?: number;
    readonly outcome: string;
  }>;
  readonly hostAfter: ReadonlyArray<HostBuild>;
  /** Every change the host's `changes` gave a reader that joined first. */
  readonly changes: ReadonlyArray<HostBuild>;
  /** The build each copy's held request answered, or how it failed (az). */
  readonly answered: string;
  /** The build both copies chose (ba), or the one the stale seat named (az). */
  readonly contested: string;
  readonly starts: ReadonlyArray<string>;
}

/** Plays a two-copies scene over one memory ledger and one memory host. */
export const copiesRun = (scene: CopiesScene, values: Settings.Values, commit: CommitId) =>
  Effect.scoped(
    Effect.gen(function* () {
      const shared = yield* sharedWorld(values, [commit]);
      const controls = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
      const host = Context.get(shared, BuildHost);
      const watched = Context.get(shared, Watched);
      const inner = Context.get(shared, Ledger);
      const changes = yield* follow(host.changes);
      const low = Arr.getUnsafe(scene.raw.classes, scene.raw.classes.length - 1);
      const high = Arr.getUnsafe(scene.raw.classes, 0);
      const id = (part: string) => `${scene.name}.${part}`;

      const holdOf = (append: Effect.Effect<void>, seat: Effect.Effect<void>) =>
        Effect.map(Ref.make({ append: false, seat: false }), (armed): Hold => ({
          armed,
          append,
          seat,
        }));

      // A copy, built once its reader of the host's changes has joined: the law's reader and each copy before it ask `changes` once each.
      const copy = (hold: Hold) =>
        Effect.gen(function* () {
          const joined = (yield* controls.calls).filter((each) => each.call === "changes").length;
          const context = yield* copyOf(
            values,
            Context.add(shared, Ledger, heldLedger(inner, hold)),
          );

          yield* quiet(
            Effect.map(
              controls.calls,
              (all) => all.filter((each) => each.call === "changes").length > joined,
            ),
          );

          return context;
        });

      let answered = "";
      let contested = "";

      if (scene.label === "(az) different choices") {
        const arrived = yield* Deferred.make<void>();
        const open = yield* Deferred.make<void>();
        const holdA = yield* holdOf(Effect.void, Effect.void);
        const holdB = yield* holdOf(
          Effect.void,
          Effect.andThen(Deferred.succeed(arrived, undefined), Deferred.await(open)),
        );
        const a = yield* copy(holdA);
        const b = yield* copy(holdB);

        // Every slot but one runs.
        for (let index = 0; index < scene.raw.slots - 1; index += 1) {
          yield* Effect.exit(Effect.provide(request(ask(commit, low), id(`full${index}`)), a));
        }

        // B keeps its request and folds, and its seat is held; A then keeps a request of a higher class and seats it.
        yield* Ref.set(holdB.armed, { append: false, seat: true });
        const late = yield* Effect.forkScoped(
          Effect.exit(Effect.provide(request(ask(commit, low), id("stale")), b)),
        );
        yield* Deferred.await(arrived);
        yield* Effect.exit(Effect.provide(request(ask(commit, high), id("first")), a));
        yield* Deferred.succeed(open, undefined);
        const exit = yield* Fiber.join(late);
        answered = Exit.isSuccess(exit) ? exit.value : said(exit);
        contested = buildText(id("stale"));
      } else {
        const append = yield* together;
        const seat = yield* together;
        const holdA = yield* holdOf(append, seat);
        const holdB = yield* holdOf(append, seat);
        const a = yield* copy(holdA);
        yield* copy(holdB);

        // Every slot runs, and one build waits; an ending frees a slot, and both copies' fibers read it before either keeps it.
        for (let index = 0; index < scene.raw.slots; index += 1) {
          yield* Effect.exit(Effect.provide(request(ask(commit, low), id(`full${index}`)), a));
        }

        yield* Effect.exit(Effect.provide(request(ask(commit, low), id("next")), a));
        yield* Ref.set(holdA.armed, { append: true, seat: true });
        yield* Ref.set(holdB.armed, { append: true, seat: true });
        const ended = buildText(id("full0"));
        yield* controls.end(asBuildId(ended), reportOf(scene.raw, ended));
        contested = buildText(id("next"));
        yield* quiet(
          Effect.map(Effect.orDie(host.list(DateTime.makeUnsafe(0))), (all) =>
            all.some((each) => each.build === contested),
          ),
        );
      }

      yield* quiet();

      const seen: CopiesSeen = {
        after: yield* entriesIn(inner, STREAM),
        log: yield* watched.log,
        hostAfter: yield* Effect.orDie(host.list(DateTime.makeUnsafe(0))),
        changes: changes.items,
        answered,
        contested,
        starts: (yield* controls.calls).flatMap((each) =>
          each.call === "start" ? [each.about] : [],
        ),
      };

      return seen;
    }),
  );
