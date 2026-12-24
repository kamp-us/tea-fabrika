// The laws of `push` and `check_push` as programs: what each hands to its host, what neither can ask for or say, and which lines a script can
// draw to and from them. What they say with the answer is proven where a host answers, in `fabrikalfa/app/src/Pushes.test.ts`.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Result, Schema, SchemaAST, Stream } from "effect";

import * as changerequest from "../changerequest.fab.ts";
import { CommitIds } from "../checks.ts";
import * as check from "./check_push.fab.ts";
import * as push from "./push.fab.ts";
import * as verify from "./verify.fab.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } };
const pushing = Result.getOrThrow(
  Program.bind({ declaration: push.declaration, implementation: push.implementation }),
);
const checking = Result.getOrThrow(
  Program.bind({ declaration: check.declaration, implementation: check.implementation }),
);

// Plant (P1): leave the check out of what the host is asked. Plant (C1): leave the commit out of it.
it.effect.prop(
  "P1 and C1 push and check_push ask their host once for each message, with all it said and its own id",
  {
    submit: Arbitrary.schema(push.declaration.inputs.submit),
    pushed: Arbitrary.schema(check.declaration.inputs.pushed),
    refused: Arbitrary.schema(check.declaration.inputs.refused),
    moved: Arbitrary.schema(check.declaration.inputs.moved),
    id: Program.DeliveryId,
  },
  ({ submit, pushed, refused, moved, id }) =>
    Effect.gen(function* () {
      const asked: unknown[] = [];
      const note = (input: object) =>
        Effect.sync(() => {
          asked.push(input);
        });
      yield* Stream.make(Program.deliver({ _tag: "submit", data: submit } as const, { id })).pipe(
        pushing({ reviewMaxAge: Duration.minutes(5) }),
        Stream.runDrain,
        Effect.provideService(push.Submit, { contract: push.submit, call: note }),
        Effect.provide(Journal.layerMemory),
      );
      for (const message of [
        { _tag: "pushed", data: pushed },
        { _tag: "refused", data: refused },
        { _tag: "moved", data: moved },
      ] as const)
        yield* Stream.make(Program.deliver(message, { id })).pipe(
          checking(),
          Stream.runDrain,
          Effect.provideService(check.Records, { contract: check.records, call: note }),
          Effect.provide(Journal.layerMemory),
        );
      const token = { tool: "check_push.look", id: expect.any(String) };
      expect(asked).toEqual([
        { ...submit, id, token: { tool: "push.submit", id: expect.any(String) } },
        { id, report: { _tag: "pushed", ...pushed }, seen: null, token },
        { id, report: { _tag: "refused", ...refused }, seen: null, token },
        { id, report: { _tag: "moved", ...moved }, seen: null, token },
      ]);
    }),
  depth,
);

/** Every part of a shape that a script holds to be more than its words, by the field that has it. */
const marked = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  const type = SchemaAST.toType(ast);
  if (SchemaAST.isObjects(type)) return type.propertySignatures.flatMap(({ type }) => marked(type));
  if (type.checks || type.annotations?.identifier) return [type];
  return SchemaAST.isArrays(type) ? type.rest.flatMap(marked) : [];
};
const fieldsOf = (schema: { readonly ast: SchemaAST.AST }) => {
  const type = SchemaAST.toType(schema.ast);
  return new Map(
    SchemaAST.isObjects(type)
      ? type.propertySignatures.map(({ name, type }) => [String(name), marked(type)] as const)
      : [],
  );
};
// Plant (P1): give push its own list that is never empty. Plant (C1): give a commit its own check in check_push.
it("P1 and C1 every part with a check that goes between the programs is the very same object on both sides", () => {
  const { inputs, events } = changerequest.declaration;
  for (const [what, from, to] of [
    ["verified", verify.declaration.events.verified, push.declaration.inputs.submit],
    ["propose", push.declaration.events.propose, inputs.propose],
    ["push", push.declaration.events.push, inputs.push],
    ["pushed", events.pushed, check.declaration.inputs.pushed],
    ["refused", events.refused, check.declaration.inputs.refused],
    ["moved", events.moved, check.declaration.inputs.moved],
  ] as const) {
    const theirs = fieldsOf(from);
    for (const [name, parts] of fieldsOf(to))
      if (theirs.has(name))
        parts.forEach((part, at) =>
          expect(part === theirs.get(name)![at], what + " " + name).toBe(true),
        );
  }
  expect(push.declaration.events.push.fields.commits).toBe(CommitIds);
});

// Plant (P3): let push make a plain list. Plant (P1): take actions for a report.
it.effect("P3 type: an empty push is no event, and neither program can touch a branch itself", () =>
  Effect.gen(function* () {
    const { push: event } = push.declaration.events;
    expectTypeOf<typeof event.Type.commits>().toEqualTypeOf<typeof CommitIds.Type>();
    const [some] = yield* Arbitrary.sampleEffect(Arbitrary.schema(event), { count: 1 });
    expect(Schema.is(event)(some)).toBe(true);
    expect(Schema.is(event)({ ...some, commits: [] })).toBe(false);
    const told = [push.declaration, check.declaration].map((declaration) =>
      Result.getOrThrow(Program.inspect(declaration)),
    );
    expect(told.map(({ needs }) => needs.map(({ operation }) => operation))).toEqual([
      ["push"],
      ["check_push"],
    ]);
    expect(
      told.map(({ inputs }) =>
        Object.entries(inputs)
          .map(([name, { actions }]) => [name, actions])
          .toSorted(),
      ),
    ).toEqual([
      [
        ["@submitted", []],
        ["submit", ["push"]],
      ],
      [
        ["@reported", []],
        ["moved", []],
        ["pushed", []],
        ["refused", []],
      ],
    ]);
  }),
);
