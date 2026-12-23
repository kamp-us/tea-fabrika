// G1 and G2: how GitHub's JSON becomes a saved row, sent as GitHub sends it. The world's own rows are whole; each case
// changes one thing in them and names the one field that may change with it.
import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Option, Schema } from "effect";

import { commitsPage, mergedPage, openPage } from "./GitHub.ts";
import type { Known } from "./Snapshot.ts";
import { graph, Merge, plain, type Shape, world } from "./World.test-support.ts";

const START = Date.parse("2026-12-10T00:00:00Z");
const DAY = 86_400_000;
const REQUIRED = ["ci-required", "gitleaks"];
const FIRST = { first: 25, after: Option.none<string>() };

const merge: typeof Merge.Type = {
  gap: 60,
  open: 1000,
  lag: 0,
  answer: "merge-ready",
  reason: "manual",
  ticket: true,
  commits: 2,
};

type Json = Schema.JsonObject;
type Change = (raw: Json) => Json;

const decode = Schema.decodeUnknownSync(Schema.JsonObject);

/** The same JSON with the value at a path replaced. A number in the path is a place in a list. */
const put = (path: ReadonlyArray<string | number>, value: Schema.Json): Change => {
  const at = (json: Schema.Json, [key, ...rest]: ReadonlyArray<string | number>): Schema.Json => {
    if (key === undefined) {
      return value;
    }
    if (Array.isArray(json)) {
      return json.map((each: Schema.Json, index) => (index === key ? at(each, rest) : each));
    }
    const object = decode(json);
    if (!(key in object)) {
      throw new Error(`the row has no ${key}`);
    }
    return { ...object, [key]: at(object[key] ?? null, rest) };
  };
  return (raw) => decode(at(raw, path));
};

const shape = (change: NonNullable<Shape["change"]>, merges = [merge]): Shape => ({
  start: START,
  merges,
  open: 1,
  cost: 1,
  left: 5000,
  change,
});

const read = Effect.fnUntraced(function* (change: NonNullable<Shape["change"]>) {
  const of = world(shape(change));
  of.state.clock = START + DAY;
  const stretch = { from: DateTime.makeUnsafe(START), to: DateTime.makeUnsafe(START + DAY) };
  const [merged, open] = yield* Effect.all([
    mergedPage("o/r", stretch, { required: REQUIRED, graph }, FIRST),
    openPage("o/r", FIRST),
  ]).pipe(Effect.provide(of.layer));
  const rows = {
    merged: Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject))(
      plain({ merged: merged.items }),
    )[0],
    open: Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject))(plain({ open: open.items }))[0],
  };
  const whole = {
    merged: decode(of.saved(START, START + DAY)[0]),
    open: decode(of.savedOpen()[0]),
  };
  return { rows, whole };
});

const suite = ["mergeCommit", "checkSuites", "nodes", 1];

describe("G1, a list that GitHub cut short makes its own field unknown, and no other", () => {
  it.effect.each([
    ["comments of a merged one", "merged", ["comments", "totalCount"], "answers"],
    ["queue events", "merged", ["timelineItems", "filteredCount"], "queue"],
    ["tickets", "merged", ["closingIssuesReferences", "totalCount"], "closes"],
    [
      "checks of one commit",
      "merged",
      ["commits", "nodes", 1, "commit", "statusCheckRollup", "contexts", "totalCount"],
      "checked",
    ],
    ["jobs of the queue build", "merged", [...suite, "checkRuns", "totalCount"], "build"],
    ["builds of the merge", "merged", ["mergeCommit", "checkSuites", "totalCount"], "build"],
    ["comments of an open one", "open", ["comments", "totalCount"], "answers"],
    ["checks of an open one", "open", ["statusCheckRollup", "contexts", "totalCount"], "checks"],
  ] as const)("pinned: %s", ([, of, path, field]) =>
    Effect.gen(function* () {
      const { rows, whole } = yield* read({ [of]: put(path, 101) });
      expect(rows[of]).toEqual({ ...whole[of], [field]: { _tag: "Unknown" } });
      const other = of === "merged" ? "open" : "merged";
      expect(rows[other]).toEqual(whole[other]);
    }),
  );

  it.effect("pinned: checks of one older commit, asked for by itself", () =>
    Effect.gen(function* () {
      let nodes = 0;
      const cut = put(["commit", "statusCheckRollup", "contexts", "totalCount"], 61);
      const of = world(
        shape({ commit: (raw) => (nodes++ === 0 ? cut(raw) : raw) }, [{ ...merge, commits: 30 }]),
      );
      of.state.clock = START + DAY;
      const row = { number: 1, mergedAt: DateTime.makeUnsafe(START + 60_000) };
      const page = yield* commitsPage("o/r", row, REQUIRED, Option.none()).pipe(
        Effect.provide(of.layer),
      );
      expect(page.items.map(({ _tag }: Known<unknown>) => _tag)).toEqual([
        "Unknown",
        ...Array.from({ length: 29 }, () => "Known"),
      ]);
    }),
  );
});

describe("G2, each shape GitHub may send gives its own value", () => {
  const time = "2026-12-10T00:00:30Z";
  const contexts = ["statusCheckRollup", "contexts", "nodes"];

  it.effect.each([
    ["a place in the queue", ["mergeQueueEntry"], { enqueuedAt: time }, { queuedAt: time }],
    ["auto-merge", ["autoMergeRequest"], { enabledAt: time }, { autoMerge: true }],
    // GitHub leaves the time out for some, and auto-merge is on all the same.
    ["auto-merge with no time", ["autoMergeRequest"], { enabledAt: null }, { autoMerge: true }],
    ["no checks at all", ["statusCheckRollup"], null, { checks: { _tag: "Known", value: [] } }],
  ] as const)("pinned: an open one with %s", ([, path, value, saved]) =>
    Effect.gen(function* () {
      const { rows, whole } = yield* read({ open: put(path, value) });
      expect(rows.open).toEqual({ ...whole.open, ...saved });
    }),
  );

  it.effect.each([
    ["SUCCESS", "passed"],
    ["NEUTRAL", "passed"],
    ["SKIPPED", "skipped"],
    ["CANCELLED", "cancelled"],
    ["FAILURE", "failed"],
    ["TIMED_OUT", "failed"],
    ["ACTION_REQUIRED", "failed"],
    ["STARTUP_FAILURE", "failed"],
    ["STALE", "failed"],
  ] as const)("pinned: a check that ended %s has %s", ([conclusion, result]) =>
    Effect.gen(function* () {
      const { rows } = yield* read({ open: put([...contexts, 0, "conclusion"], conclusion) });
      expect(rows.open).toMatchObject({
        checks: { value: [{ name: "ci-required", ended: { result } }, {}, {}] },
      });
    }),
  );

  it.effect.each([
    ["SUCCESS", { result: "passed" }],
    ["FAILURE", { result: "failed" }],
    ["ERROR", { result: "failed" }],
    ["PENDING", null],
    ["EXPECTED", null],
  ] as const)("pinned: a status that is %s", ([state, ended]) =>
    Effect.gen(function* () {
      const { rows } = yield* read({ open: put([...contexts, 2, "state"], state) });
      expect(rows.open).toMatchObject({ checks: { value: [{}, {}, { name: "old", ended }] } });
    }),
  );

  it.effect("pinned: a required check that never finished ran until the merge", () =>
    Effect.gen(function* () {
      const node = ["commits", "nodes", 1, "commit", "statusCheckRollup", "contexts", "nodes", 0];
      const { rows, whole } = yield* read({ merged: put([...node, "completedAt"], null) });
      const checked = Schema.decodeUnknownSync(
        Schema.Struct({
          value: Schema.Struct({
            ran: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
          }),
        }),
      );
      const [ran, before] = [checked(rows.merged?.["checked"]), checked(whole.merged["checked"])];
      expect(ran.value.ran[0]).toEqual(before.value.ran[0]);
      expect(ran.value.ran[1]).toEqual({
        from: before.value.ran[1]?.from,
        to: whole.merged["mergedAt"],
      });
    }),
  );

  it.effect.each([
    ["no commit that landed", ["mergeCommit"], null],
    ["no builds on it", ["mergeCommit", "checkSuites"], null],
    ["a build of another event", [...suite, "workflowRun", "event"], "push"],
    ["a build of another workflow", [...suite, "workflowRun", "workflow", "name"], "docs"],
    ["a build whose jobs are not given", [...suite, "checkRuns"], null],
  ] as const)("pinned: a merge with %s has an unknown build, and all else", ([, path, value]) =>
    Effect.gen(function* () {
      const { rows, whole } = yield* read({ merged: put(path, value) });
      expect(rows.merged).toEqual({ ...whole.merged, build: { _tag: "Unknown" } });
    }),
  );
});
