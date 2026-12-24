import { CliOutput } from "effect/cli";

import { graphemes } from "./Editor.ts";

/** A row before it is laid out. Its text keeps its line breaks; every other control character is a code already. */
export interface Drawn {
  /** The time, the names and the sign, with two spaces behind it. */
  readonly head: string;
  readonly text: string;
}
/** One line on the screen, and which characters of its row it stands for, counted in code points. */
export interface Line {
  readonly text: string;
  readonly at: readonly number[];
}
type Part = { text: string; width: number; code: boolean };

// A row holds one control character, the line break. Any other one starts a color of its own.
const color = /([^\P{Cc}\n]\[[\d;]*m)/u;
const reset = "\x1b[0m";
// Signs that some terminals draw two cells wide though `displayWidth` says less: fillers, emoji in their plain form,
// trigrams, tone marks, old Hangul and other old scripts.
const wide =
  /[\u302a-\u302f\u115f\u1160\u2630-\u2637\u268a-\u268f\u3164\ua960-\ua97c\uffa0\p{Emoji}\u{16fe0}-\u{18dff}\u{1aff0}-\u{1affe}\u{1d300}-\u{1d376}\u{1f200}-\u{1f265}]/u;
/**
 * The most cells a terminal gives a character. Some draw a mark, a joiner or a soft hyphen in a cell of its own, so
 * each code point counts as one at least. A count that is too high breaks a line early and loses nothing.
 */
const most = (char: string) => {
  let sum = 0;
  for (const point of char)
    sum += point <= "~" ? 1 : wide.test(point) ? 2 : Math.max(1, CliOutput.displayWidth(point));
  return sum;
};
const plain = (text: string) =>
  text
    .split(color)
    .filter((_, i) => i % 2 === 0)
    .join("");
/** How many characters the lines of a row stand for. */
export const characters = ({ head, text }: Drawn) => Array.from(plain(head + text)).length;

/**
 * Break a row into lines for a window. Every line after the first starts with a bar: under the sign, or
 * further left when the head takes over half the window. Text with no head wears the bar on its first line too.
 */
export function layout({ head, text }: Drawn, columns: number): Line[] {
  // The bar stands where the sign is on a terminal that joins characters.
  const start = CliOutput.displayWidth(head);
  const bar = columns < 3 ? "" : columns < 8 ? "│" : "  │  ";
  const set = head && start <= columns / 2 ? " ".repeat(start - 3) + "│  " : bar;
  const indent = set.length;
  const room = columns - indent;
  // A character that is too wide for any line is drawn in its parts.
  const parts = [head, text].map((source) =>
    source.split(color).flatMap((token, i): Part | Part[] =>
      i % 2
        ? { text: token, width: 0, code: true }
        : graphemes(token)
            .flatMap((char) => (most(char) > room ? Array.from(char) : char))
            .map((text) => ({ text, width: most(text), code: false })),
    ),
  );
  const first = parts[0]!.length;
  const all = parts.flat();
  // The spaces at the end of a line of the text. Those that do not fit are not drawn, and start no line.
  const loose = new Set<Part>();
  let ending = true;
  for (const part of all.toReversed()) {
    if (part.code) continue;
    ending = part.text === "\n" || (ending && part.text === " ");
    if (ending) loose.add(part);
  }
  const word = (from: number) => {
    let width = 0;
    for (let i = from; i < all.length && width <= room; i++) {
      if (all[i]!.text === " " || all[i]!.text === "\n") break;
      width += all[i]!.width;
    }
    return width;
  };
  const lines: Line[] = [];
  let line = head ? "" : set;
  let used = head ? 0 : indent;
  let at: number[] = [];
  let style = "";
  let index = 0;
  // Whether the line holds a word already, and whether a space came last.
  let worded = false;
  let spaced = false;
  const cut = () => {
    lines.push({ text: line + (style && reset), at });
    line = set + style;
    used = indent;
    at = [];
    worded = spaced = false;
  };
  for (const [i, part] of all.entries()) {
    const { text: char, width, code } = part;
    if (code) {
      line += char;
      style = char === reset ? "" : char;
      continue;
    }
    const points = Array.from(char, () => index++);
    const space = char === " ";
    // The spaces that a text starts with are its indentation, also behind a head.
    if (space && i === first) worded = false;
    if (char === "\n" || (space && used + width > columns)) {
      at.push(...points);
      if (char === "\n" || !loose.has(part)) cut();
      continue;
    }
    // Only a single character that is wider than any line never appears.
    if (width > room) continue;
    if (!space && spaced && worded) {
      const whole = word(i);
      if (whole <= room && used > indent && used + whole > columns) cut();
    }
    if (used + width > columns) cut();
    line += char;
    used += width;
    at.push(...points);
    spaced = space;
    if (!space) worded = true;
  }
  cut();
  return lines;
}

/**
 * The bytes of some lines. Those of a row are written with the terminal's own wrapping off, so that the layout alone
 * says where a line ends. Lines with no `at` are not a row's, and the terminal may wrap them.
 */
export const print = (
  lines: readonly { readonly text: string; readonly at?: readonly number[] }[],
  end = "\r\n",
  codes = true,
) =>
  lines
    .map(
      ({ text, at }, i) =>
        (codes && !at !== !lines[i - 1]?.at ? (at ? "\x1b[?7l" : "\x1b[?7h") : "") +
        text +
        (codes && at && i === lines.length - 1 ? "\x1b[?7h" : ""),
    )
    .join(end);
