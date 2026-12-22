// GL7, GL9, GL13 and GL18, and the repository's own runs: what the GitHub host proves of a build, by the build's own run, commit and jobs, over the stand-in GitHub.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, DateTime, Effect, Option } from "effect";

import { between, HEX, LOWER, pick, text, toCommit } from "../BuildHost.test-support.ts";
import {
  ASKED,
  proof,
  READ_TROUBLES,
  refusal,
  said,
  seatOf,
} from "./GitHubBuildHost.project.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  type StandInOptions,
  type StandJob,
  WORKFLOW,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

const RUNS = { arbitrary: { runs: runsFor({ fast: 60, full: 300 }) }, timeout: 60_000 };

const names = { pool: text(HEX, 40, 40), word: text(LOWER, 1, 12) };

const scene = Effect.fnUntraced(function* (options: StandInOptions, pageSize = 100) {
  const { standIn, host, builds } = yield* proof({ ...options, pageSize });
  const at = DateTime.toEpochMillis(yield* DateTime.now);

  return {
    standIn,
    host,
    builds,
    run: (
      branch: string,
      sha: string,
      event = "push",
      jobs: ReadonlyArray<StandJob> | "going" = [],
    ) =>
      standIn.add({
        event,
        workflow: WORKFLOW,
        head_branch: branch,
        head_sha: sha,
        status: jobs === "going" ? "in_progress" : "completed",
        conclusion: jobs === "going" ? null : "success",
        created: at,
        updated: at,
        started: at,
        attempt: 1,
        jobs: jobs === "going" ? [] : jobs,
      }),
  };
});

const passedJobs = (skipped?: string, missing?: string): ReadonlyArray<StandJob> =>
  ASKED.filter((job) => job !== missing).map((name) => ({
    name,
    conclusion: name === skipped ? "skipped" : "success",
  }));

it.effect.prop(
  "GL7 the builds of a commit are each branch of CI's that stands at it and each whose first run is of it: never one named by a later run of the commit",
  {
    ...names,
    pageSize: between(1, 3),
    builds: Arbitrary.array(
      Arbitrary.all({
        first: pick(["here", "elsewhere", "none"]),
        branch: pick(["here", "elsewhere", "gone"]),
        later: pick(["here", "elsewhere", "none"]),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    trouble: pick(READ_TROUBLES),
  },
  (drawn) =>
    Effect.gen(function* () {
      const here = commitAt(drawn.pool, 1);
      const elsewhere = commitAt(drawn.pool, 2);
      const { standIn, builds, run } = yield* scene({ held: [here, elsewhere] }, drawn.pageSize);
      const at = (place: string) => (place === "here" ? here : elsewhere);
      const wanted = [];
      for (const [index, each] of drawn.builds.entries()) {
        const build = buildAt(drawn.word, index);
        const branch = ciBranch(build);
        if (each.first !== "none") yield* run(branch, at(each.first));
        // A deleted branch makes a later run, and only a branch that had a run is deleted.
        if (each.first !== "none" && each.later !== "none") yield* run(branch, at(each.later));
        if (each.branch !== "gone") yield* standIn.ref(`refs/heads/${branch}`, at(each.branch));
        if (each.branch === "here" || each.first === "here") wanted.push(build);
      }
      // Other people's branches and runs of the commit are no build of CI's.
      yield* standIn.ref("refs/heads/kalfa-ci-notes", here);
      yield* standIn.ref("refs/heads/feature", here);
      yield* run("feature", here);

      expect([...(yield* builds.ofCommit(toCommit(here)))].toSorted()).toEqual(wanted.toSorted());
      for (const route of [Routes.MatchingRefs.route, Routes.ListRuns.route]) {
        yield* standIn.fail(route, drawn.trouble);
        expect(
          yield* refusal(builds.ofCommit(toCommit(here))),
          "a read that fails names no build and is no absence",
        ).toBe("HostError");
      }
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL9 our own finished build without a required job proves exactly the jobs it has and never fails the missing one, a job is found on any page, a short list proves nothing, and a new build of the commit answers from its own run",
  {
    ...names,
    missing: pick(["none", "listed as skipped", "not listed"]),
    which: pick(ASKED),
    before: between(0, 130),
    after: between(0, 130),
    mostPerPage: pick([1, 3, 100]),
    failed: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      // Small pages are read with few jobs, so no scene asks GitHub hundreds of times.
      const few = drawn.mostPerPage === 100 ? 1 : 20;
      const filler = (from: string, count: number) =>
        Array.from({ length: Math.floor(count / few) }, (_, index) => ({
          name: `${from} ${index}`,
          conclusion: "success",
        }));
      const { standIn, host, builds } = yield* scene({
        held: [commit],
        mostPerPage: drawn.mostPerPage,
      });
      const start = Effect.fnUntraced(function* (
        index: number,
        jobs: ReadonlyArray<StandJob>,
        conclusion = "success",
      ) {
        const work = seatOf(buildAt(drawn.word, index), commit);
        yield* host.start(work.build, work.commit, work.jobs);
        yield* standIn.move(ciBranch(work.build), "completed", { conclusion, jobs });
        return work;
      });
      const has = ASKED.filter((job) => drawn.missing === "none" || job !== drawn.which);
      const work = yield* start(1, [
        ...filler("before", drawn.before),
        ...passedJobs(
          drawn.missing === "listed as skipped" ? drawn.which : undefined,
          drawn.missing === "not listed" ? drawn.which : undefined,
        ),
        ...filler("after", drawn.after),
      ]);
      const proved = Option.getOrThrow(yield* builds.read(work));
      expect(proved.request, "the request it was asked for").toEqual({
        build: work.build,
        commit: work.commit,
        jobs: work.jobs,
      });
      expect(proved.actual, "the commit the run built").toBe(commit);
      expect(proved.outcomes, "an outcome for each job the run has, and for no other").toEqual(
        Object.fromEntries(has.map((job) => [job, { _tag: "Concluded", conclusion: "success" }])),
      );
      expect(proved.state).toMatchObject({
        _tag: "HostEnded",
        build: work.build,
        jobs: Object.fromEntries(has.map((job) => [job, "passed"])),
      });
      expect(Object.keys(Object(Object(proved.state).jobs)).toSorted()).toEqual(
        [...has].toSorted(),
      );

      yield* standIn.shorten(has[0]);
      expect(yield* refusal(builds.read(work)), "a short list of jobs").toBe("HostError");
      expect(yield* said(host, work)).toBe("HostError");
      yield* standIn.shorten(undefined);

      const conclusion = drawn.failed ? "failure" : "success";
      const next = yield* start(
        2,
        ASKED.map((name) => ({ name, conclusion })),
        conclusion,
      );
      expect(
        Option.getOrThrow(yield* builds.read(next)).outcomes,
        "the new build's own run",
      ).toEqual(Object.fromEntries(ASKED.map((job) => [job, { _tag: "Concluded", conclusion }])));

      const never = seatOf(buildAt(drawn.word, 3), commit);
      expect(yield* builds.read(never), "a build never started").toEqual(Option.none());
      yield* standIn.ref(`refs/heads/${ciBranch(never.build)}`, commit);
      expect(Option.getOrThrow(yield* builds.read(never)), "a build with no run yet").toMatchObject(
        {
          outcomes: {},
          state: { _tag: "HostWaiting", build: never.build },
        },
      );
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL18 a job that passed in a run GitHub ended without a verdict proves the run's own word and never a pass, and one that did not pass keeps its own",
  {
    ...names,
    run: pick(["timed_out", "startup_failure", "action_required", "neutral", "stale"]),
    jobs: Arbitrary.all({
      "ci-required": pick(["success", "failure", "cancelled", "not listed"]),
      extra: pick(["success", "failure", "cancelled", "not listed"]),
    }),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const { standIn, host, builds } = yield* scene({ held: [commit] });
      const work = seatOf(buildAt(drawn.word, 1), commit);
      yield* host.start(work.build, work.commit, work.jobs);
      const said = Object.entries(drawn.jobs);
      yield* standIn.move(ciBranch(work.build), "completed", {
        conclusion: drawn.run,
        jobs: said.flatMap(([name, conclusion]) =>
          conclusion === "not listed" ? [] : [{ name, conclusion }],
        ),
      });
      expect(Option.getOrThrow(yield* builds.read(work)).outcomes).toEqual(
        Object.fromEntries(
          said.map(([name, own]) => [
            name,
            {
              _tag: "Concluded",
              conclusion: own === "success" || own === "not listed" ? drawn.run : own,
            },
          ]),
        ),
      );
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL13 the repository's own run answers for a commit only when a push or the queue made it on exactly that commit, outside CI's branches, and every required job ran in it: the newest such run, none when there is none, and no answer while a newer one goes on",
  {
    ...names,
    pageSize: between(1, 3),
    runs: Arbitrary.array(
      Arbitrary.all({
        event: pick(["push", "merge_group", "pull_request", "workflow_dispatch"]),
        here: pick([true, true, false]),
        ci: pick([true, false, false]),
        state: pick(["whole", "whole", "skipped", "missing", "going"]),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    trouble: pick(READ_TROUBLES),
  },
  (drawn) =>
    Effect.gen(function* () {
      const here = commitAt(drawn.pool, 1);
      const elsewhere = commitAt(drawn.pool, 2);
      const { standIn, builds, run } = yield* scene({ held: [here, elsewhere] }, drawn.pageSize);
      const { ordinary } = builds;
      if (ordinary === undefined) return yield* Effect.die("the host names no ordinary run");
      const jobs = {
        whole: passedJobs(),
        skipped: passedJobs(ASKED[0]),
        missing: passedJobs(undefined, ASKED[0]),
        going: "going" as const,
      };
      let wanted = "none";
      for (const [index, each] of drawn.runs.entries()) {
        const branch = each.ci ? ciBranch(buildAt(drawn.word, index)) : `feature-${index}`;
        const state = each.state as keyof typeof jobs;
        const id = yield* run(branch, each.here ? here : elsewhere, each.event, jobs[state]);
        const counts = each.here && !each.ci && ["push", "merge_group"].includes(each.event);
        // Runs come oldest first, so the last one that says anything wins.
        if (counts && state === "going") wanted = "HostError";
        else if (counts && state === "whole") wanted = String(id);
      }
      const before = (yield* standIn.refs).size;
      const suitable = ordinary.suitable(toCommit(here), ASKED);
      const answer = yield* Effect.matchEffect(suitable, {
        onFailure: (error) => Effect.succeed(error._tag as string),
        onSuccess: (found) => Effect.succeed(Option.getOrElse(found, () => "none" as string)),
      });
      expect(answer).toBe(wanted);
      if (wanted !== "none" && wanted !== "HostError") {
        const id = Option.getOrThrow(yield* suitable);
        const proved = Option.getOrThrow(yield* ordinary.read(id, toCommit(here), ASKED));
        expect(proved.actual).toBe(here);
        expect(proved.outcomes).toEqual(
          Object.fromEntries(
            ASKED.map((job) => [job, { _tag: "Concluded", conclusion: "success" }]),
          ),
        );
        expect(
          yield* refusal(ordinary.read(id, toCommit(elsewhere), ASKED)),
          "a run of another commit proves nothing",
        ).toBe("HostError");
        yield* standIn.shorten(ASKED[0]);
        expect(yield* refusal(suitable), "a short list of jobs is not a lack").toBe("HostError");
        yield* standIn.shorten(undefined);
      }
      yield* standIn.fail(Routes.ListRuns.route, drawn.trouble);
      expect(yield* refusal(suitable), "a read that fails is not an absence").toBe("HostError");
      expect((yield* standIn.refs).size, "and it starts nothing").toBe(before);
    }).pipe(Effect.scoped),
  RUNS,
);
