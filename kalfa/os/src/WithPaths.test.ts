import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Effect, Result, Schema } from "effect";

import { type Lent } from "./Bindings.ts";
import { world } from "./BorrowedLines.test-support.ts";
import { Script, Tree } from "./index.ts";
import { install, native, root, script } from "./Pack.test-support.ts";
import { scriptStart } from "./Script.ts";
import { depth, draws } from "./Tree.test-support.ts";

const make = (name: string) =>
  Program.make(name, {
    args: {},
    inputs: { apply: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
    events: { pushed: Schema.Struct({ commit: Schema.String }) },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
const edit = make("edit");
const room = "public";
const owner = Process.Id.make("00000000-0000-4000-8000-000000000001");
const process = (name: string, id: number, as: string): Lent => ({
  role: as,
  room,
  name: Process.Name.make(name),
  computer: Process.Place.make("local"),
  id: Process.Id.make("00000000-0000-4000-8000-" + String(id).padStart(12, "0")),
});
/** Install these scripts beside one native program, and prepare the one named `job` as an installed host does. */
const prepared = Effect.fnUntraced(function* (
  draw: Parameters<typeof install>[0],
  scripts: Readonly<Record<string, string>>,
) {
  const { pack, tree } = yield* install(draw, [
    native("edit", {
      declaration: edit,
      implementation: Program.implement(edit, { inputs: { apply: () => Effect.void } }),
    }),
    ...Object.entries(scripts).map(([name, source]) => script(name, source)),
  ]);
  return yield* Script.prepare(pack, root, "job").pipe(Effect.provideService(Tree, tree));
});
const code = (result: Result.Result<unknown, unknown>) =>
  Result.isFailure(result) ? (result.failure as { readonly code: string }).code : "opens";

// Plant: take the check of loops out where a script is loaded, or where a job is given its processes.
it.effect.prop(
  "F5 one step lent under two roles is one process to the called script's own launch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const inner = "use @a\nuse @b\n@a: synced -> @b.synced";
      const says = ["one", "two"].flatMap((step) =>
        ["synced", "failed", "answer", "closed"].map((word) => `@${step}: ${word} -> said`),
      );
      const calls = (b: string) => `from ./tickets use own_provider
from . use inner
own_provider as one
own_provider as two
inner with { a: @one, b: @${b} } as step
${says.join("\n")}`;
      const f = yield* world(draw, {
        inner,
        // Two processes make no loop.
        apart: calls("two"),
        given: "from . use inner\nuse @x\nuse @y\ninner with { a: @x, b: @y }",
      });
      const board = yield* f.serve("board", "provider");
      const other = yield* f.serve("other", "provider");
      const runs = Effect.fnUntraced(function* (line: string, slot: number) {
        const job = yield* f.start(line, { board, other });
        yield* f.child(job.id, slot);
        yield* f.still;
        expect(yield* f.over(job)).toBe(false);
      });
      yield* runs("apart as steps", 2);
      yield* runs("given with { x: @board, y: @other } as two", 0);
      expect(
        yield* f.type("given with { x: @board, y: @board } as one", { board, other }),
      ).toMatchObject({ _tag: "refused", fault: { code: "cycle" } });
      // The file alone says that one step is lent twice, so it never becomes a script that starts.
      const install = {
        inner: "use @a\nuse @b\n@a: pushed -> @b.apply { notes: commit }",
        job: `from . use edit, inner
edit as one
inner with { a: @one, b: @one } as step
@one: pushed -> seen`,
      };
      expect(yield* Effect.flip(prepared(draw, install))).toMatchObject({ code: "cycle" });
    }).pipe(Effect.scoped),
  { ...depth, timeout: 120_000 },
);

it.effect.prop(
  "F6 the limit that the prompt prints counts the process `with` chose",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const limit = 1 + (draw.id % 9);
      const caller = (count: number) => `from . use edit
inputs apply w.apply
edit as w
edit as s
@w: pushed -> pushed
@w: pushed -> @s.apply { notes: commit } max ${count} then -> seen
@s: pushed -> seen`;
      const plan = yield* prepared(draw, {
        chosen: caller(limit),
        usual: caller(limit + 3),
        reader: `from . use edit
use @a
edit as e
@a: pushed -> @a.apply { notes: commit } max 2 then -> @e.apply { notes: commit }
@e: pushed -> heard`,
        job: `from . use chosen, reader
chosen as c
reader with { a: @c } as r
@c: pushed -> pushed
@c: seen -> seen
@r: heard -> heard`,
      });
      const { check, contract } = scriptStart(plan.program)!;
      expect(contract.worstCase).toEqual({ _tag: "known", rounds: 2 + limit });
      // The prompt asks this before it prints the limit.
      expect(check({}, [])).toMatchObject({
        success: { worstCase: { _tag: "known", rounds: 2 + limit } },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 a role given to another compatible program is checked as that process, and one no edge can name is refused",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const plan = yield* prepared(draw, {
        inner: `from . use edit
use @changes
edit as e
@changes: pushed -> @e.apply { notes: commit }
@e: pushed -> heard`,
        job: `from . use inner
use @github
inner with { changes: @github } as i
@i: heard -> heard`,
      });
      const launch = (borrowed: readonly Lent[]) =>
        code(plan.spec(Process.Name.make("job"), room, {}, borrowed));
      expect(launch([process("github", 2, "github")])).toBe("opens");
      expect(launch([])).toBe("binding");
    }).pipe(Effect.scoped),
  depth,
);
