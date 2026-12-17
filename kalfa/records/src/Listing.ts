/**
 * The lines `kalfa records`, `kalfa records <kind>` and `kalfa records search` print: a kind's line,
 * `name<TAB>files<TAB>prompt`, a record's line, `path<TAB>summary`, and a search's group heading, hit line, deleted
 * line and `N more` line, each field escaped so no text can break its line, add a field or rewrite a terminal.
 */
import { Option } from "effect";

import type { RecordKind } from "./RecordKind.ts";
import type { Record } from "./Records.ts";
import type { Hit } from "./Search.ts";

// A control, format or surrogate character, U+2028, U+2029 and a backslash: the characters that could break a line or
// rewrite a terminal, and the one that undoes the escape. The rule `kalfa` prints a diagnostic by
// (`kalfa/cli/src/internal/print.ts`), which Records may not import.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029\\]/gu;

const SHORT: Readonly<{ [character: string]: string }> = {
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\f": "\\f",
  "\r": "\\r",
  "\\": "\\\\",
};

// One `\uXXXX` for each UTF-16 unit, so a character outside the first plane is two.
const unicode = (character: string): string =>
  Array.from(
    { length: character.length },
    (_, unit) => `\\u${character.charCodeAt(unit).toString(16).padStart(4, "0")}`,
  ).join("");

/**
 * Writes each control, format and surrogate character, U+2028, U+2029 and backslash as JSON writes it, so a field
 * holds no tab or line break and the escape can be undone.
 *
 * @category formatting
 */
export const escape = (text: string): string =>
  text.replace(UNSAFE, (character) => SHORT[character] ?? unicode(character));

const line = (fields: ReadonlyArray<string>): string => fields.map(escape).join("\t");

/**
 * A kind's line in `kalfa records`: its name, its folder or its globs joined by one space, and its prompt.
 *
 * @category formatting
 */
export const kindLine = (kind: RecordKind): string =>
  line([
    kind.name,
    kind.files._tag === "folder" ? kind.files.path : kind.files.globs.join(" "),
    kind.prompt,
  ]);

/**
 * A record's line in `kalfa records <kind>`: its path and its summary, the summary empty when it has none.
 *
 * @category formatting
 */
export const recordLine = (record: Record): string =>
  line([record.path, Option.getOrElse(record.summary, () => "")]);

/**
 * A search group's heading: `[<kind>]`, or `[deleted records]`, which no kind name can be, since a kind name has no
 * space.
 *
 * @category formatting
 */
export const headingLine = (name: string): string => `[${escape(name)}]`;

/**
 * A search hit's line: its path, its count and its summary, the summary empty when it has none.
 *
 * @category formatting
 */
export const hitLine = (hit: Hit): string =>
  line([hit.path, String(hit.count), Option.getOrElse(hit.summary, () => "")]);

/**
 * A deleted record's line: its path, the commit that deleted it, and the command that shows its last text.
 *
 * @category formatting
 */
export const deletedLine = (path: string, commit: string, show: string): string =>
  line([path, commit, show]);

/**
 * The line that ends a group cut short: how many lines it left out.
 *
 * @category formatting
 */
export const moreLine = (more: number): string => `${more} more`;
