/**
 * What a repository path is: the name a host knows a repository by, such as `kamp-us/tea-fabrika`.
 *
 * **Details**
 *
 * A path has two parts or more, split by `/`. No part is empty, `.` or `..`, and no part holds a character a Permissions reference id refuses (any
 * character a regular expression's `\s` matches under the `u` flag, U+FEFF among them, `#` or `:`), a control character (Unicode category Cc, U+0080
 * to U+009F included) or a lone surrogate. So `repository:` and a path is always a Permissions reference. The text is never trimmed and keeps its
 * letter case: this package does not know that a host may read two cases as one repository, so it compares a path as exact text.
 */
import { Schema } from "effect";

// One part: no `/`, nothing `\s` matches, no `#` or `:` (what a Permissions reference id refuses), and no Cc control character. `\s` holds every
// White_Space character but U+0085, which is Cc.
const PART = String.raw`[^\s/:#\x00-\x1F\x7F-\x9F]+`;

// The whole path: two parts or more. The one rule, and the pattern a generated path is drawn from.
const SHAPE = new RegExp(`^${PART}(?:/${PART})+$`, "u");

// A lone surrogate has no UTF-8 bytes, and a negated class under `u` matches one. A pair is one code point and never matches.
const LONE_SURROGATE = /\p{Surrogate}/u;

const isPath = (text: string): boolean =>
  SHAPE.test(text) &&
  !LONE_SURROGATE.test(text) &&
  text.split("/").every((part) => part !== "." && part !== "..");

/**
 * Schema for a repository path, as the host writes it.
 *
 * @category models
 */
export const RepositoryPath = Schema.String.check(
  // The pattern is only a hint for generated values; the filter still decides.
  Schema.makeFilter(isPath, {
    title: "a repository path",
    arbitraryConstraint: { patterns: [SHAPE] },
  }),
).pipe(Schema.brand("@kalfa/codehost/RepositoryPath"));

export type RepositoryPath = typeof RepositoryPath.Type;
