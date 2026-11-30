// What the catch-up laws share (`CI.catchup.test.ts`, and S3 in `CI.spans.test.ts`): the plan's classes (au) to (ay), (bb), (bc) and (bd) as
// scenes, a host that gives every time in whole seconds, the world every layer of a scene shares (`CI.copies.test-support.ts` builds on it too), and the
// runs that play each scene through real CI layers over one memory ledger and one memory host. A run answers what it saw; each law checks it.
import type { CommitId } from "@kalfa/git/CommitId";
import { type Entry, type RemoteLedger, StorageFailed } from "@kalfa/ledger";
import {
  Arbitrary,
  Array as Arr,
  Context,
  DateTime,
  Effect,
  Exit,
  type Fiber,
  Layer,
  Match,
  Option,
  Predicate,
  Queue,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { JobName, Report } from "./Build.ts";
import { HEX, ID_CHARS, asBuildId, between, buildText, text } from "./BuildHost.test-support.ts";
import { BuildHost, HostCanceled, HostEnded, type HostBuild, HostRunning } from "./BuildHost.ts";
import { entriesIn, follow, recording, settled, Watched, watchedLedger } from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import { REPOSITORY, STREAM, ask, endingsOf, get, hostCalls, request, said, tagSaid } from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { type Fact, fromEntry, toEntry } from "./Fact.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import type { RawSettings } from "./Settings.test-support.ts";
import { settingsFrom, settingsTexture } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";
import { requestFact } from "./Slots.test-support.ts";
import type { Slots } from "./Slots.ts";

const decodeReport = Schema.decodeUnknownSync(Report);

const decodeJobs = Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName));

/** What a catch-up law draws once. */
export const catchUpTexture = Arbitrary.all({
  settings: settingsTexture,
  pool: text(ID_CHARS, 120, 120),
  commits: text(HEX, 80, 80),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 16, maxLength: 16 }),
  requests: between(1, 4),
  second: between(1, 1_000_000),
  millis: between(1, 999),
  lag: between(0, 998),
  newer: between(1, 60),
  repeats: between(1, 3),
  failing: between(0, 2),
  gap: between(0, 3),
  listFails: between(1, 2),
});

export type CatchUpTexture = typeof catchUpTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What happens to a build CI holds as running while no layer runs: it ends, a person cancels it, it keeps running, or it ends after the new layer joined. */
type Fate = "end" | "cancel" | "run" | "late";

const FATES: ReadonlyArray<Fate> = ["end", "cancel", "run", "late"];

/** One request a scene makes: its id and its class. */
interface Asking {
  readonly id: string;
  readonly class: string;
}

const roll = (texture: CatchUpTexture, index: number): number => texture.rolls[index % texture.rolls.length] ?? 0;

/** The settings of a catch-up scene: 1 to 3 slots, so a scene holds every kind of build in a few requests. */
export const catchUpSettings = (texture: CatchUpTexture, least = 1): RawSettings => {
  const base = settingsFrom(texture.settings);

  return { ...base, slots: Math.max(least, Math.min(3, base.slots)) };
};

/** The requests of a scene: `count` ids from the pool, each of a drawn class, tagged with the scene's name so two scenes never share one. */
const askings = (texture: CatchUpTexture, raw: RawSettings, name: string, count: number): ReadonlyArray<Asking> =>
  Arr.makeBy(count, (index) => ({
    id: `${texture.pool.slice(index * 7, index * 7 + 9)}.${name}.${index}`,
    class: Arr.getUnsafe(raw.classes, roll(texture, index + 3) % raw.classes.length),
  }));

/** The report the host gives for a build: each job passed or failed by the build's own text, and now and then a job missing. */
export const reportOf = (raw: RawSettings, build: string): Report => {
  const sum = [...build].reduce((total, char, index) => total + char.charCodeAt(0) * (index + 1), 0);

  return decodeReport(
    Object.fromEntries(
      raw.jobs.flatMap((job, index) => {
        const word = Math.floor(sum / (index + 1));

        return word % 7 === 0 ? [] : [[job.name, word % 2 === 0 ? "passed" : "failed"] as const];
      }),
    ),
  );
};

/** The job names of a request that names none: every job of the settings. */
export const jobsOf = (raw: RawSettings) => decodeJobs(raw.jobs.map((job) => job.name));

// ---- the world every layer of a scene shares

/** A time floored to its whole second. */
const toSecond = (at: DateTime.Utc): DateTime.Utc => DateTime.startOf(at, "second");

const floored: (build: HostBuild) => HostBuild = Match.type<HostBuild>().pipe(
  Match.tag("HostRunning", (each) => new HostRunning({ build: each.build, at: toSecond(each.at) })),
  Match.tag("HostEnded", (each) => new HostEnded({ build: each.build, at: toSecond(each.at), jobs: each.jobs })),
  Match.tag("HostCanceled", (each) => new HostCanceled({ build: each.build, at: toSecond(each.at) })),
  Match.exhaustive,
);

/** The plan's (ax): a host around another that gives every change's `at` floored to its whole second, in `list` and `changes`, as GitHub does. */
const secondsHost = (inner: BuildHost["Service"]): BuildHost["Service"] =>
  BuildHost.of({
    ...inner,
    list: (since) =>
      Effect.map(inner.list(DateTime.makeUnsafe(0)), (all) =>
        all.map(floored).filter((each) => DateTime.isGreaterThanOrEqualTo(each.at, since)),
      ),
    changes: Stream.map(inner.changes, floored),
  });

/** The controls of a scene's host: say a change on `changes` again, as a host may. */
class Again extends Context.Service<Again, { readonly say: (change: HostBuild) => Effect.Effect<void> }>()(
  "@kalfa/ci/test/Again",
) {}

/** What every layer of a scene shares: the memory host (in whole seconds when asked), a way to say a change again, and a watched memory ledger. */
export const sharedWorld = (values: Settings.Values, held: ReadonlyArray<CommitId>, seconds = false) =>
  Effect.gen(function* () {
    const memory = yield* Layer.build(MemoryBuildHost.layer(held));
    const inner = Context.get(memory, BuildHost);
    const said = yield* Queue.unbounded<HostBuild>();
    const host = seconds ? secondsHost(inner) : inner;

    const hosted = Context.add(
      memory,
      BuildHost,
      BuildHost.of({ ...host, changes: Stream.merge(host.changes, Stream.fromQueue(said)) }),
    ).pipe(Context.add(Again, { say: (change) => Effect.asVoid(Queue.offer(said, change)) }));

    const ledger = yield* Layer.build(
      watchedLedger(values, STREAM, hostCalls).pipe(Layer.provide(Layer.succeedContext(hosted))),
    );

    return Context.merge(hosted, ledger);
  });

/** A CI layer over a world, built in the current scope, with the world beside it. */
export const copyOf = <R extends RemoteLedger | BuildHost>(values: Settings.Values, shared: Context.Context<R>) =>
  Effect.map(Layer.build(CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared)))), (ci) =>
    Context.merge(shared, ci),
  );

/** Yields until a check holds, at most 200 times, then 30 more, so a fiber that still had work has done it. No time passes. */
export const quiet = <E = never, R = never>(check: Effect.Effect<boolean, E, R> = Effect.succeed(false)) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 200 && !(yield* check); tries += 1) {
      yield* Effect.yieldNow;
    }

    yield* settled(() => false, 30);
  });

/** The tag `get` answers for each build, in order. */
const tagsOf = (builds: ReadonlyArray<string>, context: Context.Context<CI.CI>) =>
  Effect.forEach(builds, (build) => Effect.map(Effect.exit(Effect.provide(get(build), context)), tagSaid), {
    concurrency: 1,
  });

/** Every fact of a stream, decoded, with its entry. */
export const factsIn = (entries: ReadonlyArray<Entry>): ReadonlyArray<{ readonly entry: Entry; readonly fact: Fact }> =>
  entries.flatMap((entry) => {
    const fact = Result.getOrUndefined(fromEntry(entry));

    return fact === undefined ? [] : [{ entry, fact }];
  });

/** The facts of a stream that end a build: each `Ended` and `Canceled`, as the build and what it says. */
export const endingsIn = (
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<{ readonly build: string; readonly said: string }> =>
  factsIn(entries).flatMap(({ fact }) =>
    Predicate.isTagged(fact, "Ended")
      ? [{ build: fact.build, said: JSON.stringify(fact.jobs) }]
      : Predicate.isTagged(fact, "Canceled")
        ? [{ build: fact.build, said: `canceled by ${fact.canceler}` }]
        : [],
  );

/** How many builds a fold holds running and waiting. */
export const counted = (slots: Slots) => ({
  running: slots.builds.filter((each) => each._tag === "Running").length,
  waiting: slots.builds.filter((each) => each._tag === "Waiting").length,
});

/** Where a catch-up lists from, by the law: the whole second the oldest of these running builds was seated in, or none when none runs. */
const sinceOf = (entries: ReadonlyArray<Entry>, running: ReadonlyArray<string>): Option.Option<DateTime.Utc> =>
  Option.map(
    Arr.head(
      factsIn(entries)
        .filter(({ fact }) => Predicate.isTagged(fact, "Seated") && running.includes(fact.build))
        .map(({ entry }) => entry.arrivedAt)
        .toSorted((a, b) => a - b),
    ),
    (millis) => toSecond(DateTime.makeUnsafe(millis)),
  );

// ---- down time: the plan's classes (au) to (ay)

/**
 * One scene of a layer that closes while its builds run, and a new layer over the same Ledger and host.
 *
 * **Details**
 *
 * `fates` are dealt in order to the builds CI holds as running at close, and over again when more run. `keptBefore` ends one running build while the old
 * layer runs, so its ending is kept before the restart (av). `extras` has the host run builds CI never asked for and end one CI holds as waiting (aw).
 * `seconds` runs the scene on a host that gives each time in whole seconds, and ends the builds in the second their seat landed in (ax). `newer` fails
 * the old layer's changes and lands another writer's request that many seconds after the endings (ay). `endAll` ends every build before close, so
 * nothing runs.
 */
interface DownScene {
  readonly label: string;
  readonly raw: RawSettings;
  readonly asks: ReadonlyArray<Asking>;
  readonly fates: ReadonlyArray<Fate>;
  readonly keptBefore: boolean;
  readonly extras: boolean;
  readonly seconds: boolean;
  readonly newer: number | undefined;
  readonly endAll: boolean;
  readonly repeats: number;
  /** When the scene starts, in milliseconds on the test's clock. */
  readonly start: number;
  /** How long after close the host moves, in milliseconds. */
  readonly lag: number;
}

/** The scenes of one run: each fate first in one scene, a scene that ends nothing, and one each of (av), (aw), (ax), (ay), and nothing running. */
export const downScenes = (texture: CatchUpTexture): ReadonlyArray<DownScene> => {
  const raw = catchUpSettings(texture);

  const drawn = (first: Fate): ReadonlyArray<Fate> => [
    first,
    ...Arr.makeBy(3, (index) => Arr.getUnsafe(FATES, roll(texture, index + 8) % FATES.length)),
  ];

  const base = {
    raw,
    keptBefore: false,
    extras: false,
    seconds: false,
    newer: undefined,
    endAll: false,
    repeats: texture.repeats,
    start: texture.second * 1000,
    lag: 1000,
  };

  return [
    ...FATES.map((first, index) => ({
      ...base,
      label: `(au) ${first} first`,
      asks: askings(texture, raw, `au${index}`, texture.requests + (index % 2)),
      fates: drawn(first),
      keptBefore: roll(texture, index) % 2 === 0,
    })),
    { ...base, label: "(au) ends nothing", asks: askings(texture, raw, "still", texture.requests), fates: ["run"] },
    {
      ...base,
      label: "(av) an ending kept before the restart",
      asks: askings(texture, raw, "av", raw.slots + 1),
      fates: drawn("end"),
      keptBefore: true,
    },
    {
      ...base,
      label: "(aw) extras",
      asks: askings(texture, raw, "aw", raw.slots + 1 + (texture.requests % 2)),
      fates: drawn("end"),
      extras: true,
    },
    {
      ...base,
      label: "(ax) a seconds host",
      asks: askings(texture, raw, "ax", texture.requests),
      fates: ["end", "cancel"],
      seconds: true,
      start: texture.second * 1000 + texture.millis,
      lag: texture.lag % (1000 - texture.millis),
    },
    {
      ...base,
      label: "(ay) a newer fact",
      asks: askings(texture, raw, "ay", texture.requests),
      fates: drawn("end"),
      newer: texture.newer,
    },
    {
      ...base,
      label: "nothing runs",
      asks: askings(texture, raw, "none", texture.requests),
      fates: ["run"],
      endAll: true,
    },
  ];
};

/** What a down-time scene saw. */
interface DownSeen {
  /** The builds the scene asked for, in order, and the tag of each at close. */
  readonly builds: ReadonlyArray<string>;
  readonly atClose: ReadonlyArray<string>;
  /** What happened to each build running at close. */
  readonly fates: ReadonlyMap<string, Fate>;
  /** The builds the host ran that CI never asked for, and the waiting build the host ended. */
  readonly strangers: ReadonlyArray<string>;
  readonly hostEndedWaiting: Option.Option<string>;
  readonly before: ReadonlyArray<Entry>;
  /** The stream once the new layer settled, before any change was said again on `changes`, and at the end. */
  readonly caughtUp: ReadonlyArray<Entry>;
  readonly after: ReadonlyArray<Entry>;
  /** Each build's tag once the new layer settled, before the late endings. */
  readonly settledTags: ReadonlyArray<string>;
  /** The host's calls from the new layer's start on. */
  readonly calls: ReadonlyArray<MemoryBuildHost.Asked>;
  /** The numbers `endings(none)` of the new layer gave. */
  readonly numbers: ReadonlyArray<number>;
  /** What the law expects the catch-up to list from, and how many builds that list gives. */
  readonly since: Option.Option<DateTime.Utc>;
  readonly listed: number;
}

/** Plays a down-time scene: an old layer asks, then closes; the host moves while no layer runs; a new layer starts and settles; late endings follow. */
export const downRun = (scene: DownScene, values: Settings.Values, commit: CommitId, pool: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* TestClock.setTime(scene.start);
      const shared = yield* sharedWorld(values, [commit], scene.seconds);
      const controls = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
      const host = Context.get(shared, BuildHost);
      const watched = Context.get(shared, Watched);
      const builds = scene.asks.map((each) => buildText(each.id));
      const report = (build: string) => reportOf(scene.raw, build);
      const runningIn = (tags: ReadonlyArray<string>) => builds.filter((_, index) => tags[index] === "Running");

      // Ends a build on the host and waits until the layer no longer holds it running.
      const endNow = (build: string, context: Context.Context<CI.CI>) =>
        Effect.gen(function* () {
          yield* controls.end(asBuildId(build), report(build));
          yield* quiet(Effect.map(tagsOf([build], context), (tags) => tags[0] !== "Running"));
        });

      const keptBefore: Array<string> = [];

      const atClose = yield* Effect.scoped(
        Effect.gen(function* () {
          const old = yield* copyOf(values, shared);

          for (const each of scene.asks) {
            yield* Effect.exit(Effect.provide(request(ask(commit, each.class), each.id), old));
          }

          if (scene.keptBefore) {
            yield* TestClock.adjust("1 second");

            const first = Arr.head(runningIn(yield* tagsOf(builds, old)));

            if (Option.isSome(first)) {
              keptBefore.push(first.value);
              yield* endNow(first.value, old);
            }
          }

          while (scene.endAll && runningIn(yield* tagsOf(builds, old)).length > 0) {
            yield* endNow(Arr.getUnsafe(runningIn(yield* tagsOf(builds, old)), 0), old);
          }

          if (scene.newer !== undefined) {
            yield* controls.fail("changes", Option.some(new HostError({})));
            yield* quiet();
          }

          return yield* tagsOf(builds, old);
        }),
      );

      const running = runningIn(atClose);
      const fates = new Map<string, Fate>();

      yield* TestClock.adjust(`${scene.lag} millis`);

      for (const [index, build] of running.entries()) {
        const fate = Arr.getUnsafe(scene.fates, index % scene.fates.length);
        fates.set(build, fate);

        if (fate === "end") {
          yield* controls.end(asBuildId(build), report(build));
        } else if (fate === "cancel") {
          yield* Effect.orDie(host.cancel(new HostRunning({ build: asBuildId(build), at: yield* DateTime.now })));
        }
      }

      if (scene.newer !== undefined) {
        yield* controls.fail("changes", Option.none());
        yield* TestClock.adjust(`${scene.newer} seconds`);
        const { id, entry } = toEntry(
          requestFact(`${pool.slice(0, 12)}.newer`, commit, Arr.getUnsafe(scene.raw.classes, 0), scene.raw.jobs),
        );
        yield* Effect.orDie(watched.inner.append(STREAM, id, entry));
      }

      const strangers: Array<string> = [];
      const hostEndedWaiting = scene.extras
        ? Arr.head(builds.filter((_, index) => atClose[index] === "Waiting"))
        : Option.none<string>();

      if (scene.extras) {
        for (const name of ["running", "ended"]) {
          const stranger = buildText(`${pool.slice(20, 30)}.stranger.${name}`);
          strangers.push(stranger);
          yield* Effect.orDie(host.start(asBuildId(stranger), commit, jobsOf(scene.raw)));

          if (name === "ended") {
            yield* controls.end(asBuildId(stranger), report(stranger));
          }
        }

        if (Option.isSome(hostEndedWaiting)) {
          const waiting = hostEndedWaiting.value;
          yield* Effect.orDie(host.start(asBuildId(waiting), commit, jobsOf(scene.raw)));
          yield* controls.end(asBuildId(waiting), report(waiting));
        }
      }

      // The new layer starts in a later second, so a catch-up that lists from its own start misses every ending.
      yield* TestClock.adjust("1 second");
      const before = yield* entriesIn(watched.inner, STREAM);
      const since = sinceOf(before, running);
      const listed = Option.isSome(since) ? (yield* Effect.orDie(host.list(since.value))).length : 0;
      const from = (yield* controls.calls).length;
      const fresh = yield* copyOf(values, shared);

      // Settled once no build that ended or was canceled is held running.
      yield* quiet(
        Effect.map(tagsOf(builds, fresh), (tags) =>
          builds.every((build, index) => {
            const fate = fates.get(build);

            return (fate !== "end" && fate !== "cancel") || tags[index] !== "Running";
          }),
        ),
      );

      const caughtUp = yield* entriesIn(watched.inner, STREAM);

      // (av): each change the host gave while CI was down, and the ending kept before, said again on `changes`.
      const again = Context.get(shared, Again);
      const at = yield* DateTime.now;

      for (let times = 0; times < scene.repeats; times += 1) {
        for (const [build, fate] of fates) {
          if (fate === "end") {
            yield* again.say(new HostEnded({ build: asBuildId(build), at, jobs: report(build) }));
          } else if (fate === "cancel") {
            yield* again.say(new HostCanceled({ build: asBuildId(build), at }));
          }
        }

        for (const build of keptBefore) {
          yield* again.say(new HostEnded({ build: asBuildId(build), at, jobs: report(build) }));
        }
      }

      yield* quiet();
      const settledTags = yield* tagsOf(builds, fresh);

      for (const [build, fate] of fates) {
        if (fate === "late") {
          yield* endNow(build, fresh);
        }
      }

      yield* quiet();
      const after = yield* entriesIn(watched.inner, STREAM);
      const count = endingsIn(after).length;
      const reader = yield* follow(endingsOf(0).pipe(Stream.provideContext(fresh)));
      yield* settled(() => reader.items.length >= count);
      yield* reader.stop;

      const seen: DownSeen = {
        builds,
        atClose,
        fates,
        strangers,
        hostEndedWaiting,
        before,
        caughtUp,
        after,
        settledTags,
        calls: (yield* controls.calls).slice(from),
        numbers: reader.items.map((each) => each.number),
        since,
        listed,
      };

      return seen;
    }),
  );

// ---- a new layer whose first catch-up cannot end: the host's list fails or never answers, or the Ledger's read fails

/** How a new layer's first catch-up is stuck. */
export type Stuck = "list fails" | "list hangs" | "read fails";

export const STUCK: ReadonlyArray<Stuck> = ["list fails", "list hangs", "read fails"];

/** What a new layer did while its first catch-up was stuck: whether the layer was built, and how a request and a get went once the Ledger answered. */
interface StuckSeen {
  readonly built: boolean;
  readonly requested: string;
  readonly read: string;
  readonly asked: string;
}

/** Waits for a fiber to end, at most a few hundred yields; answers its exit, or none while it still runs. */
const ended = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.gen(function* () {
    yield* quiet(Effect.sync(() => fiber.pollUnsafe() !== undefined));

    return Option.fromUndefinedOr(fiber.pollUnsafe());
  });

/** Plays a stuck start: an old layer seats a build and closes, then a new layer starts while its catch-up is stuck, and is asked a request and a get. */
export const stuckRun = (stuck: Stuck, raw: RawSettings, values: Settings.Values, commit: CommitId, name: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const shared = yield* sharedWorld(values, [commit]);
      const host = Context.get(shared, BuildHost);
      const watched = Context.get(shared, Watched);
      const klass = Arr.getUnsafe(raw.classes, 0);

      yield* Effect.scoped(
        Effect.flatMap(copyOf(values, shared), (old) =>
          Effect.exit(Effect.provide(request(ask(commit, klass), `${name}.old`), old)),
        ),
      );

      const list: BuildHost["Service"]["list"] =
        stuck === "list hangs"
          ? () => Effect.never
          : stuck === "list fails"
            ? () => Effect.fail(new HostError({}))
            : host.list;

      if (stuck === "read fails") {
        yield* watched.trouble({ read: new StorageFailed({ cause: Redacted.make(new Error("disk")) }) });
      }

      const building = yield* Effect.forkScoped(
        copyOf(values, Context.add(shared, BuildHost, BuildHost.of({ ...host, list }))),
      );
      const built = yield* ended(building);
      yield* watched.trouble({});

      if (Option.isNone(built) || !Exit.isSuccess(built.value)) {
        return { built: false, requested: "not asked", read: "not asked", asked: "" } satisfies StuckSeen;
      }

      const context = built.value.value;
      const asked = buildText(`${name}.new`);
      const requesting = yield* Effect.forkScoped(Effect.provide(request(ask(commit, klass), `${name}.new`), context));
      const requested = yield* ended(requesting);
      const read = yield* Effect.exit(Effect.provide(get(asked), context));

      const seen: StuckSeen = {
        built: true,
        requested: Option.match(requested, {
          onNone: () => "still asking",
          onSome: (exit) => (Exit.isSuccess(exit) ? exit.value : said(exit)),
        }),
        read: tagSaid(read),
        asked,
      };

      return seen;
    }),
  );

// ---- seats with no host build: the plan's class (bb)

/**
 * One scene of seats whose start failed: `healthy` running builds the host has, one (`missed`) whose ending the host gives while no layer runs, `failed`
 * builds whose start failed after their seat was kept, one of them through the fiber's round after an ending when `viaFiber`, and one waiting build
 * behind them all. A build the host runs that CI never asked for comes too, from (aw).
 */
interface HealScene {
  readonly label: string;
  readonly raw: RawSettings;
  readonly healthy: number;
  readonly failed: number;
  readonly viaFiber: boolean;
  /** `start` still fails when the new layer starts, and answers again only once the law moves the clock past the retry's wait. */
  readonly stillFailing: boolean;
  readonly name: string;
}

/** The scenes of (bb) for one run: the drawn split of slots, through requests only and through the fiber. */
export const healScenes = (texture: CatchUpTexture): ReadonlyArray<HealScene> => {
  const raw = catchUpSettings(texture, 2);
  const failed = 1 + (roll(texture, 2) % (raw.slots - 1));

  return [
    { viaFiber: false, stillFailing: false, part: "asked" },
    { viaFiber: true, stillFailing: false, part: "fiber" },
    { viaFiber: roll(texture, 5) % 2 === 0, stillFailing: true, part: "still" },
  ].map(({ viaFiber, stillFailing, part }) => ({
    label: `(bb) ${failed} of ${raw.slots} slots with no host build${viaFiber ? ", one through the fiber" : ""}${stillFailing ? ", start still failing when the new layer starts" : ""}`,
    raw,
    healthy: raw.slots - 1 - failed,
    failed,
    viaFiber,
    stillFailing,
    name: `${texture.pool.slice(40, 52)}.${part}`,
  }));
};

/** What a (bb) scene saw. */
interface HealSeen {
  /** Builds CI held running at close that the host did not have. */
  readonly missing: ReadonlyArray<string>;
  /** Builds the host ran at close, the one whose ending was missed among them, and the build that waited behind. */
  readonly onHost: ReadonlyArray<string>;
  readonly missed: string;
  readonly behind: string;
  readonly stranger: string;
  /** The host's calls from the new layer's start on, and from when `start` answers again on (the same, unless `start` still failed then). */
  readonly everyCall: ReadonlyArray<MemoryBuildHost.Asked>;
  readonly calls: ReadonlyArray<MemoryBuildHost.Asked>;
  /** What the host holds once the new layer settled. */
  readonly hostAfter: ReadonlyArray<HostBuild>;
  readonly after: ReadonlyArray<Entry>;
  /** What the law expects the catch-up to list from, and how many builds that list gives. */
  readonly since: Option.Option<DateTime.Utc>;
  readonly listed: number;
}

/** Plays a (bb) scene: seats whose start fails on an old layer, a missed ending, then a new layer once `start` answers again. */
export const healRun = (scene: HealScene, values: Settings.Values, commit: CommitId) =>
  Effect.scoped(
    Effect.gen(function* () {
      const shared = yield* sharedWorld(values, [commit]);
      const controls = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
      const host = Context.get(shared, BuildHost);
      const watched = Context.get(shared, Watched);
      const klass = Arr.getUnsafe(scene.raw.classes, 0);
      const id = (part: string) => `${scene.name}.${part}`;
      const all: Array<string> = [];

      const atClose = yield* Effect.scoped(
        Effect.gen(function* () {
          const old = yield* copyOf(values, shared);
          const asked = (part: string) => {
            all.push(buildText(id(part)));

            return Effect.exit(Effect.provide(request(ask(commit, klass), id(part)), old));
          };

          for (let index = 0; index < scene.healthy; index += 1) {
            yield* asked(`healthy${index}`);
          }

          yield* asked("missed");

          if (scene.viaFiber) {
            // A build that ends while `start` fails: the fiber keeps its ending, and its round seats the next build, whose start fails.
            yield* asked("freed");
            yield* controls.fail("start", Option.some(new HostError({})));

            for (let index = 0; index < scene.failed - 1; index += 1) {
              yield* asked(`failed${index}`);
            }

            yield* asked("seated-by-fiber");
            yield* controls.end(asBuildId(buildText(id("freed"))), reportOf(scene.raw, buildText(id("freed"))));
            yield* quiet(Effect.map(tagsOf([buildText(id("seated-by-fiber"))], old), (tags) => tags[0] === "Running"));
          } else {
            yield* controls.fail("start", Option.some(new HostError({})));

            for (let index = 0; index < scene.failed; index += 1) {
              yield* asked(`failed${index}`);
            }
          }

          yield* asked("behind");
          yield* controls.fail("start", Option.none());

          return yield* tagsOf(all, old);
        }),
      );

      const stranger = buildText(id("stranger"));
      yield* Effect.orDie(host.start(asBuildId(stranger), commit, jobsOf(scene.raw)));
      const listedAtClose: ReadonlyArray<string> = (yield* Effect.orDie(host.list(DateTime.makeUnsafe(0)))).map(
        (each) => each.build,
      );
      const running = all.filter((_, index) => atClose[index] === "Running");
      const missed = buildText(id("missed"));
      const behind = buildText(id("behind"));

      yield* TestClock.adjust("1 second");
      yield* controls.end(asBuildId(missed), reportOf(scene.raw, missed));
      yield* TestClock.adjust("1 second");
      const since = sinceOf(yield* entriesIn(watched.inner, STREAM), running);
      const listed = Option.isSome(since) ? (yield* Effect.orDie(host.list(since.value))).length : 0;
      const from = (yield* controls.calls).length;
      if (scene.stillFailing) {
        yield* controls.fail("start", Option.some(new HostError({})));
      }

      const context = yield* copyOf(values, shared);
      let answering = from;

      if (scene.stillFailing) {
        yield* quiet();
        answering = (yield* controls.calls).length;
        yield* controls.fail("start", Option.none());
        yield* TestClock.adjust("1 minute");
      }

      yield* quiet(
        Effect.map(tagsOf([missed, behind], context), (tags) => tags[0] !== "Running" && tags[1] === "Running"),
      );

      const seen: HealSeen = {
        missing: running.filter((build) => !listedAtClose.includes(build)),
        onHost: running.filter((build) => listedAtClose.includes(build)),
        missed,
        behind,
        stranger,
        everyCall: (yield* controls.calls).slice(from),
        calls: (yield* controls.calls).slice(answering),
        hostAfter: yield* Effect.orDie(host.list(DateTime.makeUnsafe(0))),
        after: yield* entriesIn(watched.inner, STREAM),
        since,
        listed,
      };

      return seen;
    }),
  );

// ---- `changes` and `list` failing while a layer runs: the plan's classes (bc) and (bd)

/** One scene of (bc) or (bd): what fails, how many more clock steps it keeps failing for, and how many endings happen while it fails. */
interface FailScene {
  readonly label: string;
  readonly raw: RawSettings;
  readonly failing: "changes" | "list";
  /** Clock steps of a minute while it keeps failing, after the first failure. */
  readonly steps: number;
  /** Endings the host gives while it fails. */
  readonly gap: number;
  readonly name: string;
}

/** The scenes of (bc) and (bd) for one run. */
export const failScenes = (texture: CatchUpTexture): ReadonlyArray<FailScene> => {
  const raw = catchUpSettings(texture);

  return [
    {
      label: `(bc) changes failing for ${texture.failing} more steps, ${Math.min(texture.gap, raw.slots)} endings meanwhile`,
      raw,
      failing: "changes",
      steps: texture.failing,
      // CI keeps holding a build the host ended until it reads the ending, so at most every slot ends while the changes fail.
      gap: Math.min(texture.gap, raw.slots),
      name: `${texture.pool.slice(60, 72)}.bc`,
    },
    {
      label: `(bd) list failing for ${texture.listFails} steps`,
      raw,
      failing: "list",
      steps: texture.listFails,
      gap: 1,
      name: `${texture.pool.slice(60, 72)}.bd`,
    },
  ];
};

/** What a (bc) or (bd) scene saw. */
interface FailSeen {
  /** The builds that ended while it failed, and the one after it answered again. */
  readonly gapEnded: ReadonlyArray<string>;
  readonly lastEnded: string;
  /** Warnings and `changes` calls right after the first failure, before the clock moved. */
  readonly firstWarnings: number;
  readonly firstChanges: number;
  /** Warnings and `changes` calls at the end. */
  readonly warnings: number;
  readonly changes: number;
  /** Whether the last ending was kept before the clock moved again. */
  readonly lastKept: boolean;
  /** How a request and a get went while it failed. */
  readonly askedMeanwhile: string;
  readonly readMeanwhile: string;
  readonly after: ReadonlyArray<Entry>;
}

/** Plays a (bc) or (bd) scene on one layer: requests fill the slots, then `changes` (and `list`) fail, endings happen, the clock moves, and it answers again. */
export const failRun = (scene: FailScene, values: Settings.Values, commit: CommitId) =>
  Effect.scoped(
    Effect.gen(function* () {
      const logs = recording();
      const shared = yield* sharedWorld(values, [commit]);
      const controls = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
      const watched = Context.get(shared, Watched);
      const klass = Arr.getUnsafe(scene.raw.classes, 0);
      const id = (index: number) => `${scene.name}.${index}`;
      const total = scene.raw.slots + scene.gap + 1;
      const builds = Arr.makeBy(total, (index) => buildText(id(index)));
      const context = yield* Effect.provide(copyOf(values, shared), logs.layer);
      const warned = () => logs.lines.filter((line) => line.level === "Warn").length;
      const changesCalls = Effect.map(controls.calls, (all) => all.filter((each) => each.call === "changes").length);
      const ended: Array<string> = [];
      // The first build CI holds as running that the host has not ended yet.
      const firstRunning = Effect.map(tagsOf(builds, context), (tags) =>
        Arr.head(builds.filter((build, index) => tags[index] === "Running" && !ended.includes(build))),
      );
      const isKept = (build: string) =>
        Effect.map(tagsOf([build], context), (tags) => tags[0] !== "Running" && tags[0] !== "Waiting");

      for (const [index] of builds.entries()) {
        yield* Effect.exit(Effect.provide(request(ask(commit, klass), id(index)), context));
      }

      if (scene.failing === "list") {
        yield* controls.fail("list", Option.some(new HostError({})));
      }

      yield* controls.fail("changes", Option.some(new HostError({})));
      yield* quiet(Effect.sync(() => warned() > 0));
      const firstWarnings = warned();
      const firstChanges = yield* changesCalls;

      if (scene.failing === "list") {
        yield* controls.fail("changes", Option.none());
      }

      const gapEnded: Array<string> = [];

      for (let index = 0; index < scene.gap; index += 1) {
        const next = yield* firstRunning;

        if (Option.isSome(next)) {
          gapEnded.push(next.value);
          ended.push(next.value);
          yield* controls.end(asBuildId(next.value), reportOf(scene.raw, next.value));
        }
      }

      const askedMeanwhile = yield* Effect.exit(
        Effect.provide(request(ask(commit, klass), `${scene.name}.meanwhile`), context),
      );
      const readMeanwhile = yield* Effect.exit(Effect.provide(get(Arr.getUnsafe(builds, 0)), context));

      for (let step = 0; step < scene.steps; step += 1) {
        yield* TestClock.adjust("1 minute");
        yield* quiet();
      }

      yield* controls.fail(scene.failing, Option.none());
      yield* TestClock.adjust("1 minute");
      yield* quiet(Effect.map(Effect.forEach(gapEnded, isKept), (kept) => kept.every(Boolean)));

      const last = yield* firstRunning;
      const lastEnded = Option.getOrElse(last, () => "");

      if (Option.isSome(last)) {
        yield* controls.end(asBuildId(last.value), reportOf(scene.raw, last.value));
      }

      yield* quiet(lastEnded === "" ? Effect.succeed(true) : isKept(lastEnded));
      const lastKept = lastEnded !== "" && (yield* isKept(lastEnded));

      const seen: FailSeen = {
        gapEnded,
        lastEnded,
        firstWarnings,
        firstChanges,
        warnings: warned(),
        changes: yield* changesCalls,
        lastKept,
        askedMeanwhile: Exit.isSuccess(askedMeanwhile) ? "answered" : "failed",
        readMeanwhile: tagSaid(readMeanwhile),
        after: yield* entriesIn(watched.inner, STREAM),
      };

      return seen;
    }),
  );
