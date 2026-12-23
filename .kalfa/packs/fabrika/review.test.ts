import { expect, expectTypeOf, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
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

const id = "3f2a9c1".padEnd(40, "0");
interface Found {
  /** From the event or input, as `edit.commits[].commit`. */
  readonly path: string;
  readonly ast: SchemaAST.AST;
}
/** What a schema keeps when it is copied, as it is to make its field optional. */
const coreOf = (ast: SchemaAST.AST): unknown =>
  SchemaAST.isObjects(ast) ? ast.propertySignatures : SchemaAST.isUnion(ast) ? ast.types : ast;
/**
 * Every check of a commit in a schema, however deep. A text is one when its field is called `commit`, when it is shown as one, or when it takes a
 * commit id and no other text of that length.
 */
const commitsIn = (
  ast: SchemaAST.AST,
  path = "",
  above: readonly unknown[] = [],
): readonly Found[] => {
  // A schema that holds itself was looked at where it came first.
  if (above.includes(coreOf(ast))) return [];
  const inside = (child: SchemaAST.AST, step = "") =>
    commitsIn(child, path + step, [...above, coreOf(ast)]);
  if (SchemaAST.resolveIdentifier(ast) === "commit") return [{ path, ast }];
  if (SchemaAST.isSuspend(ast)) return inside(ast.thunk());
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap((type) => inside(type));
  if (SchemaAST.isArrays(ast))
    return [...ast.elements, ...ast.rest].flatMap((item) => inside(item, "[]"));
  if (SchemaAST.isObjects(ast))
    return [
      ...ast.propertySignatures.flatMap(({ name, type }) => inside(type, "." + String(name))),
      ...ast.indexSignatures.flatMap(({ parameter, type }) => [
        ...inside(parameter, "{key}"),
        ...inside(type, "{}"),
      ]),
    ];
  if (SchemaAST.isDeclaration(ast)) return ast.typeParameters.flatMap((type) => inside(type));
  const is = Schema.is(Schema.make(ast));
  return (SchemaAST.isString(ast) && /\.commits?(?:\[\])*$/u.test(path)) ||
    (is(id) && !is("g".repeat(40)))
    ? [{ path, ast }]
    : [];
};
/** One check, and the same one where its field may be left out. */
const both = (schema: Schema.Top) => [schema.ast, Schema.optionalKey(schema).ast];
const sameCheck = both(Program.CommitId);
/** An input of plain text takes the commit of any program, and `verify_landing` has one. */
const taken = [...sameCheck, ...both(Schema.String)];
/** The commits of an event or input by their paths: those that fit any other program, and those that do not. */
const sorted = (kind: "inputs" | "events", schema: Schema.Top) => {
  const found = commitsIn(schema.ast);
  const fits = ({ ast }: Found) =>
    (kind === "inputs" ? taken : sameCheck).includes(SchemaAST.toType(ast));
  const paths = (some: readonly Found[]) => [...new Set(some.map(({ path }) => path.slice(1)))];
  return { shared: paths(found.filter(fits)), own: paths(found.filter((one) => !fits(one))) };
};

const pattern = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));
/** What a field can hold, whether it fits an event and an input of another program, and what its path adds. */
const leaves = [
  { schema: Program.CommitId, event: true, input: true, step: "" },
  { schema: pattern.annotate({ identifier: "commit" }), event: false, input: false, step: "" },
  { schema: pattern, event: false, input: false, step: "" },
  { schema: Schema.Struct({ commit: Schema.String }), event: false, input: true, step: ".commit" },
  {
    schema: Schema.Struct({ commit: Program.NonBlankString }),
    event: false,
    input: false,
    step: ".commit",
  },
] as const;
const other = Program.NonBlankString;
/** Each shape a schema can put around another, with what it adds to the path. */
const shapes = {
  record: (inner: Schema.Top) => [Schema.Struct({ other, inner }), ".inner"],
  optional: (inner: Schema.Top) => [Schema.Struct({ inner: Schema.optionalKey(inner) }), ".inner"],
  orUndefined: (inner: Schema.Top) => [Schema.Struct({ inner: Schema.optional(inner) }), ".inner"],
  nullable: (inner: Schema.Top) => [Schema.NullOr(inner), ""],
  union: (inner: Schema.Top) => [Schema.Union([Schema.Int, Schema.Struct({ other }), inner]), ""],
  tagged: (inner: Schema.Top) => [Schema.TaggedUnion({ none: {}, some: { inner } }), ".inner"],
  list: (inner: Schema.Top) => [Schema.Array(inner), "[]"],
  filled: (inner: Schema.Top) => [Schema.NonEmptyArray(inner), "[]"],
  tuple: (inner: Schema.Top) => [Schema.Tuple([other, inner]), "[]"],
  keyed: (inner: Schema.Top) => [Schema.Record(Schema.String, inner), "{}"],
  option: (inner: Schema.Top) => [Schema.Option(inner), ""],
  noted: (inner: Schema.Top) => [
    Schema.Struct({ inner }).annotate({ identifier: "noted" }),
    ".inner",
  ],
  lazy: (inner: Schema.Top) => [Schema.suspend(() => inner), ""],
  recursive: (inner: Schema.Top) => {
    const self: Schema.Top = Schema.Struct({
      next: Schema.NullOr(Schema.suspend(() => self)),
      inner,
    });
    return [self, ".inner"];
  },
  tree: (inner: Schema.Top) => {
    const self: Schema.Top = Schema.Union([
      Schema.Struct({ next: Schema.suspend(() => self) }),
      inner,
    ]);
    return [self, ""];
  },
} satisfies Record<string, (inner: Schema.Top) => readonly [Schema.Top, string]>;
const names = Object.keys(shapes) as readonly (keyof typeof shapes)[];
const around = (chain: readonly (keyof typeof shapes)[], leaf: (typeof leaves)[number]) =>
  chain.reduce<readonly [Schema.Top, string]>(
    ([schema, path], name) => {
      const [next, step] = shapes[name](schema);
      return [next, step + path];
    },
    [leaf.schema, leaf.step],
  );
const looksRight = (chain: readonly (keyof typeof shapes)[]) => {
  for (const leaf of leaves) {
    const [schema, path] = around(chain, leaf);
    const root = Schema.Struct({ other, at: schema });
    for (const [kind, fits] of [
      ["events", leaf.event],
      ["inputs", leaf.input],
    ] as const)
      expect(sorted(kind, root), [kind, leaves.indexOf(leaf), ...chain].join(" ")).toEqual(
        fits ? { shared: ["at" + path], own: [] } : { shared: [], own: ["at" + path] },
      );
  }
};

// Plants: leave out one of the shapes; look at one field of a record; count an own check as the shared one; stop no recursion.
it("V4 vector: the search finds a commit in each shape, and in each shape inside each other one", () => {
  looksRight([]);
  for (const inner of names) {
    looksRight([inner]);
    for (const outer of names) looksRight([inner, outer]);
  }
});
it.prop(
  "V4 the search finds a commit through any shapes in each other, and knows the shared check from a copy of it",
  {
    chain: Schema.Array(Schema.Literals(names)).check(Schema.isMinLength(3), Schema.isMaxLength(8)),
  },
  ({ chain }) => looksRight(chain),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 60, full: 600 }) } },
);

const modules = import.meta.glob(["./**/*.fab.ts", "!**/node_modules/**", "!**/dist/**"]);
// Plants: write the check of a commit again in `ci`, `review`, `deliver` or `read_change_request`, with the identifier or without it; put a copy
// in a record inside `stuck`.
// Two cases it counts as a fit are refused by the script checker, and no program has either: the shared check in an input's field that may be left
// out, and the shared check with a brand.
it.effect(
  "V4 a commit in any program's event fits any program's input, at any depth, since a script passes one on only between two uses of the very same check",
  () =>
    Effect.gen(function* () {
      const shared: string[] = [];
      const own: string[] = [];
      for (const [path, load] of Object.entries(modules)) {
        const { declaration } = yield* Effect.promise(load);
        for (const kind of ["inputs", "events"] as const)
          for (const [name, schema] of Object.entries(declaration[kind])) {
            // The answer of a program's own host. A script cannot name such an input.
            if (name.startsWith("@")) continue;
            const label = path.slice(2, -".fab.ts".length) + " " + name + " ";
            const found = sorted(kind, schema);
            shared.push(...found.shared.map((at) => label + at));
            own.push(...found.own.map((at) => label + at));
          }
      }
      // This list only shrinks.
      expect(own.toSorted()).toEqual([
        // The writer takes a base that is no commit id and answers `refused` (law A1 in the app's `Changes.integration.test.ts`), so that has to be
        // settled first. Until then no script can send its `pushed` on to `ci` or `review`.
        "changerequest moved expected",
        "changerequest moved found",
        "changerequest propose base",
        "changerequest push parent",
        "changerequest pushed commit",
        "changerequest refused head",
        // The listener takes a commit id of up to 64 characters (law LW21), and the shared check takes 40. No event of the pack holds a subject.
        "listener delivered touches.subject.commit",
        "listener watch subject.commit",
      ]);
      // The search really finds what scripts hand on today.
      expect(shared).toEqual(
        expect.arrayContaining([
          "changerequest propose commits[]",
          "changerequest push commits[]",
          "ci check commit",
          "ci passed commit",
          "deliver ready commit",
          "review approved commit",
          "review check commit",
          "tickets/verify_landing verify commit",
          "work/edit edited edit.commits[].commit",
          "work/edit edited edit.parent",
          "work/read_change_request merged commit",
          "work/read_change_request open commit",
          "work/read_change_request queued commit",
          "work/verify check edit.commits[].commit",
          "work/verify check edit.parent",
          "work/verify verified edit.commits[].commit",
          "work/verify verified edit.parent",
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
