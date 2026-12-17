// G15: the GitHub host's changes when GitHub's clock is off the host's, over the stand-in GitHub of `GitHubBuildHost.test-support.ts` with its clock
// set off the test's: a late reader joins on GitHub's clock, read off the first answer's `date`. No law waits on real time. In memory, on every pull
// request.
import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Exit, Fiber, Option, Predicate, Ref } from "effect";
import { TestClock } from "effect/testing";

import { toCommit } from "../BuildHost.test-support.ts";
import { HostEnded, HostRunning } from "../BuildHost.ts";
import { ciAttributes, watching } from "../CI.test-support.ts";
import { skewOf, skewTexture } from "./GitHubBuildHost.clock.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  ending,
  isoText,
  jobsFrom,
  reader,
  reportFrom,
  RUNS,
  StandIn,
  tick,
  WORKFLOW,
  words,
  world,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

/** Which run changes: one on CI's branch this host never started (as after a restart), so only GitHub's `updated_at` can tell its change. */
const WHICHS = [
  { label: "a run this host never started, ending", ends: true },
  { label: "a run this host never started, from queued to running", ends: false },
] as const;

/** Where a law's change lands on GitHub's clock, against the reader's true join (its join on the host's clock, plus the skew). */
const PLACES = [
  "just after the join",
  "in the next second",
  "two or more seconds before the join's second",
] as const;

// G15. Plant: keep today's join on the host's clock: (ao) GitHub ahead, (ap) before red, and (ao) host ahead, (aq) a trouble, (ap) just after red;
// take the first answer's date as the join without taking off the wait: (aq) a trouble, (ap) just after red; add the wait instead: the same red; flip
// the skew's sign on the span: red on the span; take a fixed margin of 5 s more off the join: (ap) before red; throw on a missing date: (ar) none red;
// put the skew only on the first poll that answered: red on the span.
it.effect.prop(
  "G15 GitHub's clock: on a stand-in whose clock is off the host's by any amount, either way, a late reader is told once, as it is now, every change GitHub made after the reader joined, whether its first poll answered at once or after a failure, and however long a request took to reach GitHub; it is never told a change GitHub dated two or more whole seconds before the join's own second; with no date, or one that does not read, it keeps reading, joins on its own clock and puts no skew on its spans; each poll that answered with a date has kalfa.ci.github.skew, at most the true skew and above it less one second",
  { drawn: skewTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const build = buildAt(drawn.word, 0);
      const report = reportFrom(drawn.verdicts);
      const conclusion = drawn.verdicts.every(Boolean) ? "success" : "failure";
      // (ar) With no date that reads, the reader joins on its own clock, so only a skew of 0 keeps every change after the join: the law draws 0 then.
      const skew = drawn.dates === "sent" ? skewOf(drawn) : 0;

      // The test's clock starts at 0: GitHub's times stay after it when GitHub runs hours behind.
      yield* TestClock.adjust("7 hours");

      const seen: Array<{
        readonly label: string;
        readonly got: ReadonlyArray<string>;
        readonly want: ReadonlyArray<string>;
        readonly alive: string;
        readonly skews: ReadonlyArray<unknown>;
      }> = [];

      for (const place of PLACES) {
        for (const which of WHICHS) {
          const watch = yield* watching;

          const got = yield* Effect.gen(function* () {
            const standIn = yield* StandIn;
            const host = DateTime.toEpochMillis(yield* DateTime.now);
            // (as) The join, on the host's clock, at a drawn millisecond of a whole second a minute on.
            const joinAt = Math.ceil(host / 1000) * 1000 + 60_000 + drawn.joinMillis;
            // The true join on GitHub's clock, and the start of its second there.
            const trueJoin = joinAt + skew;
            const second = Math.floor(trueJoin / 1000) * 1000;
            // A run on CI's branch this host never started, made on GitHub a minute before the join.
            const made = trueJoin - 60_000;

            yield* standIn.add({
              event: "push",
              workflow: WORKFLOW,
              head_branch: ciBranch(build),
              head_sha: commit,
              status: which.ends ? "in_progress" : "queued",
              conclusion: null,
              created: made,
              updated: made,
              started: which.ends ? made : undefined,
              attempt: 1,
            });

            // (ap) The change, at a time on GitHub's clock: the test's clock is set to that less the skew.
            const change = (onGitHub: number) =>
              Effect.gen(function* () {
                yield* TestClock.setTime(onGitHub - skew);

                if (which.ends) {
                  yield* standIn.move(ciBranch(build), "completed", {
                    conclusion,
                    jobs: jobsFrom(report),
                  });
                } else {
                  yield* standIn.move(ciBranch(build), "in_progress");
                }
              });

            if (place === "two or more seconds before the join's second") {
              yield* change(second - drawn.before);
            }

            yield* TestClock.setTime(joinAt);

            // (aq) The first poll meets a trouble, and the reader waits one poll for its first answer.
            if (drawn.first !== "answers") {
              yield* standIn.fail(Routes.ListRuns.route, drawn.first);
            }

            const watcher = yield* reader;

            if (place === "just after the join") {
              yield* change(trueJoin + drawn.justAfter);
            } else if (place === "in the next second") {
              yield* change(second + 1000 + drawn.nextSecond);
            }

            yield* tick;
            yield* tick;
            yield* tick;
            const all = yield* Ref.get(watcher.seen);
            const alive = ending(Option.fromUndefinedOr(watcher.fiber.pollUnsafe()));
            yield* Fiber.interrupt(watcher.fiber);
            const changed =
              (yield* standIn.runs).find((run) => run.head_branch === ciBranch(build))?.updated ??
              0;

            return {
              all: all.filter((each) => each.build === build).map(words),
              alive,
              changed,
              made,
            };
          }).pipe(
            Effect.provide(
              world({ held: [commit], skew, dates: drawn.dates, network: drawn.network }),
            ),
            Effect.withTracer(watch.tracer),
          );

          // GitHub writes each time to its whole second: an ending is at its change, a running build at its run's creation.
          const told = which.ends
            ? new HostEnded({ build, at: DateTime.makeUnsafe(isoText(got.changed)), jobs: report })
            : new HostRunning({ build, at: DateTime.makeUnsafe(isoText(got.made)) });

          // Each of the reader's polls that answered: it ended well and names no reason it failed.
          const answered = watch.spans.filter(
            (span) =>
              span.name === "ci.github.list" &&
              Predicate.isTagged(span.status, "Ended") &&
              Exit.isSuccess(span.status.exit) &&
              ciAttributes(span)["error.type"] === undefined,
          );

          seen.push({
            label: `a skew of ${skew} ms, ${drawn.dates} dates, a first poll that ${drawn.first === "answers" ? "answers" : `meets ${drawn.first.kind}`} ${drawn.network} ms away, ${which.label}, ${place}`,
            got: got.all,
            want: place === "two or more seconds before the join's second" ? [] : [words(told)],
            alive: got.alive,
            skews: answered.map((span) => ciAttributes(span)["kalfa.ci.github.skew"]),
          });
        }
      }

      for (const each of seen) {
        expect(each.got, `(ap) ${each.label}: told once, as it is now, or nothing`).toEqual(
          each.want,
        );
        expect(each.alive, `(ar) ${each.label}: the reader keeps reading`).toBe("still running");
        expect(each.skews.length, `${each.label}: some poll answered`).toBeGreaterThan(0);

        for (const at of each.skews) {
          if (drawn.dates === "sent") {
            expect(
              typeof at === "number" && at <= skew && at > skew - 1000,
              `(ao) ${each.label}: each poll that answered has the skew, ${String(at)}, at most the true one and above it less one second`,
            ).toBe(true);
          } else {
            expect(
              at,
              `(ar) ${each.label}: no skew on a poll with no date that reads`,
            ).toBeUndefined();
          }
        }
      }
    }),
  RUNS,
);
