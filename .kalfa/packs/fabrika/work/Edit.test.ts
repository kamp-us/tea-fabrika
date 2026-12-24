// The laws of `edit` and `verify` as programs: what each hands to its host, and what neither can ask for. What they say with the answer is
// proven where a host answers, in `fabrikalfa/app/src/Edits.test.ts`.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Result, Schema, SchemaAST, Stream } from "effect";

import * as ci from "../ci.fab.ts";
import * as deliver from "../deliver.fab.ts";
import * as review from "../review.fab.ts";
import * as plan from "./check_plan.fab.ts";
import * as edit from "./edit.fab.ts";
import * as verify from "./verify.fab.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } };
const args = { ticket: 7, by: { name: "scribe" } };
const write = Result.getOrThrow(
  Program.bind({ declaration: edit.declaration, implementation: edit.implementation }),
);
const check = Result.getOrThrow(
  Program.bind({ declaration: verify.declaration, implementation: verify.implementation }),
);

// Plant (P1): leave the builder out of what the host is asked; leave the notes or the edit out of it.
it.effect.prop(
  "P1 edit and verify ask their host once for each request, with all it said and its own id",
  {
    data: Arbitrary.schema(edit.declaration.inputs.write),
    fix: Arbitrary.schema(Schema.Struct({ notes: Program.NonBlankString })),
    checked: Arbitrary.schema(verify.declaration.inputs.check),
    id: Program.DeliveryId,
  },
  ({ data, fix, checked, id }) =>
    Effect.gen(function* () {
      const asked: unknown[] = [];
      const note = (input: object) =>
        Effect.sync(() => {
          asked.push(input);
        });
      const later = Program.DeliveryId.make("fix");
      const messages = [
        () => Program.deliver({ _tag: "write", data } as const, { id }),
        // A fix needs an answer before it, whatever that says.
        () => {
          const { token } = asked[0] as typeof edit.write.input.Type;
          const cut = edit.edited.success.cases.stuck.make({ why: "cut" });
          return { _tag: "@edited", data: Tool.succeed(token, cut) } as const;
        },
        () => Program.deliver({ _tag: "fix", data: fix } as const, { id: later }),
      ];
      yield* Stream.fromIterable(messages).pipe(
        Stream.rechunk(1),
        Stream.map((message) => message()),
        write(args),
        Stream.runDrain,
        Effect.provideService(edit.Write, { contract: edit.write, call: note }),
        Effect.provide(Journal.layerMemory),
      );
      yield* Stream.make(Program.deliver({ _tag: "check", data: checked } as const, { id })).pipe(
        check(),
        Stream.runDrain,
        Effect.provideService(verify.Check, { contract: verify.check, call: note }),
        Effect.provide(Journal.layerMemory),
      );
      expect(asked).toEqual([
        {
          args,
          ask: { _tag: "write", ...data },
          id,
          token: { tool: "edit.write", id: expect.any(String) },
        },
        {
          args,
          ask: { _tag: "fix", ...fix },
          id: later,
          token: { tool: "edit.write", id: expect.any(String) },
        },
        { ...checked, id, token: { tool: "verify.check", id: expect.any(String) } },
      ]);
    }),
  depth,
);

// A program file imports only `@kalfa/program` and the pack's checks of a commit, so each writes the other shapes it shares by itself. Plant (P1): leave a field out of one of them.
it.effect(
  "P1 a ready plan goes into edit, and an accepted edit into verify, with nothing left out",
  () =>
    Effect.gen(function* () {
      expectTypeOf<typeof edit.declaration.inputs.write.Type>().toEqualTypeOf<
        typeof plan.check.events.ready.Type
      >();
      expectTypeOf<
        (typeof verify.declaration.inputs.check.Type)["edit"]
      >().toEqualTypeOf<edit.Edit>();
      // How many commits are new is for the room and the script. A check takes the edit alone, and a script leaves the number out.
      const { edit: made, ...rest } = edit.declaration.events.edited.fields;
      expect(Object.keys(rest)).toEqual(["made"]);
      const strict = { onExcessProperty: "error" } as const;
      const pairs = [
        [plan.check.events.ready, edit.declaration.inputs.write],
        [Schema.Struct({ edit: made }), verify.declaration.inputs.check],
      ] as const;
      for (const [from, to] of pairs)
        for (const [one, other] of [
          [from, to],
          [to, from],
        ] as const)
          for (const value of yield* Arbitrary.sampleEffect(Arbitrary.schema(one as typeof from), {
            count: runsFor({ fast: 10, full: 100 }),
          }))
            expect(
              Schema.decodeUnknownSync(Schema.toType(other as typeof from), strict)(value),
            ).toEqual(value);
    }),
);

/** Every part of a shape that a script holds to be more than its words: one with a check, a name or a brand. */
const marked = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  const type = SchemaAST.toType(ast);
  if (SchemaAST.isObjects(type)) return type.propertySignatures.flatMap(({ type }) => marked(type));
  if (SchemaAST.isArrays(type)) return type.rest.flatMap(marked);
  return type.checks || type.annotations?.identifier ? [type] : [];
};
// A script joins two programs only where each checked part is the very same schema object, so a copy of a check cannot be joined. Plant (P1):
// write the form of a commit as a pattern in each file.
it("P1 a script can join a ready plan to edit, and an accepted edit to verify", () => {
  for (const [from, to] of [
    [plan.check.events.ready, edit.declaration.inputs.write],
    [edit.declaration.events.edited, verify.declaration.inputs.check],
  ] as const) {
    const theirs = marked(from.ast);
    expect(theirs.length).toBeGreaterThan(0);
    expect(marked(to.ast).length).toBeGreaterThan(0);
    marked(to.ast).forEach((part, at) => expect(part === theirs[at], String(at)).toBe(true));
  }
});

// Each program checks its words in its own way, so a fix takes any text and `edit` itself refuses a blank one (F4). This pack may not import the
// script checker, which asks the same of these joins in `fabrikalfa/app/src/EditsRunner.integration.test.ts`. Plant (P1): put a check back on `notes`.
it("P1 a script can join the notes of a review, and the reason of each program that stops, to a fix", () => {
  const fix = edit.declaration.inputs.fix;
  expect(Object.keys(fix.fields)).toEqual(["notes"]);
  expect(SchemaAST.isString(SchemaAST.toType(fix.fields.notes.ast))).toBe(true);
  expect(marked(fix.ast)).toEqual([]);
  const texts = {
    "changes of review": review.declaration.events.changes.fields.notes,
    "stuck of review": review.declaration.events.stuck.fields.why,
    "stuck of edit": edit.declaration.events.stuck.fields.why,
    "failed of verify": verify.declaration.events.failed.fields.why,
    "failed of ci": ci.declaration.events.failed.fields.why,
    "failed of deliver": deliver.declaration.events.failed.fields.why,
  };
  for (const [name, { ast }] of Object.entries(texts)) {
    const type = SchemaAST.toType(ast);
    // A closed list of words is a union, and each of its words is text. A name or a brand would make a text more than its words.
    for (const each of SchemaAST.isUnion(type) ? type.types : [type]) {
      const text = SchemaAST.isLiteral(each)
        ? typeof each.literal === "string"
        : SchemaAST.isString(each);
      expect(text, name).toBe(true);
      expect([each.annotations?.identifier, each.annotations?.brands], name).toEqual([
        undefined,
        undefined,
      ]);
    }
  }
});

// Plant (P1): let the parent, or a commit, of an edit be any words, in one of the two files.
it.prop(
  "P1 an edit whose parent, or any of whose commits, is no full commit id is no edit, for edit and for verify",
  { edit: Arbitrary.schema(edit.Edit), text: Schema.String, at: Schema.Natural },
  ({ edit: made, text, at }) => {
    const id = "3f2a9c1".padEnd(40, "0");
    const commits = made.commits.map((each) => ({ ...each, commit: id }));
    const whole = { ...made, parent: id, commits };
    const shapes = {
      edited: Schema.is(edit.declaration.events.edited),
      check: Schema.is(verify.declaration.inputs.check),
      verified: Schema.is(verify.declaration.events.verified),
    };
    const other = [text, "words", id.slice(1), id + "0", id.toUpperCase(), " " + id, id + "\n"];
    for (const [name, is] of Object.entries(shapes)) {
      const takes = (edit: object) => is({ edit, made: 1, check: "c1" });
      expect(takes(whole), name).toBe(true);
      for (const bad of other) {
        const spoiled = commits.map((each, n) =>
          n === at % commits.length ? { ...each, commit: bad } : each,
        );
        expect(takes({ ...whole, parent: bad }), name + " parent " + bad).toBe(false);
        expect(takes({ ...whole, commits: spoiled }), name + " commit " + bad).toBe(false);
      }
    }
  },
  depth,
);

// Plant (P1): leave out the right to send a fix.
it.effect("P1 type: edit takes a write and a fix, and neither edit nor verify can push", () =>
  Effect.gen(function* () {
    const told = [edit.declaration, verify.declaration].map((declaration) =>
      Result.getOrThrow(Program.inspect(declaration)),
    );
    expect(told.map(({ needs }) => needs.map(({ operation }) => operation))).toEqual([
      ["write"],
      ["check"],
    ]);
    expect(told.map(({ inputs }) => Object.keys(inputs).toSorted())).toEqual([
      ["@edited", "fix", "write"],
      ["@verified", "check"],
    ]);
    // Nobody but the host may send the answer.
    for (const { inputs } of told)
      for (const [name, { actions }] of Object.entries(inputs))
        // A builder is paid for a write and for a fix, so both say `turn` as well.
        expect(actions, name).toEqual(
          name.startsWith("@") ? [] : name === "check" ? [name] : ["turn", name],
        );
    const [some] = yield* Arbitrary.sampleEffect(Arbitrary.schema(edit.Edit), { count: 1 });
    expect(Schema.is(edit.Edit)({ ...some, commits: [] })).toBe(false);
  }),
);
