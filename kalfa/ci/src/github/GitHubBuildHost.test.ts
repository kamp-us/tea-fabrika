// G1, G2, G5, G11 and S1: the GitHub host's calls (holds, start, list, cancel) and its spans, over a stand-in GitHub held in memory (`GitHubBuildHost.test-support.ts`), served by `@kalfa/github/test`, which
// answers in GitHub's own JSON so the host's real calls and decoding, and the client's own rate-limit waiting, run. No law waits on real time: the poll
// and the client's waits run on the test's clock, and a law moves it by the stand-in's poll. Its changes (G3, G4, G6, G9, G12) are in
// `GitHubBuildHost.changes.test.ts`, and the laws that run it under CI's shared suite or CI itself (G7, R3, G8, G10) in `GitHubBuildHost.ci.test.ts`. In memory, on every pull request.
import { expect, it } from "@effect/vitest";
import { GitHub } from "@kalfa/github";
import {
  Array as Arr,
  DateTime,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schema,
  type Tracer,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId } from "../Build.ts";
import { asBuildId, buildText, toCommit } from "../BuildHost.test-support.ts";
import { BuildHost, HostCanceled, HostEnded, HostRunning } from "../BuildHost.ts";
import { ciAttributes, failedTag, watching } from "../CI.test-support.ts";
import {
  buildAt,
  cancelTexture,
  ciBranch,
  commitAt,
  holdsTexture,
  holdsTroubles,
  hostSettings,
  JOBS,
  reader,
  reportFrom,
  REPOSITORY,
  RUNS,
  sentTo,
  sinceTexture,
  StandIn,
  standInLayer,
  startTexture,
  WORKFLOW,
  tick,
  world,
} from "./GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Routes from "./Routes.ts";

// ---- what the host laws share

/** What a branch push sent: the ref. */
const decodeRef = Schema.decodeUnknownSync(Schema.Struct({ ref: Schema.String }));

// G1. Plant: answer false on a 500: (i) red; read the commit through a branch of its name, so a commit on a candidate ref alone is not held: (h) red;
// answer false on a LoginFailed: (i) red.
it.effect.prop(
  "G1 holds: true exactly for a commit the stand-in holds, on a branch or a candidate ref alone; 404 and 422 are false; every other answer (403, 500, a dropped connection, a rate limit past the longest wait, a failed login) fails HostError, with the reason's tag as the span's error.type",
  { drawn: holdsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const onBranch = toCommit(commitAt(drawn.pool, 1));
      const onCandidate = toCommit(commitAt(drawn.pool, 2));
      const onNone = toCommit(commitAt(drawn.pool, 3));

      const order = holdsTroubles
        .map((each, index) => ({ each, rank: drawn.order[index] ?? 0 }))
        .toSorted((a, b) => a.rank - b.rank)
        .map(({ each }) => each);

      const watch = yield* watching;

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;

        yield* standIn.hold(onBranch, `refs/heads/${drawn.word}`);
        yield* standIn.hold(onCandidate, "refs/kalfa/candidates/7");

        const plain = yield* Effect.forEach(
          [onBranch, onCandidate, onNone],
          (commit) => host.holds(commit),
          {
            concurrency: 1,
          },
        );

        const troubled = [];

        for (const each of order) {
          yield* standIn.fail(Routes.BranchesWhereHead.route, each.trouble);
          troubled.push({ each, exit: yield* Effect.exit(host.holds(onBranch)) });
        }

        return { plain, troubled };
      }).pipe(Effect.provide(world()), Effect.withTracer(watch.tracer));

      expect(
        seen.plain,
        "(h) a commit on a branch and one on a candidate ref alone are held, one on no ref is not",
      ).toEqual([true, true, false]);

      const spans = watch.spans.filter((span) => span.name === "ci.github.holds").slice(3);

      for (const [index, { each, exit }] of seen.troubled.entries()) {
        if (each.answer === false) {
          expect(Exit.isSuccess(exit) ? exit.value : "failed", `(i) ${each.label} is false`).toBe(
            false,
          );
        } else {
          expect(
            Exit.isFailure(exit) ? failedTag(Arr.getUnsafe(spans, index)) : "answered",
            `(i) ${each.label} fails HostError`,
          ).toBe("HostError");
          expect(
            ciAttributes(Arr.getUnsafe(spans, index))["error.type"],
            `(i) ${each.label} names its reason on the span`,
          ).toBe(each.answer);
        }
      }
    }),
  RUNS,
);

// G2. Plant: read no 422 when making the ref, so a start at once fails: (j) red; make the ref without listing runs first: (k) red; treat every 422 as
// found: (l) red; compare no commit on a found branch: (k) red; take any run the list gives as the build's (no branch name check): (j) red; list runs of
// every event when looking for the build's: (k) red; leave the found run's id off the span: (k) red.
it.effect.prop(
  "G2 find or start: after start of one build 1 to 5 times in turn and another at once, the stand-in holds one branch and one run for each; a branch at the same commit is found; at another commit fails HostError and moves nothing; a deleted branch whose run is kept is found and not made again, its run's id on the span; a run on another branch or of another event is never the build's; a refused push fails HostError",
  { drawn: startTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const other = toCommit(commitAt(drawn.pool, 2));
      const inTurn = buildAt(drawn.word, 0);
      const atOnce = buildAt(drawn.word, 1);
      const same = buildAt(drawn.word, 2);
      const moved = buildAt(drawn.word, 3);
      const deleted = buildAt(drawn.word, 4);
      const refused = buildAt(drawn.word, 5);
      const pushOnly = buildAt(drawn.word, 6);
      const watch = yield* watching;

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const at = DateTime.toEpochMillis(yield* DateTime.now);

        const elsewhere = (event: string, branch: string) =>
          standIn.add({
            event,
            workflow: WORKFLOW,
            head_branch: branch,
            head_sha: commit,
            status: "in_progress",
            conclusion: null,
            created: at,
            updated: at,
            started: at,
            attempt: 1,
          });

        // The stand-in answers every branch's runs, whatever branch the host asks for: a run of the same workflow on another branch, and one of
        // another event on the CI branch of a build not started yet.
        yield* elsewhere("push", `feature/${drawn.word}`);
        yield* elsewhere("create", ciBranch(pushOnly));

        for (let index = 0; index < drawn.inTurn; index += 1) {
          yield* host.start(inTurn, commit, JOBS);
        }

        yield* Effect.all(
          Array.from({ length: drawn.atOnce }, () => host.start(atOnce, commit, JOBS)),
          { concurrency: "unbounded" },
        );

        yield* standIn.ref(`refs/heads/${ciBranch(same)}`, commit);
        const sameExit = yield* Effect.exit(host.start(same, commit, JOBS));

        yield* standIn.ref(`refs/heads/${ciBranch(moved)}`, other);
        const movedExit = yield* Effect.exit(host.start(moved, commit, JOBS));

        yield* host.start(deleted, commit, JOBS);
        yield* standIn.ref(`refs/heads/${ciBranch(deleted)}`, undefined);
        const deletedExit = yield* Effect.exit(host.start(deleted, commit, JOBS));

        yield* host.start(pushOnly, commit, JOBS);

        yield* standIn.refuseRefs(true);
        const refusedExit = yield* Effect.exit(host.start(refused, commit, JOBS));

        return {
          refs: yield* standIn.refs,
          runs: yield* standIn.runs,
          made: (yield* sentTo(Routes.CreateRef.route)).map((each) => decodeRef(each.body).ref),
          exits: { sameExit, movedExit, deletedExit, refusedExit },
        };
      }).pipe(
        Effect.provide(world({ held: [commit, other], branchFilter: "ignored" })),
        Effect.withTracer(watch.tracer),
      );

      const runsOn = (build: BuildId) =>
        seen.runs.filter((run) => run.head_branch === ciBranch(build) && run.event === "push")
          .length;

      const refFor = (build: BuildId) => seen.refs.get(`refs/heads/${ciBranch(build)}`);

      for (const build of [inTurn, atOnce]) {
        expect(refFor(build), `(j) ${build} has one branch, at its commit`).toBe(commit);
        expect(runsOn(build), `(j) and one run`).toBe(1);
      }

      expect(
        Exit.isSuccess(seen.exits.sameExit),
        "(k) a branch of CI's at the same commit is found",
      ).toBe(true);
      expect(runsOn(same), "(k) and no run is started for it").toBe(0);
      expect(
        Exit.isFailure(seen.exits.movedExit),
        "(k) a branch of CI's at another commit fails",
      ).toBe(true);
      expect(refFor(moved), "(k) and stays where it was").toBe(other);
      expect(
        Exit.isSuccess(seen.exits.deletedExit),
        "(k) a deleted branch whose run is kept is found",
      ).toBe(true);
      expect(
        seen.made.filter((ref) => ref === `refs/heads/${ciBranch(deleted)}`).length,
        "(k) and is not made again",
      ).toBe(1);
      expect(refFor(deleted), "(k) so it stays deleted").toBe(undefined);
      expect(
        refFor(pushOnly),
        "(k) a run of another event on CI's branch is not the build: its branch is made",
      ).toBe(commit);
      expect(runsOn(pushOnly), "(k) and its push run started").toBe(1);
      expect(
        Exit.isFailure(seen.exits.refusedExit),
        "(l) a push GitHub refuses for another reason fails",
      ).toBe(true);
      expect(refFor(refused), "(l) and makes no branch").toBe(undefined);

      // The span of each start says whether the build was found, and the run's id exactly when it was: the one place the link is kept before 2165.
      const starts = watch.spans
        .filter((span) => span.name === "ci.github.start")
        .map(ciAttributes);

      for (const span of starts) {
        const branch = String(span["vcs.ref.head.name"]);
        const run = seen.runs.find((each) => each.head_branch === branch && each.event === "push");

        // A build found by its run names the run; one found by its branch alone (a start at once, or a branch with no run yet) names none.
        expect(
          [undefined, ...(span["kalfa.ci.github.found"] === true ? [run?.id] : [])],
          `${branch}: a run's id is on the span only when the build was found, and it is the build's run`,
        ).toContain(span["kalfa.ci.github.run"]);
      }

      expect(
        starts
          .filter((span) => span["vcs.ref.head.name"] === ciBranch(deleted))
          .map((span) => span["kalfa.ci.github.run"]),
        "(k) the deleted branch's start, found again, names its run",
      ).toEqual([undefined, seen.runs.find((each) => each.head_branch === ciBranch(deleted))?.id]);
    }),
  RUNS,
);

// G5. Plant: compare updated_at with `>`: (p) red; read only the first page: (p) red; list runs of every event: (p) red.
it.effect.prop(
  "G5 list: list(since) gives each of CI's runs updated at or after since once, across pages, and none created before since minus the look-back, on another branch or of another event; the query sent carries created and per_page from the settings",
  { drawn: sinceTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const sinceMillis = 10 * 24 * 3600 * 1000;
      const lookback = drawn.hours * 3600 * 1000;
      const offset = (index: number) => (drawn.offsets[index] ?? 1) * 1000;

      // The plan's class (p), by kind: where each run was created and when it last changed, and whether list gives it.
      const kinds = [
        {
          created: sinceMillis - lookback - offset(0),
          updated: sinceMillis + offset(1),
          ours: true,
          given: false,
        },
        {
          created: sinceMillis - lookback + offset(2),
          updated: sinceMillis - offset(3),
          ours: true,
          given: false,
        },
        {
          created: sinceMillis - lookback + offset(4),
          updated: sinceMillis,
          ours: true,
          given: true,
        },
        {
          created: sinceMillis - lookback + offset(5),
          updated: sinceMillis + offset(0),
          ours: true,
          given: true,
        },
        {
          created: sinceMillis + offset(1),
          updated: sinceMillis + offset(1) + offset(2),
          ours: true,
          given: true,
        },
        {
          created: sinceMillis - offset(3),
          updated: sinceMillis + offset(4),
          ours: false,
          given: false,
        },
        // A run of another event on CI's branch, in the window: never the build.
        {
          created: sinceMillis - offset(5),
          updated: sinceMillis + offset(2),
          ours: true,
          given: false,
          event: "create",
        },
      ];

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const wanted: Array<BuildId> = [];
        let made = 0;

        for (const [index, kind] of kinds.entries()) {
          for (let count = 0; count < (drawn.counts[index] ?? 1); count += 1) {
            const build = buildAt(drawn.word, made);
            made += 1;

            if (kind.given) {
              wanted.push(build);
            }

            yield* standIn.add({
              event: "event" in kind ? kind.event : "push",
              workflow: WORKFLOW,
              head_branch: kind.ours ? ciBranch(build) : `feature/${drawn.word}-${made}`,
              head_sha: commit,
              status: "completed",
              conclusion: "success",
              created: kind.created,
              updated: kind.updated,
              started: kind.created,
              attempt: 1,
              jobs: [{ name: "ci-required", conclusion: "success" }],
            });
          }
        }

        yield* TestClock.setTime(sinceMillis + 4 * 3600 * 1000);
        const listed = yield* host.list(DateTime.makeUnsafe(sinceMillis));

        return {
          wanted,
          listed,
          asked: (yield* sentTo(Routes.ListRuns.route)).filter(
            (each) => each.query["created"] !== undefined,
          ),
        };
      }).pipe(
        Effect.provide(world({ pageSize: drawn.pageSize, lookback: `${drawn.hours} hours` })),
      );

      expect(
        seen.listed.map((each) => each.build).toSorted(),
        "(p) each run updated at or after since, created after since minus the look-back, once",
      ).toEqual(seen.wanted.toSorted());
      expect(
        seen.listed.every((each) => Predicate.isTagged(each, "HostEnded")),
        "(p) each as it is now",
      ).toBe(true);
      expect(seen.asked.length, "(p) more than one page was read").toBeGreaterThan(1);

      for (const each of seen.asked) {
        expect(
          each.query["created"],
          "the query asks for runs created since since minus the look-back",
        ).toBe(`>=${new Date(sinceMillis - lookback).toISOString().replace(".000Z", "Z")}`);
        expect(Number(each.query["per_page"]), "with the page size of the settings").toBe(
          drawn.pageSize,
        );
      }
    }),
  RUNS,
);

it.effect(
  "scenario: G5 list uses the exact inclusive UTC cutoff, independent of adapter time and GitHub response Date",
  () =>
    Effect.gen(function* () {
      const cutoffMillis = 10 * 24 * 3600 * 1000;
      const commit = commitAt("0123456789abcdef".repeat(3), 5);
      const [before, at, after] = [buildAt("clock", 0), buildAt("clock", 1), buildAt("clock", 2)];
      const positions = [
        [before, -1000],
        [at, 0],
        [after, 1000],
      ] as const;
      const cutoffs = [
        { offset: 0, wanted: [at, after].toSorted() },
        { offset: 500, wanted: [after] },
      ];
      const created = cutoffMillis - 2000;

      // An aligned baseline, then every pair of the two adapter times and two response times.
      const clocks = [
        [120, 120],
        [60, 120],
        [60, 240],
        [180, 120],
        [180, 240],
      ] as const;
      for (const [localSeconds, responseSeconds] of clocks) {
        const localTime = cutoffMillis + localSeconds * 1000;
        const responseTime = cutoffMillis + responseSeconds * 1000;
        const row = `adapter +${localSeconds}s, response +${responseSeconds}s`;
        yield* TestClock.setTime(localTime);

        yield* Effect.gen(function* () {
          const standIn = yield* StandIn;
          for (const [build, offset] of positions) {
            yield* standIn.add({
              event: "push",
              workflow: WORKFLOW,
              head_branch: ciBranch(build),
              head_sha: commit,
              status: "completed",
              conclusion: "success",
              created,
              updated: cutoffMillis + offset,
              started: created,
              attempt: 1,
              jobs: [{ name: "ci-required", conclusion: "success" }],
            });
          }

          const github = yield* GitHub;
          const dates = new Set<string | undefined>();
          const observed = GitHub.of({
            ...github,
            send: (request) =>
              Effect.tap(github.send(request), (reply) =>
                Effect.sync(() => {
                  if (request.route === Routes.ListRuns.route) {
                    dates.add(reply.headers["date"]);
                  }
                }),
              ),
          });
          const host = GitHubBuildHost.layer({
            repository: REPOSITORY,
            settings: hostSettings({ lookback: "1 hour" }),
          });
          expect(DateTime.toEpochMillis(yield* DateTime.now), row).toBe(localTime);
          yield* Effect.gen(function* () {
            const service = yield* BuildHost;
            for (const { offset, wanted } of cutoffs) {
              const label = `${row}, cutoff T+${offset}ms`;
              dates.clear();
              const listed = yield* service.list(DateTime.makeUnsafe(cutoffMillis + offset));

              expect([...dates], label).toEqual([new Date(responseTime).toUTCString()]);
              expect(listed.map((each) => each.build).toSorted(), label).toEqual(wanted);
              expect(
                listed.every((each) => Predicate.isTagged(each, "HostEnded")),
                label,
              ).toBe(true);
            }
          }).pipe(Effect.provide(host.pipe(Layer.provide(Layer.succeed(GitHub, observed)))));
        }).pipe(Effect.provide(standInLayer({ skew: responseTime - localTime })));
      }
    }),
);

// G11. Plant: answer cancel with Effect.void: (r) red; send GetRun first: (r) red.
it.effect.prop(
  "G11 cancel until 2165: a cancel of a running, an ended or a canceled build, started or never started, fails HostError and sends GitHub nothing",
  { drawn: cancelTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const started = asBuildId(buildText(`${drawn.word}.started`));
      const never = asBuildId(buildText(`${drawn.word}.never`));
      const at = DateTime.makeUnsafe(drawn.at);

      const asked = [started, never].flatMap((build) => [
        new HostRunning({ build, at }),
        new HostEnded({ build, at, jobs: reportFrom(drawn.verdicts) }),
        new HostCanceled({ build, at }),
      ]);

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        yield* host.start(started, commit, JOBS);
        const before = (yield* standIn.sent).length;
        const exits = yield* Effect.forEach(asked, (build) => Effect.exit(host.cancel(build)), {
          concurrency: 1,
        });

        return { exits, sent: (yield* standIn.sent).slice(before) };
      }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })));

      for (const [index, exit] of seen.exits.entries()) {
        const build = Arr.getUnsafe(asked, index);

        expect(
          Exit.isFailure(exit)
            ? Option.getOrUndefined(Exit.findErrorOption(exit))?._tag
            : "answered",
          `(r) a cancel of ${build._tag} ${build.build === started ? "started" : "never started"} fails HostError`,
        ).toBe("HostError");
      }

      expect(
        seen.sent.map((each) => each.route),
        "(r) and no cancel sends GitHub anything",
      ).toEqual([]);
    }),
  RUNS,
);

/** The attribute keys each span of the host has, by its name (the plan's Spans table). */
const SPAN_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ci.github.holds": ["vcs.ref.head.revision"],
  "ci.github.start": [
    "cicd.pipeline.run.id",
    "kalfa.ci.github.found",
    "vcs.ref.head.name",
    "vcs.ref.head.revision",
  ],
  "ci.github.list": ["kalfa.ci.github.reported", "kalfa.ci.github.runs"],
  "ci.github.delete": ["cicd.pipeline.run.id", "vcs.ref.head.name"],
};

/**
 * The keys a span may add to its table's: why it failed, on a start the run found, on a reader's first poll that answers the join second's runs, and on
 * each poll that answered with GitHub's `date` the skew.
 */
const MAY_ADD: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ci.github.start": ["kalfa.ci.github.run"],
  "ci.github.list": ["kalfa.ci.github.join_second", "kalfa.ci.github.skew"],
};

// S1. Plant: put the branch name in ci.github.list: red; name the start span ci.github.begin: red; drop error.type on a 500: (o) red;
// drop http.response.status_code on a failed step: (o) red.
it.effect.prop(
  "S1 spans: each host step makes its span from the Spans table with exactly those keys, a found start adding the run's id and a failed step error.type; a poll that met a 500 names ServerError and the status 500; github.call spans are its children; no attribute holds a job list, an annotation or a setting value",
  { drawn: startTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const other = toCommit(commitAt(drawn.pool, 2));
      const fresh = buildAt(drawn.word, 0);
      const made = buildAt(drawn.word, 1);
      const note = `The run was canceled by @${drawn.word}.`;
      const watch = yield* watching;

      yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const watcher = yield* reader;

        yield* host.holds(commit);
        yield* host.holds(other);

        for (let index = 0; index < drawn.inTurn; index += 1) {
          yield* host.start(fresh, commit, JOBS);
        }

        yield* standIn.ref(`refs/heads/${ciBranch(made)}`, commit);
        yield* host.start(made, commit, JOBS);
        yield* tick;
        yield* standIn.fail(Routes.ListRuns.route, { kind: "status", status: 500 });
        yield* tick;
        yield* standIn.move(ciBranch(fresh), "completed", {
          conclusion: "cancelled",
          jobs: [
            { name: "check", conclusion: "cancelled", notes: [note] },
            { name: "lint", conclusion: "success" },
          ],
        });
        yield* tick;
        yield* tick;
        yield* host.list(DateTime.makeUnsafe(0));
        yield* Fiber.interrupt(watcher.fiber);
      }).pipe(
        Effect.provide(world({ startAs: "in_progress", held: [commit] })),
        Effect.withTracer(watch.tracer),
      );

      const ours = watch.spans.filter((span) => span.name.startsWith("ci.github"));

      expect(
        ours.every((span) => Object.hasOwn(SPAN_KEYS, span.name)),
        "each host span has a name of the table",
      ).toBe(true);
      expect(
        [...new Set(ours.map((span) => span.name))].toSorted(),
        "and every step made one",
      ).toEqual(Object.keys(SPAN_KEYS).toSorted());

      for (const span of ours) {
        const keys = Object.keys(ciAttributes(span));
        const table = SPAN_KEYS[span.name] ?? [];

        expect(
          keys.filter(
            (key) =>
              !table.includes(key) &&
              key !== "error.type" &&
              !(MAY_ADD[span.name] ?? []).includes(key),
          ),
          `${span.name} has no key outside its table`,
        ).toEqual([]);
        // A step that failed has the keys it knew before it failed: a poll that met a 500 read no runs.
        expect(
          keys.includes("error.type") ? [] : table.filter((key) => !keys.includes(key)),
          `${span.name} has every key of its table, or failed`,
        ).toEqual([]);

        for (const value of Object.values(ciAttributes(span)).map(String)) {
          for (const secret of [WORKFLOW, "6 hours", note, ...JOBS, JSON.stringify(JOBS)]) {
            expect(value.includes(secret), `${span.name} holds no ${secret}`).toBe(false);
          }
        }
      }

      expect(
        ours
          .filter((span) => span.name === "ci.github.list")
          .flatMap((span) => {
            const type = ciAttributes(span)["error.type"];

            return type === undefined ? [] : [type];
          }),
        "(o) the poll that met a 500 names it, and no other poll names a failure",
      ).toEqual(["ServerError"]);
      expect(
        ours
          .filter(
            (span) =>
              span.name === "ci.github.list" && ciAttributes(span)["error.type"] !== undefined,
          )
          .map((span) => span.attributes.get("http.response.status_code")),
        "(o) and GitHub's status, on the host's own span",
      ).toEqual([500]);
      expect(
        ours.filter(
          (span) =>
            span.name === "ci.github.start" && ciAttributes(span)["kalfa.ci.github.found"] === true,
        ).length,
        "a start found its build",
      ).toBeGreaterThan(0);

      const host = (span: Tracer.AnySpan): boolean =>
        Predicate.isTagged(span, "Span") &&
        (span.name.startsWith("ci.github") ||
          Option.match(span.parent, { onNone: () => false, onSome: host }));

      const calls = watch.spans.filter((span) => span.name === "github.call");
      expect(calls.length, "the host called GitHub").toBeGreaterThan(0);
      expect(
        calls.every((span) => Option.match(span.parent, { onNone: () => false, onSome: host })),
        "every github.call span is under a host span",
      ).toBe(true);
    }),
  RUNS,
);
