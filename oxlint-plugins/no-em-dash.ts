// Decision 0097: the em dash character (U+2014) is refused in every file oxlint lints, and through
// tracked-text.ts in every other tracked text file. Write a comma, a colon or parentheses instead.
//
// What it reads: the file's source text as written, so a comment, a string, a template, JSX text and
// code all count, and an escape (`\u2014`, `\u{2014}`, a JSON `\u2014`) passes: a pattern that must
// match the character spells it that way. Each em dash is reported at its own line and column.
//
// The config may leave files out by glob, `["error", { "allow": ["patches/**"] }]`, matched against
// the path from the top of the repo with `node:path`'s `matchesGlob`. The list leaves out only this
// rule; `fabrika/no-home-path` keeps its own.
//
// no fixer: a comma, a colon or parentheses is a judgment about the sentence.
import type { CreateRule } from "@oxlint/plugins";
import { type Place, placesOf, textRule } from "./match.ts";

export const EM_DASH_MESSAGE = "Use commas, colons or parentheses, not em dashes.";

const EM_DASH = /\u2014/g;

/** Each em dash in the text, at its line and column. */
export const emDashes = (text: string): ReadonlyArray<Place> => placesOf(text, EM_DASH);

export const noEmDash: CreateRule = textRule(emDashes, EM_DASH_MESSAGE);
