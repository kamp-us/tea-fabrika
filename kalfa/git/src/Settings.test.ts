import { expect, it } from "@effect/vitest";
import { Result, Schema, SchemaIssue } from "effect";

import { Limits } from "./Settings.ts";

it.each(["time", "remote", "kill", "stale"] as const)(
  "GDM1 format: git's %s duration check says the complete rule",
  (field) => {
    const result = Schema.decodeUnknownResult(Limits.fields[field])("0 seconds");

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      const { issues } = SchemaIssue.makeFormatterStandardSchemaV1()(result.failure.issue);

      expect(issues.map((issue) => issue.message)).toEqual([
        "Expected a number above zero, white space and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most 15 digits.",
      ]);
    }
  },
);
