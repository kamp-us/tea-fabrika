import type { Terminal } from "effect";

type Cell = { text: string; color: string };
/** `goesOn` says that the terminal itself carried this line over to the next one. */
type Line = { cells: Cell[]; goesOn: boolean };
type Page = { lines: Line[]; x: number; y: number };

const filler = /[\u115f\u1160\u3164\uffa0]/u;
const nothing = /^[\p{Mark}\p{Default_Ignorable_Code_Point}\u1161-\u11ff]$/u;
const double =
  /^[\p{Emoji_Presentation}\u1100-\u115e\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]$/u;
// Signs that some terminals draw two cells wide: emoji in their plain form, trigrams, tone marks and old scripts.
const sometimes =
  /^[\u302e\u302f\p{Emoji}\u2630-\u2637\ua960-\ua97c\u{17000}-\u{18cd5}\u{1d300}-\u{1d356}]$/u;
/** The fewest cells that a terminal gives a code point, and the most. */
const least = (char: string) =>
  filler.test(char) || nothing.test(char) ? 0 : double.test(char) ? 2 : 1;
const widest = (char: string) =>
  filler.test(char) || double.test(char) || (char > "\x7f" && sometimes.test(char)) ? 2 : 1;
/**
 * How a terminal draws a text, as pieces with the cells each takes. `joined` draws a joined character as one, and a
 * mark or a filler as nothing. `apart` draws every code point for itself, and gives each mark, vowel sign, joiner and
 * soft hyphen a cell of its own. Real terminals do either, or something between them.
 */
const drawing = {
  joined: (text: string) =>
    Array.from(new Intl.Segmenter().segment(text), ({ segment }) => {
      const [first = ""] = segment;
      const wide = /[\p{Emoji_Presentation}\ufe0f]/u.test(segment);
      return { text: segment, width: wide ? 2 : least(first) };
    }),
  apart: (text: string) => Array.from(text, (char) => ({ text: char, width: widest(char) })),
};
export type Drawing = keyof typeof drawing;
export const cellsOf = (text: string, how: Drawing = "joined") =>
  drawing[how](text).reduce((sum, { width }) => sum + width, 0);

const blank = (): Page => ({ lines: [{ cells: [], goesOn: false }], x: 0, y: 0 });
const words = (line: Line) => line.cells.map(({ text }) => text).join("");

/** A stand-in terminal: it wraps, scrolls, reflows and measures by itself, and never asks the product. */
export function monitor(size: Terminal.Size, how: Drawing, wrapping = true) {
  let main = blank();
  let over: Page | undefined;
  let color = "";
  const put = (page: Page, text: string, width: number) => {
    const line = page.lines[page.y]!;
    if (!width) {
      const under = line.cells[page.x - 1] ?? line.cells[0];
      if (under) under.text += text;
      else line.cells.push({ text, color });
      return;
    }
    if (page.x + width > size.columns) {
      if (!wrapping) page.x = Math.max(0, size.columns - width);
      else {
        line.goesOn = true;
        page.y++;
        page.x = 0;
        page.lines[page.y] = { cells: [], goesOn: false };
      }
    }
    const { cells } = page.lines[page.y]!;
    while (cells.length < page.x) cells.push({ text: " ", color: "" });
    cells[page.x++] = { text, color };
    if (width === 2) cells[page.x++] = { text: "", color };
  };
  // A window that changes its width wraps again what was carried over, and what is now too long.
  const reflow = (page: Page): Page => {
    const lines: Line[] = [];
    const caret = { x: 0, y: 0 };
    let cells: Cell[] = [];
    let at: number | undefined;
    for (const [i, line] of page.lines.entries()) {
      if (i === page.y) at = cells.length + page.x;
      cells.push(...line.cells);
      if (line.goesOn) continue;
      let from = 0;
      const cut = (to: number, goesOn: boolean) => {
        if (at !== undefined && at >= from) Object.assign(caret, { x: at - from, y: lines.length });
        lines.push({ cells: cells.slice(from, to), goesOn });
        from = to;
      };
      for (const [n, { text }] of cells.entries())
        if (text && n + (cells[n + 1]?.text === "" ? 2 : 1) - from > size.columns) cut(n, true);
      cut(cells.length, false);
      cells = [];
      at = undefined;
    }
    return { lines, ...caret };
  };
  const drawn = (page: Page) => page.lines.map(words);
  return {
    write: (bytes: string) => {
      for (const token of bytes.match(/\p{Cc}\[[\d;?]*[a-z]|\p{Cc}|\P{Cc}+/giu) ?? []) {
        const page = over ?? main;
        const n = Number(token.slice(2, -1)) || 1;
        if (token === "\x1b[?7l") wrapping = false;
        else if (token === "\x1b[?7h") wrapping = true;
        else if (token === "\x1b[?1049h") over = blank();
        else if (token === "\x1b[?1049l") over = undefined;
        else if (token === "\r") page.x = 0;
        else if (token === "\n") {
          page.y++;
          page.lines[page.y] ??= { cells: [], goesOn: false };
        } else if (/^\p{Cc}\[/u.test(token)) {
          if (token.endsWith("m")) color = token === "\x1b[0m" ? "" : token;
          if (token.endsWith("A")) page.y = Math.max(0, page.y - n);
          if (token.endsWith("C")) page.x = Math.min(size.columns - 1, page.x + n);
          if (token.endsWith("D")) page.x = Math.max(0, page.x - n);
          if (token.endsWith("H")) page.x = page.y = 0;
          if (token.endsWith("J")) {
            page.lines.splice(page.y + 1);
            const line = page.lines[page.y]!;
            line.cells.splice(page.x);
            line.goesOn = false;
          }
        } else if (!/^\p{Cc}/u.test(token))
          for (const { text, width } of drawing[how](token)) put(page, text, width);
      }
    },
    resize: (next: Terminal.Size) => {
      const same = next.columns === size.columns;
      size = next;
      if (!same) main = reflow(main);
      if (!same && over) over = reflow(over);
    },
    wrapping: () => wrapping,
    /** Every line since the start, spaces at their ends included. */
    log: () => drawn(main),
    /** The lines of the log, each with what the terminal carried over from it. */
    whole: () =>
      main.lines.map(words).reduce<string[]>((all, text, i) => {
        if (main.lines[i - 1]?.goesOn) all[all.length - 1] += text;
        else all.push(text);
        return all;
      }, []),
    colors: () => main.lines.map(({ cells }) => cells.map(({ color }) => color)),
    /** What a full-screen view left in the window, or nothing when none is open. */
    view: () => (over ? drawn(over).slice(-size.rows) : []),
  };
}
