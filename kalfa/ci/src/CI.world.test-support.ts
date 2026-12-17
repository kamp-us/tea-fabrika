// The world the CI laws run in and the calls they make, shared by the `CI.<group>.test.ts` files: CI over the memory host and a watched memory ledger,
// request and get as Effects, what an exit said, the play loop that checks CI against the model after each call, and the readers of watch and endings. A
// law that waits for CI's fiber reads again after `Effect.yieldNow`, at most 100 times; the clock is the test's own. Moved from `CI.test.ts` (ticket 2810).
import type { CommitId } from "@kalfa/git/CommitId";
import {
  Cause,
  DateTime,
  Effect,
  Equal,
  Exit,
  Layer,
  Option,
  Predicate,
  Scheduler,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { type Build, BuildRequest, EndingNumber, JobName } from "./Build.ts";
import { asBuildId, buildText, toCommit } from "./BuildHost.test-support.ts";
import { BuildHost, HostRunning } from "./BuildHost.ts";
import {
  toAsk,
  entriesIn,
  expectedTag,
  type Played,
  toRepository,
  streamFor,
  type Trouble,
  Watched,
  watchedLedger,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { Read } from "./Read.ts";
import type * as Settings from "./Settings.ts";
import { toClass, toRequest } from "./Slots.test-support.ts";

export const RUNS = { arbitrary: { runs: 100 }, timeout: 60_000 };

/**
 * Runs one case of a law on microtasks: each `Effect.yieldNow` and each fiber hop is a microtask, not a turn of Node's
 * event loop. It is Effect's own `MixedScheduler("sync")` with a fresh TestClock built on top of it, as `@effect/vitest`
 * gives each case a fresh clock. The wrapped laws poll after each `TestClock.adjust`, so none leans on what `adjust`
 * waits for. Both modes run tasks by priority, first in first out, so a law sees the same order of work; only a turn's
 * cost changes. Sync mode never yields to the event loop, so a fiber that spins forever also starves Vitest's time
 * limit.
 */
export const withMicrotasks = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  law.pipe(
    Effect.provide(TestClock.layer()),
    Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
  );

export const REPOSITORY = toRepository("kamp-us/tea-fabrika");

export const STREAM = streamFor(REPOSITORY);

export const hostCalls = MemoryBuildHost.MemoryBuildHost.useSync((controls) =>
  Effect.map(controls.calls, (all) => all.length),
);

/** CI over the memory host holding these commits and a watched memory ledger: CI, the host and its controls, the Ledger and the wrapper. */
export const world = (
  values: Settings.Values,
  held: ReadonlyArray<CommitId>,
  options: { readonly repository?: typeof REPOSITORY; readonly bytes?: number } = {},
) =>
  CI.layer(values, options.repository ?? REPOSITORY).pipe(
    Layer.provideMerge(
      watchedLedger(
        values,
        streamFor(options.repository ?? REPOSITORY),
        hostCalls,
        options.bytes === undefined ? undefined : { limits: { bytes: options.bytes } },
      ),
    ),
    Layer.provideMerge(MemoryBuildHost.layer(held)),
  );

export const request = (ask: BuildRequest, id: string) =>
  CI.CI.use((ci) => ci.request(ask, toRequest(id)));

export const get = (build: string) => CI.CI.use((ci) => ci.get(Read.build(asBuildId(build))));

export const stored = Watched.use((watched) => entriesIn(watched.inner, STREAM));

export const calls = MemoryBuildHost.MemoryBuildHost.use((controls) => controls.calls);

export const trouble = (next: Trouble) => Watched.use((watched) => watched.trouble(next));

export const ask = (commit: CommitId, klass: string, jobs?: ReadonlyArray<string>): BuildRequest =>
  new BuildRequest({
    commit,
    class: toClass(klass),
    ...(jobs === undefined
      ? {}
      : { jobs: Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName))(jobs) }),
  });

/** The error an exit failed with, or a word for how else it ended. */
export const failure = <E>(exit: Exit.Exit<unknown, E>): E | "answered" | "died" | "interrupted" =>
  Exit.isSuccess(exit)
    ? "answered"
    : Option.getOrElse(Exit.findErrorOption(exit), () =>
        Cause.hasDies(exit.cause) ? ("died" as const) : ("interrupted" as const),
      );

/** The tag of an exit's error, and of its reason when it has one: `CiRefused IdReused`. */
export const said = (exit: Exit.Exit<unknown, unknown>): string => {
  const error = failure(exit);

  if (!Predicate.hasProperty(error, "_tag")) {
    return String(error);
  }

  return Predicate.hasProperty(error, "reason") && Predicate.hasProperty(error.reason, "_tag")
    ? `${String(error._tag)} ${String(error.reason._tag)}`
    : String(error._tag);
};

/** The tag of each answer of `get`, or of its error. */
export const tagSaid = (exit: Exit.Exit<Build, unknown>): string =>
  Exit.isSuccess(exit) ? exit.value._tag : said(exit);

/** Plays the calls of a play through CI, and checks after each that CI answers each build as the model does; an ending or a cancel waits for the fiber. A law may ask in its own way, such as with a verdict. */
export const play = <R = never>(
  played: Played,
  problems: Array<string>,
  asking?: (
    each: Extract<Played["calls"][number]["play"], { kind: "request" }>,
  ) => Effect.Effect<unknown, never, R>,
) =>
  Effect.gen(function* () {
    for (const [index, { play: each, after }] of played.calls.entries()) {
      const observe = Effect.forEach(
        after,
        (row) => Effect.map(Effect.exit(get(row.build)), tagSaid),
        {
          concurrency: 1,
        },
      );

      const want = after.map(expectedTag);

      if (each.kind === "request" && asking !== undefined) {
        yield* asking(each);
      } else if (each.kind === "request") {
        const answer = yield* Effect.exit(request(toAsk(each), each.id));

        if (!Exit.isSuccess(answer) || answer.value !== buildText(each.id)) {
          problems.push(
            `${played.name} ${index}: a request answers ${said(answer)}, not its build`,
          );
        }
      } else {
        // The host ends only a build it runs: one CI did not seat is a problem of the law, and the play goes on without the ending.
        const now = tagSaid(yield* Effect.exit(get(each.build)));

        if (now !== "Running") {
          problems.push(
            `${played.name} ${index}: the model ends a running build that CI answers as ${now}`,
          );
        } else if (each.kind === "end") {
          yield* MemoryBuildHost.MemoryBuildHost.use((controls) =>
            controls.end(asBuildId(each.build), each.report),
          );
        } else {
          // A person cancels it on the host.
          const at = yield* DateTime.now;
          yield* BuildHost.use((host) =>
            host.cancel(new HostRunning({ build: asBuildId(each.build), at })),
          );
        }
      }

      // The fiber keeps an ending or a cancel and seats after it: read again until CI answers as the model does, at most 100 times.
      for (let tries = 0; tries < 100 && each.kind !== "request"; tries += 1) {
        if (JSON.stringify(yield* observe) === JSON.stringify(want)) {
          break;
        }

        yield* Effect.yieldNow;
      }

      const seen = yield* observe;

      if (JSON.stringify(seen) !== JSON.stringify(want)) {
        problems.push(
          `${played.name} ${index} (${each.kind}): CI answers ${seen.join(",")}, the model ${want.join(",")}`,
        );
      }
    }
  });

// ---- watching, endings and verdicts

/** A watch of a read, from CI in the context. */
export const watchOf = <A, E>(read: Read<A, E>) =>
  Stream.unwrap(CI.CI.useSync((ci) => ci.watch(read)));

/** The endings after a number, from CI in the context. */
export const endingsOf = (after: number) =>
  Stream.unwrap(
    CI.CI.useSync((ci) =>
      ci.endings(after === 0 ? Option.none() : Option.some(EndingNumber.make(after))),
    ),
  );

/** The calls of a play from one index to another. */
export const part = (played: Played, from: number, to?: number): Played => ({
  ...played,
  calls: played.calls.slice(from, to),
});

/** The revision each wait on the Ledger waited past, in order: the head of each fold a reader made before it waited. */
export const waitHeads = Watched.use((watched) =>
  Effect.map(watched.log, (log) =>
    log.flatMap((each) => (each.kind === "wait" ? [each.head] : [])),
  ),
);

/** Yields until the one reader on the Ledger waits past the stream's head, so it has folded everything kept; answers whether it did. */
export const caughtUp = Effect.gen(function* () {
  for (let tries = 0; tries < 100; tries += 1) {
    const heads = yield* waitHeads;

    if (heads.at(-1) === (yield* stored).length) {
      return true;
    }

    yield* Effect.yieldNow;
  }

  return false;
});

export const allEqual = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>): boolean =>
  a.length === b.length && a.every((item, index) => Equal.equals(item, b[index]));

export const heldOf = (played: Played) =>
  played.calls.flatMap((call) =>
    call.play.kind === "request" ? [toCommit(call.play.commit)] : [],
  );
