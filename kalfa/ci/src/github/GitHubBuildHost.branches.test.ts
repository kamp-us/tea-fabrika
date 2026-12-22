// GL11 and GL12: a build is made only for a commit that a branch or a candidate ref of this repository holds, and it is asked once, before the build is accepted.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { between, HEX, LOWER, pick, text, toCommit } from "../BuildHost.test-support.ts";
import { Read } from "../Read.ts";
import {
  ask,
  endings,
  hostOver,
  PASSING,
  POLL,
  project,
  READ_TROUBLES,
  refusal,
  stands,
} from "./GitHubBuildHost.project.test-support.ts";
import type { Trouble } from "./GitHubBuildHost.reply.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  StandIn,
  standInLayer,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

const names = { pool: text(HEX, 40, 40), word: text(LOWER, 1, 12) };
/** The read that first says which branches hold a commit. */
const BRANCHES = "GET /repos/{owner}/{repo}/commits/{commit_sha}/branches-where-head";
const NOT_FOUND: Trouble = { kind: "status", status: 404 };
const HERE = "kamp-us/tea-fabrika";

/** Where a commit is, and whether a branch or a candidate ref of this repository is known to hold it. */
const PLACES = {
  "the newest of a branch": true,
  "older on a branch with a pull request": true,
  "older on a branch with no pull request": false,
  "the newest of main": true,
  "older on main": true,
  "only on a CI branch": false,
  "only on a queue branch": false,
  "older on a CI branch with a pull request": false,
  "older on a pull request's deleted branch": false,
  "only on a fork's pull request": false,
  "on a pull request whose fork is gone": false,
  "on no branch": false,
  "in a pull request whose branch moved off it": false,
  "only on a candidate ref": true,
  "older on a candidate ref": false,
  "only on a ref just outside the candidates": false,
} as const;

type Place = keyof typeof PLACES;

it.effect.prop(
  "GL11 the host holds a commit that main, another normal branch or a candidate ref of this repository holds, refuses a known one that none was found for as NoBranch, says no for one GitHub does not know, and says neither when a read or one page of it fails",
  {
    ...names,
    place: pick(Object.keys(PLACES) as ReadonlyArray<Place>),
    others: between(0, 5),
    mostPerPage: between(1, 3),
    // The order GitHub lists the pull requests and the refs in.
    last: pick([true, false]),
    trouble: pick(READ_TROUBLES),
  },
  (drawn) =>
    Effect.gen(function* () {
      const [root, older, commit, newer, aside] = [1, 2, 3, 4, 5].map((mark) =>
        commitAt(drawn.pool, mark),
      ) as [string, string, string, string, string];
      const world = yield* Layer.build(
        standInLayer({
          poll: POLL,
          mostPerPage: drawn.mostPerPage,
          // main: root, older. The branch: root, commit, newer. Aside: root, aside.
          parents: { [older]: root, [commit]: root, [newer]: commit, [aside]: root },
        }),
      );
      const standIn = Context.get(world, StandIn);
      const host = yield* hostOver(world);
      for (const each of [root, older, commit, newer, aside])
        yield* standIn.hold(each, `refs/kalfa/kept/${each}`);
      yield* standIn.ref("refs/heads/main", older);

      const branch = (name: string, sha: string) => standIn.ref(`refs/heads/${name}`, sha);
      const pull = (ref: string, repo: string | null = HERE) =>
        standIn.pull({ ref, repo, commits: [root, commit, newer] });
      const others = Effect.gen(function* () {
        for (let index = 0; index < drawn.others; index += 1) {
          yield* branch(`other-${index}`, aside);
          yield* pull(`other-${index}`);
          yield* standIn.ref(`refs/kalfa/candidates/other-${index}`, aside);
        }
      });
      const put: Record<Place, Effect.Effect<unknown>> = {
        "the newest of a branch": branch(drawn.word, commit),
        "older on a branch with a pull request": Effect.andThen(
          branch(drawn.word, newer),
          pull(drawn.word),
        ),
        "older on a branch with no pull request": branch(drawn.word, newer),
        "the newest of main": branch("main", commit),
        "older on main": branch("main", newer),
        "only on a CI branch": branch(ciBranch(buildAt(drawn.word, 1)), commit),
        "only on a queue branch": branch(`gh-readonly-queue/main/pr-1-${drawn.word}`, commit),
        "older on a CI branch with a pull request": Effect.andThen(
          branch(ciBranch(buildAt(drawn.word, 1)), newer),
          pull(ciBranch(buildAt(drawn.word, 1))),
        ),
        "older on a pull request's deleted branch": pull(drawn.word),
        "only on a fork's pull request": Effect.andThen(
          // The fork's branch has the name of one here that holds the commit's child only by name.
          branch(drawn.word, aside),
          pull(drawn.word, `someone/${drawn.word}`),
        ),
        "on a pull request whose fork is gone": pull(drawn.word, null),
        "on no branch": Effect.void,
        "in a pull request whose branch moved off it": Effect.andThen(
          branch(drawn.word, aside),
          pull(drawn.word),
        ),
        "only on a candidate ref": standIn.ref(`refs/kalfa/candidates/${drawn.word}`, commit),
        "older on a candidate ref": standIn.ref(`refs/kalfa/candidates/${drawn.word}`, newer),
        "only on a ref just outside the candidates": standIn.ref(
          `refs/kalfa/candidates-${drawn.word}/1`,
          commit,
        ),
      };
      if (drawn.last) yield* others;
      yield* put[drawn.place];
      if (!drawn.last) yield* others;

      const holds = host.holds(toCommit(commit));
      const said = Effect.match(holds, {
        onFailure: (error) => String(error._tag),
        onSuccess: String,
      });
      const held = PLACES[drawn.place];
      expect(yield* said, drawn.place).toBe(held ? "true" : "NoBranch");
      expect(
        yield* host.holds(toCommit(commitAt(drawn.pool, 77))),
        "a commit GitHub does not know",
      ).toBe(false);

      const counted = (yield* standIn.sent).length;
      yield* said;
      const sent = (yield* standIn.sent).slice(counted);
      // Each read in turn fails, every page too: the answer never becomes a refusal or a yes it was not.
      for (const [index, { route, params }] of sent.entries()) {
        const earlier = sent.slice(0, index).filter((each) => each.route === route).length;
        // A 404 says that the commit is not known, or that a pull request's branch is gone. Of any other read it says nothing.
        const absence = index === 0 || params["basehead"]?.startsWith("refs/heads/");
        for (const trouble of [drawn.trouble, ...(absence ? [] : [NOT_FOUND])]) {
          yield* standIn.fail(route, { kind: "none" }, earlier);
          yield* standIn.fail(route, trouble);
          const now = yield* said;
          yield* standIn.mend;
          expect(now, `${drawn.place}: ${route} fails after ${earlier}`).toBe("HostError");
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 150, full: 500 }) }, timeout: 60_000 },
);

it.effect.prop(
  "GL12 a commit is looked for on a branch once, before its build is accepted: a refusal keeps nothing and pushes nothing, an accepted build is never asked about again, and a build the host already has is taken up again under its own id",
  {
    ...names,
    // When the commit's branch is deleted: before the ask, after it, or while the project is closed.
    deleted: pick(["before", "after", "while closed", "never"]),
    lostReply: pick([true, false]),
    lostRecord: pick([true, false]),
    run: pick(["none listed", "queued", "in_progress", "over", "over and deleted"]),
    repeats: between(1, 3),
    trouble: pick(PASSING),
  },
  (drawn) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const { standIn, open, loseRecord } = yield* project({});
      const home = `refs/heads/${drawn.word}`;
      yield* standIn.hold(commit, home);
      const gone = standIn.ref(home, undefined);
      const build = buildAt(drawn.word, 1);
      const branch = ciBranch(build);
      const pushes = Effect.map(
        standIn.sent,
        (all) => all.filter((each) => each.route === Routes.CreateRef.route).length,
      );
      const asked = Effect.map(
        standIn.sent,
        (all) => all.filter((each) => each.route === BRANCHES).length,
      );
      const first = yield* open;
      const request = ask(first.ci, commit, `${drawn.word}.1`);
      if (drawn.deleted === "before") {
        yield* gone;
        for (let index = 0; index < drawn.repeats; index += 1)
          expect(yield* refusal(request), "refused").toBe("NoBranch");
        yield* TestClock.adjust("1 minute");
        expect(yield* pushes, "nothing is pushed").toBe(0);
        expect(
          Option.isNone((yield* first.ci.get(Read.slots)).build(build)),
          "and nothing is kept",
        ).toBe(true);
        // The commit is on a branch again: the same request is then taken.
        yield* standIn.ref(home, commit);
        expect(yield* refusal(request)).toBe("answered");
        return;
      }
      yield* standIn.hide(branch, true);
      if (drawn.lostReply) yield* standIn.fail(Routes.CreateRef.route, { kind: "lost" });
      yield* refusal(request);
      if (drawn.deleted === "after") yield* gone;
      yield* TestClock.adjust("2 minutes");
      const reads = yield* asked;
      for (let index = 0; index < drawn.repeats; index += 1)
        expect(yield* refusal(request), "a repeat").toBe("answered");
      expect(yield* pushes, "one push").toBe(1);
      expect(yield* asked, "an accepted build is not asked about again").toBe(reads);

      if (drawn.run !== "none listed") yield* standIn.hide(branch, false);
      if (drawn.run === "queued") yield* standIn.move(branch, "queued");
      yield* first.close;
      if (drawn.deleted === "while closed") yield* gone;
      const over = drawn.run.startsWith("over");
      const jobs = ["ci-required", "extra"].map((name) => ({ name, conclusion: "success" }));
      if (over) yield* standIn.move(branch, "completed", { conclusion: "success", jobs });
      if (drawn.run === "over and deleted") yield* standIn.ref(`refs/heads/${branch}`, undefined);
      yield* TestClock.adjust("5 minutes");
      if (drawn.lostRecord) yield* loseRecord;

      const again = yield* open;
      const repeat = ask(again.ci, commit, `${drawn.word}.1`);
      if (drawn.lostRecord && drawn.deleted !== "never") {
        yield* standIn.fail(Routes.GetRef.route, drawn.trouble);
        expect(yield* refusal(repeat), "a lookup that fails is no refusal").toBe("CiUnavailable");
        yield* standIn.mend;
      }
      expect(yield* refusal(repeat), "the host has the build").toBe("answered");
      if (!drawn.lostRecord) expect(yield* asked, "a restart does not ask again").toBe(reads);
      yield* TestClock.adjust("2 minutes");
      expect(yield* stands(again.ci, build)).toBe(over ? "Passed" : "Running");
      yield* standIn.hide(branch, false);
      if (!over) yield* standIn.move(branch, "completed", { conclusion: "success", jobs });
      yield* TestClock.adjust("2 minutes");
      expect((yield* endings(again.ci)).map((each) => [each.build, each.tag])).toEqual([
        [build, "Passed"],
      ]);
      // A new host with no record of the push may ask for the branch again, and GitHub refuses the name: no second run is made.
      expect(
        (yield* standIn.runs).filter((run) => run.head_branch === branch),
        "still one build",
      ).toHaveLength(1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 300 }) }, timeout: 60_000 },
);
