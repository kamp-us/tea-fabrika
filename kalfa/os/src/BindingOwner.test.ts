import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { world } from "./Bindings.test-support.ts";
import { Script } from "./Script.ts";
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
