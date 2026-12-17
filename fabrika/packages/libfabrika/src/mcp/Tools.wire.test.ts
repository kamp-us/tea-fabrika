// Ticket 888, Amendment A-Wire, fabrika/: a tool's call reaches update as the Msg a person sends.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { nodeExecution } from "../runtime/Execution.ts";
import * as Programs from "../runtime/Program.ts";
import * as Wire from "../runtime/WireTest.ts";
import { closed, jsonTrip, options, validator, withoutTag } from "./Tools.test-support.ts";
import * as Tools from "./Tools.ts";

// Ticket 888, Amendment A-Wire, fabrika/: one JSON codec at every boundary. These are the agent's half.
const wireTool = (program: Parameters<typeof Tools.list>[0][number], key: string) => {
  const result = Tools.list([program]);
  expect(Result.isSuccess(result), "the Wire program lists").toBe(true);

  if (Result.isFailure(result)) {
    throw new Error(`Listing failed: ${result.failure.reason} on ${result.failure.tool}`);
  }

  const tool = result.success.find((tool) => tool.name === `wire_${key}`);
  expect(tool, `wire_${key} is listed`).toBeDefined();

  return tool!;
};

/** Sends `value` to the Wire program's `key` tool and returns the one Msg `update` was handed. */
const throughTool = Effect.fn("throughTool")(function* (key: string, value: unknown) {
  const { program, taken } = Wire.make();
  expect(
    validator(wireTool(program, key).inputSchema)({ value }),
    "the listed schema accepts the value",
  ).toBe(true);
  const call = Tools.read([program], `wire_${key}`, { value });
  expect(call, "the call is a write").toMatchObject({ _tag: "write", program: program.name });

  if (!Tools.Call.isAnyOf(["write"])(call)) {
    return { m: undefined, taken };
  }

  expect(Schema.is(Schema.Json)(call.m), "m is JSON").toBe(true);
  const execution = nodeExecution(program);
  expect(yield* execution.admit(jsonTrip(call.m)), "admit").toBe(true);
  const start = yield* execution.init(null);
  expect(start._tag).toBe("stepped");

  if (Programs.Step.isAnyOf(["stepped"])(start)) {
    expect((yield* execution.step(start.model, jsonTrip(call.m)))._tag, "step").toBe("stepped");
  }

  expect(taken, "update is handed one Msg").toHaveLength(1);

  return { m: call.m, taken };
});

it.effect.prop(
  "W2: a tool call's m is the Msg's JSON form, the same letter a person sends, and update is handed an equal Msg",
  { sample: Wire.Sent, q: Wire.Asked },
  ({ sample, q }) =>
    Effect.gen(function* () {
      const same = Schema.toEquivalence(Wire.Msg);

      for (const x of [sample.drawn, sample.edge]) {
        const letter = Wire.letter(x);
        const { m, taken } = yield* throughTool(x._tag, withoutTag(letter));
        expect(m, "m equals the letter a person's window sends for the same Msg").toStrictEqual(
          letter,
        );

        for (const got of taken) {
          expect(same(got, x), "update takes a Msg equal to the one sent").toBe(true);
        }
      }

      const { program } = Wire.make();
      const value = Wire.asked(q);
      expect(
        validator(wireTool(program, "find").inputSchema)({ value }),
        "the read port accepts the value",
      ).toBe(true);
      const call = Tools.read([program], "wire_find", { value });
      expect(call, "the call is a query").toMatchObject({
        _tag: "query",
        program: program.name,
        name: "find",
      });

      if (Tools.Call.isAnyOf(["query"])(call)) {
        const back = Schema.decodeUnknownResult(
          Schema.toCodecJson(Wire.Query),
          closed,
        )(jsonTrip(call.query));
        expect(
          Result.isSuccess(back) && Schema.toEquivalence(Wire.Query)(back.success, q),
          "the query decodes with the port's JSON codec to an equal value",
        ).toBe(true);
      }
    }),
  options(300),
);

const probes: ReadonlyArray<
  readonly [name: string, value: Readonly<Record<string, string>>, expected: Wire.Msg]
> = [
  ["Schema.BigInt", { n: "123" }, Wire.Msg.cases.big.make({ n: 123n })],
  [
    "Schema.Uint8Array",
    { body: "AQID" },
    Wire.Msg.cases.bytes.make({ body: new Uint8Array([1, 2, 3]) }),
  ],
  [
    "Schema.Date",
    { at: "2026-11-12T16:47:00.000Z" },
    Wire.Msg.cases.date.make({ at: new Date("2026-11-12T16:47:00.000Z") }),
  ],
  ["Schema.Number NaN", { x: "NaN" }, Wire.Msg.cases.number.make({ x: Number.NaN })],
  ["Schema.Number Infinity", { x: "Infinity" }, Wire.Msg.cases.number.make({ x: Infinity })],
  ["Schema.Number -Infinity", { x: "-Infinity" }, Wire.Msg.cases.number.make({ x: -Infinity })],
];

for (const [name, value, expected] of probes) {
  // vector: each is one of review 5's four probes, kept by name so a regression points at its review.
  it.effect(`vector: W5 review 5's ${name} probe lists, is accepted and reaches update`, () =>
    Effect.gen(function* () {
      const { taken } = yield* throughTool(expected._tag, value);

      for (const got of taken) {
        expect(
          Schema.toEquivalence(Wire.Msg)(got, expected),
          `update takes ${name}'s own value`,
        ).toBe(true);
      }
    }),
  );
}
