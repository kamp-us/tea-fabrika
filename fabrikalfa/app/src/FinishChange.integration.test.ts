// F1 of ticket 3847: which program `finish_change` asks for which commit, and how it ends. The real runner and the real script run here, on a
// real project file. The three programs under it are stand-ins, so this shows nothing of what a build, a review or a queue does.
import { createRequire } from "node:module";

import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, type Schema } from "effect";

import type * as FinishChange from "./FinishChange.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { commits, desk }: typeof FinishChange = load("./FinishChange.test-support.ts");
const { passes, run, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");

type Commit = FinishChange.Commit;
/** One thing that happens: somebody asks the script, or one of its programs says an event. */
type Happens = readonly [who: "asked" | FinishChange.Step, what: string, data: Schema.Json];
const about =
  (who: Happens[0], what: string) =>
  (commit: Commit): Happens => [who, what, { commit: commits[commit] }];
const check = about("asked", "check");
const observe = about("asked", "observe");
const follow = about("asked", "follow");
const unchecked = about("ci", "unchecked");
const passed = about("ci", "passed");
const approved = about("review", "approved");
const replaced = about("deliver", "replaced");
const landed = about("deliver", "landed");

const ending = (name: string, data: object) => [{ _tag: "ending", name, data }];
const stopped = ending("stopped", {});
const merged = ending("landed", { commit: commits.m1 });
/** An event of a script that goes on. */
const event = (name: string, data: object) => [{ _tag: "event", name, data }];
const failure = { why: "tests exit 1" };
const conflict = { why: "conflict" };
const notes = { commit: commits.c1, notes: "1 note\n\n## Note\n\nName the test." };

/** What happens, and the one request that must come of it. The last thing of a row brings no request: it brings the end. */
type Beat = readonly [happens: Happens, call?: string];
interface Row {
  readonly what: string;
  readonly beats: readonly Beat[];
  readonly told: readonly object[];
  /** The project is closed and opened again after each beat. */
  readonly reopens?: true;
}
// All by hand, from the paths that ticket 3847 decided. Every line of the script is in at least one row.
const rows: readonly Row[] = [
  {
    what: "a new push is built, reviewed and delivered",
    beats: [
      [check("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [approved("c1"), "deliver.ready c1"],
      [landed("m1")],
    ],
    told: merged,
  },
  {
    what: "an open change without a check gets one",
    beats: [
      [observe("c1"), "ci.observe c1"],
      [unchecked("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [approved("c1"), "deliver.ready c1"],
      [landed("m1")],
    ],
    told: merged,
  },
  {
    what: "a second time without a check stops",
    beats: [[observe("c1"), "ci.observe c1"], [unchecked("c1"), "ci.check c1"], [unchecked("c1")]],
    told: stopped,
  },
  {
    what: "three replacements are each checked again, the fourth stops, and a closed project loses nothing",
    reopens: true,
    beats: [
      [follow("c1"), "deliver.observe c1"],
      [replaced("c2"), "ci.observe c2"],
      [unchecked("c2"), "ci.check c2"],
      [passed("c2"), "review.check c2"],
      [approved("c2"), "deliver.ready c2"],
      [replaced("c3"), "ci.observe c3"],
      [unchecked("c3"), "ci.check c3"],
      [passed("c3"), "review.check c3"],
      [approved("c3"), "deliver.ready c3"],
      [replaced("c4"), "ci.observe c4"],
      [unchecked("c4"), "ci.check c4"],
      [passed("c4"), "review.check c4"],
      [approved("c4"), "deliver.ready c4"],
      [replaced("c5")],
    ],
    told: stopped,
  },
  {
    what: "a replacement that is checked already needs no build, and a withdrawal stops",
    beats: [
      [follow("c1"), "deliver.observe c1"],
      [replaced("c2"), "ci.observe c2"],
      [passed("c2"), "review.check c2"],
      [approved("c2"), "deliver.ready c2"],
      [["deliver", "withdrawn", { account: null }]],
    ],
    told: stopped,
  },
  {
    what: "a followed change lands",
    beats: [[follow("c1"), "deliver.observe c1"], [landed("m1")]],
    told: merged,
  },
  {
    what: "a failed build is told, and the script stays",
    beats: [[check("c1"), "ci.check c1"], [["ci", "failed", failure]]],
    told: event("failed", failure),
  },
  {
    what: "a canceled build stops",
    beats: [[check("c1"), "ci.check c1"], [["ci", "canceled", { account: "octocat" }]]],
    told: stopped,
  },
  {
    what: "a review that asks for changes is told, and the script stays",
    beats: [
      [check("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [["review", "changes", notes]],
    ],
    told: event("changes", notes),
  },
  {
    what: "a review that is stuck stops",
    beats: [
      [check("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [["review", "stuck", { why: "the reviewer's turn was cut off" }]],
    ],
    told: stopped,
  },
  {
    what: "a failed delivery is told, and the script stays",
    beats: [
      [check("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [approved("c1"), "deliver.ready c1"],
      [["deliver", "failed", conflict]],
    ],
    told: event("merge_failed", conflict),
  },
  {
    what: "an own push while a commit waits goes the whole way too",
    beats: [
      [check("c1"), "ci.check c1"],
      [passed("c1"), "review.check c1"],
      [approved("c1"), "deliver.ready c1"],
      [check("c2"), "ci.check c2"],
      [passed("c2"), "review.check c2"],
      [approved("c2"), "deliver.ready c2"],
      [landed("m1")],
    ],
    told: merged,
  },
];

// Plants, all of which the checker takes: `unchecked` to `stopped!`; `passed` to `@merger.ready`; `replaced` to `@reviewer.check` or
// `@merger.ready`; `max 4`; no `per @merger: replaced`; `follow merger.ready`; `check ci.observe`; `canceled` to `failed`.
for (const { what, beats, told, reopens } of rows)
  it.effect(`F1 scenario: ${what}`, () =>
    run(
      Effect.gen(function* () {
        const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
        const f = yield* desk(dir + "/project.db");
        const expected: string[] = [];
        let job: Effect.Success<ReturnType<typeof f.start>> | undefined;
        const live = Effect.fnUntraced(function* (some: readonly Beat[]) {
          const life = yield* f.open;
          job ??= yield* f.start(life);
          const started = job;
          for (const [[who, happens, data], call] of some) {
            const before = f.calls().length;
            if (who === "asked") yield* f.ask(life, started, happens, data);
            else yield* f.say(life, started, who, happens, data);
            yield* until(
              "an answer to " + happens,
              Effect.map(
                life.told(started),
                (all) => all.length > 0 || f.calls().length > before || undefined,
              ),
            );
            if (call) expected.push(call);
            expect(f.calls()).toEqual(expected);
          }
          if (some.at(-1) !== beats.at(-1)) return;
          // Long enough for the script to look at its steps twice more, so anything too much would show.
          yield* passes(25);
          expect(f.calls()).toEqual(expected);
          expect(yield* life.told(started)).toMatchObject(told);
        });
        for (const some of reopens ? beats.map((beat) => [beat]) : [beats])
          yield* Effect.scoped(live(some));
      }),
    ),
  );
