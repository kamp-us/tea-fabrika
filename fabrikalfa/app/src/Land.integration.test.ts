// `land` of ticket 3848: which program it asks for which commit, when it waits, and how it ends. The real runner and the real scripts run
// here, on a real project file. The programs under them are stand-ins, so no plan, build, review or delivery is shown to work here.
import { createRequire } from "node:module";

import { expect, inject, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, type Schema } from "effect";

import type * as Land from "./Land.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { desk, idOf, withoutBuilder }: typeof Land = load("./Land.test-support.ts");
const { passes, run, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");

type Commit = Land.Commit;
type Desk = Effect.Success<ReturnType<typeof desk>>;
type Life = Effect.Success<Desk["open"]>;
type Job = Effect.Success<ReturnType<Desk["start"]>>;
/** One thing that happens: one of the programs says an event, a person sends notes, or a person answers the question that waits. */
type Happens =
  | readonly [who: Land.Step | "person", what: string, data: Schema.Json]
  | readonly [who: "person", what: typeof answer, notes: string];
/** What happens, and what must come of it: these requests in this order, none while the job stays (`waits`), or the end when nothing is written here. */
type Beat = readonly [
  happens: Happens,
  then?: string | readonly string[] | typeof waits | undefined,
];
const waits = Symbol("waits");
const answer = "an answer";

const brief = {
  ticket: 7,
  revision: 1,
  author: { _tag: "human", id: "a" },
  title: "Help link",
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
};
const plan = {
  source: "ticket/7/plan/v1",
  version: "v1",
  inputs: "i1",
  result: "r1",
  parts: [{ text: "# Plan" }],
  corrections: [],
  project: "trial",
  ticket: 7,
  accepted: 1,
  request: { issuer: "p", local: "q" },
};

const about = (commit: Commit) => ({ commit: idOf(commit) });
/** Every job starts with these three. */
const pickedUp: readonly Beat[] = [
  [["lookup", "found", { brief }], "reserve.take"],
  [["slot", "held", { brief }], "assign_ticket.if_empty"],
  [["owner", "kept", { brief }], "read_change_request.read"],
];
const found = (state: "open" | "queued" | "merged", next: string): readonly Beat[] => [
  ...pickedUp,
  [["change", state, about("c1")], next],
];
/** A ticket without a change yet, up to the one paid `write`. */
const written: readonly Beat[] = [
  ...pickedUp,
  [["change", "absent", { brief }], "plan_work.check by @scribe"],
  [["planner", "ready", { brief, plan }], "builder.write by @forge"],
];
const fixes = (notes: string) => "builder.fix by @forge: " + notes;
const isPushed = (commit: Commit): Beat => [
  ["builder", "pushed", about(commit)],
  "ci.check " + commit,
];
const isStuck = (why: string, then?: string): Beat => [["builder", "stuck", { why }], then];
const retried = isStuck("cut", fixes("cut"));
/** It is followed before its review, so a push during that review is told. */
const passed = (commit: Commit): Beat => [
  ["ci", "passed", about(commit)],
  ["deliver.observe " + commit, `review.check ${commit} by @scout`],
];
const FAILURE = "tests exit 1";
const failed: Beat = [["ci", "failed", { why: FAILURE }], fixes(FAILURE)];
const failsAgain: Beat = [["ci", "failed", { why: FAILURE }]];
const notesOn = (commit: Commit) => `1 note\n\n## Note\n\nName the test of ${commit}.`;
const changesOf = (commit: Commit): Happens => [
  "review",
  "changes",
  { ...about(commit), notes: notesOn(commit) },
];
const changes = (commit: Commit): Beat => [changesOf(commit), fixes(notesOn(commit))];
const changesWait = (commit: Commit): Beat => [changesOf(commit), waits];
/** A person's notes while no question waits. */
const sends = (notes: string): Beat => [["person", "fix", { notes }], fixes(notes)];
/** The same once one waits. The person reads it at the prompt, and sends the notes with its id. */
const answers = (notes: string): Beat => [["person", answer, notes], fixes(notes)];
const approved = (commit: Commit): Beat => [
  ["review", "approved", about(commit)],
  "deliver.ready " + commit,
];
const conflicts: Beat = [["deliver", "failed", { why: "conflict" }], fixes("conflict")];
const conflictsAgain: Beat = [["deliver", "failed", { why: "conflict" }]];
const landed: Happens = ["deliver", "landed", about("m1")];
const lands: Beat = [landed];
/** A new commit that passes, up to its review. */
const checked = (commit: Commit) => [isPushed(commit), passed(commit)];
/** Three commits in a row that fail in CI, each with its fix. */
const failThrice = (...commits: readonly [Commit, Commit, Commit]) =>
  commits.flatMap((commit) => [isPushed(commit), failed]);

const done = [{ _tag: "ending", name: "done", data: about("m1") }];
const stopped = [{ _tag: "ending", name: "stopped", data: {} }];

interface Row {
  readonly what: string;
  readonly beats: readonly Beat[];
  /** Everything the job itself said in the end. Nothing, for one that waits. */
  readonly told: readonly object[];
  /** What is behind `build_change`. Without it, the real script is. */
  readonly builder?: Land.Builder;
}

/** Plays beats one by one on a job. After each, the programs must have got exactly the requests of all beats so far. */
const player = (f: Desk) => {
  const expected: string[] = [];
  const play = Effect.fnUntraced(function* (life: Life, job: Job, beats: readonly Beat[]) {
    for (const [[who, what, data], then] of beats) {
      const before = f.calls().length;
      if (what === answer) {
        const line = f.fix(String(data));
        const { id } = yield* life.asks(line);
        expect(yield* life.type(line, "answer-" + before, id)).toMatchObject({ _tag: "accepted" });
      } else if (who === "person") yield* life.send(job, "answer-" + before, { _tag: what, data });
      else yield* f.say(life, job, who, what, data);
      if (then === waits) {
        yield* passes(60);
        expect(yield* life.told(job)).toEqual([]);
      } else {
        const requests = [then ?? []].flat();
        // A new request shows in memory. The job's journal grows with every beat and is slow to read. So where a request must come, only one look
        // in a hundred reads it, for a job that ended in its place.
        const often = requests.length ? 100 : 10;
        let looks = 1;
        yield* until(
          `an answer to ${who} ${what}`,
          Effect.suspend(() => {
            if (f.calls().length >= before + Math.max(requests.length, 1))
              return Effect.succeed(true);
            if (looks++ % often > 0) return Effect.succeed(undefined);
            return Effect.map(life.told(job), (all) => all.length > 0 || undefined);
          }),
        );
        expected.push(...requests);
      }
      expect(f.calls()).toEqual(expected);
    }
  });
  /** Long enough for the scripts to look at their steps twice more, so anything too much would show. */
  const rests = Effect.fnUntraced(function* (life: Life, job: Job, told: readonly object[]) {
    yield* passes(25);
    expect(f.calls()).toEqual(expected);
    expect(yield* life.told(job)).toEqual(told);
  });
  return { play, rests, expected };
};
/** Runs a law on a project where a person types this script. */
const onDeskOf =
  (script: Land.Typed, builder?: Land.Builder) =>
  <A, E, R>(law: (f: Desk) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      return yield* law(yield* desk(dir + "/project.db", script, builder));
    });
const onDesk = onDeskOf("land");
/** Plays one row on a new job. With `reopens`, the project is closed and opened again after every beat. */
const plays = (
  { beats, told, builder }: Row,
  { reopens, script = "land" }: { readonly reopens: boolean; readonly script?: Land.Typed },
) =>
  run(
    onDeskOf(
      script,
      builder,
    )((f) =>
      Effect.gen(function* () {
        const { play, rests } = player(f);
        let job: Job | undefined;
        for (const some of [...(reopens ? beats.map((beat) => [beat]) : [beats]), []])
          yield* Effect.scoped(
            Effect.gen(function* () {
              const life = yield* f.open;
              job ??= yield* f.start(life);
              yield* play(life, job, some);
              if (some.length === 0) yield* rests(life, job, told);
            }),
          );
      }),
    ),
  );

// Each row also shows that `land` passes the check of its file and of its start under the product's own limit: the stage prepares and types it
// as the product does, and passes no limit. Plants: a limit that the file, or only the start, is over.
//
// By hand, from the resume table of the plan. Plants, all of which the checker takes: `open` to `follow`, `check` or `done!`; `delivering` to
// `observe`, `check` or `done!`; `pushed` to `observe`, `follow` or `done!`; the planner and the builder swapped.
const resumes: readonly Row[] = [
  {
    what: "without a change, it plans, writes, checks, reviews and delivers",
    beats: [...written, isPushed("c1"), passed("c1"), approved("c1"), lands],
    told: done,
  },
  {
    what: "an open change without a check is checked, and never built again",
    beats: [
      ...found("open", "ci.observe c1"),
      [["ci", "unchecked", about("c1")], "ci.check c1"],
      passed("c1"),
      approved("c1"),
      lands,
    ],
    told: done,
  },
  {
    what: "an open change that passed goes to its review",
    beats: [...found("open", "ci.observe c1"), passed("c1"), approved("c1"), lands],
    told: done,
  },
  {
    what: "a queued change is only followed",
    beats: [...found("queued", "deliver.observe c1"), lands],
    told: done,
  },
  {
    what: "a merged change is only followed",
    beats: [...found("merged", "deliver.observe c1"), lands],
    told: done,
  },
  {
    what: "a closed change stops it",
    beats: [...pickedUp, [["change", "closed", { why: "closed without a merge" }]]],
    told: stopped,
  },
];
for (const row of resumes)
  it.effect(`L1 scenario: ${row.what}`, () => plays(row, { reopens: false }));

// Plants: `--reviewMaxAge 1min` in the line of `land` that starts its builder, and in the one that brings its reviewer.
it.effect(
  "L1 scenario: its builder and its reviewer get the review age that `@config` answers",
  () =>
    run(
      onDesk((f) =>
        Effect.gen(function* () {
          const life = yield* f.open;
          const job = yield* f.start(life);
          yield* player(f).play(life, job, [...written, ...checked("c1")]);
          expect(f.reviewAges).toEqual({ push: 5, review: 5 });
        }),
      ),
    ),
);

for (const { what, beats } of [
  { what: "L1 scenario: a reader that cannot tell", beats: pickedUp },
  { what: "L2a scenario: a builder that says nothing", beats: written },
])
  it.effect(`${what} is waited for, also after a restart`, () =>
    run(
      onDesk((f) =>
        Effect.gen(function* () {
          const { play, rests } = player(f);
          const job = yield* Effect.scoped(
            Effect.gen(function* () {
              const life = yield* f.open;
              const job = yield* f.start(life);
              yield* play(life, job, beats);
              yield* passes(60);
              yield* rests(life, job, []);
              return job;
            }),
          );
          const life = yield* f.open;
          yield* passes(60);
          yield* rests(life, job, []);
        }),
      ),
    ),
  );

it.effect("L2b scenario: only its own builder's receipt moves a job", () =>
  run(
    onDesk((f) =>
      Effect.gen(function* () {
        const { play, rests } = player(f);
        const life = yield* f.open;
        const job = yield* f.start(life);
        yield* play(life, job, written);
        const other = yield* f.otherBuilder(life);
        yield* f.otherPushes(life, other, ["c9"]);
        yield* passes(60);
        expect(yield* life.said("/packs/fabrika/work/build_change", other)).toMatchObject([
          { _tag: "event", name: "pushed", data: about("c9") },
        ]);
        yield* rests(life, job, []);
        const sent = yield* Effect.exit(
          life.send(job, "direct", { _tag: "pushed", data: about("c9") }),
        );
        expect(sent).toEqual(Exit.die("direct: refused"));
        yield* rests(life, job, []);
        yield* play(life, job, [isPushed("c1")]);
        yield* rests(life, job, []);
      }),
    ),
  ),
);

/** Up to the third request for changes, which waits. */
const waitsForAnswer: readonly Beat[] = [
  ...written,
  ...checked("c1"),
  changes("c1"),
  ...checked("c2"),
  changes("c2"),
  ...checked("c3"),
  changesWait("c3"),
];

// L4 and the long row of L3 run over a stand-in with the declaration of the real `build_change`, since the script itself is too slow for them
// until https://github.com/kamp-us/tea-fabrika/issues/4608 is done. This row holds the two together: `land` gets the same events from both, in
// the same order, and asks the same. Plants: a stand-in that says `stuck` once more; one whose second `pushed` has the commit of the first.
for (const builder of ["real", "declared"] as const)
  it.effect(
    `L3 scenario: \`land\` hears and asks the same with ${builder === "real" ? "the real `build_change`" : "the stand-in for it"}`,
    () =>
      run(
        onDeskOf(
          "land",
          builder,
        )((f) =>
          Effect.gen(function* () {
            const { play, rests } = player(f);
            const life = yield* f.open;
            const job = yield* f.start(life);
            yield* play(life, job, [
              ...written,
              isPushed("c1"),
              failed,
              retried,
              isPushed("c2"),
              failed,
              isStuck("tests"),
            ]);
            yield* rests(life, job, stopped);
            expect(yield* f.built(life, job)).toMatchObject([
              { _tag: "event", name: "pushed", data: about("c1") },
              { _tag: "event", name: "stuck", data: { why: "cut" } },
              { _tag: "event", name: "pushed", data: about("c2") },
              { _tag: "event", name: "stuck", data: { why: "tests" } },
              // `land` stopped, and its steps with it.
              { _tag: "ended", reason: { _tag: "shutdown" } },
            ]);
          }),
        ),
      ),
  );

// Plants, all of which the checker takes. Stuck: `max 2`, `-> stopped!`, `per @checks: changes`. CI: `max 2`, `max 4`, no `per`. Review:
// `max 1`, `max 3`, `then -> stopped!`. Merge: `max 2`, `-> stopped!`, `per @checks: changes`.
const limits: readonly Row[] = [
  {
    what: "L3a scenario: stuck twice gets one retry",
    beats: [...written, retried, isStuck("tests")],
    told: stopped,
  },
  {
    what: "L3a scenario: a push and a failed check between do not give the retry back",
    beats: [...written, retried, isPushed("c1"), failed, isStuck("tests")],
    told: stopped,
  },
  {
    what: "L3a scenario: a review round between does not give the retry back",
    beats: [...written, retried, ...checked("c1"), changes("c1"), isStuck("tests")],
    told: stopped,
  },
  {
    // What a picked up change gets today: the real `edit` never wrote in this job, so it cannot fix.
    what: "L3a scenario: a picked up change whose builder cannot fix ends, and does not hang",
    beats: [
      ...found("open", "ci.observe c1"),
      failed,
      isStuck("nothing", fixes("nothing")),
      isStuck("nothing"),
    ],
    told: stopped,
  },
  {
    what: "L3b scenario: the fourth failed check stops",
    beats: [...written, ...failThrice("c1", "c2", "c3"), isPushed("c4"), failsAgain],
    told: stopped,
  },
  {
    what: "L3b scenario: a review round gives three more fixes, and no fourth",
    // Eight pushes with a restart after every step: https://github.com/kamp-us/tea-fabrika/issues/4608
    builder: "declared",
    beats: [
      ...written,
      ...failThrice("c1", "c2", "c3"),
      ...checked("c4"),
      changes("c4"),
      ...failThrice("c5", "c6", "c7"),
      isPushed("c8"),
      failsAgain,
    ],
    told: stopped,
  },
  {
    what: "L3c scenario: the third request for changes waits, an answer buys one fix, and the fourth waits again",
    beats: [
      ...waitsForAnswer,
      answers("Keep the shortcut"),
      ...checked("c4"),
      changesWait("c4"),
      answers("Name it Help"),
    ],
    told: [],
  },
  {
    what: "L3d scenario: the second failed merge stops",
    beats: [
      ...written,
      ...checked("c1"),
      approved("c1"),
      conflicts,
      ...checked("c2"),
      approved("c2"),
      conflictsAgain,
    ],
    told: stopped,
  },
  {
    what: "L3d scenario: a review round between does not give the merge repair back",
    beats: [
      ...written,
      ...checked("c1"),
      approved("c1"),
      conflicts,
      ...checked("c2"),
      changes("c2"),
      ...checked("c3"),
      approved("c3"),
      conflictsAgain,
    ],
    told: stopped,
  },
];
for (const row of limits)
  it.effect(`${row.what}, with a restart after every step`, () => plays(row, { reopens: true }));

/** How many requests each program that costs something got. */
const spent = (f: Desk) => {
  const count = (request: string) =>
    f.calls().filter((call) => call.split(" ", 1)[0] === request).length;
  return {
    write: count("builder.write"),
    fix: count("builder.fix"),
    review: count("review.check"),
    ci: count("ci.check"),
    ready: count("deliver.ready"),
  };
};
// Plants: leave out the question's id; `max 3` on the review; take a second answer to a question that has one. Over the real `build_change` it
// takes more than the time of one law: https://github.com/kamp-us/tea-fabrika/issues/4608
it.effect(
  "L4 scenario: the simulated repair sequence asks for 13 fixes by itself, and one answer adds one fix and one review",
  () =>
    run(
      onDeskOf(
        "land",
        "declared",
      )((f) =>
        Effect.gen(function* () {
          const { play, rests, expected } = player(f);
          const job = yield* Effect.scoped(
            Effect.gen(function* () {
              const life = yield* f.open;
              const job = yield* f.start(life);
              yield* play(life, job, [
                ...written,
                retried,
                ...failThrice("c1", "c2", "c3"),
                ...checked("c4"),
                changes("c4"),
                ...failThrice("c5", "c6", "c7"),
                ...checked("c8"),
                changes("c8"),
                ...failThrice("c9", "c10", "c11"),
                ...checked("c12"),
                approved("c12"),
                conflicts,
                ...checked("c13"),
                changesWait("c13"),
              ]);
              return job;
            }),
          );
          // 1 stuck, 9 failed checks, 2 reviews and 1 failed merge.
          const waiting = { write: 1, fix: 13, review: 4, ci: 13, ready: 1 };
          expect(spent(f)).toEqual(waiting);

          const life = yield* f.open;
          yield* passes(60);
          yield* rests(life, job, []);
          expect(spent(f)).toEqual(waiting);

          const line = f.fix("Keep the shortcut");
          const { id } = yield* life.asks(line);
          const reply = yield* life.type(line, "answer", id);
          expect(reply).toMatchObject({ _tag: "accepted" });
          expect(yield* life.type(line, "answer", id)).toEqual(reply);
          expected.push(fixes("Keep the shortcut"));
          yield* rests(life, job, []);
          expect(spent(f)).toEqual({ ...waiting, fix: 14 });
          // One id at the prompt stands for one line. Under a new id, the question has its answer already, which `c13` was about.
          const other = f.fix("Remove the shortcut");
          expect(yield* life.type(other, "answer", id)).toMatchObject({
            _tag: "refused",
            fault: { code: "conflict" },
          });
          const late = `member answered @t7 fix for ${idOf("c13")}. Your notes weren't sent.`;
          for (const [n, again] of [line, other].entries())
            expect(yield* life.type(again, "late-" + n, id)).toMatchObject({
              _tag: "refused",
              fault: { code: "question", explanation: late },
            });
          yield* rests(life, job, []);
          expect(spent(f)).toEqual({ ...waiting, fix: 14 });

          yield* play(life, job, [...checked("c14"), approved("c14"), lands]);
          yield* rests(life, job, done);
          expect(spent(f)).toEqual({ write: 1, fix: 14, review: 5, ci: 14, ready: 2 });
        }),
      ),
    ),
);

// The project's own `check_after_land`, over the same steps. Every row expects the whole list of requests, so `c1` is checked once in all and
// the last request is the check of `m1`. Plants, which the checker takes: `@job: done` to `@after.observe` or `done!`; `@after: unchecked` to
// `done!`.
const landsThenChecks: readonly Beat[] = [
  ...written,
  ...checked("c1"),
  approved("c1"),
  [landed, "ci.check m1"],
];
const lastChecks: readonly Row[] = [
  {
    what: "a merge that passes its last check is done",
    beats: [...landsThenChecks, [["after", "passed", about("m1")]]],
    told: done,
  },
  {
    what: "a merge that fails its last check stops it",
    beats: [...landsThenChecks, [["after", "failed", { why: FAILURE }]]],
    told: stopped,
  },
  {
    what: "a canceled last check stops it",
    beats: [...landsThenChecks, [["after", "canceled", { account: null }]]],
    told: stopped,
  },
  {
    what: "a last check that never ran stops it",
    beats: [...landsThenChecks, [["after", "unchecked", about("m1")]]],
    told: stopped,
  },
  {
    what: "a `land` that stopped gets no last check",
    beats: [...pickedUp, [["change", "closed", { why: "closed without a merge" }]]],
    told: stopped,
  },
];
for (const row of lastChecks)
  it.effect(`L5 scenario: ${row.what}`, () =>
    plays(row, { reopens: false, script: "check_after_land" }),
  );

// The project's own `try_once`, over `build` and the same `build_change`. Each row expects the whole list of requests, so no planner, reviewer or
// delivery is ever asked. Plants, which the checker takes: `@builder: pushed` to `@ci.observe` or `checked!`; `@ci: unchecked` to `checked!`.
const builds: readonly Beat[] = [
  [["lookup", "found", { brief }], "reserve.take"],
  [["slot", "held", { brief }], "check_plan.check"],
  [["checked", "ready", { brief, plan }], "builder.write by @forge"],
];
const checkedOnce = [...builds, isPushed("c1")];
const tries: readonly Row[] = [
  {
    what: "a build that passes gives its commit",
    beats: [...checkedOnce, [["ci", "passed", about("c1")]]],
    told: [{ _tag: "ending", name: "checked", data: about("c1") }],
  },
  {
    what: "a build that fails stops it, and buys no fix",
    beats: [...checkedOnce, [["ci", "failed", { why: FAILURE }]]],
    told: stopped,
  },
  {
    what: "a canceled build stops it",
    beats: [...checkedOnce, [["ci", "canceled", { account: null }]]],
    told: stopped,
  },
  {
    what: "a build that never ran stops it",
    beats: [...checkedOnce, [["ci", "unchecked", about("c1")]]],
    told: stopped,
  },
  {
    what: "a builder that is stuck stops it, and gets no second try",
    beats: [...builds, isStuck("cut")],
    told: stopped,
  },
];
for (const row of tries)
  it.effect(`L9 scenario: ${row.what}`, () => plays(row, { reopens: false, script: "try_once" }));

it.effect("L6 scenario: `land` again after the merge only follows it", () =>
  run(
    onDesk((f) =>
      Effect.gen(function* () {
        const { play, rests } = player(f);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            const first = yield* f.start(life);
            yield* play(life, first, [...written, ...checked("c1"), approved("c1"), lands]);
            yield* rests(life, first, done);
          }),
        );
        const life = yield* f.open;
        const again = yield* f.start(life, "again");
        yield* play(life, again, [...found("merged", "deliver.observe c1"), lands]);
        yield* rests(life, again, done);
      }),
    ),
  ),
);

it.effect("L6 scenario: `land` again goes on with the change of a job that was stopped", () =>
  run(
    onDesk((f) =>
      Effect.gen(function* () {
        const { play, rests } = player(f);
        const life = yield* f.open;
        const first = yield* f.start(life);
        // The change reached the code host, and this job never heard of it.
        yield* play(life, first, written);
        yield* life.type("kill @t7 --yes", "kill");
        const [end] = yield* life.ends(first);
        expect(end).toMatchObject({ _tag: "ended", reason: { _tag: "killed" } });
        const again = yield* f.start(life, "again");
        yield* play(life, again, [
          ...found("open", "ci.observe c1"),
          passed("c1"),
          approved("c1"),
          lands,
        ]);
        yield* rests(life, again, done);
      }),
    ),
  ),
);

// Plants: type the first line with the question's id; in `forward`, hold what is typed to a waiting input in place of setting it aside.
it.effect("L3c scenario: notes without the question's id do not move a job that waits", () =>
  run(
    onDesk((f) =>
      Effect.gen(function* () {
        const { play, rests } = player(f);
        const life = yield* f.open;
        const job = yield* f.start(life);
        yield* play(life, job, waitsForAnswer);
        const line = f.fix("Keep the shortcut");
        const question = yield* life.asks(line);
        // Typed at the prompt, they only show the question again. Nothing is sent, so its sender hears of nothing later.
        expect(yield* life.type(line, "typed")).toMatchObject({
          _tag: "confirmationRequired",
          question,
        });
        yield* passes(60);
        yield* rests(life, job, []);
        const unsent = "@t7 fix waits for an answer. Nothing was sent.";
        expect(yield* life.notices).not.toContain(unsent);
        // Sent straight to the job, they reach its script. It sets them aside, and tells their sender.
        yield* life.send(job, "sent", { _tag: "fix", data: { notes: "Keep the shortcut" } });
        yield* passes(60);
        yield* rests(life, job, []);
        expect((yield* life.notices).filter((text) => text === unsent)).toHaveLength(1);
        // The same question is still open, and takes its answer.
        expect(yield* life.asks(line)).toEqual(question);
        yield* play(life, job, [answers("Keep the shortcut")]);
        yield* rests(life, job, []);
      }),
    ),
  ),
);

/** `c1` is in CI, and a person's notes make the builder push `c2`. No line of the script can compare the two. */
const replacedInCI: readonly Beat[] = [
  ...written,
  isPushed("c1"),
  sends("Use the short name"),
  isPushed("c2"),
];
const oldCommits: readonly Row[] = [
  {
    what: "a failure of the old one costs one fix, and leaves two of the three",
    beats: [
      ...replacedInCI,
      failed,
      isPushed("c3"),
      failed,
      isPushed("c4"),
      failed,
      isPushed("c5"),
      failsAgain,
    ],
    told: stopped,
  },
  {
    what: "a review of the old one costs one fix, and leaves one of the two",
    beats: [
      ...replacedInCI,
      passed("c1"),
      changes("c1"),
      ...checked("c3"),
      changes("c3"),
      ...checked("c4"),
      changesWait("c4"),
    ],
    told: [],
  },
  {
    what: "a canceled build of the old one stops the job",
    beats: [
      ...written,
      isPushed("c1"),
      sends("Use the short name"),
      [["ci", "canceled", { account: null }]],
    ],
    told: stopped,
  },
];
for (const row of oldCommits)
  it.effect(`L7 scenario: notes while a commit is in CI: ${row.what}`, () =>
    plays(row, { reopens: false }),
  );

// The real pack without `build_change`, as it was until ticket 3833 brought it. Plants: put a `build_change` script in its place;
// give `land` an argument that nobody knows.
it.effect("L8 scenario: without `build_change`, only `land` is unavailable", () =>
  run(
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      // With a builder beside it the same text loads, so a builder is all that it misses below.
      yield* desk(dir + "/whole.db");
      const { names, type, unloaded } = yield* withoutBuilder(dir + "/project.db", inject("pack"));
      expect(unloaded).toMatchObject({
        "/packs/fabrika/land": { _tag: "PackRefused", reason: "missing" },
      });
      const unavailable = {
        _tag: "refused",
        fault: { explanation: "This program is unavailable." },
      };
      expect(yield* type("from /packs/fabrika use land")).toMatchObject(unavailable);
      expect(
        yield* type("land --ticket 7 --planner @a --builder @a --reviewer @a as t7"),
      ).toMatchObject(unavailable);
      const refused: string[] = [];
      for (const { room, name } of names) {
        const reply = yield* type(`from ${room} use ${name}`);
        if (reply._tag !== "local") refused.push(`${room}/${name}`);
      }
      expect(refused).toEqual(["/packs/fabrika/land"]);
    }),
  ),
);
