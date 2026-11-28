/**
 * What a repository path is: the name a host knows a repository by, such as `kamp-us/tea-fabrika`.
 *
 * **Details**
 *
 * A path has two parts or more, split by `/`. No part is empty, `.` or `..`, and no part holds a White_Space character (a space, a no-break space, a line break), a control character (Unicode category Cc, U+0080 to U+009F included) or a lone surrogate. The text is never trimmed and keeps its letter case: this package does not know that a host may read two cases as one repository, so it compares a path as exact text.
 */
import { Schema } from "effect";

// A lone surrogate has no UTF-8 bytes. A pair is one code point and never matches.
const LONE_SURROGATE = /\p{Surrogate}/u;

// The Unicode White_Space property: the space, U+00A0, U+0085, U+2028, U+2029, U+3000 and the rest.
const WHITE_SPACE = /^\p{White_Space}$/u;

// A character no part may hold: every control character (Unicode category Cc: U+0000 to U+001F and U+007F to U+009F) and every White_Space character.
const isForbidden = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0;

  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || WHITE_SPACE.test(character);
};

const isPart = (part: string): boolean => part !== "" && part !== "." && part !== ".." && ![...part].some(isForbidden);

const isPath = (text: string): boolean => {
  const parts = text.split("/");

  return parts.length >= 2 && parts.every(isPart) && !LONE_SURROGATE.test(text);
};

/**
 * Schema for a repository path, as the host writes it.
 *
 * @category models
 */
export const RepositoryPath = Schema.String.check(Schema.makeFilter(isPath, { title: "a repository path" })).pipe(
  Schema.brand("@kalfa/codehost/RepositoryPath"),
);

export type RepositoryPath = typeof RepositoryPath.Type;
