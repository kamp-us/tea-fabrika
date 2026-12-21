// The laws every build host passes (H1 to H3, and H5), exported as `/test`. A runner gives a `Subject`: how to make a host that holds some commits, and
// how the host holds one more, notes progress on a build and ends one, as the system that runs builds would. The suite draws a host scene (the plan's
// classes (s) to (w)) or a running scene ((al) to (an)), makes a new host for each run, and reads what it says through `BuildHost` alone. A host that
// passes these answers as the memory host does.
//
// A subscriber tells it has joined by the first probe it sees: the law starts a fresh probe build, reads again after `Effect.yieldNow`, and starts
// another until one is seen, at most 100 times. No law waits on real time; the clock is the test's own.
import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import {
  Array as Arr,
  Clock,
  DateTime,
  Effect,
  Fiber,
  type Layer,
  Predicate,
  Ref,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId, Report } from "./Build.ts";
import {
  changeFor,
  eventually,
  hostScene,
  hostTexture,
  type HostScene,
  runningHostScene,
  runningHostTexture,
} from "./BuildHost.test-support.ts";
import { BuildHost, type HostBuild } from "./BuildHost.ts";

/** A kind of build host, as the laws reach it: how to make one that holds commits, and how the host holds one more or ends a build. */
export interface Subject<R> {
  /** A new host holding these commits and running no build: one for each run of each law. */
  readonly host: (held: ReadonlyArray<CommitId>) => Layer.Layer<BuildHost | R>;
  /** The host holds a commit from now on. */
  readonly hold: (commit: CommitId) => Effect.Effect<void, never, R>;
  /** The host ends a build it started, with these verdicts. */
  readonly end: (build: BuildId, jobs: Report) => Effect.Effect<void, never, R>;
  /**
   * The host notes progress on a running build without ending it, as a job ending or a rewrite of its record would. Absent for a host that keeps
   * nothing of a build's progress, as the memory host.
   */
  readonly progress?: (build: BuildId) => Effect.Effect<void, never, R>;
}

export interface SuiteOptions {
  /** How many drawn scenes each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

/** The laws that finished a run, by the name the suite was given: a runner's own file checks that every one of them ran. */
const finished = new Map<string, Set<string>>();

/** The ids of the laws of the suite named `name` that have run to their end, in order. */
export const lawsRun = (name: string): ReadonlyArray<string> =>
  [...(finished.get(name) ?? [])].toSorted();

/** The ids of the laws every suite holds. */
export const LAWS: ReadonlyArray<string> = ["H1", "H2", "H3", "H5"];

/** A change as plain words: its tag and its build. */
const word = (change: HostBuild): string => `${change._tag} ${change.build}`;

/** A change whole, as plain words: its tag, its build, its time and, for an ending, each job's verdict. */
const whole = (change: HostBuild): string =>
  `${word(change)} ${DateTime.formatIso(change.at)} ${Predicate.isTagged(change, "HostEnded") ? JSON.stringify(change.jobs) : ""}`;

/** What a law's subscriber needs of a scene: the probe builds it starts, and the commit and jobs it starts them with. */
type Probing = Pick<HostScene, "probe" | "commit" | "jobs">;

/**
 * A subscriber to the host's changes that keeps each one it sees, and has joined when this returns: it starts probes until it sees one. `from` is the
 * number of the first probe it may start.
 */
const subscribe = (scene: Probing, from: number) =>
  Effect.gen(function* () {
    const host = yield* BuildHost;
    const seen = yield* Ref.make<ReadonlyArray<HostBuild>>([]);

    const fiber = yield* Effect.forkChild(
      Stream.runForEach(host.changes, (change) => Ref.update(seen, (all) => [...all, change])),
    );

    let probes = from;

    yield* eventually(
      Effect.gen(function* () {
        const now = yield* Ref.get(seen);

        if (now.some((change) => change.build === scene.probe(probes - 1))) {
          return true;
        }

        yield* host.start(scene.probe(probes), scene.commit, scene.jobs).pipe(Effect.orDie);
        probes += 1;

        return false;
      }),
      "the subscriber sees a probe",
    );

    return { seen, fiber, probes };
  });

/** Waits until a subscriber has seen one more probe, so every change before that probe has reached it, and gives what it saw up to that probe. */
const drained = (scene: Probing, seen: Ref.Ref<ReadonlyArray<HostBuild>>, probe: number) =>
  Effect.gen(function* () {
    const host = yield* BuildHost;

    yield* host.start(scene.probe(probe), scene.commit, scene.jobs).pipe(Effect.orDie);
    yield* eventually(
      Effect.map(Ref.get(seen), (all) => all.some((change) => change.build === scene.probe(probe))),
      "the subscriber sees the last probe",
    );

    const all = yield* Ref.get(seen);

    return all.slice(0, all.findIndex((change) => change.build === scene.probe(probe)) + 1);
  });

export const suite = <R>(name: string, subject: Subject<R>, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs }, timeout: options.timeout };

  const done = (id: string) =>
    Effect.sync(() => {
      finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
    });

  describe(`${name}: the shared laws of a build host`, () => {
    // Plant: start a new build on each call, so a repeat reports again (s) red; a start of a build at once that is not one step (s) red.
    it.effect.prop(
      "H1 a repeated start starts one build: after start of one build 1 to 5 times in turn, and of another 1 to 5 times at once, list holds each once and changes reported HostRunning for each once",
      { drawn: hostTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const scene = hostScene(drawn);
          const commit = scene.commit;
          expect(
            scene.inTurn.times,
            "the in-turn build is started 1 to 5 times",
          ).toBeGreaterThanOrEqual(1);
          expect(
            scene.atOnce.times,
            "the at-once build is started 1 to 5 times",
          ).toBeLessThanOrEqual(5);

          const seen = yield* Effect.gen(function* () {
            const host = yield* BuildHost;
            yield* TestClock.adjust(1000);
            const watcher = yield* subscribe(scene, 0);

            for (let index = 0; index < scene.inTurn.times; index += 1) {
              yield* host.start(scene.inTurn.build, commit, scene.jobs);
            }

            yield* Effect.all(
              Array.from({ length: scene.atOnce.times }, () =>
                host.start(scene.atOnce.build, commit, scene.jobs),
              ),
              { concurrency: "unbounded" },
            );

            const changes = yield* drained(scene, watcher.seen, watcher.probes);
            const listed = yield* host.list(DateTime.makeUnsafe(0));
            yield* Fiber.interrupt(watcher.fiber);

            return { changes, listed };
          }).pipe(Effect.provide(subject.host(scene.held)));

          for (const build of [scene.inTurn.build, scene.atOnce.build]) {
            expect(
              seen.listed.filter((each) => each.build === build).map((each) => each._tag),
              `list holds ${build} once, running`,
            ).toEqual(["HostRunning"]);
            expect(
              seen.changes.filter((each) => each.build === build).map(word),
              `changes reported ${build} running once`,
            ).toEqual([`HostRunning ${build}`]);
          }

          yield* done("H1");
        }),
      run,
    );

    // Plant: answer true for every commit (t) red; read the held list only when the layer is built, so a commit held later is not held (t) red.
    it.effect.prop(
      "H2 holds: holds answers true exactly for the commits held, and a commit held after the host was made is held from then on",
      { drawn: hostTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const scene = hostScene(drawn);

          const answers = yield* Effect.gen(function* () {
            const host = yield* BuildHost;

            const ask = (commits: ReadonlyArray<CommitId>) =>
              Effect.forEach(commits, (commit) => host.holds(commit), { concurrency: 1 });

            const before = {
              held: yield* ask(scene.held),
              unheld: yield* ask(scene.unheld),
              later: yield* ask(scene.later),
            };

            yield* Effect.forEach(scene.later, subject.hold, { concurrency: 1 });

            const after = {
              held: yield* ask(scene.held),
              unheld: yield* ask(scene.unheld),
              later: yield* ask(scene.later),
            };

            return { before, after };
          }).pipe(Effect.provide(subject.host(scene.held)));

          expect(answers.before.held, "each held commit is held").toEqual(
            scene.held.map(() => true),
          );
          expect(answers.before.unheld, "a commit not held is not").toEqual(
            scene.unheld.map(() => false),
          );
          expect(answers.before.later, "a commit to be held later is not held yet").toEqual(
            scene.later.map(() => false),
          );
          expect(answers.after.held, "a held commit stays held").toEqual(
            scene.held.map(() => true),
          );
          expect(answers.after.unheld, "a commit not held stays so").toEqual(
            scene.unheld.map(() => false),
          );
          expect(answers.after.later, "a commit held later is held").toEqual(
            scene.later.map(() => true),
          );

          yield* done("H2");
        }),
      run,
    );

    // Plant: compare `since` with `>` in list (u) red; replay older changes to a late subscriber (v) red; report a cancel as HostEnded (w) red.
    it.effect.prop(
      "H3 list and changes: list(since) gives each build changed at or after since once, as it is now; a subscriber sees every change after it joined, in order, once; a cancel of a running build reports HostCanceled",
      { drawn: hostTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const scene = hostScene(drawn);

          const expected = scene.moves.flatMap((move) => {
            const tag = changeFor(move);

            return tag === undefined ? [] : [`${tag} ${move.build}`];
          });

          expect(
            expected.some((each) => each.startsWith("HostCanceled")),
            "(w) the scene cancels a running build",
          ).toBe(true);
          expect(scene.join, "(v) the late subscriber misses some moves").toBeGreaterThanOrEqual(1);
          expect(scene.join, "(v) and sees others").toBeLessThan(scene.moves.length);

          const seen = yield* Effect.gen(function* () {
            const host = yield* BuildHost;
            yield* TestClock.adjust(1000);
            const early = yield* subscribe(scene, 0);

            const move = (index: number) =>
              Effect.gen(function* () {
                const each = scene.moves[index];
                yield* TestClock.adjust(scene.gaps[index] ?? 1);

                if (each === undefined) {
                  return;
                }

                if (each.kind === "start") {
                  yield* host.start(each.build, each.commit, scene.jobs);
                } else if (each.kind === "end") {
                  yield* subject.end(each.build, each.jobs);
                } else {
                  const now = (yield* host.list(DateTime.makeUnsafe(0))).find(
                    (build) => build.build === each.build,
                  );

                  if (now === undefined) {
                    return yield* Effect.die(new Error(`the host lost ${each.build}`));
                  }

                  yield* host.cancel(now);
                }
              });

            for (let index = 0; index < scene.join; index += 1) {
              yield* move(index);
            }

            const late = yield* subscribe(scene, early.probes);

            for (let index = scene.join; index < scene.moves.length; index += 1) {
              yield* move(index);
            }

            const fromLate = yield* drained(scene, late.seen, late.probes);
            const all = yield* drained(scene, early.seen, late.probes + 1);

            // What the host says now of each build: the last change the early subscriber saw of it, at or after each time around it.
            const last = new Map<string, HostBuild>();

            for (const change of all) {
              last.set(change.build, change);
            }

            const lists = [];

            for (const change of last.values()) {
              for (const shift of [-1, 0, 1]) {
                const since = DateTime.add(change.at, { milliseconds: shift });
                lists.push({ since, listed: yield* host.list(since) });
              }
            }

            yield* Fiber.interrupt(early.fiber);
            yield* Fiber.interrupt(late.fiber);

            return { all, fromLate, lateProbes: [early.probes, late.probes] as const, last, lists };
          }).pipe(Effect.provide(subject.host(scene.held)));

          const probes = new Set(Array.from({ length: 200 }, (_, index) => scene.probe(index)));
          const moved = seen.all.filter((change) => !probes.has(change.build));

          expect(
            moved.map(word),
            "an early subscriber sees every change of the moves, in order, once",
          ).toEqual(expected);
          expect(
            seen.all.every(
              (change, index) =>
                index === 0 ||
                DateTime.isGreaterThanOrEqualTo(change.at, Arr.getUnsafe(seen.all, index - 1).at),
            ),
            "in the order they happened",
          ).toBe(true);

          // The late subscriber's first change is one of its own probes, and from there it sees exactly what the early one saw, up to its last probe.
          const first = seen.fromLate[0];

          const own = Array.from({ length: seen.lateProbes[1] - seen.lateProbes[0] }, (_, index) =>
            scene.probe(seen.lateProbes[0] + index),
          );

          expect(
            first !== undefined && own.includes(first.build),
            "(v) a late subscriber sees no change from before it joined",
          ).toBe(true);
          const from = seen.all.findIndex((change) => change.build === first?.build);
          expect(
            seen.fromLate.map(whole),
            "(v) and every change after it joined, in order, once",
          ).toEqual(seen.all.slice(from, from + seen.fromLate.length).map(whole));
          expect(seen.all[from + seen.fromLate.length - 1]?.build, "up to its last probe").toBe(
            scene.probe(seen.lateProbes[1]),
          );
          expect(
            seen.fromLate.filter((change) => !probes.has(change.build)).map(word),
            "(v) which are the moves after it joined",
          ).toEqual(
            scene.moves.slice(scene.join).flatMap((move) => {
              const tag = changeFor(move);

              return tag === undefined ? [] : [`${tag} ${move.build}`];
            }),
          );

          for (const { since, listed } of seen.lists) {
            const want = [...seen.last.values()]
              .filter((change) => DateTime.isGreaterThanOrEqualTo(change.at, since))
              .map(whole)
              .toSorted();

            // The probes started before the early subscriber joined are the one change it never saw: they are left out of what list gave.
            const got = listed
              .filter((change) => seen.last.has(change.build) || !probes.has(change.build))
              .map(whole)
              .toSorted();

            expect(
              got,
              `(u) list since ${DateTime.formatIso(since)} gives each build changed at or after it once, as it is now`,
            ).toEqual(want);
          }

          yield* done("H3");
        }),
      run,
    );

    // Plant: (al) date a running GitHub run by its updated_at; (am) list a running build at the clock's now; (an) on a start of a running build, write
    // its time again into the host's state without telling readers; (ao) date an ended GitHub run by its run_started_at; (ap) in GitHub's list,
    // drop a running run that started before since.
    it.effect.prop(
      "H5 one time for a running build: at every read while builds start, start again, note progress and end, each build the reader last saw running was reported running once, list(epoch) and list(at) hold it at that same at, the at never moves, and it lies in the second its first start was called in, no later than that start returned; list(since a move) gives a running build at that at, which may be before since, and an ended one at or after since",
      { drawn: runningHostTexture },
      ({ drawn }) =>
        Effect.gen(function* () {
          const scene = runningHostScene(drawn);
          const gap = (index: number): number => scene.gaps[index] ?? 0;

          expect(
            scene.moves[scene.crossing]?.kind,
            "(al), (am) the scene notes progress on a running build in a later second",
          ).toBe("progress");
          expect(
            scene.moves.some(
              (move, index) => move.kind === "start" && move.again && gap(index) >= 1,
            ),
            "(an) the scene starts a running build again after time passed",
          ).toBe(true);

          const seen = yield* Effect.gen(function* () {
            const host = yield* BuildHost;
            yield* TestClock.adjust(1000);
            const watcher = yield* subscribe(scene, 0);
            let probes = watcher.probes;
            // The clock just before and just after each build's first start.
            const started = new Map<BuildId, { readonly before: number; readonly after: number }>();
            const reads = [];

            for (const [index, move] of scene.moves.entries()) {
              if (index === scene.crossing) {
                yield* TestClock.adjust(1000 - ((yield* Clock.currentTimeMillis) % 1000));
              }

              yield* TestClock.adjust(gap(index));
              // The start of the second the move begins in: GitHub writes its times to the second, so what the move changes, the host changed at or
              // after it.
              const moved = DateTime.startOf(
                DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
                "second",
              );

              if (move.kind === "start") {
                const before = yield* Clock.currentTimeMillis;
                yield* host.start(move.build, scene.commit, scene.jobs);

                if (!move.again) {
                  started.set(move.build, { before, after: yield* Clock.currentTimeMillis });
                }
              } else if (move.kind === "progress") {
                if (subject.progress !== undefined) {
                  yield* subject.progress(move.build);
                }
              } else {
                yield* subject.end(move.build, move.jobs);
              }

              const changes = yield* drained(scene, watcher.seen, probes);
              probes += 1;
              const epoch = yield* host.list(DateTime.makeUnsafe(0));
              const last = new Map<BuildId, HostBuild>();

              for (const change of changes) {
                last.set(change.build, change);
              }

              const atItsTime = [];

              for (const change of last.values()) {
                if (Predicate.isTagged(change, "HostRunning")) {
                  atItsTime.push({ build: change.build, listed: yield* host.list(change.at) });
                }
              }

              reads.push({
                index,
                clock: yield* Clock.currentTimeMillis,
                changes,
                epoch,
                last,
                atItsTime,
                moved,
                sinceMove: yield* host.list(moved),
              });
            }

            yield* Fiber.interrupt(watcher.fiber);

            return { reads, started };
          }).pipe(Effect.provide(subject.host(scene.held)));

          const second = (millis: number): number => Math.floor(millis / 1000);

          expect(
            seen.reads.some((read) =>
              [...read.last.values()].some(
                (change) =>
                  Predicate.isTagged(change, "HostRunning") &&
                  second(read.clock) > second(seen.started.get(change.build)?.before ?? read.clock),
              ),
            ),
            "(am) a scene build is read running in a later whole second than its first start",
          ).toBe(true);

          // (ap) After the progress in a later second, a host that notes progress lists the build since that second, running from before it; a host
          // that notes none does not list it.
          const crossed = seen.reads.find((read) => read.index === scene.crossing);
          const progressed = scene.moves[scene.crossing]?.build;
          const said = progressed === undefined ? undefined : crossed?.last.get(progressed);
          const listed = (crossed?.sinceMove ?? []).filter((each) => each.build === progressed);

          expect(said?._tag, "(ap) the progressed build was last seen running").toBe("HostRunning");

          if (subject.progress === undefined) {
            expect(
              listed.map(whole),
              "(ap) a host that notes no progress does not list it since the progress",
            ).toEqual([]);
          } else {
            expect(
              listed.map(whole),
              "(ap) a host that notes progress lists it once since the progress, running",
            ).toEqual(said === undefined ? [] : [whole(said)]);
            expect(
              listed.every(
                (each) => crossed !== undefined && DateTime.isLessThan(each.at, crossed.moved),
              ),
              "(ap) at its start, before since",
            ).toBe(true);
          }

          const times = new Map<BuildId, string>();

          for (const read of seen.reads) {
            const after = `after move ${read.index} (${scene.moves[read.index]?.kind})`;
            const since = read.moved;

            // (ao) list(since the move) gives an ended or canceled build at or after since, and a running one at the time changes gave, maybe before.
            for (const listed of read.sinceMove) {
              const want = read.last.get(listed.build);

              if (Predicate.isTagged(listed, "HostRunning") && want !== undefined) {
                expect(
                  whole(listed),
                  `${after}: list(since the move) holds ${listed.build} running at the time changes gave`,
                ).toBe(whole(want));
              } else if (!Predicate.isTagged(listed, "HostRunning")) {
                expect(
                  DateTime.isGreaterThanOrEqualTo(listed.at, since),
                  `${after}: list(since the move) gives ended ${listed.build} at ${DateTime.formatIso(listed.at)}, at or after ${DateTime.formatIso(since)}`,
                ).toBe(true);
              }
            }

            for (const change of read.last.values()) {
              if (!Predicate.isTagged(change, "HostRunning")) {
                continue;
              }

              const build = change.build;
              const said = whole(change);

              expect(
                read.changes
                  .filter((each) => each.build === build && each._tag === "HostRunning")
                  .map(whole),
                `${after}: changes reported ${build} running once`,
              ).toEqual([said]);
              expect(
                read.epoch.filter((each) => each.build === build).map(whole),
                `${after}: list(epoch) holds ${build} once, running at the time changes gave`,
              ).toEqual([said]);
              expect(
                (read.atItsTime.find((each) => each.build === build)?.listed ?? [])
                  .filter((each) => each.build === build)
                  .map(whole),
                `${after}: list(at) holds ${build} once, running at the time changes gave`,
              ).toEqual([said]);

              const first = times.get(build) ?? DateTime.formatIso(change.at);
              times.set(build, first);
              expect(
                DateTime.formatIso(change.at),
                `${after}: the time of ${build} never moves`,
              ).toBe(first);

              const bounds = seen.started.get(build);

              if (bounds !== undefined) {
                expect(
                  DateTime.isGreaterThanOrEqualTo(
                    change.at,
                    DateTime.startOf(DateTime.makeUnsafe(bounds.before), "second"),
                  ) && DateTime.isLessThanOrEqualTo(change.at, DateTime.makeUnsafe(bounds.after)),
                  `${after}: ${build} runs from ${DateTime.formatIso(change.at)}, in the second its first start was called in (${bounds.before} ms), no later than it returned (${bounds.after} ms)`,
                ).toBe(true);
              }
            }
          }

          yield* done("H5");
        }),
      run,
    );
  });
};
export * as Local from "./local/LocalBuildHost.test-support.ts";
