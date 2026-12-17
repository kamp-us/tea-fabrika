// G7, R3, G8 and G10: the GitHub host as CI reaches it. G7 runs `@kalfa/ci/test`'s shared laws on it, and R3, G8 and G10 run CI itself over it and the
// memory Ledger. The host runs over the stand-in GitHub of `GitHubBuildHost.test-support.ts`, on the test's clock. In memory, on every pull request.
import { expect, it } from "@effect/vitest";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Array as Arr, Clock, Effect, Exit, Layer, Option, Predicate, Stream } from "effect";
import { TestClock } from "effect/testing";

import { BuildRequest, type BuildId } from "../Build.ts";
import { eventually, toCommit } from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import * as BuildHostTest from "../BuildHostTest.ts";
import { toRepository } from "../CI.test-support.ts";
import * as CI from "../CI.ts";
import { Read } from "../Read.ts";
import { startedValues } from "../Settings.test-support.ts";
import { toClass, toRequest } from "../Slots.test-support.ts";
import {
  ciBranch,
  commitAt,
  hostSettings,
  isPoll,
  jobsFrom,
  reader,
  REPOSITORY,
  rerunTexture,
  RUNS,
  StandIn,
  standInLayer,
  throughs,
  throughTexture,
  tick,
  world,
} from "./GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";

// Each move advances one poll. Match GitHub's whole-second timestamps so idle readers do little work during a late join.
const SUITE_POLL = "1 second";

/**
 * The GitHub host as the shared laws reach it. The suite waits for a change without moving the clock, and a host that polls reports nothing until the clock
 * moves; so each start and each end moves the clock by one poll, after the host or the stand-in did it, and every reader polls once. The host sends no
 * cancel until ticket 2165 (its `cancel` fails), so the suite's cancel of a running build is a person's cancel on GitHub: the stand-in cancels the run,
 * and the clock moves one poll. H3's clause (w) then checks the half this ticket owns: a run a person canceled reads as `HostCanceled`. 2165 deletes it.
 *
 * GitHub's times are whole seconds, so this host tells a change from before a join only to the second, and reports every run of the join's own second
 * (ticket 2541, G13). It reads its join on GitHub's clock, the first answer's whole-second `date` less the wait, so the join may fall back into the second
 * before when the suite's probes move the clock before that answer (ticket 2939, G15). So each reader joins on a whole second with one clear second before
 * it: before its stream starts, the clock moves past the next whole second and on one more, and H3's clause (v) checks what this host can tell, that
 * nothing from an earlier second reaches a late reader.
 */
const suiteHost = (held: Parameters<BuildHostTest.Subject<StandIn>["host"]>[0]) =>
  Layer.effect(
    BuildHost,
    Effect.gen(function* () {
      const inner = yield* BuildHost;
      const standIn = yield* StandIn;

      return BuildHost.of({
        ...inner,
        start: (build, commit, jobs) =>
          Effect.andThen(inner.start(build, commit, jobs), TestClock.adjust(SUITE_POLL)),
        cancel: (build) =>
          Effect.andThen(standIn.cancel(ciBranch(build.build)), TestClock.adjust(SUITE_POLL)),
        changes: Stream.unwrap(
          Effect.as(
            Effect.flatMap(Clock.currentTimeMillis, (now) => TestClock.adjust(2000 - (now % 1000))),
            inner.changes,
          ),
        ),
      });
    }),
  ).pipe(
    Layer.provide(GitHubBuildHost.layer({ repository: REPOSITORY, settings: hostSettings() })),
    Layer.provideMerge(
      standInLayer({
        held: held.map(String),
        startAs: "in_progress",
        jobs: ["check", "lint", "e2e.0"],
        poll: SUITE_POLL,
      }),
    ),
  );

it.effect(
  "pinned: an idle reader polls at most twice in the two seconds a late join can advance",
  () =>
    Effect.gen(function* () {
      const standIn = yield* StandIn;
      yield* reader;
      const before = (yield* standIn.sent).length;
      yield* TestClock.adjust("2 seconds");
      const polls = (yield* standIn.sent).slice(before).filter(isPoll);
      expect(polls.length).toBeGreaterThan(0);
      expect(polls.length).toBeLessThanOrEqual(2);
    }).pipe(Effect.provide(suiteHost([]))),
);

// G7. Plant: answer holds from the commits held when the layer was made only: H2 red; read a run canceled with no red job as HostEnded: H3 (w) red;
// date a running run by its updated_at: H5 (al) red.
BuildHostTest.suite(
  "github",
  {
    host: suiteHost,
    hold: (commit) => StandIn.use((standIn) => standIn.hold(commit)),
    end: (build, jobs) =>
      Effect.andThen(
        StandIn.use((standIn) =>
          standIn.move(ciBranch(build), "completed", {
            conclusion: Object.values(jobs).includes("failed") ? "failure" : "success",
            jobs: jobsFrom(jobs),
          }),
        ),
        TestClock.adjust(SUITE_POLL),
      ),
    // Progress on GitHub that ends nothing changes only the run's `updated_at`, as a job ending or a rewrite of the run does; then every reader polls once.
    progress: (build) =>
      Effect.andThen(
        StandIn.use((standIn) => standIn.touch(ciBranch(build))),
        TestClock.adjust(SUITE_POLL),
      ),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("G7 scenario: the suite ran every law it holds to its end on the GitHub host", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(
    BuildHostTest.lawsRun("github"),
    "every law of the shared suite ran to its end on /github",
  ).toEqual(BuildHostTest.LAWS);
});

/** CI over this host on a stand-in, and the memory Ledger: one counting job, `ci-required`, and one slot or the slots given. */
const ciWorld = (held: ReadonlyArray<string>, slots = 1) =>
  Effect.map(
    startedValues({
      classes: ["land"],
      slots,
      jobs: [{ name: "ci-required", counts: true }],
      conflicts: 3,
    }),
    (values) =>
      CI.layer(values, toRepository("kamp-us/tea-fabrika")).pipe(
        Layer.provideMerge(MemoryLedger.layer()),
        Layer.provideMerge(
          world({ held, startAs: "in_progress", jobs: ["ci-required", "next (1)"] }),
        ),
      ),
  );

const ask = (commit: string, request: string) =>
  CI.CI.use((ci) =>
    ci.request(
      new BuildRequest({ commit: toCommit(commit), class: toClass("land") }),
      toRequest(request),
    ),
  );

const stands = (build: BuildId) =>
  CI.CI.use((ci) => Effect.map(ci.get(Read.build(build)), (now) => now._tag));

// R3. Plant: take the newest attempt's ending over the first, so CI keeps the re-run's: (g) red.
it.effect.prop(
  "R3 re-runs: a run with run_attempt 2 is read as any run, and CI keeps the first ending, and reads the next build's ending after it",
  { drawn: rerunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);

      const ending = (passed: boolean) => ({
        conclusion: passed ? "success" : "failure",
        jobs: [{ name: "ci-required", conclusion: passed ? "success" : "failure" }],
      });

      const layer = yield* ciWorld([commit]);

      const seen = yield* Effect.gen(function* () {
        const standIn = yield* StandIn;
        const first = yield* ask(commit, `${drawn.word}.one`);
        yield* tick;
        yield* standIn.move(ciBranch(first), "completed", ending(drawn.firstPassed));
        yield* tick;
        yield* eventually(
          Effect.map(stands(first), (tag) => tag !== "Running"),
          "CI reads the first ending",
        );
        const before = yield* stands(first);

        yield* standIn.rerun(ciBranch(first), ending(!drawn.firstPassed));
        yield* tick;
        yield* tick;
        const reread = (yield* standIn.runs).find((run) => run.head_branch === ciBranch(first));
        const after = yield* stands(first);

        const second = yield* ask(commit, `${drawn.word}.two`);
        yield* tick;
        yield* standIn.move(ciBranch(second), "completed", ending(true));
        yield* tick;
        yield* eventually(
          Effect.map(stands(second), (tag) => tag === "Passed"),
          "CI reads the next build's ending",
        );

        return { before, after, attempt: reread?.attempt };
      }).pipe(Effect.provide(layer));

      const firstTag = drawn.firstPassed ? "Passed" : "Failed";
      expect(seen.attempt, "(g) GitHub ran the build again").toBe(2);
      expect(seen.before, "(g) CI read the first ending").toBe(firstTag);
      expect(seen.after, "(g) and keeps it after the re-run ended otherwise").toBe(firstTag);
    }),
  { arbitrary: { runs: 100 }, timeout: 60_000 },
);

// G8. Plant: post a check run for the build: red (the stand-in holds no check-run route, so it dies).
it.effect(
  "G8 scenario: CI over the GitHub host builds a commit held only on a candidate ref by making its branch, and answers Passed when the run's ci-required passed; no check run is made",
  () =>
    // scenario: one request, by hand, on the stand-in: the whole path once, from CI's ask to its answer; the laws above draw each class of it.
    Effect.gen(function* () {
      const commit = commitAt("0123456789abcdef".repeat(3), 41);
      const layer = yield* ciWorld([commit]);

      const seen = yield* Effect.gen(function* () {
        const standIn = yield* StandIn;
        const build = yield* ask(commit, "land-41");
        const refs = yield* standIn.refs;
        yield* tick;
        yield* standIn.move(ciBranch(build), "completed", {
          conclusion: "success",
          jobs: [
            { name: "ci-required", conclusion: "success" },
            { name: "next (1)", conclusion: "success" },
          ],
        });
        yield* tick;
        yield* eventually(
          Effect.map(stands(build), (tag) => tag === "Passed"),
          "CI answers Passed",
        );
        const answer = yield* CI.CI.use((ci) => ci.get(Read.build(build)));

        return { build, refs, answer, sent: yield* standIn.sent };
      }).pipe(Effect.provide(layer));

      expect(
        seen.refs.get(`refs/heads/${ciBranch(seen.build)}`),
        "the build's branch is made at the commit",
      ).toBe(commit);
      expect(
        [...seen.refs]
          .filter(([, sha]) => sha === commit)
          .map(([name]) => name)
          .toSorted(),
        "which was held only on a candidate ref",
      ).toEqual([`refs/heads/${ciBranch(seen.build)}`, "refs/kalfa/candidates/0"]);
      expect(seen.answer._tag, "CI answers Passed").toBe("Passed");
      expect(
        Predicate.isTagged(seen.answer, "Passed") ? seen.answer.jobs : undefined,
        "with the job asked, and no job not asked",
      ).toEqual({
        "ci-required": "passed",
      });
      expect(
        seen.sent.filter(
          (each) => each.route.includes("check-runs") && each.route.startsWith("POST"),
        ),
        "no check run is made",
      ).toEqual([]);
    }),
);

/** CI's ask of a build of a commit in the class `land`. */
const landing = (commit: string) =>
  new BuildRequest({ commit: toCommit(commit), class: toClass("land") });

// G10. Plant: read every `cancelled` run as HostCanceled: (x) red; drop the time-limit read: (x) red.
it.effect.prop(
  "G10 endings through CI: CI over the GitHub host answers Passed or Failed for a run that ended, a cancel after a red job and a time limit included, and fails BuildCanceled by person exactly for a run a person canceled on GitHub",
  { drawn: throughTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const each = throughs(drawn);
      const layer = yield* ciWorld([commit], each.length);

      const seen = yield* Effect.gen(function* () {
        const standIn = yield* StandIn;
        const builds = yield* Effect.forEach(
          each,
          (_, index) => ask(commit, `${drawn.word}.${index}`),
          {
            concurrency: 1,
          },
        );
        yield* tick;

        for (const [index, through] of each.entries()) {
          yield* standIn.move(ciBranch(Arr.getUnsafe(builds, index)), "completed", {
            conclusion: through.conclusion,
            jobs: through.jobs,
          });
        }

        yield* tick;

        for (const build of builds) {
          yield* eventually(
            Effect.map(stands(build), (tag) => tag !== "Running"),
            "CI reads the ending",
          );
        }

        return yield* Effect.forEach(
          each,
          (_, index) =>
            Effect.exit(CI.verdict(landing(commit), toRequest(`${drawn.word}.${index}`))),
          { concurrency: 1 },
        );
      }).pipe(Effect.provide(layer));

      for (const [index, through] of each.entries()) {
        const exit = Arr.getUnsafe(seen, index);

        const said = Exit.isSuccess(exit)
          ? exit.value._tag
          : Option.match(Exit.findErrorOption(exit), {
              onNone: () => "a defect",
              onSome: (error) =>
                Predicate.isTagged(error, "BuildCanceled")
                  ? `Canceled by ${error.canceler}`
                  : error._tag,
            });

        expect(said, `(x) ${through.label}`).toBe(
          through.answer === "Canceled" ? "Canceled by person" : through.answer,
        );
      }
    }),
  RUNS,
);
