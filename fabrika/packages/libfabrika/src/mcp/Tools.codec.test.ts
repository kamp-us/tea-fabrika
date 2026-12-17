// P25 slice 1, fabrika/: a tool's write decodes with the Msg's own closed JSON codec.
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as Programs from "../runtime/Program.ts";
import {
  closed,
  encoded,
  expectedMessage,
  type Form,
  Forms,
  jsonTrip,
  makeForm,
  options,
  PARTS,
  toolFor,
  validator,
  withoutTag,
} from "./Tools.test-support.ts";
import * as Tools from "./Tools.ts";

it.prop(
  "P2: a tool's wire message decodes to the same Msg update receives",
  { sample: Forms.Sent },
  ({ sample: { description, msg, value } }) => {
    const form = makeForm(description);
    expect(validator(toolFor(form, msg._tag).inputSchema)({ value })).toBe(true);
    const port = Programs.port(form.program, msg._tag);
    expect(Option.isSome(port)).toBe(true);

    if (Option.isSome(port)) {
      const fields = Schema.decodeUnknownResult(port.value, closed)(value);
      const expected = expectedMessage(form, encoded(form, msg));
      expect(Result.isSuccess(fields)).toBe(true);
      expect(Result.isSuccess(expected)).toBe(true);

      if (Result.isSuccess(fields) && Result.isSuccess(expected)) {
        expect(fields.success).toEqual(withoutTag(expected.success));
      }
    }

    const call = Tools.read([form.program], `drawn_${msg._tag}`, { value });
    expect(call._tag).toBe("write");

    if (Tools.Call.isAnyOf(["write"])(call)) {
      expect(call.program).toBe(form.program.name);
      const actual = expectedMessage(form, jsonTrip(call.m));
      const expected = expectedMessage(form, encoded(form, msg));
      expect(Result.isSuccess(actual)).toBe(true);
      expect(Result.isSuccess(expected)).toBe(true);

      if (Result.isSuccess(actual) && Result.isSuccess(expected)) {
        expect(actual.success).toEqual(expected.success);
      }
    }
  },
  options(300),
);

const oracle = (form: Form, key: string, value: unknown) => {
  if (!Predicate.isObject(value) || Array.isArray(value) || Object.hasOwn(value, "_tag")) {
    return false;
  }

  const result = expectedMessage(form, { ...value, _tag: key });

  return Result.isSuccess(result) && result.success._tag === key;
};

for (const part of PARTS) {
  it.prop(
    "P3: only the Msg's own closed JSON codec decides a write" +
      ` (part ${part} of ${PARTS.length})`,
    { sample: Forms.Outside },
    ({ sample: { description, key, value } }) => {
      const form = makeForm(description);
      const port = Programs.port(form.program, key);
      expect(Option.isSome(port)).toBe(true);

      if (Option.isSome(port)) {
        expect(Result.isSuccess(Schema.decodeUnknownResult(port.value, closed)(value))).toBe(
          oracle(form, key, value),
        );
      }

      const call = Tools.read([form.program], `drawn_${key}`, { value });
      expect(Tools.Call.isAnyOf(["write"])(call)).toBe(oracle(form, key, value));

      if (!Tools.Call.isAnyOf(["write"])(call)) {
        expect(call).toEqual({ _tag: "refused", reason: "bad_input" });
      }
    },
    options(100, part),
  );
}
