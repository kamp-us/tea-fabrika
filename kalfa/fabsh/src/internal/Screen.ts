import { Hash } from "effect";
import { CliOutput } from "effect/cli";

import type { Preferences } from "./Completion.ts";
import { type Edit, graphemes } from "./Editor.ts";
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
// Keep both ends and a stable cue from the entire pin, even when a pending
// indicator or the history controls leave fewer columns.
function pin(id: string, space: number) {
  const text = safe(id);
  if (width(text) <= space) return text;
  const mark = (Hash.string(id) >>> 0).toString(36).padStart(7, "0");
  if (space <= mark.length + 2) return mark.slice(0, Math.max(0, space));
  const spare = space - mark.length - 2;
  const parts = graphemes(text);
  return (
    fit(parts, Math.floor(spare / 2)) +
    "~" +
    mark +
    "~" +
    fit(parts.reverse(), Math.ceil(spare / 2), true)
  );
}
const blank = { above: "", text: "", caret: "", under: 0, move: "" };
function prompt(
  label: string,
  destination: string,
  { text, cursor, columns }: Edit,
  failed: boolean,
  pending: boolean,
) {
  if (columns < 3) return blank;
  const suffix = pending && columns > 14 ? " pending" : "";
  // A long label can take at most half the space left for the label and edit.
  const space = Math.floor((columns - 3 - width(suffix)) / 2);
  const room = destination ? pin(destination, space) : fit(graphemes(safe(label)), space);
  const prefix = room + "> ";
  const available = columns - 1 - width(prefix + suffix);
  const parts = graphemes(text).map(safe);
  const left = fit(parts.slice(0, cursor).reverse(), available - width(parts[cursor] ?? ""), true);
  const right = fit(parts.slice(cursor), available - width(left)) + suffix;
  return {
    above: "",
    text: style(prefix, failed ? stuck : undefined) + left + right,
    caret: prefix + left,
    under: width(graphemes(right)[0] ?? ""),
    move: width(right) ? "\x1b[" + width(right) + "D" : "",
  };
}

// Reflow may have moved the old caret below the first row of the edit.
// Nothing below that row belongs to the log.
function erase({ caret, under, above }: typeof blank, columns: number, held: readonly string[]) {
  let row = held.reduce(
      (n, line) => n + Math.max(1, Math.ceil(width(line) / columns)),
      Math.ceil(width(above) / columns),
    ),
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
export function screen(label: string, interactive: boolean, color: boolean, destination = "") {
  const log: { id: string; text: string; transient: boolean; question: boolean }[] = [];
  let held: readonly string[] = [];
  const deferred: typeof log = [];
  let shown = 0;
  let last = blank;
  let columns = 0;
  let history = false;
  let started = false;
  function header({ rows, columns }: Edit, joined?: boolean) {
    if (joined === undefined) return [];
    return [
      columns > 20
        ? "Posting in " + pin(destination, columns - width("Posting in "))
        : pin(destination, columns),
      fit(graphemes(joined ? "Joined for updates   l Leave" : "j Join for updates"), columns),
      fit(graphemes("h Read history   Esc Return"), columns),
    ].slice(0, Math.max(0, rows - 1));
  }
  let adopted: string | undefined;
  // A local edit can leave the checked lines where they are. Any change
  // to their layout or the log requires a fresh display from the writer.
  const retains = (edit: Edit, lines: readonly string[]) =>
    !history &&
    edit.columns === columns &&
    shown === log.length &&
    !deferred.length &&
    held.length === lines.length &&
    held.every((line, i) => lines[i] === line);
  function paint(
    edit: Edit,
    failed: boolean,
    pending: boolean,
    closing: boolean,
    place: (typeof Preferences.Type)["place"],
    list: string,
    questions: readonly string[],
    guess?: { suffix: string; label: string },
    joined?: boolean,
    retain = false,
    detail?: string | undefined,
  ) {
    adopted = undefined;
    if (!interactive) {
      const out = log
        .splice(0)
        .map((r) => r.text + "\n")
        .join("");
      return out;
    }
    if (!edit.columns || !edit.rows) return "";
    columns = edit.columns;
    let bytes = started ? "" : "\x1b[?2004h";
    started = true;
    if (detail && !closing) {
      bytes += history ? "" : enter;
      history = true;
      return bytes + "\x1b[H\x1b[J" + detail;
    }
    if ("offset" in edit.focus) {
      const from = Math.max(0, shown - 1 - edit.focus.offset);
      const controls = header(edit, joined);
      const lines = log
        .slice(0, Math.min(shown, from + 1))
        .filter((r) => r.text)
        .slice(-Math.max(1, edit.rows - controls.length));
      bytes += history ? "" : enter;
      history = true;
      return bytes + "\x1b[H\x1b[J" + [...controls, ...lines.map((r) => r.text)].join("\r\n");
    }
    if (history) bytes += leave;
    history = false;
    bytes += erase(last, columns, retain ? [] : held);
    const over = place === "over" && list && !closing;
    if (!over) for (const row of deferred.splice(0)) if (row.text) bytes += row.text + "\r\n";
    for (const row of log.slice(shown)) {
      if (over && row.question) deferred.push(row);
      else if (row.text) bytes += row.text + "\r\n";
      if (row.transient) row.text = "";
    }
    shown = log.length;
    if (closing) {
      started = false;
      return bytes + "\x1b[?2004l";
    }
    held = questions;
    if (!retain) for (const line of held) bytes += line + "\r\n";
    last = prompt(label, destination, edit, color && failed, pending);
    let space = edit.columns - 1 - width(last.text);
    const after = (value: string) => {
      last.text += value;
      last.move += "\x1b[" + width(value) + "D";
      space -= width(value);
    };
    if (guess) {
      const value = " › " + safe(guess.suffix);
      if (width(value + guess.label) <= space) {
        adopted = guess.suffix;
        after((color ? "\x1b[2m" + value + "\x1b[0m" : value) + guess.label);
      }
    }
    if (!list || !last.text) return bytes + last.text + last.move;
    const inline = place === "inline" || edit.rows === 1;
    const names = fit(graphemes(safe(list)), inline ? space - 2 : edit.columns - 1);
    if (inline) {
      if (names) after("  " + names);
    } else if (place === "below") {
      return bytes + last.text + "\r\n" + names + "\r\x1b[1A\x1b[" + width(last.caret) + "C";
    } else {
      last.above = names;
      bytes += names + "\r\n";
    }
    return bytes + last.text + last.move;
  }
  return {
    paint,
    retains,
    historyRows: (edit: Edit, joined?: boolean) => edit.rows - header(edit, joined).length,
    shownGuess: () => adopted,
    append: (id: string, text: string, question = false, transient = false) =>
      log.push({ id, text, question, transient }),
    remove: (id: string) => {
      for (const row of log) if (row.id === id) row.text = "";
    },
    close: () =>
      started ? (history ? leave : "") + erase(last, columns, held) + "\x1b[?2004l" : "",
  };
}
