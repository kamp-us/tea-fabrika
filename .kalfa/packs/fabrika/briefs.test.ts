// A program of the pack imports no other program, so each one that takes or gives a ticket's brief writes its shape again. This holds every
// copy alike, wherever a program declares it: an input, an event, an output or what it asks of its host.
import { expect, it } from "@effect/vitest";
import type { Program } from "@kalfa/program";
import { Effect, Schema, SchemaAST } from "effect";

/** Every native program of the pack, found by Vite in its folder, so that a new one is held too. */
const modules = Object.entries(
  import.meta.glob(["./**/*.fab.ts", "!**/node_modules/**", "!**/dist/**"]),
);

/** The type of every field called `brief` inside a schema. */
const briefsIn = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  if (SchemaAST.isObjects(ast))
    return ast.propertySignatures.flatMap(({ name, type }) =>
      name === "brief" ? [type] : briefsIn(type),
    );
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(briefsIn);
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].flatMap(briefsIn);
  return [];
};
/** Every schema in which a program says what it takes, gives or asks for. */
const schemasOf = ({ inputs, events, outputs, needs }: Program.Declaration) => [
  ...[inputs, events, outputs].flatMap((fields) => Object.values(fields)),
  ...needs.flatMap(({ contract: { input, answer, events } }) => [
    input,
    answer,
    ...Object.values(events),
  ]),
];

// Plant: drop `author` from one copy. The failure then shows that program apart from the others.
it.effect("every program that has a ticket's brief has the same one, down to its checks", () =>
  Effect.gen(function* () {
    /** The programs of each form of the brief that is found. */
    const forms = new Map<string, Set<string>>();
    for (const [path, load] of modules) {
      const { declaration } = yield* Effect.promise(load);
      for (const { ast } of schemasOf(declaration))
        for (const brief of briefsIn(SchemaAST.toType(ast))) {
          const form = JSON.stringify(Schema.toJsonSchemaDocument(Schema.make(brief)));
          const programs = forms.get(form) ?? new Set();
          forms.set(form, programs.add(path.slice("./".length, -".fab.ts".length)));
        }
    }
    const alike = [...forms.values()].map((programs) => [...programs].toSorted());
    expect(alike).toEqual([
      expect.arrayContaining([
        "tickets/assign_ticket",
        "tickets/read_ticket",
        "work/check_plan",
        "work/plan_work",
        "work/read_change_request",
        "work/reserve",
      ]),
    ]);
  }),
);
