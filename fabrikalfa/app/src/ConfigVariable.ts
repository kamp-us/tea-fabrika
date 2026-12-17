import { Schema } from "effect";

export const target = {
  repository: Schema.Literal("kamp-us/tea-fabrika"),
  name: Schema.Literal("CI_CONFIG"),
};

export const Set = Schema.TaggedStruct("SetRepositoryVariable", {
  ...target,
  value: Schema.RedactedFromValue(Schema.String),
});

const encoder = new TextEncoder();

/** GitHub's own limit for one variable, 48 KiB, counted in UTF-8 bytes. */
export const valid = (value: string): boolean => encoder.encode(value).byteLength <= 48 * 1024;
