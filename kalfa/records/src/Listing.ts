/**
 * The lines `kalfa records` and `kalfa records <kind>` print: a kind's line, `name<TAB>folder<TAB>prompt`, and a
 * record's line, `path<TAB>summary`, each field escaped so no text can break its line, add a field or rewrite a
 * terminal.
 */
import { Option } from "effect";

import type { RecordKind } from "./RecordKind.ts";
import type { Record } from "./Records.ts";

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
 * A kind's line in `kalfa records`: its name, its folder and its prompt.
 *
 * @category formatting
 */
export const kindLine = (kind: RecordKind): string => line([kind.name, kind.path, kind.prompt]);

/**
 * A record's line in `kalfa records <kind>`: its path and its summary, the summary empty when it has none.
 *
 * @category formatting
 */
export const recordLine = (record: Record): string =>
  line([record.path, Option.getOrElse(record.summary, () => "")]);
