/**
 * Duration text: a length of time a setting holds as text, finite and above zero, such as `10 seconds`. It is one pattern, so the editor's JSON Schema writes it exactly, and every text it takes `Schema.DurationFromString` reads as finite and above zero.
 */
import { Schema } from "effect";

// The units Effect reads (its Duration.ts DURATION_REGEXP), but nanos, which take a whole number.
const UNITS = "micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// A whole number from 1, at most 15 digits from its first nonzero one. Leading zeros are allowed, as Effect allows them.
const WHOLE = String.raw`0*[1-9]\d{0,14}`;

// A number above zero and below one, with one to three places: 0.5, 0.05, 0.005.
const PART = String.raw`0+\.(?:[1-9]\d{0,2}|0[1-9]\d?|00[1-9])`;

// The `u` flag is what gives the pattern a JSON Schema form.
const PATTERN = new RegExp(
  String.raw`^(?:(?:${WHOLE}(?:\.\d{1,3})?|${PART})\s+(?:${UNITS})|${WHOLE}\s+nanos?)$`,
  "u",
);

const RULE =
  "a number above zero, white space and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most 15 digits";

/** Schema for a length of time a setting holds as text, finite and above zero. */
export const DurationText = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${RULE}.` }),
).annotate({
  title: "a length of time above zero",
  description: `Write it as text: ${RULE}.`,
});
