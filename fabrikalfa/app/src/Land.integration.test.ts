// DRAFT from the plan step of ticket 3848, not product code. It shows that the plan holds. The build step rewrites it.
import { readFileSync } from "node:fs";
const await0 = (s: string) => console.log(s);
import { createRequire } from "node:module";

import { expect, it } from "@effect/vitest";
import { Clock, Effect, FileSystem } from "effect";

import type * as Land from "./Land.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";
const load = createRequire(import.meta.url);
const { desk }: typeof Land = load("./Land.test-support.ts");
const { passes, run, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");
const c = (n: string | number) => ({ commit: String(n).repeat(40) });
const M = c("a");
const brief: any = {
  ticket: 7,
  revision: 1,
  author: { _tag: "human", id: "a" },
  title: "Help",
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
};
const plan: any = {
  source: "s",
  version: "v1",
  inputs: "i",
  result: "r",
  parts: [{ text: "# Plan" }],
  corrections: [],
  project: "trial",
  ticket: 7,
  accepted: 1,
  request: { issuer: "p", local: "q" },
};
type B = [string, string, any, string?];
const NOTE = (n: number) => `1 note\n\n## Note\n\nNote ${n}.`;
const pre: B[] = [
  ["lookup", "found", { brief }, "reserve.take"],
  ["slot", "held", { brief }, "assign_ticket.if_empty"],
  ["owner", "kept", { brief }, "read_change_request.read"],
];
const ready: B[] = [
  ...pre,
  ["change", "absent", { brief }, "plan_work.check"],
  ["planner", "ready", { brief, plan }, "build_change.write"],
];
const pushed = (n: number): B => ["builder", "pushed", c(n), `ci.check c${n}`];
const passed = (n: number): B => ["ci", "passed", c(n), `review.check c${n}`];
const approved = (n: number): B => ["review", "approved", c(n), `deliver.ready c${n}`];
const failed = (then?: string): B =>
  ["ci", "failed", { why: "tests" }, ...(then ? [then] : [])] as B;
const changes = (n: number, then = "build_change.fix " + NOTE(n)): B => [
  "review",
  "changes",
  { ...c(n), notes: NOTE(n) },
  then,
];
const landed: B = ["deliver", "landed", M];
const done = [{ _tag: "ending", name: "done", data: M }];
const stopped = [{ _tag: "ending", name: "stopped", data: {} }];
const fixT = "build_change.fix tests";
let k = 0;
const round = (): B[] => {
  const out: B[] = [];
  for (let i = 0; i < 3; i++) out.push(pushed(++k), failed(fixT));
  out.push(pushed(++k), passed(k));
  return out;
};
const num = (): number => k;
// Thirteen automatic fixes, then the third request for changes waits.
const replay: B[] = [
  ...ready,
  ["builder", "stuck", { why: "stopped" }, "build_change.fix stopped"],
];
k = 0;
const d = (n: number) => ((n - 1) % 9) + 1;
const R = (merge: boolean, more: B[]) => more;
const replayBeats = (): B[] => {
  let n = 0;
  const next = () => d(++n);
  const cur = () => d(n);
  const out: B[] = [...replay];
  const ciRound = () => {
    for (let i = 0; i < 3; i++) {
      out.push(pushed(next()), failed(fixT));
    }
    out.push(pushed(next()), passed(cur()));
  };
  ciRound();
  out.push(changes(cur()));
  ciRound();
  out.push(changes(cur()));
  ciRound();
  out.push(approved(cur()), [
    "deliver",
    "failed",
    { why: "conflict" },
    "build_change.fix conflict",
  ]);
  out.push(pushed(next()), passed(cur()), changes(cur(), "WAIT"));
  out.push(
    ["asked", "fix", { notes: "Keep the shortcut" }, "build_change.fix Keep the shortcut"],
    pushed(next()),
    passed(cur()),
    approved(cur()),
    landed,
  );
  return out;
};
const rows: Record<string, { beats: B[]; told: any; reopen?: boolean }> = {
  "fresh to done": { beats: [...ready, pushed(1), passed(1), approved(1), landed], told: done },
  "open, unchecked": {
    beats: [
      ...pre,
      ["change", "open", c(1), "ci.observe c1"],
      ["ci", "unchecked", c(1), "ci.check c1"],
      passed(1),
      approved(1),
      landed,
    ],
    told: done,
  },
  "open, passed": {
    beats: [...pre, ["change", "open", c(1), "ci.observe c1"], passed(1), approved(1), landed],
    told: done,
  },
  queued: { beats: [...pre, ["change", "queued", c(1), "deliver.observe c1"], landed], told: done },
  merged: { beats: [...pre, ["change", "merged", c(1), "deliver.observe c1"], landed], told: done },
  closed: { beats: [...pre, ["change", "closed", { why: "closed" }]], told: stopped },
  "cannot tell": { beats: [...pre], told: [] },
  "missing receipt": { beats: [...ready], told: [], reopen: true },
  "stuck twice": {
    beats: [
      ...ready,
      ["builder", "stuck", { why: "x" }, "build_change.fix x"],
      ["builder", "stuck", { why: "y" }],
    ],
    told: stopped,
  },
  "stuck, much later stuck": {
    beats: [
      ...ready,
      ["builder", "stuck", { why: "x" }, "build_change.fix x"],
      pushed(1),
      failed(fixT),
      ["builder", "stuck", { why: "y" }],
    ],
    told: stopped,
    reopen: true,
  },
  "ci 4th": {
    beats: [
      ...ready,
      pushed(1),
      failed(fixT),
      pushed(2),
      failed(fixT),
      pushed(3),
      failed(fixT),
      pushed(4),
      failed(),
    ],
    told: stopped,
    reopen: true,
  },
  "ci refilled by changes": {
    beats: [
      ...ready,
      pushed(1),
      failed(fixT),
      pushed(2),
      failed(fixT),
      pushed(3),
      failed(fixT),
      pushed(4),
      passed(4),
      changes(4),
      pushed(5),
      failed(fixT),
      pushed(6),
      failed(fixT),
      pushed(7),
      failed(fixT),
      pushed(8),
      failed(),
    ],
    told: stopped,
  },
  "changes 3rd waits, answer resets nothing": {
    beats: [
      ...ready,
      pushed(1),
      passed(1),
      changes(1),
      pushed(2),
      passed(2),
      changes(2),
      pushed(3),
      passed(3),
      changes(3, "WAIT"),
      ["asked", "fix", { notes: "person" }, "build_change.fix person"],
      pushed(4),
      passed(4),
      changes(4, "WAIT"),
      ["asked", "fix", { notes: "person2" }, "build_change.fix person2"],
      pushed(5),
      passed(5),
      approved(5),
      landed,
    ],
    told: done,
    reopen: true,
  },
  "merge failed twice": {
    beats: [
      ...ready,
      pushed(1),
      passed(1),
      approved(1),
      ["deliver", "failed", { why: "conflict" }, "build_change.fix conflict"],
      pushed(2),
      passed(2),
      approved(2),
      ["deliver", "failed", { why: "conflict" }],
    ],
    told: stopped,
  },
  "stuck, changes, stuck": {
    beats: [
      ...ready,
      ["builder", "stuck", { why: "x" }, "build_change.fix x"],
      pushed(1),
      passed(1),
      changes(1),
      ["builder", "stuck", { why: "y" }],
    ],
    told: stopped,
  },
  "changes, failed, changes, changes": {
    beats: [
      ...ready,
      pushed(1),
      passed(1),
      changes(1),
      pushed(2),
      passed(2),
      changes(2),
      pushed(3),
      failed(fixT),
      pushed(4),
      passed(4),
      changes(4, "WAIT"),
    ],
    told: [],
  },
  "merge, changes, merge": {
    beats: [
      ...ready,
      pushed(1),
      passed(1),
      approved(1),
      ["deliver", "failed", { why: "conflict" }, "build_change.fix conflict"],
      pushed(2),
      passed(2),
      changes(2),
      pushed(3),
      passed(3),
      approved(3),
      ["deliver", "failed", { why: "conflict" }],
    ],
    told: stopped,
  },
  "resumed, then ci fails, cannot fix": {
    beats: [
      ...pre,
      ["change", "open", c(1), "ci.observe c1"],
      failed(fixT),
      [
        "builder",
        "stuck",
        { why: "there is no edit to fix yet" },
        "build_change.fix there is no edit to fix yet",
      ],
      ["builder", "stuck", { why: "there is no edit to fix yet" }],
    ],
    told: stopped,
  },
  "fix in ci, old fails": {
    beats: [
      ...ready,
      pushed(1),
      ["asked", "fix", { notes: "person" }, "build_change.fix person"],
      pushed(2),
      failed(fixT),
      passed(2),
      pushed(3),
      passed(3),
      approved(3),
      landed,
    ],
    told: done,
  },
  "fix in ci, old gets changes": {
    beats: [
      ...ready,
      pushed(1),
      ["asked", "fix", { notes: "person" }, "build_change.fix person"],
      pushed(2),
      passed(1),
      changes(1),
      passed(2),
      approved(2),
      landed,
    ],
    told: done,
  },
  "fix in ci, old canceled": {
    beats: [
      ...ready,
      pushed(1),
      ["asked", "fix", { notes: "person" }, "build_change.fix person"],
      ["ci", "canceled", { account: null }],
    ],
    told: stopped,
  },
  replay: { beats: replayBeats(), told: done },
};
const go = (row: (typeof rows)[string], config = true, text?: string) =>
  run(
    Effect.gen(function* () {
      const z = performance.now();
      yield* Effect.addFinalizer(() => Effect.sync(() => await0("ALL " + (performance.now() - z))));
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const a = performance.now();
      const f = yield* desk(dir + "/project.db", config, text);
      const expected: string[] = [];
      let job: any;
      if (process.env.TIME) await0("DESK " + (performance.now() - a));
      const live = Effect.fnUntraced(function* (some: readonly B[]) {
        const t1 = performance.now();
        const life = yield* f.open;
        await0("OPEN " + (performance.now() - t1));
        const t2 = performance.now();
        job ??= yield* f.start(life);
        await0("START " + (performance.now() - t2));
        for (const [who, what, data, call] of some) {
          const before = f.calls().length;
          const t0 = performance.now();
          const v0 = yield* Clock.currentTimeMillis;
          if (who === "asked") yield* f.ask(life, job, what, data);
          else yield* f.say(life, job, who, what, data);
          if (call === "WAIT") {
            yield* passes(60);
            await0("WAITED " + JSON.stringify([f.calls().length - before, yield* life.told(job)]));
            expect(f.calls().length).toBe(before);
            expect(yield* life.told(job)).toEqual([]);
            continue;
          }
          yield* until(
            "an answer to " + who + " " + what,
            Effect.map(
              life.told(job),
              (all) =>
                all.some((e: any) => e._tag !== "event") || f.calls().length > before || undefined,
            ),
          );
          if (process.env.TIME)
            await0(
              "BEAT " +
                [
                  who,
                  what,
                  Math.round(performance.now() - t0),
                  "ms real",
                  (yield* Clock.currentTimeMillis) - v0,
                  "virtual",
                ].join(" "),
            );
          if (call) {
            expected.push(call);
            expect(f.calls().filter((x) => x !== "read_ticket")).toEqual(expected);
          }
        }
        if (some.at(-1) !== row.beats.at(-1)) return;
        const t3 = performance.now();
        yield* passes(25);
        await0("PASSES " + (performance.now() - t3));
        expect(yield* life.told(job)).toMatchObject(row.told);
      });
      for (const some of row.reopen ? row.beats.map((b) => [b]) : [row.beats]) {
        const t4 = performance.now();
        yield* Effect.scoped(live(some));
        await0("LIFE " + (performance.now() - t4));
      }
      await0("ROW " + f.calls().length);
      return f.calls();
    }),
  );
for (const [what, row] of Object.entries(rows)) it.effect(what, () => go(row));

const LAND = readFileSync(
  new URL("../../../.kalfa/packs/fabrika/land.fab", import.meta.url),
  "utf8",
);
const CH =
  "@checks: changes   -> @builder.fix max 2\n                      then -> ? -> @builder.fix";
const plants: Record<string, readonly [string, string]> = {
  "open to follow": [
    "@start: open       -> @checks.observe",
    "@start: open       -> @checks.follow",
  ],
  "open to check": ["@start: open       -> @checks.observe", "@start: open       -> @checks.check"],
  "open to done": ["@start: open       -> @checks.observe", "@start: open       -> done!"],
  "delivering to observe": [
    "@start: delivering -> @checks.follow",
    "@start: delivering -> @checks.observe",
  ],
  "delivering to check": [
    "@start: delivering -> @checks.follow",
    "@start: delivering -> @checks.check",
  ],
  "delivering to done": ["@start: delivering -> @checks.follow", "@start: delivering -> done!"],
  "pushed to observe": ["@checks.check\n@builder: stuck", "@checks.observe\n@builder: stuck"],
  "pushed to follow": ["@checks.check\n@builder: stuck", "@checks.follow\n@builder: stuck"],
  "pushed to done": ["@builder: pushed   -> @checks.check", "@builder: pushed   -> done!"],
  "drop closed": ["@start: stopped    -> stopped!\n", ""],
  "stuck max 2": [
    "{ notes: why } max 1 then -> stopped!\n@checks: failed",
    "{ notes: why } max 2 then -> stopped!\n@checks: failed",
  ],
  "stuck stops": [
    "@builder: stuck    -> @builder.fix { notes: why } max 1 then -> stopped!",
    "@builder: stuck    -> stopped!",
  ],
  "stuck no max": [
    "@builder: stuck    -> @builder.fix { notes: why } max 1 then -> stopped!",
    "@builder: stuck    -> @builder.fix { notes: why }",
  ],
  "stuck refilled by failed": [
    "@builder: stuck    -> @builder.fix { notes: why } max 1 then",
    "@builder: stuck    -> @builder.fix { notes: why } max 1 per @checks: changes then",
  ],
  "ci max 2": ["max 3 per @checks: changes", "max 2 per @checks: changes"],
  "ci max 4": ["max 3 per @checks: changes", "max 4 per @checks: changes"],
  "ci no per": ["max 3 per @checks: changes", "max 3"],
  "changes max 1": [CH, CH.replace("max 2", "max 1")],
  "changes max 3": [CH, CH.replace("max 2", "max 3")],
  "changes then stops": [CH, "@checks: changes   -> @builder.fix max 2 then -> stopped!"],
  "changes per failed": [CH, CH.replace("max 2", "max 2 per @checks: failed")],
  "merge max 2": [
    "@checks: merge_failed -> @builder.fix { notes: why } max 1",
    "@checks: merge_failed -> @builder.fix { notes: why } max 2",
  ],
  "merge no repair": [
    "@checks: merge_failed -> @builder.fix { notes: why } max 1 then -> stopped!",
    "@checks: merge_failed -> stopped!",
  ],
  "merge refilled": [
    "@checks: merge_failed -> @builder.fix { notes: why } max 1 then",
    "@checks: merge_failed -> @builder.fix { notes: why } max 1 per @checks: changes then",
  ],
  "landed stops": ["@checks: landed    -> done!", "@checks: landed    -> stopped!"],
  "checks stopped dropped": ["@checks: stopped   -> stopped!", ""],
  "drop input fix": ["\n        fix builder.fix", ""],
  "drop input answer": [
    "inputs  answer start.answer\n        fix builder.fix",
    "inputs  fix builder.fix",
  ],
  "stopped with field": ["stopped {}", "stopped { why }"],
  "reviewer is builder": ["finish_change --by $reviewer", "finish_change --by $builder"],
  "builder is planner": [
    "build_change --ticket $ticket --by $builder",
    "build_change --ticket $ticket --by $planner",
  ],
};
if (process.env.PLANTS === "check")
  for (const [name, [a, b]] of Object.entries(plants))
    it.effect("plant " + name, () =>
      run(
        Effect.gen(function* () {
          if (LAND.split(a).length !== 2) return await0("PLANT " + name + " NOT FOUND");
          const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
          const r: any = yield* Effect.result(
            desk(
              dir + "/p.db",
              true,
              LAND.replace(a, () => b),
            ),
          );
          await0(
            "PLANT " +
              name +
              ": " +
              (r._tag === "Success"
                ? "ACCEPTED"
                : "refused " + (r.failure.code ?? "") + " " + (r.failure.explanation ?? r.failure)),
          );
        }),
      ),
    );
const catches: Record<string, string> = {
  "open to follow": "open, unchecked",
  "open to check": "open, passed",
  "open to done": "open, passed",
  "delivering to observe": "queued",
  "delivering to check": "merged",
  "delivering to done": "merged",
  "pushed to observe": "fresh to done",
  "pushed to follow": "fresh to done",
  "pushed to done": "fresh to done",
  "stuck max 2": "stuck twice",
  "stuck stops": "stuck twice",
  "stuck refilled by failed": "stuck, changes, stuck",
  "ci max 2": "ci 4th",
  "ci max 4": "ci 4th",
  "ci no per": "ci refilled by changes",
  "changes max 1": "changes 3rd waits, answer resets nothing",
  "changes max 3": "changes 3rd waits, answer resets nothing",
  "changes then stops": "changes 3rd waits, answer resets nothing",
  "merge max 2": "merge failed twice",
  "merge no repair": "merge failed twice",
  "merge refilled": "merge, changes, merge",
};
if (process.env.PLANTS === "run")
  for (const [name, row] of Object.entries(catches))
    it.effect("run plant " + name, () => {
      const [a, b] = plants[name]!;
      return Effect.tap(
        Effect.exit(
          go(
            rows[row]!,
            true,
            LAND.replace(a, () => b),
          ) as any,
        ),
        (e: any) =>
          Effect.sync(() =>
            await0(
              "CAUGHT " +
                name +
                " by '" +
                row +
                "': " +
                (e._tag === "Failure") +
                " " +
                String(e.cause ?? "")
                  .slice(0, 160)
                  .replace(/\n/g, " "),
            ),
          ),
      ) as any;
    });

if (process.env.FIRST)
  for (let i = 0; i < 100; i++) it.effect("first " + i, () => go({ beats: [pre[0]!], told: [] }));
