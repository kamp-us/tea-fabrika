// Ticket 2989, kalfa/config: X10 of the approved plan (.kalfa/quests/config-schema-claim-PLAN.md), the type law of
// `JsonSchema.rule`. Only the compiler judges it: each `@ts-expect-error` is a line that must not compile, and a plant that
// lets it compile leaves the directive unused, which fails the typecheck. The lines are in a function never called, so
// this file runs under Vitest too with no call made at load.
//
// Plant: type the rule's annotations as `Schema.Annotations.Filter`: the `toJsonSchema`, `representation` and missing
// `expected` lines compile, so their directives are unused, red.
import { expect, expectTypeOf, it } from "@effect/vitest";
import type { SchemaAST } from "effect";

import * as JsonSchema from "./JsonSchema.ts";

const misuses = () => [
  JsonSchema.rule<string>(
    "string",
    { maxLength: 2 },
    // @ts-expect-error X10: a rule's form is its own, so no other form can be given
    { expected: "a short text", toJsonSchema: () => ({}) },
  ),
  JsonSchema.rule<string>(
    "string",
    { maxLength: 2 },
    // @ts-expect-error X10: nor a representation, which would let a hand form pass for Effect's own
    { expected: "a short text", representation: undefined },
  ),
  // @ts-expect-error X10: a rule says what it wants, so a refusal can name it
  JsonSchema.rule<string>("string", { maxLength: 2 }, {}),
  // @ts-expect-error X10: an integer is a number node with a check, never a rule's type
  JsonSchema.rule<number>("integer", { multipleOf: 2 }, { expected: "an even number" }),
];

it("X10 type: `JsonSchema.rule` takes one of the four node types, a form, and annotations that need `expected` and take no `toJsonSchema` or `representation`; it answers a filter of its type", () => {
  expect(misuses).toBeTypeOf("function");
  expectTypeOf<JsonSchema.Type>().toEqualTypeOf<"string" | "number" | "array" | "object">();
  expectTypeOf(JsonSchema.rule<string>).returns.toEqualTypeOf<SchemaAST.Filter<string>>();
});
