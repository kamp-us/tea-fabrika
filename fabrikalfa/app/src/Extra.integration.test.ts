// DRAFT from the plan step of ticket 3848, not product code. It shows that the plan holds. The build step rewrites it.
import { execFileSync } from "node:child_process";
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

// The accepted texts that are not on main yet, from the commit the decision names.
const etc = (n: string) =>
  execFileSync(
    "git",
    [
      "show",
      "647853a2c8ffb0b7613acae70e4682cee899877a:" +
        (n === "build.fab" ? ".kalfa/packs/fabrika/build.fab" : ".kalfa/etc/" + n),
    ],
    { encoding: "utf8" },
  );
const build = etc("build.fab");
type Do = (f: any, x: any) => Effect.Effect<any, any, any>;
const drive = (top: string, extra: Record<string, string>, body: any) =>
  run(
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const f: any = yield* desk(dir + "/project.db", true, undefined, top, extra);
      const expected: string[] = [];
      const play: any = Effect.fnUntraced(function* (life: any, job: any, beats: readonly B[]) {
        for (const [who, what, data, call] of beats) {
          const before = f.calls().length;
          if (who === "asked") yield* f.ask(life, job, what, data);
          else yield* f.say(life, job, who, what, data);
          yield* until(
            "an answer to " + who + " " + what,
            Effect.map(
              life.told(job),
              (all: any) =>
                all.some((e: any) => e._tag !== "event") || f.calls().length > before || undefined,
            ) as any,
          );
          if (call) {
            expected.push(call);
            expect(f.calls()).toEqual(expected);
          }
        }
      });
      yield* body(f, play, expected);
    }),
  ) as any;
const landBeats: B[] = [...ready, pushed(1), passed(1), approved(1)];
it.effect("X1 check_after_land asks for m1", () =>
  drive(
    "check_after_land",
    { "check_after_land.fab": etc("check_after_land.fab") },
    Effect.fnUntraced(function* (f: any, play: any) {
      const life = yield* f.open;
      const job = yield* f.start(life);
      yield* play(life, job, [
        ...landBeats,
        ["deliver", "landed", M, "ci.check m1"],
        ["after", "passed", M],
      ]);
      yield* passes(25);
      await0("X1 " + JSON.stringify([f.calls(), yield* life.told(job)]));
      expect(yield* life.told(job)).toMatchObject(done);
    }),
  ),
);
for (const [what, data] of [
  ["failed", { why: "t" }],
  ["canceled", { account: null }],
  ["unchecked", M],
] as const)
  it.effect("X2 try_once " + what, () =>
    drive(
      "try_once",
      { "build.fab": build, "try_once.fab": etc("try_once.fab") },
      Effect.fnUntraced(function* (f: any, play: any) {
        const life = yield* f.open;
        const job = yield* f.start(life);
        yield* play(life, job, [
          ["lookup", "found", { brief }, "reserve.take"],
          ["slot", "held", { brief }, "check_plan.check"],
          ["check", "ready", { brief, plan }, "build_change.write"],
          pushed(1),
          ["ci", what, data],
        ]);
        yield* passes(25);
        await0("X2 " + JSON.stringify([f.calls(), yield* life.told(job)]));
        expect(yield* life.told(job)).toMatchObject(stopped);
      }),
    ),
  );
it.effect("X3 a foreign receipt moves nothing", () =>
  drive(
    "land",
    {},
    Effect.fnUntraced(function* (f: any, play: any, expected: string[]) {
      const life = yield* f.open;
      const job = yield* f.start(life);
      yield* play(life, job, ready);
      const other = yield* life.start(
        "/packs/fabrika/work/build_change",
        "build_change --ticket 8 --by @scribe --reviewMaxAge 5min as other",
        "other",
      );
      yield* life.send(other, "foreign", { _tag: "say_pushed", data: c(9) });
      yield* passes(60);
      expect(f.calls()).toEqual(expected);
      const direct: any = yield* Effect.exit(
        life.send(job, "direct", { _tag: "pushed", data: c(9) }),
      );
      yield* passes(30);
      expect(f.calls()).toEqual(expected);
      await0("X3 direct pushed to land: " + direct._tag);
      yield* play(life, job, [pushed(1), passed(1), approved(1), landed]);
      yield* passes(25);
      expect(yield* life.told(job)).toMatchObject(done);
    }),
  ),
);
it.effect("X4 land again after the merge", () =>
  drive(
    "land",
    {},
    Effect.fnUntraced(function* (f: any, play: any) {
      let first: any;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const life = yield* f.open;
          first = yield* f.start(life);
          yield* play(life, first, [...landBeats, landed]);
          yield* passes(25);
        }) as any,
      );
      const was = f.calls().length;
      const life = yield* f.open;
      const again = yield* f.start(life, "again", "again");
      yield* play(life, again, [...pre, ["change", "merged", c(1), "deliver.observe c1"], landed]);
      yield* passes(25);
      expect(yield* life.told(again)).toMatchObject(done);
      await0("X4 " + JSON.stringify(f.calls().slice(was)));
    }),
  ),
);
it.effect("X5 stopped before the reply, then land again", () =>
  drive(
    "land",
    {},
    Effect.fnUntraced(function* (f: any, play: any) {
      const life = yield* f.open;
      const first = yield* f.start(life);
      yield* play(life, first, ready);
      yield* life.type("kill @t7 --yes", "kill");
      yield* passes(30);
      const again = yield* f.start(life, "again", "again");
      yield* play(life, again, [
        ...pre,
        ["change", "open", c(1), "ci.observe c1"],
        passed(1),
        approved(1),
        landed,
      ]);
      yield* passes(25);
      expect(yield* life.told(again)).toMatchObject(done);
      await0("X5 " + JSON.stringify(f.calls()));
    }),
  ),
);

it.effect(
  "X6 the replay with a restart at the question, one answer twice, a changed answer, and land again",
  () =>
    drive(
      "land",
      {},
      Effect.fnUntraced(function* (f: any, play: any) {
        const all = replayBeats();
        const at = all.findIndex(([who]) => who === "asked");
        let first: any;
        const toWait = [...all.slice(0, at - 1), [...all[at - 1]!.slice(0, 3)] as any];
        const tail = all.slice(at + 1);
        const count = () => {
          const n: any = {};
          for (const x of f.calls()) {
            const k = x.split(" ")[0];
            n[k] = (n[k] ?? 0) + 1;
          }
          return n;
        };
        yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            first = yield* f.start(life);
            yield* play(life, first, toWait.slice(0, -1));
            const [who, what, data] = toWait.at(-1);
            yield* f.say(life, first, who, what, data);
            yield* passes(60);
            await0("X6 waits " + JSON.stringify(count()));
          }) as any,
        );
        const was = f.calls().length;
        const life = yield* f.open;
        yield* passes(60);
        expect(f.calls().length).toBe(was);
        expect(yield* life.told(first)).toEqual([]);
        const answer = { _tag: "fix", data: { notes: "Keep the shortcut" } };
        yield* life.send(first, "answer", answer);
        yield* passes(30);
        const twice: any = yield* Effect.exit(life.send(first, "answer", answer));
        yield* passes(30);
        const changed: any = yield* Effect.exit(
          life.send(first, "answer", { _tag: "fix", data: { notes: "Remove it" } }),
        );
        yield* passes(30);
        await0(
          "X6 same id twice " +
            twice._tag +
            ", changed " +
            changed._tag +
            " " +
            String(changed.cause ?? "").slice(0, 200) +
            " new calls " +
            (f.calls().length - was),
        );
        expect(f.calls().length).toBe(was + 1);
        for (const [who, what, data] of tail) {
          yield* f.say(life, first, who, what, data);
          yield* passes(40);
        }
        expect(yield* life.told(first)).toMatchObject(done);
        await0("X6 end " + JSON.stringify(count()));
      }),
    ),
);
const CAL = etc("check_after_land.fab"),
  TRY = etc("try_once.fab");
for (const [name, top, text, a, b] of [
  ["after observes", "check_after_land", CAL, "@after.check", "@after.observe"],
  [
    "job done ends",
    "check_after_land",
    CAL,
    "@job: done        -> @after.check",
    "@job: done        -> done!",
  ],
  [
    "no answer input",
    "check_after_land",
    CAL,
    "inputs  answer job.answer\n        repair",
    "inputs  repair",
  ],
  ["repair called fix", "check_after_land", CAL, "        repair job.fix", "        fix job.fix"],
  ["after failed waits", "check_after_land", CAL, "@after: failed    -> stopped!\n", ""],
  ["job stopped dropped", "check_after_land", CAL, "@job: stopped     -> stopped!\n", ""],
  ["try observes", "try_once", TRY, "@ci.check", "@ci.observe"],
  ["try stuck dropped", "try_once", TRY, "@builder: stuck  -> stopped!\n", ""],
  [
    "try skips ci",
    "try_once",
    TRY,
    "@builder: pushed -> @ci.check",
    "@builder: pushed -> checked!",
  ],
  ["try canceled dropped", "try_once", TRY, "@ci: canceled    -> stopped!\n", ""],
] as const)
  it.effect(
    "Y plant " + name,
    () =>
      run(
        Effect.gen(function* () {
          if (text.split(a).length !== 2) return await0("Y " + name + " NOT FOUND");
          const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
          const r: any = yield* Effect.result(
            desk(dir + "/p.db", true, undefined, top, {
              ...(top === "try_once" ? { "build.fab": build } : {}),
              [top + ".fab"]: text.replace(a, b),
            }),
          );
          await0(
            "Y " +
              name +
              ": " +
              (r._tag === "Success"
                ? "ACCEPTED"
                : "refused " + r.failure.code + " " + r.failure.explanation),
          );
        }),
      ) as any,
  );
