import { CliOutput } from "effect/cli";

import { type Edit, graphemes } from "./Editor.ts";
import { lookBack, type Selection } from "./LookBack.ts";
import { safe, stuck, style } from "./Rows.ts";

const width = CliOutput.displayWidth;
function fit(parts: readonly string[], room: number, backwards = false) {
  let result = "";
  for (const part of parts) {
    const n = width(part);
    if (n > room) break;
    result = backwards ? part + result : result + part;
    room -= n;
  }
  return result;
}
const blank = { text: "", caret: "", under: 0, move: "" };
function prompt(label: string, { text, cursor, columns }: Edit, failed: boolean, pending: boolean) {
  if (columns < 3) return blank;
  const suffix = pending && columns > 14 ? " pending" : "";
  // A long label can take at most half the space left for the label and edit.
  const room = fit(graphemes(safe(label)), Math.floor((columns - 3 - width(suffix)) / 2));
  const prefix = room + "> ";
  const available = columns - 1 - width(prefix + suffix);
  const parts = graphemes(text).map(safe);
  const left = fit(parts.slice(0, cursor).reverse(), available - width(parts[cursor] ?? ""), true);
  const right = fit(parts.slice(cursor), available - width(left)) + suffix;
  return {
    text: style(prefix, failed ? stuck : undefined) + left + right,
    caret: prefix + left,
    under: width(graphemes(right)[0] ?? ""),
    move: width(right) ? "\x1b[" + width(right) + "D" : "",
  };
}

// Reflow may have moved the old caret below the first row of the edit.
// Nothing below that row belongs to the log.
function erase({ caret, under }: typeof blank, columns: number) {
  let row = 0,
    x = 0;
  for (const ch of graphemes(caret)) {
    const n = width(ch);
    if (x + n > columns) {
      row++;
      x = 0;
    }
    x += n;
  }
  // A letter under the caret can wrap even when the prefix fits exactly.
  if (x + under > columns) row++;
  return "\r" + (row ? "\x1b[" + row + "A" : "") + "\x1b[J";
}

const leave = "\x1b[?1049l";
const enter = "\x1b[?1049h";
export function screen(label: string, interactive: boolean, color: boolean) {
  const log: { display: string; selection?: Selection }[] = [];
  const look = lookBack(log);
  let shown = 0;
  let last = blank;
  let columns = 0;
  let history = false;
  let started = false;
  function paint(
    edit: Edit,
    failed: boolean,
    pending: boolean,
    closing: boolean,
    warning?: string,
  ) {
    if (!interactive) {
      const out = log
        .splice(0)
        .map((r) => r.display + "\n")
        .join("");
      return out;
    }
    if (!edit.columns || !edit.rows) return "";
    columns = edit.columns;
    let bytes = started ? "" : "\x1b[?2004h";
    started = true;
    if ("offset" in edit.focus) {
      if (!history) look.open(shown);
      bytes += history ? "" : enter;
      history = true;
      return bytes + "\x1b[H\x1b[J" + look.view(edit);
    }
    if (history) bytes += leave;
    history = false;
    bytes += erase(last, columns);
    for (const row of log.slice(shown)) if (row.display) bytes += row.display + "\r\n";
    shown = log.length;
    if (closing) {
      started = false;
      return bytes + "\x1b[?2004l";
    }
    last = prompt(warning ? warning + " " + label : label, edit, color && failed, pending);
    return bytes + last.text + last.move;
  }
  return {
    paint,
    look,
    append: (selection: Selection, display: string) => log.push({ selection, display }),
    remove: (id: string) => {
      for (const row of log)
        if (row.selection?.id === id) {
          row.display = "";
          delete row.selection;
        }
    },
    close: () => (started ? (history ? leave : "") + erase(last, columns) + "\x1b[?2004l" : ""),
  };
}
