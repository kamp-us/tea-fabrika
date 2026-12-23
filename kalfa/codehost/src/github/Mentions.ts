/**
 * Text for GitHub that calls nobody. GitHub tells a person or a team when their name stands after an `@`, so an invisible character goes
 * between the two, and into each character reference that stands for an `@`. Reading takes the same characters out again, so any text comes
 * back as it was written.
 */

/** ZERO WIDTH SPACE. GitHub shows nothing for it. */
const BREAK = "\u200B";

/**
 * What follows the `&` of a reference to `@`: its number in either base, with any zeros, or its name. The semicolon does not count, since HTML
 * reads a number without one. A break may already stand there. No `@` or `&` is in it, so adding a break after either changes no other match.
 */
const REFERENCE = String.raw`${BREAK}*(?:#0*64(?!\d)|#[xX]0*40(?![\da-fA-F])|commat;)`;
const OPENING = new RegExp(`@|&(?=${REFERENCE})`, "gu");
const BROKEN = new RegExp(`(@|&(?=${REFERENCE}))${BREAK}`, "gu");

/** The text with one break more at each place that could call somebody. */
export const withoutMentions = (text: string): string => text.replaceAll(OPENING, `$&${BREAK}`);

/** The text that `withoutMentions` was given. In a text somebody else wrote it takes out a break only at those same places. */
export const asWritten = (text: string): string => text.replaceAll(BROKEN, "$1");
