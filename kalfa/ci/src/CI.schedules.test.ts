// Research for ticket 4526: what the replay demo found, small enough to run in seconds. The orders it plays: `CI.schedules.test-support.ts`. The whole
// enumerations run from `CI.schedules.cli.test-support.ts`.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Context, Deferred, Effect, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import fc from "fast-check";
import { describe } from "vitest";

import { asBuildId, buildText, toCommit, toJob } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import { copyOf, quiet, sharedWorld } from "./CI.catchup.test-support.ts";
import { type Bounds, everyHistory, replay, SMALL, Story } from "./CI.schedules.test-support.ts";
import { Watched } from "./CI.test-support.ts";
import { ask, get, request, STREAM, tagSaid } from "./CI.world.test-support.ts";
import { toEntry } from "./Fact.ts";
import {
  ciBranch,
  hostSettings,
  reader,
  REPOSITORY as GITHUB,
  StandIn,
  tick,
  world,
} from "./github/GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./github/GitHubBuildHost.ts";
import * as Routes from "./github/Routes.ts";
import { client } from "./local/LocalBuildHost.test-support.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { requestFact } from "./Slots.test-support.ts";
import { Start } from "./Slots.ts";

const COMMIT = toCommit("4526".repeat(10));

const settings = startedValues({
  slots: 2,
  classes: ["normal"],
  jobs: [{ name: "test", counts: true }],
  conflicts: 3,
});

const ACCEPTED = ["ask A", "host accepts A", "reply A lost", "restart project"];
const NEVER = ["ask A", "A never reaches the host", "restart project"];

describe("4526: the common trace and its twin", () => {
  for (const host of ["list", "lookup", "place"] as const) {
    it(`${host} host: the caller and the saved record cannot tell the twins apart at the restart, and each ends with one real start`, () => {
      const bounds: Bounds = { ...SMALL, host };
      const accepted = replay(ACCEPTED, bounds);
      const never = replay(NEVER, bounds);
      expect(accepted.steps.at(-1)?.caller).toBe(never.steps.at(-1)?.caller);
      expect(accepted.steps.at(-1)?.saved).toBe(never.steps.at(-1)?.saved);
      expect(accepted.steps.at(-1)?.host).toBe("began A");
      expect(never.steps.at(-1)?.host).toBe("");

      for (const each of ["ask A again", "late original reply A"]) accepted.play(each);
      for (const each of ["ask A again", "host accepts A (2)", "reply A (2)"]) never.play(each);

      for (const story of [accepted, never]) {
        expect(story.settle()).toEqual([]);
        expect(story.begunOf("A")).toBe(1);
        expect(story.problems).toEqual([]);
      }
    });
  }

  it("the older check's pass never answers once the newer one is on record, in either order of the endings", () => {
    const start = ["ask A", "ask B", "host accepts A", "host accepts B"];
    const heard = ["project hears B ended", "project hears A ended"];

    for (const [ends, hears] of [
      [["newer check fails", "older check passes"], heard],
      [["older check passes", "newer check fails"], heard.toReversed()],
    ] as const) {
      const story = replay([...start, ...ends, ...hears], { ...SMALL, checks: 2 });
      expect(story.steps.at(-1)?.caller).toMatch(/verdict: B Failed$/u);
      expect(story.problems).toEqual([]);
    }
  });

  it("every history of the smallest bounds holds the rules", () => {
    const wrong: Array<string> = [];
    const run = everyHistory({ ...SMALL, losses: 0, timers: 0 }, ({ story }) => {
      wrong.push(...story.problems, ...story.settle());
    });
    expect(wrong).toEqual([]);
    expect(run).toMatchObject({ histories: 454, whole: true });
  });
});

describe("4526: a host that forgets the build id (planted)", () => {
  const planted: Bounds = { ...SMALL, plants: ["host forgets the build id"] };
  const failing = ["ask A", "restart project", "host accepts A", "host accepts A (2)"];

  it("the shortest failing order starts two builds, the same order on the real guard one, and another legal order on the broken one", () => {
    expect(replay(failing, planted).begunOf("A")).toBe(2);
    expect(replay(failing, SMALL).begunOf("A")).toBe(1);
    const other = replay(["ask A", "host accepts A", "restart project", "ask A again"], planted);
    expect(other.settle()).toEqual([]);
    expect(other.begunOf("A")).toBe(1);
  });

  // fast-check's own scheduler, as it comes: every event that turns legal is one promise it may let go, in any order. It cannot take a promise back, so
  // an event that is no longer legal when its turn comes is skipped.
  const drive = async (s: fc.Scheduler): Promise<Story> => {
    const story = new Story({ ...planted, losses: 0, timers: 0 });
    const given = new Set<string>();
    const offer = () => {
      for (const event of story.openEvents()) {
        if (given.has(event)) continue;
        given.add(event);
        void s.schedule(Promise.resolve(event), event).then(() => {
          if (story.openEvents().includes(event)) story.play(event);
          else given.delete(event);
          offer();
        });
      }
    };
    offer();
    await s.waitIdle();
    return story;
  };

  it("fast-check's scheduler finds a failing order, repeats it from its seed and path, and does not shrink it", async () => {
    const property = fc.asyncProperty(
      fc.scheduler(),
      async (s) => (await drive(s)).problems.length === 0,
    );
    const first = await fc.check(property, { seed: 4526, numRuns: 200 });
    expect(first.failed).toBe(true);
    expect(first.numShrinks).toBe(0);
    const again = await fc.check(property, {
      seed: 4526,
      path: first.counterexamplePath ?? "",
      numRuns: 1,
    });
    expect(String(again.counterexample?.[0])).toBe(String(first.counterexample?.[0]));
  });
});

// Not planted. It uses no part of the replay demo: two real copies of CI over one memory ledger, as `CI.copies.test.ts` has them.
describe("4526: a request saved by a copy that then died", () => {
  it.effect(
    "a live copy answers a repeat of it, and starts nothing until something else asks for a round",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const values = yield* settings;
          const shared = yield* sharedWorld(values, [COMMIT]);
          const live = yield* copyOf(values, shared);
          const { inner } = Context.get(shared, Watched);
          const { calls } = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
          // The other copy saved the request and died before its seat.
          const { id, entry } = toEntry(
            requestFact("check.A", COMMIT, "normal", [{ name: "test", counts: true }]),
          );
          yield* inner.append(STREAM, id, entry);

          const repeat = request(ask(COMMIT, "normal"), "check.A").pipe(Effect.provide(live));
          const asking = yield* Effect.forkChild(repeat);
          yield* quiet();
          const build = yield* Fiber.join(asking);
          expect(build).toBe(buildText("check.A"));

          for (let waited = 0; waited < 60; waited += 1) {
            yield* TestClock.adjust("1 minute");
            yield* quiet();
          }

          const now = yield* Effect.exit(get(build).pipe(Effect.provide(live)));
          expect(tagSaid(now)).toBe("Waiting");
          expect((yield* calls).filter(({ call }) => call === "start")).toEqual([]);

          // Any later request runs a round, and that round starts the stuck one too.
          yield* request(ask(COMMIT, "normal"), "check.B").pipe(Effect.provide(live));
          expect((yield* calls).filter(({ call }) => call === "start")).toHaveLength(2);
        }),
      ),
  );
});

// Not planted either: the same rule met inside one project.
describe("4526: a caller that stops waiting while its start is on the way", () => {
  it.effect(
    "the start is never sent again while the project lives, and a repeat of the ask does not help",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const values = yield* settings;
          const shared = yield* sharedWorld(values, [COMMIT]);
          const host = Context.get(shared, BuildHost);
          const { calls } = Context.get(shared, MemoryBuildHost.MemoryBuildHost);
          // The first start is lost on the way to the host, and nothing says so.
          let sent = 0;
          const start: BuildHost["Service"]["start"] = (...args) =>
            Effect.suspend(() => ((sent += 1) === 1 ? Effect.never : host.start(...args)));
          const live = yield* copyOf(
            values,
            Context.add(shared, BuildHost, BuildHost.of({ ...host, start })),
          );
          const repeat = request(ask(COMMIT, "normal"), "check.A").pipe(Effect.provide(live));
          const asking = yield* Effect.forkChild(repeat);
          yield* quiet();
          expect(sent).toBe(1);
          yield* Fiber.interrupt(asking);

          expect(yield* repeat).toBe(buildText("check.A"));

          for (let waited = 0; waited < 60; waited += 1) {
            yield* TestClock.adjust("1 minute");
            yield* quiet();
          }

          const now = yield* Effect.exit(get(buildText("check.A")).pipe(Effect.provide(live)));
          expect(tagSaid(now)).toBe("Running");
          expect(sent).toBe(1);
          expect((yield* calls).filter(({ call }) => call === "start")).toEqual([]);

          // A restart heals it: the catch-up asks the host, which holds nothing, and starts it.
          yield* copyOf(values, shared);
          yield* quiet();
          expect((yield* calls).filter(({ call }) => call === "start")).toHaveLength(1);
        }),
      ),
  );
});

describe("4526: what the real hosts keep, when both starts have looked and found nothing", () => {
  const work = (request: string) =>
    new Start({ build: asBuildId(buildText(request)), commit: COMMIT, jobs: [toJob("test")] });

  it.effect("local host: its SQLite row is one per build id, so the second start is found", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = new DatabaseSync(":memory:");
        yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
        const one = Context.get(
          yield* Layer.build(client(fromNodeSqlite(db), new Set([COMMIT]))),
          BuildHost,
        );
        const two = Context.get(
          yield* Layer.build(client(fromNodeSqlite(db), new Set([COMMIT]))),
          BuildHost,
        );
        const { build, commit, jobs } = work("check.A");
        for (const host of [one, two])
          expect(yield* host.lookup!(work("check.A"))).toEqual(Option.none());
        yield* two.start(build, commit, jobs);
        yield* one.start(build, commit, jobs);
        expect(db.prepare("SELECT count(*) AS builds FROM builds").get()).toMatchObject({
          builds: 1,
        });
      }),
    ),
  );

  // The stand-in for GitHub, not GitHub. A start's last request (make the branch) is held on the network, as if its sender had died.
  for (const [when, runs] of [
    ["while the other build still has its branch", 1],
    ["after the other build ended and its branch was deleted", 2],
  ] as const) {
    it.effect(`GitHub host: a late branch request that arrives ${when} leaves ${runs} run(s)`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const github = yield* GitHub.GitHub;
          const standIn = yield* StandIn;
          const retry = yield* BuildHost;
          const arrives = yield* Deferred.make<void>();
          const held = GitHub.GitHub.of({
            ...github,
            send: (sent) =>
              sent.route === Routes.CreateRef.route
                ? Effect.andThen(Deferred.await(arrives), github.send(sent))
                : github.send(sent),
          });
          const original = Context.get(
            yield* Layer.build(
              GitHubBuildHost.layer({ repository: GITHUB, settings: hostSettings() }).pipe(
                Layer.provide(Layer.succeed(GitHub.GitHub, held)),
              ),
            ),
            BuildHost,
          );
          const { build, commit, jobs } = work("check.A");
          const branch = ciBranch(build);
          yield* reader;
          const late = yield* Effect.forkChild(Effect.exit(original.start(build, commit, jobs)));
          yield* quiet();
          expect(yield* standIn.runs).toHaveLength(0);
          yield* retry.start(build, commit, jobs);

          if (runs === 2) {
            yield* standIn.move(branch, "completed", {
              conclusion: "success",
              jobs: [{ name: "test", conclusion: "success" }],
            });
            // One poll reports the ending, the next deletes the branch.
            yield* tick;
            yield* tick;
            expect((yield* standIn.refs).has(`refs/heads/${branch}`)).toBe(false);
          }

          yield* Deferred.succeed(arrives, undefined);
          yield* Fiber.join(late);
          expect((yield* standIn.runs).filter((run) => run.event === "push")).toHaveLength(runs);
        }),
      ).pipe(Effect.provide(world({ held: [COMMIT] }))),
    );
  }
});
