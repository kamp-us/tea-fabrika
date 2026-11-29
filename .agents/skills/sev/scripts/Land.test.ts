// Today's lead tooling. The laws of `sev.ts land` (Land.ts): which land is refused and reasons, which land
// in flight blocks another, and a whole land on GitHub in memory (RestTest.ts) over the file log.
// Nothing here asks GitHub.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, DateTime, Duration, Effect, FileSystem, Layer, Schema } from "effect";
import type { Scope, Path } from "effect";
import type { Alerts } from "./Alerts.ts";
import * as AlertsTest from "./AlertsTest.ts";
import * as Land from "./Land.ts";
import * as Level from "./Level.ts";
import type { Rest } from "./Rest.ts";
import * as RestTest from "./RestTest.ts";

const SHA = "a".repeat(40);

const BRANCH = "fabrikalfa/ci-fix";

const DONE = `The fix holds. At head ${SHA.slice(0, 9)} every law is green.\n\nanswer: done nothing left`;

/** Facts that pass every check; each law takes one away. */
const clean: Land.Facts = {
  pr: { number: 7, state: "open", sha: SHA, branch: BRANCH },
  behind: 0,
  checks: { "ci-required": "success", changes: "success", typecheck: "success", select: "skipped" },
  reviews: [DONE],
  named: [BRANCH],
  inFlight: null,
};

describe("refusals", () => {
  it("vector: facts that pass every check refuse nothing", () => {
    expect(Land.refusals(clean, SHA)).toEqual([]);
    expect(Land.refusals({ ...clean, checks: { ...clean.checks, select: "success" } }, SHA)).toEqual([]);
  });

  it.prop(
    "property: a land is refused exactly when one of its checks fails, and each failed check is named",
    {
      open: Schema.Boolean,
      head: Schema.Boolean,
      current: Schema.Boolean,
      green: Schema.Boolean,
      select: Schema.Boolean,
      review: Schema.Boolean,
      named: Schema.Boolean,
      alone: Schema.Boolean,
    },
    (g) => {
      const f: Land.Facts = {
        pr: { ...clean.pr, state: g.open ? "open" : "closed", sha: g.head ? SHA : "b".repeat(40) },
        behind: g.current ? 0 : 3,
        checks: { ...clean.checks, typecheck: g.green ? "success" : "failure", select: g.select ? "skipped" : null },
        reviews: g.review ? [DONE] : ["answer: send back to build"],
        named: g.named ? [BRANCH] : ["fabrikalfa/other"],
        inFlight: g.alone ? null : { pr: 9, sha: "c".repeat(40) },
      };

      const reasons = Land.refusals(f, SHA);
      const failed = [!g.open, !g.head, !g.current, !g.green, !g.select, !g.review, !g.named, !g.alone];
      expect(reasons.length).toBe(Arr.filter(failed, (x) => x).length);
      expect(reasons.some((w) => w.includes("not open"))).toBe(!g.open);
      expect(reasons.some((w) => w.includes("behind main"))).toBe(!g.current);
      expect(reasons.some((w) => w.startsWith("typecheck"))).toBe(!g.green);
      expect(reasons.some((w) => w.startsWith("select"))).toBe(!g.select);
      expect(reasons.some((w) => w.includes("answers done"))).toBe(!g.review);
      expect(reasons.some((w) => w.includes("not a branch the sev names"))).toBe(!g.named);
      expect(reasons.some((w) => w.includes("is landing"))).toBe(!g.alone);
    },
  );

  it("vector: with no sev on, a missing check, and a short sha, each is named", () => {
    const reasons = Land.refusals(
      { ...clean, named: null, checks: { changes: "success", typecheck: "success" } },
      "abc",
    );

    expect(reasons).toContain("abc is not a full head sha");
    expect(reasons).toContain("no sev is on: this lands through the merge queue");
    expect(reasons).toContain("ci-required is missing at the head, not a success");
    expect(reasons).toContain("select is missing at the head, not a success or skipped");
  });
});

describe("reviewed", () => {
  it("vector: a review answers done for a head only with its answer line and the head's first 7 characters", () => {
    expect(Land.reviewed(DONE, SHA)).toBe(true);
    expect(Land.reviewed("answer: done", SHA)).toBe(false);
    expect(Land.reviewed(`At ${SHA.slice(0, 7)}.\nanswer: send back to build`, SHA)).toBe(false);
    expect(Land.reviewed(`At ${SHA.slice(0, 7)}: the answer is not done yet`, SHA)).toBe(false);
  });
});

describe("inFlight", () => {
  const now = DateTime.makeUnsafe("2026-11-29T05:00:00Z");
  const landing = (pr: number, at: string) => Level.Entry.cases.landing.make({ at, pr, sha: SHA, branch: BRANCH });

  it("vector: the oldest land with no end blocks; an ended or stale one does not, and a land never blocks itself", () => {
    const entries = [
      landing(1, "2026-11-29T04:00:00.000Z"),
      landing(2, "2026-11-29T04:58:00.000Z"),
      Level.Entry.cases.landed.make({ at: "2026-11-29T04:59:00.000Z", pr: 2, sha: SHA, merge: "m" }),
      landing(3, "2026-11-29T04:59:00.000Z"),
      landing(4, "2026-11-29T04:59:30.000Z"),
    ];

    expect(Land.inFlight(entries, now)).toEqual({ pr: 3, sha: SHA });
    expect(Land.inFlight(entries, now, 3)).toEqual({ pr: 4, sha: SHA });
    expect(Land.inFlight(entries.slice(0, 3), now)).toBeNull();
    expect(Land.inFlight([landing(5, "2026-11-29T04:44:59.000Z")], now)).toBeNull();
    expect(Duration.toMinutes(Land.STALE)).toBe(15);
  });
});

describe("land", () => {
  const REPO = "kamp-us/tea-fabrika";

  /** GitHub with pull request 7 ready at SHA, reviewed done, every check green. */
  const ready = () => {
    const w = RestTest.world([], [RestTest.comment(1, 7, DONE, "MEMBER")]);
    w.pulls.set(7, { state: "open", sha: SHA, ref: BRANCH });
    w.checks.set(SHA, [
      { id: 1, name: "ci-required", conclusion: "success" },
      { id: 2, name: "changes", conclusion: "success" },
      { id: 3, name: "typecheck", conclusion: "success" },
      { id: 4, name: "select", conclusion: "skipped" },
    ]);

    return w;
  };

  /** Why `effect` was refused; any other failure fails the law. */
  const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.flip(effect), (e) =>
      Schema.is(Level.Refused)(e) ? Effect.succeed(e.reason) : Effect.die(e),
    );

  const law = <A, E>(
    body: (dir: string) => Effect.Effect<A, E, Rest | Alerts | FileSystem.FileSystem | Path.Path | Scope.Scope>,
    w: RestTest.World,
  ) =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "sev-" });
      yield* Level.write(
        dir,
        Level.Entry.cases.opened.make({
          at: "2026-11-29T04:00:00.000Z",
          by: "owner",
          reason: "r",
          allow: [BRANCH],
          issues: [],
        }),
      );

      return yield* body(dir);
    }).pipe(
      Effect.provide(Layer.mergeAll(RestTest.layer(w), AlertsTest.layer([]))),
      Effect.scoped,
      Effect.provide(NodeServices.layer),
    );

  it.effect(
    "scenario: a ready pull request lands once, pinned to its sha, and the log holds its landing and its merge",
    () => {
      const w = ready();

      return law(
        (dir) =>
          Effect.gen(function* () {
            yield* Land.land(REPO, dir, 7, SHA);
            expect(w.merges).toEqual([{ pr: 7, sha: SHA }]);
            expect(Arr.map(yield* Level.log(dir), (e) => e._tag)).toEqual(["opened", "landing", "landed"]);
            expect(Arr.filter(w.calls, (c) => c.startsWith("PUT"))).toEqual([`PUT repos/${REPO}/pulls/7/merge`]);
          }),
        w,
      );
    },
  );

  it.effect("scenario: a refused land merges nothing, writes nothing, and names every reason", () => {
    const w = ready();
    w.behind.set(SHA, 2);
    w.checks.set(SHA, [{ id: 1, name: "ci-required", conclusion: null }]);

    return law(
      (dir) =>
        Effect.gen(function* () {
          const refused = yield* refusal(Land.land(REPO, dir, 7, SHA));
          expect(refused).toContain("2 commits behind main");
          expect(refused).toContain("ci-required is still running at the head");
          expect(w.merges).toEqual([]);
          expect(Arr.map(yield* Level.log(dir), (e) => e._tag)).toEqual(["opened"]);
        }),
      w,
    );
  });

  it.effect("scenario: while another land is in flight the next is refused, and once it ended the next lands", () => {
    const w = ready();

    return law(
      (dir) =>
        Effect.gen(function* () {
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* Level.write(
            dir,
            Level.Entry.cases.landing.make({ at: now, pr: 9, sha: "c".repeat(40), branch: BRANCH }),
          );
          expect(yield* refusal(Land.land(REPO, dir, 7, SHA))).toContain("pull request 9 at cccccccc");
          expect(w.merges).toEqual([]);

          yield* Level.write(dir, Level.Entry.cases.unlanded.make({ at: now, pr: 9, reason: "given up" }));
          yield* Land.land(REPO, dir, 7, SHA);
          expect(w.merges).toEqual([{ pr: 7, sha: SHA }]);
        }),
      w,
    );
  });

  it.effect(
    "scenario: a merge GitHub refuses ends the land with its reason in the log, so the next land is not blocked",
    () => {
      const w = ready();
      w.failing.add("PUT");

      return law(
        (dir) =>
          Effect.gen(function* () {
            const refused = yield* refusal(Land.land(REPO, dir, 7, SHA));
            expect(refused).toContain("GitHub refused the merge");
            const entries = yield* Level.log(dir);
            expect(Arr.map(entries, (e) => e._tag)).toEqual(["opened", "landing", "unlanded"]);
            expect(Land.inFlight(entries, yield* DateTime.now)).toBeNull();
          }),
        w,
      );
    },
  );
});
