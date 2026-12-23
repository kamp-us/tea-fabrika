import { expect, expectTypeOf, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Result, Schema, SchemaAST } from "effect";

import * as review from "./review.fab.ts";

type Reviewed = typeof review.reviewed.success.Type;

// Plants: add a fourth event; make `by` text; let the host answer that it still waits; leave `metadata` out of the request.
it("V4 type: one input, the three events of the adopted list, and a host that can say only how a review ended", () => {
  const { args, events, inputs, needs, outputs, startup } = Result.getOrThrow(
    Program.inspect(review.declaration),
  );
  expect(args).toEqual({ by: { type: "ActorName" }, reviewMaxAge: { type: "Duration" } });
  expect(outputs).toEqual({});
  expect(startup).toEqual({ actions: [] });
  expect(
    Object.entries(inputs).map(([name, { actions, fields }]) => [name, actions, fields]),
  ).toEqual([
    ["check", ["turn", "publish"], { commit: { type: "commit" } }],
    ["@reviewed", [], expect.anything()],
  ]);
  expect(events).toMatchObject({
    approved: { fields: { commit: { type: "commit" } } },
    changes: { fields: { commit: { type: "commit" }, notes: { type: "String" } } },
    stuck: { fields: { why: { type: "String" } } },
  });
  expect(Object.keys(events).toSorted()).toEqual(["approved", "changes", "stuck"]);
  // A script checks the next commit in the same step, so no event ends it.
  for (const event of Object.values(events)) expect(event.final).toBeUndefined();
  expect(needs).toMatchObject([{ role: "work", path: [], operation: "review", version: "1" }]);
  expect(Object.keys(review.review.input.fields).toSorted()).toEqual([
    "args",
    "commit",
    "id",
    "metadata",
    "token",
  ]);
  expectTypeOf<typeof review.review.answer.Type>().toEqualTypeOf<void>();
  expectTypeOf<Reviewed["_tag"]>().toEqualTypeOf<"approved" | "changes" | "stuck">();
  expectTypeOf<Extract<Reviewed, { _tag: "stuck" }>["why"]>().toEqualTypeOf<
    | "author"
    | "unknown"
    | "agent"
    | "ticket"
    | "plan"
    | "newer"
    | "build"
    | "large"
    | "asker"
    | "payer"
    | "start"
    | "cut"
    | "stopped"
    | "unclear"
    | "changed"
    | "unpublished"
  >();
});

/** The fields a script can hand on, or fill, by name. */
const fieldsOf = (ast: SchemaAST.AST): readonly SchemaAST.PropertySignature[] =>
  SchemaAST.isUnion(ast)
    ? ast.types.flatMap(fieldsOf)
    : SchemaAST.isObjects(ast)
      ? ast.propertySignatures
      : [];
const partsOf = (ast: SchemaAST.AST): readonly SchemaAST.AST[] =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(partsOf) : [ast];
const id = "3f2a9c1".padEnd(40, "0");
/** A field holds a commit when it is called one, is shown as one, or takes a commit id and no other text of that length. */
const holdsCommit = (name: PropertyKey, ast: SchemaAST.AST) => {
  const is = Schema.is(Schema.make(ast));
  return (
    name === "commit" ||
    SchemaAST.resolveIdentifier(ast) === "commit" ||
    (is(id) && !is("g".repeat(40)))
  );
};
const modules = import.meta.glob(["./**/*.fab.ts", "!**/node_modules/**", "!**/dist/**"]);

// Plants: write the check of a commit again in `ci`, `review`, `deliver` or `read_change_request`, with the identifier or without it.
it.effect(
  "V4 a commit of any program's event fits any program's input, since a script passes one on only between two uses of the very same check",
  () =>
    Effect.gen(function* () {
      const shared: string[] = [];
      const own: string[] = [];
      for (const [path, load] of Object.entries(modules)) {
        const { declaration } = yield* Effect.promise(load);
        for (const kind of ["inputs", "events"] as const)
          for (const [name, { ast }] of Object.entries(declaration[kind]))
            for (const field of fieldsOf(ast))
              for (const part of partsOf(field.type))
                if (holdsCommit(field.name, part))
                  // An input of plain text takes the commit of any program, and `verify_landing` has one.
                  (part === Program.CommitId.ast ||
                  (kind === "inputs" && part === Schema.String.ast)
                    ? shared
                    : own
                  ).push([path.slice(2, -".fab.ts".length), name, String(field.name)].join(" "));
      }
      // This list only shrinks. The writer takes a base that is no commit id and answers `refused` (law A1 in the app's `Changes.integration.test.ts`),
      // so it needs that settled before it can share the check. Until then no script can send its `pushed` on to `ci` or `review`.
      expect(own.toSorted()).toEqual([
        "changerequest moved expected",
        "changerequest moved found",
        "changerequest propose base",
        "changerequest push parent",
        "changerequest pushed commit",
        "changerequest refused head",
      ]);
      // The search really finds what scripts hand on today.
      expect(shared).toEqual(
        expect.arrayContaining([
          "ci check commit",
          "ci passed commit",
          "deliver ready commit",
          "review approved commit",
          "review check commit",
          "tickets/verify_landing verify commit",
          "work/read_change_request merged commit",
          "work/read_change_request open commit",
          "work/read_change_request queued commit",
        ]),
      );
    }),
);

// Plants: take an empty list; take a blank note.
it("V4 vector: changes without a note, or with a blank one, are no answer and no event", () => {
  const commit = "3f2a9c1".padEnd(40, "0");
  const answer = Schema.is(review.reviewed.success);
  const event = Schema.is(review.declaration.events.changes);
  for (const [notes, valid] of [
    [["One."], true],
    [["One.", "Two."], true],
    [[], false],
    [["One.", " \n"], false],
  ] as const)
    expect(answer({ _tag: "changes", commit, notes }), JSON.stringify(notes)).toBe(valid);
  const one = "\n\n## Note\n\nOne.";
  for (const [notes, valid] of [
    ["1 note" + one, true],
    ["2 notes" + one + one, true],
    ["12 notes" + one, true],
    ["0 notes" + one, false],
    ["1 notes" + one, false],
    ["2 note" + one, false],
    ["2 notes and a secret" + one, false],
    ["\n2 notes" + one, false],
    ["2 notes\n\n", false],
    ["2 notes\n\nOne.", false],
    ["One.", false],
    ["", false],
  ] as const)
    expect(event({ commit, notes }), JSON.stringify(notes)).toBe(valid);
});
