import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Duration, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { blank, endedAs, served, world } from "./Bindings.test-support.ts";
import { Script } from "./index.ts";
import { draws } from "./Tree.test-support.ts";

/** Where the outermost open role ends: at a step of that script, or at the project process the job was started with. */
type End = "step" | "project";
const role = (level: number, renamed: readonly boolean[]) => {
  const last = renamed.slice(0, level).lastIndexOf(true);
  return last < 0 ? "changes" : "x" + last;
};

/**
 * Scripts one inside the other, the leaf in level 0. Below the top, a level leaves its child's role open or renames it. The top
 * binds the role to its own step, or leaves or renames it for the project. Then `wrap` more scripts start the top one. Every
 * level has its own listener, so a wrong owner still finds a step.
 */
function nest(depth: number, wrap: number, end: End, renamed: readonly boolean[]) {
  const names = Array.from({ length: depth + wrap }, (_, i) => "level" + i);
  const files = names.map((name, i) => {
    const child = i === 0 ? "push" : names[i - 1]!;
    const own = i < depth && !(end === "step" && i === depth - 1) && renamed[i];
    const bound = end === "step" && i === depth - 1 ? "near" : own ? "x" + i : undefined;
    const lines = [
      ...(own ? ["use @x" + i] : []),
      "from . use listener, " + child,
      "listener as near",
      child + (bound ? " with { " + role(i, renamed) + ": @" + bound + " }" : "") + " as c",
      "inputs go c.go",
    ];
    return [name, lines.join("\n")] as const;
  });
  return {
    root: names.at(-1)!,
    files: Object.fromEntries(files),
    actors: Object.fromEntries(renamed.map((_, i) => ["x" + i, end])),
  };
}

const bit = Arbitrary.schema(Schema.Boolean);

// O10. Plant: pass the calling runner's id as a sibling entry's owner in `providerFor`, or the parent runner's id in the
// runner's own check, and a nested step end is red.
it.effect.prop(
  "O10 property: a leaf one to three scripts deep reaches exactly the step or the project process its role was bound to, through every rename",
  { ...draws, r0: bit, r1: bit, r2: bit },
  ({ r0, r1, r2, ...draw }) =>
    Effect.forEach(
      // Every depth and end in every run; the renames are drawn.
      [1, 2, 3].flatMap((depth) =>
        (["step", "project"] as const).map((end) => ({
          depth,
          end,
          wrap: +draw.order && 3 - depth,
        })),
      ),
      ({ depth, end, wrap }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const renamed = [r0, r1, r2];
            const f = yield* world(draw, { scripts: nest(depth, wrap, end, renamed) });
            const svc = yield* f.start("svc");
            const job = yield* f.launch(
              end === "step" ? [] : [{ _tag: "process", role: role(depth, renamed), to: svc }],
            );
            yield* job.submit({ _tag: "go", data: { n: draw.word } });
            let owner: string = job.to.id;
            for (let i = 0; i < wrap; i++)
              owner = (yield* f.child(Script.childName(owner as typeof job.to.id, 1))).id!;
            const near = Script.childName(owner as typeof job.to.id, 0);
            const expected =
              end === "step"
                ? { to: near, id: (yield* f.child(near)).id }
                : { to: "svc", id: svc.id };
            // The call, or how it went wrong: the leaf's failed call, or a runner that waits for a provider that is there.
            const answer = yield* Effect.raceFirst(
              Effect.map(f.called(1), (calls): unknown => calls),
              Effect.raceFirst(f.failure, Effect.as(f.stalled, "a runner waits")),
            );
            expect(answer, depth + " deep to a " + end).toEqual([{ ...expected, n: draw.word }]);
          }),
        ),
      { discard: true },
    ),
  { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 },
);

/** A project program of its own, serving `changes` or not. */
const project = (name: string, serves = true) => {
  const declaration = Program.make(name, { ...blank, provides: serves ? served : [] });
  const program = Result.getOrThrow(
    Program.bind({
      declaration,
      implementation: Program.implement(declaration, { inputs: {} }),
    }),
  );
  return { program, declared: [name, declaration] as const };
};
/** Two programs that serve and one that does not. */
const extras = [project("github"), project("mirror"), project("clock", false)];
const extra = {
  programs: extras.map((e) => e.program),
  declared: extras.map((e) => e.declared),
  services: Context.empty(),
};
/** `watch_request` as a script that says `use @changes` itself, or only the TypeScript program with the need. */
const callees = {
  script: { watch_request: "use @changes\nfrom . use push\ninputs go p.go\npush as p" },
  native: {},
};
const name = (callee: keyof typeof callees) => (callee === "script" ? "watch_request" : "push");
const kinds = ["script", "native"] as const;
const runs = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };

// O32. Plant: compare a step with the program the project's role names, and the job ends or its script is refused.
it.effect.prop(
  "O32 property: in a real run, one call reaches the step its caller chose for @changes, a program other than the project's, and the other call reaches the project's",
  draws,
  (draw) =>
    Effect.forEach(
      kinds,
      (callee) =>
        Effect.gen(function* () {
          const f = yield* world(draw, {
            scripts: {
              root: "caller",
              files: {
                ...callees[callee],
                caller: `from . use listener, ${name(callee)}
listener as sandbox
listener as other
${name(callee)} with { changes: @sandbox } as trial
${name(callee)} with { changes: @other } as second
${name(callee)} as normal
inputs one trial.go
       two second.go
       three normal.go`,
              },
              actors: { changes: "project" },
            },
          });
          const svc = yield* f.start("svc");
          const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
          const order = draw.order ? [0, 1, 2] : [2, 1, 0];
          for (const i of order)
            yield* job.submit({ _tag: ["one", "two", "three"][i]!, data: { n: i } });
          const calls = yield* Effect.raceFirst(
            f.called(3),
            Effect.map(f.released(job.to.name), () => "ended"),
          );
          expect(calls, callee).toHaveLength(3);
          expect(Object.fromEntries(f.calls.map((c) => [c.n, c.to]))).toEqual({
            0: job.step(0),
            1: job.step(1),
            2: "svc",
          });
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  runs,
);

// O33. Plants: check a nested script's saved process against its own project's program, or a replacement against anything but its operations.
it.effect.prop(
  "O33 property: in a real run, a call bound to the caller's own @github reaches it though it is another program or a newer version than the project's @changes, and so does a replacement that serves the operation, while one that does not makes the job wait",
  draws,
  (draw) =>
    Effect.forEach(
      kinds.flatMap((callee) => (["project", 0] as const).map((github) => ({ callee, github }))),
      ({ callee, github }) =>
        Effect.gen(function* () {
          const recheck = Duration.seconds(8);
          const f = yield* world(draw, {
            extra,
            recheck,
            wait: Duration.minutes(1),
            scripts: {
              root: "caller",
              files: {
                ...callees[callee],
                caller: `from . use ${name(callee)}
use @github
${name(callee)} with { changes: @github } as trial
inputs one trial.go`,
              },
              // The callee's own @changes is an older version of the project's listener.
              actors: { changes: "older", github },
            },
          });
          const first = yield* f.start("hub", github === "project" || extras[github]!.program);
          const job = yield* f.launch([{ _tag: "process", role: "github", to: first }]);
          const ask = Effect.fnUntraced(function* (n: number) {
            yield* job.submit({ _tag: "one", data: { n } });
          });
          const reached = Effect.fnUntraced(function* (n: number, id: string) {
            // Real time, for a call that should have come and did not.
            const late = Effect.promise(() => new Promise((done) => setTimeout(done, 10_000)));
            const calls = yield* Effect.raceFirst(f.called(n), Effect.as(late, []));
            expect(calls.at(-1), callee + github).toEqual({ to: "hub", id, n });
          });
          yield* ask(1);
          yield* reached(1, first.id);
          yield* f.stop(first.name);
          const newer = yield* f.start("hub", extras[1]!.program);
          yield* ask(2);
          yield* TestClock.adjust(recheck);
          yield* reached(2, newer.id);
          yield* f.stop(newer.name);
          yield* f.start("hub", extras[2]!.program);
          yield* ask(3);
          yield* f.blocked(job.to, 1);
          expect(f.calls).toHaveLength(2);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  runs,
);

// O40. Plants: refuse to prepare a script whose `use @role` the project does not name; ask a run for a program nobody named.
it.effect.prop(
  "O40 property: in a real run where the project names no @changes, one call reaches the step its caller chose and the other the caller's own @github, named by the project or only by the launch",
  draws,
  (draw) =>
    Effect.forEach(
      [{ github: "project" }, {}] as const,
      (actors) =>
        Effect.gen(function* () {
          const f = yield* world(draw, {
            scripts: {
              root: "caller",
              files: {
                ...callees.script,
                caller: `from . use listener, watch_request
use @github
listener as sandbox
watch_request with { changes: @sandbox } as trial
watch_request with { changes: @github } as normal
inputs one trial.go
       two normal.go`,
              },
              actors,
            },
          });
          const svc = yield* f.start("svc");
          const job = yield* f.launch([{ _tag: "process", role: "github", to: svc }]);
          yield* job.submit({ _tag: "one", data: { n: 0 } });
          yield* job.submit({ _tag: "two", data: { n: 1 } });
          const calls = yield* Effect.raceFirst(
            f.called(2),
            Effect.map(f.released(job.to.name), () => "ended"),
          );
          expect(calls).toHaveLength(2);
          expect(Object.fromEntries(f.calls.map((c) => [c.n, c.to]))).toEqual({
            0: job.step(0),
            1: "svc",
          });
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  runs,
);

// O41. Plant: start the steps of a job whose own `use @role` has no process.
it.effect.prop(
  "O41 property: a job whose use @changes neither the project nor its launch supplies ends with BindingRefused before any step starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, {
        scripts: { root: "watch_request", files: callees.script },
      });
      const job = yield* f.launch([]);
      const answer = yield* Effect.raceFirst(
        Effect.as(f.released(job.to.name), "ended"),
        Effect.as(f.child(job.step(0)), "started a step"),
      );
      expect(answer).toBe("ended");
      expect(yield* endedAs(f, job.to, "BindingRefused")).toBe(true);
    }).pipe(Effect.scoped),
  runs,
);
