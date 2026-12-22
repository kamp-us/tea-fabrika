import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Effect, Result, Schema } from "effect";

import { type Lent, sliceFor } from "./Bindings.ts";
import { Script, Tree } from "./index.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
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
const [edit, github] = [make("edit"), make("github")];
const room = "public";
const role = (declaration: Program.Declaration, at: number) => ({
  declaration,
  room,
  registration: root + "/" + declaration.name,
  version: version(at),
});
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
  actors: NonNullable<Parameters<typeof Script.prepare>[3]>,
  /** The one script the project names for role `a`. */
  given?: string,
) {
  const { pack, tree } = yield* install(draw, [
    native("edit", {
      declaration: edit,
      implementation: Program.implement(edit, { inputs: { apply: () => Effect.void } }),
    }),
    ...Object.entries(scripts).map(([name, source]) => script(name, source)),
  ]);
  const prepare = (name: string, by: typeof actors) =>
    Script.prepare(pack, root, name, by).pipe(Effect.provideService(Tree, tree));
  if (given === undefined) return yield* prepare("job", actors);
  const { declaration, paths, uses, registration, version } = yield* prepare(given, new Map());
  return yield* prepare(
    "job",
    new Map(actors).set("a", { declaration, paths, uses, registration, version, room }),
  );
});
const code = (result: Result.Result<unknown, unknown>) =>
  Result.isFailure(result) ? (result.failure as { readonly code: string }).code : "opens";

it.effect.prop(
  "F5 one step lent under two roles is one process to the called script's own launch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const plan = yield* prepared(
        draw,
        {
          inner: "use @a\nuse @b\n@a: pushed -> @b.apply { notes: commit }",
          job: `from . use edit, inner
edit as one
edit as two
inner with { a: @one, b: @two } as step
@one: pushed -> seen
@two: pushed -> seen`,
        },
        new Map([
          ["a", role(edit, 1)],
          ["b", role(edit, 1)],
        ]),
      );
      const child = plan.children[2]!;
      // What the runner hands the called script, by its own slice of this launch.
      const launch = (b: string) =>
        child.nested!(
          Script.childName(owner, 2),
          room,
          {},
          sliceFor(
            child.uses!,
            [
              { role: "a", actor: "one" },
              { role: "b", actor: b },
            ],
            plan.shape,
            owner,
            [],
          ),
        );
      // Two processes make no loop. What stops this start is the runner, which cannot deliver an arrow on a lent process.
      expect(code(launch("two"))).toBe("unsupported");
      expect(code(launch("one"))).toBe("cycle");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F6 the limit counts the process `with` chose, and is not printed for a job that cannot run",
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
      const plan = yield* prepared(
        draw,
        {
          chosen: caller(limit),
          usual: caller(limit + 3),
          reader: "use @a\n@a: pushed -> @a.apply { notes: commit } max 2 then -> heard",
          job: `from . use chosen, reader
chosen as c
reader with { a: @c } as r
@c: pushed -> pushed
@c: seen -> seen
@r: heard -> heard`,
        },
        new Map(),
        "usual",
      );
      const { check, contract } = scriptStart(plan.program)!;
      expect(contract.worstCase).toEqual({ _tag: "known", rounds: 2 + limit });
      // `with` can only change the limit through an arrow on its role, which the runner cannot deliver yet. The prompt asks this
      // before it prints the limit.
      expect(code(check({}, []))).toBe("unsupported");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 a role given to another compatible program is checked as that process, and one no edge can name is refused",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const plan = yield* prepared(
        draw,
        {
          inner: "use @changes\n@changes: pushed -> heard",
          job: `from . use inner
use @github
inner with { changes: @github } as i
@i: heard -> heard`,
        },
        new Map([
          ["changes", role(edit, 1)],
          ["github", role(github, 3)],
        ]),
      );
      const launch = (borrowed: readonly Lent[]) =>
        code(plan.spec(Process.Name.make("job"), room, {}, borrowed));
      // The program fits. What stops this start is the arrow, which the runner cannot deliver yet.
      expect(launch([process("github", 2, "github")])).toBe("unsupported");
      expect(launch([])).toBe("binding");
    }).pipe(Effect.scoped),
  depth,
);
