import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Predicate, Ref } from "effect";
import { TestClock } from "effect/testing";

import type { BuildId } from "../Build.ts";
import { toCommit } from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  JOBS,
  jobsFrom,
  reader,
  reportFrom,
  StandIn,
  tick,
  world,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

it.effect("scenario: a terminal cleanup limit with a typed wait pauses one reader's poll", () => {
  const commit = toCommit(commitAt("a".repeat(40), 1));
  const skew = -120_000;

  return Effect.gen(function* () {
    const epoch = 1_000_000;
    const refusedAt = epoch + 20_000;
    yield* TestClock.setTime(epoch);
    const host = yield* BuildHost;
    const standIn = yield* StandIn;
    const watcher = yield* reader;
    yield* Effect.addFinalizer(() => Fiber.interrupt(watcher.fiber));

    const [a, b, c, d] = [
      buildAt("cleanup", 0),
      buildAt("cleanup", 1),
      buildAt("cleanup", 2),
      buildAt("cleanup", 3),
    ];
    const ending = { conclusion: "success", jobs: jobsFrom(reportFrom([true, true, true])) };
    const ref = (build: BuildId) => `heads/${ciBranch(build)}`;

    // A, B and C end together. The fake assigns their run ids in start order, breaking the tie.
    for (const build of [a, b, c, d]) {
      yield* host.start(build, commit, JOBS);
    }
    for (const build of [a, b, c]) {
      yield* standIn.move(ciBranch(build), "completed", ending);
    }
    yield* tick;

    const endings = Ref.get(watcher.seen).pipe(
      Effect.map((all) =>
        all
          .filter((change) => !Predicate.isTagged(change, "HostRunning"))
          .map(({ build }) => build),
      ),
    );
    expect(yield* endings, "the reader reported the setup endings").toEqual([a, b, c]);

    const before = (yield* standIn.attempts).length;
    const trace = Effect.map(standIn.attempts, (all) =>
      all.slice(before).map(({ route, params, at }) => [route, params["ref"], at]),
    );
    const deleteAt = (build: BuildId, at: number) => [Routes.DeleteRef.route, ref(build), at];
    yield* standIn.fail(Routes.DeleteRef.route, {
      kind: "limit",
      ref: ref(b),
      date: new Date(refusedAt + skew).toUTCString(),
      until: refusedAt + skew + 60_000,
    });

    yield* tick;
    const limited = [deleteAt(a, refusedAt), deleteAt(b, refusedAt)];
    expect(yield* trace, "nothing else is sent in the refused poll").toEqual(limited);

    yield* TestClock.adjust("1 second");
    yield* standIn.move(ciBranch(d), "completed", ending);
    // The client's one-second margin makes the 60-second limit a 61-second wait.
    yield* TestClock.setTime(refusedAt + 60_999);
    expect(yield* trace, "nothing is sent before the typed wait expires").toEqual(limited);
    expect(yield* endings, "the ending during the pause is not reported yet").toEqual([a, b, c]);

    const resumedAt = refusedAt + 71_000;
    yield* TestClock.setTime(resumedAt);
    const resumed = [
      ...limited,
      deleteAt(b, resumedAt),
      deleteAt(c, resumedAt),
      [Routes.ListRuns.route, undefined, resumedAt],
      [Routes.ListJobs.route, undefined, resumedAt],
    ];
    expect(yield* endings, "the same reader reports only the later ending on resume").toEqual([
      a,
      b,
      c,
      d,
    ]);
    expect(yield* trace, "the resumed poll keeps B and C, not A, and then reads").toEqual(resumed);

    yield* tick;
    const nextDeletes = (yield* trace)
      .slice(resumed.length)
      .filter(([route]) => route === Routes.DeleteRef.route);
    expect(nextDeletes, "the next poll deletes D without repeating confirmed deletes").toEqual([
      deleteAt(d, resumedAt + 10_000),
    ]);
    expect(yield* endings, "the ending is not repeated even though the run stays visible").toEqual([
      a,
      b,
      c,
      d,
    ]);
  }).pipe(Effect.provide(world({ held: [commit], skew, network: 0, startAs: "in_progress" })));
});
