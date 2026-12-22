// GL1 to GL5, GL8 and GL10: a build is found again by its own branch and commit. CI and the GitHub host run over the stand-in GitHub, on the test's clock.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Context,
  DateTime,
  Effect,
  Fiber,
  Layer,
  Option,
  Predicate,
  Ref,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { between, HEX, LOWER, pick, text } from "../BuildHost.test-support.ts";
import { BuildHost, type HostBuild } from "../BuildHost.ts";
import {
  ask,
  ASKED,
  endings,
  logged,
  lookup,
  PASSING,
  POLL,
  project,
  READ_TROUBLES,
  refusal,
  said,
  seatOf,
  stands,
} from "./GitHubBuildHost.project.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  hostSettings,
  REPOSITORY,
  sentTo,
  StandIn,
  standInLayer,
  WORKFLOW,
} from "./GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./index.ts";
import * as Routes from "./Routes.ts";

const RUNS = { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) }, timeout: 60_000 };

const names = { pool: text(HEX, 40, 40), word: text(LOWER, 1, 12) };
const byText = (a: unknown, b: unknown) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const tick = TestClock.adjust(POLL);

/** How a run ends with this verdict of its one counting job, and one job nobody asked for. */
const ended = (passed: boolean) => ({
  conclusion: passed ? "success" : "failure",
  jobs: [
    { name: "tests", conclusion: passed ? "success" : "failure" },
    { name: "extra", conclusion: "success" },
    { name: "ci-required", conclusion: passed ? "success" : "failure" },
  ],
});

/** What CI keeps of such an ending: the jobs asked, and no other. */
const kept = (passed: boolean) => ({
  tag: passed ? "Passed" : "Failed",
  jobs: { "ci-required": passed ? "passed" : "failed", extra: "passed" },
});

const pushes = (standIn: StandIn["Service"]) =>
  Effect.map(sentTo(Routes.CreateRef.route), (all) => all.length).pipe(
    Effect.provideService(StandIn, standIn),
  );

it.effect.prop(
  "GL1 a push that landed without its reply is found again: one branch, one push, one run and one ending, however long GitHub takes to list the run and however many reads fail",
  {
    ...names,
    reads: between(0, 3),
    late: between(0, 3),
    trouble: pick(READ_TROUBLES),
    passed: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const { standIn, open } = yield* project({ held: [commit] });
      const { ci } = yield* open;
      const branch = ciBranch(buildAt(drawn.word, 1));
      yield* standIn.hide(branch, true);
      yield* standIn.fail(Routes.CreateRef.route, { kind: "lost" });
      yield* standIn.fail(Routes.GetRef.route, drawn.trouble, drawn.reads);
      yield* refusal(ask(ci, commit, `${drawn.word}.1`));
      for (let polls = 0; polls < drawn.late; polls += 1) yield* tick;
      yield* TestClock.adjust("2 minutes");
      yield* standIn.hide(branch, false);
      yield* standIn.move(branch, "completed", ended(drawn.passed));
      yield* TestClock.adjust("2 minutes");
      expect(yield* pushes(standIn), "one push").toBe(1);
      expect(
        (yield* standIn.runs).filter((run) => run.head_branch === branch).length,
        "one run",
      ).toBe(1);
      expect(yield* endings(ci), "one ending").toEqual([
        { build: buildAt(drawn.word, 1), ...kept(drawn.passed) },
      ]);
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL2 an ending missed while the project was closed is kept once, whatever GitHub's clock says, whenever the run ended and however many reads fail",
  {
    ...names,
    // Both sides of the project's clock, near it and far from it.
    skew: Arbitrary.all({ far: pick([1, 60, 3600]), part: between(-1000, 1000) }),
    when: pick(["before the close", "while closed", "after the reopen"]),
    away: between(1, 600),
    reads: between(0, 3),
    trouble: pick(PASSING),
    passed: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      yield* TestClock.setTime(10_000_000);
      const { standIn, open } = yield* project({
        held: [commit],
        skew: drawn.skew.far * drawn.skew.part,
      });
      const first = yield* open;
      const build = yield* ask(first.ci, commit, `${drawn.word}.1`);
      const end = standIn.move(ciBranch(build), "completed", ended(drawn.passed));
      yield* TestClock.adjust("2 seconds");
      if (drawn.when === "before the close") yield* end;
      yield* first.close;
      yield* TestClock.adjust(`${drawn.away} seconds`);
      if (drawn.when === "while closed") yield* end;
      yield* TestClock.adjust(`${drawn.away} seconds`);
      yield* standIn.fail(Routes.GetRef.route, drawn.trouble, drawn.reads);
      yield* standIn.fail(Routes.ListRuns.route, drawn.trouble, drawn.reads);
      const { ci } = yield* open;
      if (drawn.when === "after the reopen") yield* end;
      yield* TestClock.adjust("3 minutes");
      expect(
        (yield* endings(ci)).map((each) => [each.build, each.tag]),
        drawn.when,
      ).toEqual([[build, kept(drawn.passed).tag]]);
      expect(yield* pushes(standIn), "one push").toBe(1);
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL3 a build's run is the first push run on its branch: a later run, one of another event or one the deleted branch made says nothing, and a branch or a first run of another commit is no answer",
  {
    ...names,
    pageSize: between(1, 3),
    // Runs on the build's branch that are not the build, and whether each is of the build's own commit.
    before: Arbitrary.array(pick([true, false]), { minLength: 0, maxLength: 2 }),
    after: Arbitrary.array(
      Arbitrary.all({ same: pick([true, false]), event: pick(["push", "create"]) }),
      { minLength: 1, maxLength: 4 },
    ),
    passed: pick([true, false]),
    status: pick(["queued", "waiting", "in_progress", "completed"]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const other = commitAt(drawn.pool, 2);
      const { standIn, open } = yield* project({ held: [commit, other], pageSize: drawn.pageSize });
      const { host } = yield* open;
      const run = (build: ReturnType<typeof buildAt>, sha: string, event = "push") =>
        Effect.flatMap(DateTime.now, (at) =>
          standIn.add({
            event,
            workflow: WORKFLOW,
            head_branch: ciBranch(build),
            head_sha: sha,
            status: "completed",
            conclusion: "success",
            created: DateTime.toEpochMillis(at),
            updated: DateTime.toEpochMillis(at),
            started: undefined,
            attempt: 1,
            jobs: ended(true).jobs,
          }),
        );
      const mine = buildAt(drawn.word, 1);
      for (const same of drawn.before) yield* run(mine, same ? commit : other, "create");
      yield* host.start(mine, seatOf(mine, commit).commit, ASKED);
      if (drawn.status === "completed")
        yield* standIn.move(ciBranch(mine), "completed", ended(drawn.passed));
      else if (drawn.status !== "in_progress") yield* standIn.move(ciBranch(mine), drawn.status);
      const first = (yield* standIn.runs).find(
        (each) => each.head_branch === ciBranch(mine) && each.event === "push",
      )?.id;
      yield* standIn.ref(`refs/heads/${ciBranch(mine)}`, undefined);
      for (const { same, event } of drawn.after) yield* run(mine, same ? commit : other, event);

      // A new host, as after a restart, so nothing is remembered.
      const again = yield* open;
      const now = Option.getOrThrow(yield* lookup(again.host, seatOf(mine, commit)));
      const expected =
        drawn.status === "completed"
          ? "HostEnded"
          : drawn.status === "in_progress"
            ? "HostRunning"
            : "HostWaiting";
      expect(now._tag, `the first run is ${drawn.status}`).toBe(expected);
      if (Predicate.isTagged(now, "HostEnded"))
        expect(now.jobs, "with the asked jobs of the first run").toEqual(kept(drawn.passed).jobs);
      const before = yield* pushes(standIn);
      yield* again.host.start(mine, seatOf(mine, commit).commit, ASKED);
      expect(yield* pushes(standIn), "a start finds the first run").toBe(before);
      expect(first).toBeDefined();

      // The first run is of another commit, whatever the branch and later runs say.
      const foreign = buildAt(drawn.word, 2);
      yield* run(foreign, other);
      yield* run(foreign, commit);
      yield* standIn.ref(`refs/heads/${ciBranch(foreign)}`, commit);
      expect(yield* said(again.host, seatOf(foreign, commit)), "a foreign first run").toBe(
        "HostError",
      );
      expect(
        yield* refusal(again.host.start(foreign, seatOf(foreign, commit).commit, ASKED)),
        "and no start finds it",
      ).toBe("HostError");

      const moved = buildAt(drawn.word, 3);
      yield* standIn.ref(`refs/heads/${ciBranch(moved)}`, other);
      expect(yield* said(again.host, seatOf(moved, commit)), "a branch elsewhere").toBe(
        "HostError",
      );

      const unlisted = buildAt(drawn.word, 4);
      yield* standIn.ref(`refs/heads/${ciBranch(unlisted)}`, commit);
      expect(yield* said(again.host, seatOf(unlisted, commit)), "a branch with no run yet").toBe(
        "HostWaiting",
      );
      expect(
        yield* said(again.host, seatOf(buildAt(drawn.word, 5), commit)),
        "no branch and no run",
      ).toBe("none");
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL4 after a reopen one ending is kept with exactly the asked jobs, whether the poll or the lookup reads it first",
  {
    ...names,
    lookupFails: between(0, 4),
    pollFails: between(0, 3),
    endsAfter: between(0, 40),
    trouble: pick(PASSING),
    passed: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const { standIn, open } = yield* project({ held: [commit] });
      const first = yield* open;
      const build = yield* ask(first.ci, commit, `${drawn.word}.1`);
      yield* TestClock.adjust("1 minute");
      yield* first.close;
      yield* TestClock.adjust("1 minute");
      yield* standIn.fail(Routes.GetRef.route, drawn.trouble, drawn.lookupFails);
      yield* standIn.fail(Routes.ListRuns.route, drawn.trouble, drawn.pollFails);
      const { ci } = yield* open;
      yield* TestClock.adjust(`${drawn.endsAfter} seconds`);
      yield* standIn.move(ciBranch(build), "completed", ended(drawn.passed));
      yield* TestClock.adjust("3 minutes");
      expect(yield* endings(ci)).toEqual([{ build, ...kept(drawn.passed) }]);
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL5 a missing answer is never absence: while a read fails or no run is listed, a reopened project keeps no ending and pushes nothing, and it keeps the ending once GitHub answers",
  {
    ...names,
    trouble: pick(READ_TROUBLES),
    route: pick(["branch", "runs", "none listed"]),
    gone: pick([true, false]),
    polls: between(1, 6),
    passed: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const { standIn, open } = yield* project({ held: [commit] });
      const first = yield* open;
      const build = yield* ask(first.ci, commit, `${drawn.word}.1`);
      yield* TestClock.adjust("1 minute");
      yield* first.close;
      yield* standIn.move(ciBranch(build), "completed", ended(drawn.passed));
      const name = `refs/heads/${ciBranch(build)}`;
      // A branch is gone only after its run was seen, so its run is then listed.
      const gone = drawn.gone && drawn.route !== "none listed";
      if (gone) yield* standIn.ref(name, undefined);
      if (drawn.route === "none listed") yield* standIn.hide(ciBranch(build), true);
      const route = drawn.route === "branch" ? Routes.GetRef.route : Routes.ListRuns.route;
      if (drawn.route !== "none listed") yield* standIn.fail(route, drawn.trouble, 10_000);
      const { ci, host } = yield* open;
      for (let polls = 0; polls < drawn.polls; polls += 1) {
        yield* tick;
        expect(yield* stands(ci, build), "the build is not over").toBe("Running");
      }
      expect(yield* said(host, seatOf(build, commit))).toBe(
        drawn.route === "none listed" ? "HostWaiting" : "HostError",
      );
      expect(yield* pushes(standIn), "and nothing is pushed again").toBe(1);
      yield* standIn.mend;
      yield* standIn.hide(ciBranch(build), false);
      yield* TestClock.adjust("3 minutes");
      expect(yield* endings(ci)).toEqual([{ build, ...kept(drawn.passed) }]);
      expect(yield* pushes(standIn)).toBe(1);
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL8 changes and list report only the first run on a build's branch, with the first run off the page or on it, for the reader that saw the build and for one that joined after it",
  {
    ...names,
    pageSize: between(1, 3),
    builds: Arbitrary.array(pick([true, false]), { minLength: 1, maxLength: 3 }),
    same: pick([true, false]),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commits = drawn.builds.map((_, index) => commitAt(drawn.pool, index + 1));
      const deleted = drawn.same ? (commits[0] ?? "") : commitAt(drawn.pool, 99);
      const { standIn, open } = yield* project({
        held: [...commits, commitAt(drawn.pool, 99)],
        pageSize: drawn.pageSize,
        deleteRuns: deleted,
        jobs: ["tests", "extra", "ci-required"],
      });
      const { host } = yield* open;
      const reader = Effect.fnUntraced(function* (from: BuildHost["Service"]) {
        const seen = yield* Ref.make<ReadonlyArray<HostBuild>>([]);
        yield* Stream.runForEach(from.changes, (each) =>
          Ref.update(seen, (all) => [...all, each]),
        ).pipe(Effect.forkScoped);
        return Effect.map(Ref.get(seen), (all) =>
          all.flatMap((each) =>
            Predicate.isTagged(each, "HostEnded") ? [{ build: each.build, jobs: each.jobs }] : [],
          ),
        );
      });
      const early = yield* reader(host);
      yield* tick;
      const wanted = [];
      for (const [index, passed] of drawn.builds.entries()) {
        const build = buildAt(drawn.word, index);
        const { commit } = seatOf(build, commits[index] ?? "");
        yield* host.start(build, commit, ASKED);
        yield* tick;
        yield* standIn.move(ciBranch(build), "completed", ended(passed));
        wanted.push({ build, jobs: kept(passed).jobs });
        // The poll that reports the ending, then the one that deletes the branch, which makes the later run.
        yield* tick;
        yield* tick;
      }
      yield* tick;
      expect(
        (yield* standIn.runs).filter((run) => run.conclusion === "skipped").length,
        "each deleted branch made a run",
      ).toBe(wanted.length);
      expect(yield* early, "each build ended once, as its own run says").toEqual(wanted);

      const again = yield* open;
      const late = yield* reader(again.host);
      yield* tick;
      const build = buildAt(drawn.word, 9);
      yield* host.start(build, seatOf(build, commits[0] ?? "").commit, ASKED);
      yield* tick;
      yield* standIn.move(ciBranch(build), "completed", ended(true));
      yield* TestClock.adjust("1 minute");
      const jobs = Object.fromEntries(
        ["tests", "extra", "ci-required"].map((name) => [name, "passed"]),
      );
      expect(yield* late, "a reader that joined late sees no deleted branch's run").toEqual([
        { build, jobs },
      ]);
      const listed = yield* again.host.list(DateTime.makeUnsafe(0));
      expect(
        listed
          .flatMap((each) =>
            Predicate.isTagged(each, "HostEnded")
              ? [[each.build, each.jobs["ci-required" as never]] as const]
              : [],
          )
          .toSorted(),
        "list gives each build once, by its first run",
      ).toEqual(
        [
          ...wanted.map((each) => [each.build, each.jobs["ci-required"]] as const),
          [build, "passed"] as const,
        ].toSorted(),
      );
    }).pipe(Effect.scoped),
  RUNS,
);

it.effect.prop(
  "GL10 each build with no run one poll after it was started or looked up gets one line for each time the project opens, with its own build, branch and commit, and one whose run came in time gets none",
  {
    ...names,
    builds: Arbitrary.array(pick(["in time", "late", "never"]), { minLength: 1, maxLength: 3 }),
    polls: between(1, 10),
    reopens: between(0, 2),
    reads: between(0, 3),
    trouble: pick(PASSING),
  },
  (drawn) => {
    const log = logged();

    return Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const world = yield* Layer.build(
        standInLayer({ held: [commit], poll: POLL, startAs: "queued" }),
      );
      const standIn = Context.get(world, StandIn);
      const works = drawn.builds.map((_, index) => seatOf(buildAt(drawn.word, index), commit));
      const lines = () => log.lines.filter((line) => line.message.includes("has no run yet"));
      const line = (work: (typeof works)[number]) => ({
        message: "CI build has no run yet, and it holds a slot",
        data: { build: work.build, branch: ciBranch(work.build), commit },
      });
      const shown = (kind: string) =>
        drawn.builds.flatMap((each, at) => (each === kind ? [at] : []));

      for (let open = 0; open <= drawn.reopens; open += 1) {
        const before = lines().length;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = Context.get(
              yield* Layer.build(
                GitHubBuildHost.layer({ repository: REPOSITORY, settings: hostSettings() }).pipe(
                  Layer.provide(Layer.succeedContext(world)),
                ),
              ),
              BuildHost,
            );
            for (const [index, work] of works.entries()) {
              if (open === 0) {
                if (drawn.builds[index] !== "in time")
                  yield* standIn.hide(ciBranch(work.build), true);
                yield* host.start(work.build, work.commit, work.jobs);
              } else yield* said(host, work);
            }
            const fiber = yield* Effect.forkScoped(Stream.runDrain(host.changes));
            // A poll sooner than one interval after the start says nothing.
            yield* TestClock.adjust("1 second");
            expect(lines().length, "nothing before one poll interval").toBe(before);
            yield* standIn.fail(Routes.ListRuns.route, drawn.trouble, drawn.reads);
            for (let polls = 0; polls < drawn.polls; polls += 1) yield* tick;
            const given = lines().slice(before);
            const missing = works.filter(
              (_, index) =>
                drawn.builds[index] === "never" || (drawn.builds[index] === "late" && open === 0),
            );
            expect(
              given.filter((each, at) => given.findIndex((one) => same(one, each)) !== at),
              "no line twice in one open",
            ).toEqual([]);
            for (const each of given)
              expect(missing.map(line), "a line of a build with no run").toContainEqual(each);
            if (drawn.polls > drawn.reads * (works.length + 1))
              expect(given.toSorted(byText), "a line for each such build").toEqual(
                missing.map(line).toSorted(byText),
              );
            yield* Fiber.interrupt(fiber);
          }),
        );
        for (const index of shown("late"))
          yield* standIn.hide(ciBranch(buildAt(drawn.word, index)), false);
        yield* standIn.mend;
      }
    }).pipe(Effect.scoped, Effect.provide(log.layer));
  },
  RUNS,
);
