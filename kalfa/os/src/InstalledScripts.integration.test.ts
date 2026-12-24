// Scripts of an installed project's packs, from the build to the end of a typed job (ticket 4561). The laws open a real project file through
// `prepare`, `setUp` and `openWith`, as `kalfa project serve` does. A law on the built command is in `RoomPrograms.integration.test.ts`.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Effect, Result, Schema } from "effect";

import {
  type Build,
  type Graph,
  lab,
  round,
  scriptOf,
  until,
  visit,
} from "./InstalledScripts.test-support.ts";
import type { Plan } from "./StartFile.ts";
import { draws } from "./Tree.test-support.ts";

type Lab = Effect.Success<ReturnType<typeof lab>>;
type Opened = Effect.Success<ReturnType<Lab["open"]>>;

const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
/** One to three scripts, each the first step of the one before it, with up to two more steps in each. */
const graphs = Arbitrary.schema(Schema.NonEmptyArray(upTo(2)).check(Schema.isMaxLength(3)));
/** Every step asks its host once, so this is how many asks a whole job makes. */
const asksIn = (graph: Graph) => graph.reduce((sum, passes) => sum + passes, 1);
const depth = { timeout: 240_000, arbitrary: { runs: runsFor({ fast: 6, full: 40 }) } };
const line = "script0 --words hi as job";

/** The member types the script's line at the desk, and `answers` of its asks are answered. */
const begin = Effect.fnUntraced(function* (f: Lab, answers: number, graph: Graph) {
  const p = yield* f.open({}, { member: true });
  f.answer(answers);
  expect(yield* p.line("from /packs/story use script0")).toMatchObject({ _tag: "local" });
  expect(yield* p.line(line)).toMatchObject({ _tag: "accepted" });
  yield* goOn(f, p, answers, graph);
  return (yield* p.jobs).find(({ program }) => program === "script0")!.id;
}, visit);
/** Waits until the job has asked one more than it may, or until it is over. Nobody types or sends anything. */
const goOn = Effect.fnUntraced(function* (f: Lab, p: Opened, most: number, graph: Graph) {
  const asked = asksIn(graph) + 1;
  yield* until(
    `${most} answers of ${asked}`,
    most < asksIn(graph)
      ? Effect.sync(() => new Set(f.calls.map(({ words }) => words)).size > most)
      : Effect.map(p.jobs, (jobs) => jobs.some((job) => job.program === "script0" && job.over)),
  );
});

/** Each step did its work once: it asked with one request id, whatever was cut, and saved one event. */
const once = (f: Lab, jobs: Effect.Success<Opened["jobs"]>, graph: Graph) => {
  // The words grow with each step, so they say which step asked.
  const steps = Arr.groupBy(f.calls, ({ words }) => words);
  expect(Object.keys(steps)).toEqual(
    Array.from({ length: asksIn(graph) }, (_, n) => "hi" + "-passed".repeat(n)),
  );
  for (const [words, calls] of Object.entries(steps))
    expect(new Set(calls.map(({ process, step }) => `${process} ${step}`)).size, words).toBe(1);
  expect(new Set(jobs.map(({ name }) => name)).size).toBe(jobs.length);
  expect(jobs.map(({ program }) => program).toSorted()).toEqual(
    [
      "say",
      ...graph.flatMap((passes, k) => [scriptOf(k), ...Array(passes).fill("pass")]),
    ].toSorted(),
  );
  for (const { program, events, over } of jobs)
    expect([program, events, over]).toEqual([program, 1, true]);
};

const Change = Schema.Struct({
  /** Which file of the pack the next build has otherwise. The last script, a step, and a program that no job uses are among them. */
  file: Schema.Literals(["script0", "script1", "script2", "say", "pass", "spare", "nothing"]),
  fault: Schema.Literals(["changed", "broken", "unread", "gone"]),
  /** How many asks get an answer while this build is open. The one that the last cut left is asked again at once, and the open does not wait. */
  answers: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
});

// S2. Plants: save a job with no list of what it uses; let a read of the installed rooms change with any program in
// them, as the project's saved rooms do. The fast depth can miss the second one.
it.effect.prop(
  "S2 property: a typed script job is held exactly while something in it differs, and goes on by itself with the same id and no work done twice",
  {
    ...draws,
    graph: graphs,
    first: Arbitrary.schema(upTo(3)),
    changes: Arbitrary.schema(Schema.Array(Change).check(Schema.isMaxLength(6))),
    /** The first script imports `spare` and has no step of it. Another version of it changes nothing for the job, and no version does. */
    idle: Arbitrary.schema(Schema.Boolean),
  },
  ({ graph, first, changes, idle, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, graph, idle);
      const all = asksIn(graph);
      let answered = Math.min(first, all);
      const id = yield* begin(f, first, graph);
      const uses = new Set<string>([
        ...graph.map((_, k) => scriptOf(k)),
        "say",
        ...(graph.some((passes) => passes > 0) ? ["pass"] : []),
      ]);
      for (const { file, fault, answers } of changes) {
        // Only a script can be there and not load.
        const unloads = fault === "broken" || fault === "unread";
        const kind = unloads && !file.startsWith("script") ? "changed" : fault;
        const build: Build = file === "nothing" ? {} : { [file]: kind };
        const needed = uses.has(file) || (idle && file === "spare" && kind === "gone");
        const held = needed && answered < all;
        yield* visit(
          Effect.gen(function* () {
            f.answer(answers);
            const before = f.calls.length;
            const p = yield* f.open(build);
            const found = yield* p.runner.availability();
            expect([found._tag, file, kind]).toEqual([held ? "waiting" : "ready", file, kind]);
            if (held) {
              if (found._tag === "waiting")
                expect(new Set(found.missing.map((one) => one.id))).toEqual(new Set([id]));
              for (let n = 0; n < 8; n++) yield* round;
              expect(f.calls.length).toBe(before);
            } else {
              answered = Math.min(answered + answers, all);
              yield* goOn(f, p, answered, graph);
            }
            expect((yield* p.jobs)[0]!.id).toBe(id);
          }),
        );
      }
      // Its own build is back. Nobody types or sends anything.
      f.answer(all);
      const p = yield* f.open();
      yield* goOn(f, p, all, graph);
      const jobs = yield* p.jobs;
      expect(jobs[0]!.id).toBe(id);
      once(f, jobs, graph);
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  depth,
);

// S8. Plants: save the version of a script that has a fault; refuse a row of the approved file about a script that was left out.
it.effect.prop(
  "S8 property: a script that a person corrected starts in a room at the next open, and a right that the file gives it never keeps the project shut",
  {
    ...draws,
    graph: graphs,
    which: Arbitrary.schema(upTo(2)),
    fault: Arbitrary.schema(Schema.Literals(["broken", "unread", "circle", "missing"])),
    given: Arbitrary.schema(Schema.Boolean),
  },
  ({ graph, which, fault, given, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, graph);
      const wrong = scriptOf(which % graph.length);
      const pusher = given ? { pusher: wrong } : {};
      yield* visit(
        Effect.gen(function* () {
          const p = yield* f.open({ [wrong]: fault }, pusher);
          expect([...p.prepared.installation.unloaded.keys()]).toContain("/packs/story/" + wrong);
        }),
      );
      f.answer(asksIn(graph));
      const p = yield* f.open({}, { member: true, ...pusher });
      expect(p.prepared.installation.unloaded.size).toBe(0);
      yield* p.line("from /packs/story use script0");
      expect(yield* p.line(line)).toMatchObject({ _tag: "accepted" });
      yield* goOn(f, p, asksIn(graph), graph);
      once(f, yield* p.jobs, graph);
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  depth,
);

const saved = (plan: Plan) => {
  const { args, version } = Result.getOrThrow(
    plan.spec(Process.Name.make("a"), "desk", { words: "a" }, []),
  );
  return { args, version };
};
/** The version of the first script in this build. */
const versionIn = ({ prepared: { installation } }: Opened) =>
  installation.versions.get(installation.entries.get("/packs/story/script0")!.program)!;
const startLines = Schema.Array(
  Schema.Literals([
    "from /packs/story use spare",
    "from /packs/story use script0",
    "summon spare as one",
    "summon spare as two",
    "summon script0 --words a as three",
    "summon nowhere as four",
    "// a note",
    "))",
  ]),
).check(Schema.isMaxLength(5));

// S3. Plant: put how many start files this process has read into each read of the installed rooms.
it.effect.prop(
  "S3 property: the scripts that load are the same whatever the start file says, and a job goes on under another start file",
  { ...draws, graph: graphs, one: Arbitrary.schema(startLines), two: Arbitrary.schema(startLines) },
  ({ graph, one, two, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, graph);
      const scripts = (p: Opened) => {
        const { entries, unloaded } = p.prepared.installation;
        const plans = [...entries].flatMap(([path, { plan }]) =>
          // What a job of this script would save: its text, its steps and the rooms it was read from.
          plan ? [[path, saved(plan)]] : [],
        );
        return { plans, unloaded: [...unloaded] };
      };
      const before = yield* visit(
        Effect.gen(function* () {
          const p = yield* f.open();
          yield* Effect.exit(p.startup.deploySource(one.join("\n")));
          return scripts(p);
        }),
      );
      expect(before.plans).toHaveLength(graph.length);
      const id = yield* begin(f, 0, graph);
      f.answer(asksIn(graph));
      const p = yield* f.open();
      yield* Effect.exit(p.startup.deploySource(two.join("\n")));
      expect(scripts(p)).toEqual(before);
      yield* until(
        "the end",
        Effect.map(p.jobs, (jobs) => jobs.some((job) => job.id === id && job.over)),
      );
      const jobs = yield* p.jobs;
      once(
        f,
        jobs.filter(({ program }) => program !== "spare"),
        graph,
      );
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  depth,
);

// Fixed: one line under two approved files. Plant: do not refuse a script's line that has no row.
it.effect(
  "S3 scenario: a refused start line for a script leaves nothing saved, so the very same line starts once the approved file has its row",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 1, order: false }, [1]);
      const source = "from /packs/story use script0\nsummon script0 --words a as one";
      const reason =
        "The project does not let story/script0 start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:story/script0', relation 'step_runner', object 'steps:story/script0'. Then run kalfa project configure again.";
      for (let n = 0; n < 2; n++)
        yield* visit(
          Effect.gen(function* () {
            const p = yield* f.open();
            expect(yield* p.startup.deploySource(source)).toMatchObject([
              { name: "one", status: "refused", reason },
            ]);
            expect(yield* p.jobs).toEqual([]);
          }),
        );
      const p = yield* f.open({}, { stepRunner: "script0" });
      expect(yield* p.startup.deploySource(source)).toMatchObject([
        { name: "one", status: "started" },
      ]);
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  60_000,
);

// Fixed: one script with one line. Plant: load a script that names a role. Then the line starts, and what its step says is lost (4561).
it.effect(
  "S3 scenario: a start line whose script sends only to a process it is lent is refused by this kalfa, which saves nothing of it and loses no event",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 1, order: false }, [0]);
      const p = yield* f.open({ script0: "lent" }, { stepRunner: "script0" });
      f.answer(1);
      const source = [
        "from /packs/story use script0, pass",
        "summon pass as board",
        "summon script0 --words a with { provider: @board } as one",
      ].join("\n");
      const reports = yield* p.startup.deploySource(source);
      for (let n = 0; n < 20; n++) yield* round;
      const why = p.prepared.installation.unloaded.get("/packs/story/script0");
      const reason = "Check the import or named summon.";
      expect({ why, reports, calls: f.calls, jobs: yield* p.jobs }).toMatchObject({
        why: { _tag: "role", role: "provider" },
        reports: [
          { number: 1, status: "refused", reason },
          { name: "board", status: "started" },
          { number: 3, status: "refused", reason },
        ],
        // Its step never ran, so it never said the word that would be lost.
        calls: [],
        jobs: [{ name: "board", events: 0 }],
      });
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  60_000,
);

// Fixed: one update of one script. The project's own tree keeps the version that the name had first (4237).
it.effect(
  "S3 scenario: the start file starts a script that an update changed, in its new version, and the script runs to its end",
  () =>
    Effect.gen(function* () {
      const graph: Graph = [1];
      const f = yield* lab({ id: 1, word: 1, order: false }, graph);
      const old = yield* visit(Effect.map(f.open(), (p) => versionIn(p)));
      f.answer(asksIn(graph));
      const p = yield* f.open({ script0: "changed" }, { stepRunner: "script0" });
      expect(versionIn(p)).not.toBe(old);
      const source = "from /packs/story use script0\nsummon script0 --words hi as one";
      expect(yield* p.startup.deploySource(source)).toMatchObject([
        { name: "one", status: "started", actual: { version: versionIn(p) } },
      ]);
      yield* goOn(f, p, asksIn(graph), graph);
      once(f, yield* p.jobs, graph);
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  60_000,
);

// S7. Plant: let every room say yes to `use` and to `run` in Access.ts. The runner, the host's guard and the send each ask, so one of them that does not
// is not enough to break this.
it.effect.prop(
  "S7 property: a job whose starter loses the job's room, or leaves the project, starts no later step until the right is back, and without it nobody starts one",
  {
    ...draws,
    graph: graphs,
    first: Arbitrary.schema(upTo(3)),
    way: Arbitrary.schema(Schema.Literals(["room", "project"])),
  },
  ({ graph: drawn, first: most, way, ...draw }) =>
    Effect.gen(function* () {
      // Two more steps, so that some step is always still to come.
      const graph: Graph = [drawn[0] + 2, ...drawn.slice(1)];
      const first = Math.min(most, asksIn(graph) - 3);
      const f = yield* lab(draw, graph);
      yield* begin(f, first, graph);
      if (way === "project")
        yield* visit(
          Effect.gen(function* () {
            f.answer(1);
            const p = yield* f.open();
            yield* goOn(f, p, first + 1, graph);
            yield* p.revoke;
          }),
        );
      const names = (jobs: Effect.Success<Opened["jobs"]>) => jobs.map(({ name }) => name);
      const words = () => new Set(f.calls.map(({ words }) => words)).size;
      const asked = words();
      yield* visit(
        Effect.gen(function* () {
          f.answer(asksIn(graph));
          const p = yield* f.open({}, { use: way === "project" });
          const before = names(yield* p.jobs);
          for (let n = 0; n < 40; n++) yield* round;
          expect(words()).toBe(asked);
          expect(names(yield* p.jobs)).toEqual(before);
        }),
      );
      if (way === "project") return;
      yield* visit(
        Effect.gen(function* () {
          const p = yield* f.open({}, { use: false, member: true });
          const before = names(yield* p.jobs);
          yield* p.line("from /packs/story use script0");
          expect(yield* p.line("script0 --words no as other")).toMatchObject({ _tag: "refused" });
          for (let n = 0; n < 8; n++) yield* round;
          expect(names(yield* p.jobs)).toEqual(before);
        }),
      );
      // The right is back, and the job goes on.
      const p = yield* f.open();
      yield* goOn(f, p, asksIn(graph), graph);
      once(f, yield* p.jobs, graph);
    }).pipe(visit, Effect.provide(NodeServices.layer)),
  depth,
);
