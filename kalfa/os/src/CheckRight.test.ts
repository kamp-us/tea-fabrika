// V13, the right's half: which program may publish its verdict as a check, by the reviewed rows alone.
import { expect, it } from "@effect/vitest";
import { RepositoryPath } from "@kalfa/codehost";
import { Arbitrary, Effect, Option, Schema } from "effect";

import { BranchSettings, mayCheck } from "./index.ts";
import { depth } from "./Publications.test-support.ts";

const repository = RepositoryPath.RepositoryPath.make("shop/tea");
const elsewhere = RepositoryPath.RepositoryPath.make("shop/teapot");
const oneOf = <const A extends string>(...all: readonly [A, ...A[]]) =>
  Arbitrary.schema(Schema.Literals(all));
const review = "/packs/fabrika/review";
const others = [
  "/packs/fabrika/changerequest",
  "/packs/fabrika/ci",
  "/packs/fabrika/deliver",
  "/packs/fabrika/work/review",
  "/packs/fabrika/work/edit",
  "/packs/other/review",
  "/packs/fabrika/review2",
  "/bin/review",
  "review",
] as const;
const rowsOf = {
  none: [],
  checker: [["program:fabrika/review", "checker", "checks:shop/tea"]],
  "another repository": [["program:fabrika/review", "checker", "checks:shop/teapot"]],
  "another program": [["program:fabrika/ci", "checker", "checks:shop/tea"]],
  "another right": [["program:fabrika/review", "queuer", "queue:shop/tea"]],
  "a push right": [["program:fabrika/review", "pusher", "branches:shop/tea/**"]],
} as const;

// Plants: let any program of the pack use the row; take the repository, or the program, from the row; read the first row alone.
it.effect.prop(
  "V13 property: only `review` may publish the check, and only by a reviewed row for this repository",
  {
    program: oneOf(review, review, ...others),
    first: oneOf(
      "none",
      "checker",
      "another repository",
      "another program",
      "another right",
      "a push right",
    ),
    second: oneOf("none", "checker", "another repository", "another program", "another right"),
  },
  ({ program, first, second }) =>
    Effect.gen(function* () {
      const relationships = yield* Effect.forEach(
        [...rowsOf[first], ...rowsOf[second]],
        ([subject, relation, object]) =>
          Schema.decodeUnknownEffect(
            BranchSettings.relationship(object.includes("teapot") ? elsewhere : repository),
          )({ subject, relation, object }),
      );
      const may = program === review && (first === "checker" || second === "checker");
      expect(Option.isSome(mayCheck(relationships, program, repository))).toBe(may);
    }),
  { arbitrary: { ...depth.arbitrary, runs: depth.arbitrary.runs * 40 } },
);

it.effect("V13 vector: a project's rows hold the right for its own repository only", () =>
  Effect.gen(function* () {
    const isRow = Schema.is(BranchSettings.relationship(repository));
    const row = { subject: "program:fabrika/review", relation: "checker" };
    expect(isRow({ ...row, object: "checks:shop/tea" })).toBe(true);
    for (const object of ["checks:shop/teapot", "checks:shop", "checks:*", "queue:shop/tea"])
      expect(isRow({ ...row, object }), object).toBe(false);
    expect(isRow({ ...row, subject: "human:a", object: "checks:shop/tea" })).toBe(false);
  }),
);
