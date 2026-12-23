import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Result, Schema } from "effect";

import type { Choices, Fault } from "./index.ts";

export const from = <const A extends readonly [string, ...string[]]>(...choices: A) =>
  Arbitrary.schema(Schema.Literals(choices));
export const integer = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
export const identifier = Arbitrary.map(
  Arbitrary.array(from("a", "b", "c", "d", "e", "f", "g", "h", "0", "1", "_"), { maxLength: 8 }),
  (chars) => "n" + chars.join(""),
);
export const gap = Arbitrary.map(
  Arbitrary.array(from(" ", "\t"), { minLength: 1, maxLength: 4 }),
  (parts) => parts.join(""),
);
export const ticket = integer(1, 99);
export const note = Arbitrary.map(
  Arbitrary.array(from("nope", "🌿", " -> ", " // ", ' " ', " \\ ", "as", "é"), { maxLength: 6 }),
  (parts) => parts.join(""),
);

/** `--yes` in every place among two other arguments, alone or in an unnamed start, with everything that can follow. */
export const yesPlaces = {
  gap,
  first: identifier,
  second: Arbitrary.map(identifier, (name) => "m" + name),
  place: integer(0, 2),
  tail: from("", "as job", "with { changes: @sandbox }", "with { changes: @sandbox } as job"),
  entry: from("prompt", "exec", "script"),
  value: ticket,
};
export const placed = (flags: readonly string[], place: number, gap: string, flag: string) =>
  flags.toSpliced(place, 0, flag).join(gap);

export const quote = (text: string) => JSON.stringify(text);
export const entries = ["prompt", "exec", "script"] as const;
export const checks = { arbitrary: { runs: runsFor({ fast: 30, full: 100 }) } };

export const success = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};

export const refusal = <A>(result: Result.Result<A, Fault>): Fault => {
  if (Result.isSuccess(result)) throw new Error("Expected a refusal");
  return result.failure;
};

export const declare = (
  name: string,
  args: Program.Declaration["args"] = {},
  inputs: Program.Declaration["args"] = {},
) =>
  Program.make(name, {
    args,
    inputs,
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });

export const choices = (
  programs: ReadonlyArray<Program.Declaration>,
  actors: ReadonlyArray<readonly [string, Program.Declaration]> = [],
  version = "1",
): Choices => ({
  programs: new Map(programs.map((declaration) => [declaration.name, { declaration, version }])),
  actors: new Map(actors.map(([name, declaration]) => [name, { declaration, version }])),
});
