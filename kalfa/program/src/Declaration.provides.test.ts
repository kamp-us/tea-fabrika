import { expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Result, Schema } from "effect";

import { read, watch } from "./Declaration.test-support.ts";
import { Program } from "./index.ts";
import type { Offer } from "./internal/declaration.ts";

const blank = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const check = { arbitrary: { runs: 40 } };
const word = Schema.String.check(Schema.isPattern(/^[a-z][a-z_]{1,8}$/u));
const Bad = Schema.Literals([
  "operation",
  "version",
  "input",
  "answer",
  "events",
  "repeated",
] as const);
const Draw = Schema.Struct({
  name: word,
  operations: Schema.Array(word).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  bad: Bad,
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
});

const offer = (operation: string, index: number) => ({
  operation,
  version: String(index + 1),
  input: Schema.Struct({ ticket: Schema.Int }),
  answer: Schema.String,
  events: { updated: Schema.Struct({ head: Schema.String }) },
});

const broken = (bad: typeof Bad.Type, valid: ReturnType<typeof offer>, first: unknown) => {
  switch (bad) {
    case "operation":
      return { ...valid, operation: "" };
    case "version":
      return { ...valid, version: "" };
    case "input":
      return { ...valid, input: "string" };
    case "answer":
      return { ...valid, answer: { type: "String" } };
    case "events":
      return { ...valid, events: [Schema.String] };
    case "repeated":
      return first;
  }
};

const refusal = (declaration: unknown) => {
  const inspected = Program.inspect(declaration as Program.Declaration);
  expect(Result.isFailure(inspected)).toBe(true);
  return Result.isFailure(inspected) ? inspected.failure : undefined;
};

it.prop(
  "P1 provides is checked, frozen and described, and absent leaves none behind",
  { draw: Arbitrary.schema(Draw) },
  ({ draw }) => {
    const offers = draw.operations.map(offer);
    const declaration = Program.make(draw.name, { ...blank, provides: offers });
    const described = Result.getOrThrow(Program.inspect(declaration));
    expect(described.provides).toEqual(
      offers.map(({ operation, version }) => ({
        operation,
        version,
        input: { type: "Struct", fields: { ticket: { type: "Int" } } },
        answer: { type: "String" },
        events: { updated: { type: "Struct", fields: { head: { type: "String" } } } },
      })),
    );
    expect(Object.isFrozen(declaration.provides)).toBe(true);
    for (const [i, kept] of declaration.provides!.entries()) {
      expect(Object.isFrozen(kept)).toBe(true);
      expect(kept.input).toBe(offers[i]!.input);
      expect(kept.answer).toBe(offers[i]!.answer);
      expect(kept.events.updated).toBe(offers[i]!.events.updated);
    }

    const absent = Program.make(draw.name, blank);
    expect(Object.hasOwn(Result.getOrThrow(Program.inspect(absent)), "provides")).toBe(false);
    expect(Object.hasOwn(absent, "provides")).toBe(false);

    // A need's contract object, with its role, path and age, is an offer as it is.
    const shared = Program.make(draw.name, { ...blank, provides: [watch] });
    expect(Result.getOrThrow(Program.inspect(shared)).provides).toEqual([
      expect.objectContaining({ operation: watch.operation, version: watch.version }),
    ]);
    expect(Object.keys(shared.provides![0]!).sort()).toEqual([
      "answer",
      "events",
      "input",
      "operation",
      "version",
    ]);
  },
  check,
);

it.prop(
  "P1 a bad offer or a repeated operation and version refuses with its path",
  { draw: Arbitrary.schema(Draw) },
  ({ draw }) => {
    const offers: unknown[] = draw.operations.map(offer);
    const at = Math.min(draw.at, offers.length);
    if (draw.bad === "repeated" && at === 0) offers.push(offers[0]);
    else offers.splice(at, 0, broken(draw.bad, offer("later", at), offers[0]));
    const index = draw.bad === "repeated" && at === 0 ? offers.length - 1 : at;
    const failure = refusal(Program.make(draw.name, { ...blank, provides: offers } as never));
    expect(failure?.reason).toBe("declaration");
    expect(failure?.path).toEqual(
      draw.bad === "repeated" ? ["provides", String(index)] : ["provides", String(index), draw.bad],
    );
    for (const value of [{}, "watch", [null]])
      expect(
        refusal(Program.make(draw.name, { ...blank, provides: value } as never))?.path[0],
      ).toBe("provides");
  },
  check,
);

// M1, the declaration. Plants: take any name; take an argument of any type; leave the minimum out of the description.
it.prop(
  "M1 an offer's minimum names a duration argument of the program, is kept and described, and any other one refuses with its path",
  { draw: Arbitrary.schema(Draw) },
  ({ draw }) => {
    const args = {
      every: Schema.Duration,
      least: Schema.optionalKey(Schema.Duration),
      count: Schema.Int,
      words: Schema.String.annotate({ identifier: "Duration" }),
    };
    const offers = draw.operations.map(offer);
    const at = draw.at % offers.length;
    const make = (minimum: unknown) =>
      Program.make(draw.name, {
        ...blank,
        args,
        provides: offers.map((one, index) => (index === at ? { ...one, minimum } : one)),
      } as never);
    for (const argument of ["every", "least"] as const) {
      const { provides } = Result.getOrThrow(Program.inspect(make({ argument })));
      expect(provides!.map((one) => one.minimum)).toEqual(
        offers.map((_, index) => (index === at ? { argument } : undefined)),
      );
      const kept = (make({ argument }) as Program.Declaration).provides![at]!;
      expect(kept.minimum).toEqual({ argument });
      expect(Object.isFrozen(kept.minimum)).toBe(true);
    }
    for (const wrong of ["nothing", "count", "words", "toString", "", undefined])
      expect(refusal(make({ argument: wrong })), String(wrong)).toMatchObject({
        reason: "declaration",
        path: ["provides", String(at), "minimum", "argument"],
      });
    for (const wrong of ["every", null, 60])
      expect(refusal(make(wrong))?.path.slice(0, 3)).toEqual(["provides", String(at), "minimum"]);
  },
  check,
);

it("P1 type: a need's contract object is an offer as it is", () => {
  expectTypeOf(read).toExtend<Offer>();
  expectTypeOf(watch).toExtend<Offer>();
  expectTypeOf(Program.make("both", { ...blank, provides: [watch] }).provides).toExtend<
    ReadonlyArray<Offer> | undefined
  >();
  // A declaration or a description written by hand needs no `provides`.
  const name = "hand";
  const declaration: Program.Declaration = { name, ...blank };
  const description: Program.Description = { name, ...blank };
  expect([declaration.provides, description.provides]).toEqual([undefined, undefined]);
});
