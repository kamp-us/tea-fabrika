import { assert, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Result, Schema } from "effect";

import { EmptyTypes } from "./Errors.ts";
import { takeRaw } from "./Ledger.test-support.ts";
import { Ledger } from "./Ledger.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

const AFTER_MESSAGE = "after must be a revision, a whole number from 0";
const TYPES_MESSAGE = "types must be a list of names";

const defectMessage = (exit: Exit.Exit<unknown, unknown>): string => {
  assert(Exit.isFailure(exit), "the read does not succeed");
  expect(Cause.hasFails(exit.cause), "the read has no typed failure").toBe(false);
  const defect = Cause.findDefect(exit.cause);
  assert(
    Result.isSuccess(defect) && defect.success instanceof Error,
    "the read dies with an Error",
  );
  return defect.success.message;
};

it.effect.each([
  ["after as a string", { after: "after-marker" }, AFTER_MESSAGE],
  ["after as a null-prototype record", { after: Object.create(null) }, AFTER_MESSAGE],
  ["after as a Symbol", { after: Symbol("after-marker") }, AFTER_MESSAGE],
  ["types as a string", { after: 0, options: { types: "types-marker" } }, TYPES_MESSAGE],
  [
    "types as a null-prototype record",
    { after: 0, options: { types: Object.create(null) } },
    TYPES_MESSAGE,
  ],
  ["types as a Symbol", { after: 0, options: { types: Symbol("types-marker") } }, TYPES_MESSAGE],
  [
    "types with a Symbol item",
    { after: 0, options: { types: [Symbol("type-item-marker")] } },
    TYPES_MESSAGE,
  ],
] as const)("A4 supplement format: %s dies with a fixed message", ([, call, message]) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const exit = yield* Effect.exit(takeRaw(ledger, { stream: "sample", ...call }));
    expect(defectMessage(exit)).toBe(message);
  }).pipe(Effect.provide(MemoryLedger.layer())),
);

it.effect("A4 companion scenario: after wins and empty types still fails as EmptyTypes", () =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const call = { stream: "sample", after: "after-marker" };
    const afterOnly = yield* Effect.exit(takeRaw(ledger, call));
    const both = yield* Effect.exit(
      takeRaw(ledger, { ...call, options: { types: "types-marker" } }),
    );
    expect(defectMessage(both), "(p): both wrong gives the same message as after alone").toBe(
      defectMessage(afterOnly),
    );

    const empty = yield* Effect.exit(
      takeRaw(ledger, { stream: "sample", after: 0, options: { types: [] } }),
    );
    assert(Exit.isFailure(empty), "(e): empty types does not succeed");
    expect(Cause.hasDies(empty.cause), "(e): empty types is not a defect").toBe(false);
    const error = Cause.findErrorOption(empty.cause);
    assert(
      Option.isSome(error) && Schema.is(EmptyTypes)(error.value),
      "(e): empty types fails as EmptyTypes",
    );
    expect(error.value.message).toBe(new EmptyTypes({}).message);
  }).pipe(Effect.provide(MemoryLedger.layer())),
);
