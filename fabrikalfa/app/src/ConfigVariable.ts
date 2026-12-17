import { Schema } from "effect";

import { resolve } from "../../../.github/ci/config-value.mjs";

export const target = {
  repository: Schema.Literal("kamp-us/tea-fabrika"),
  name: Schema.Literal("CI_CONFIG"),
};

export const Set = Schema.TaggedStruct("SetRepositoryVariable", {
  ...target,
  value: Schema.RedactedFromValue(Schema.String),
});

const encoder = new TextEncoder();

export const valid = (value: string): boolean =>
  encoder.encode(value).byteLength <= 48 * 1024 && resolve(value)._tag === "resolved";
