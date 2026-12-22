import { Hash } from "effect";
import { CliOutput } from "effect/cli";

import type { Preferences } from "./Completion.ts";
import { type Edit, graphemes } from "./Editor.ts";
import type { ExportControls } from "./Export.ts";
import { lookBack, type Selection } from "./LookBack.ts";
import { controls as reminders, counts, type Reminder, skipped } from "./Reminders.ts";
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
  warning?: string,
) {
  if (columns < 3) return blank;
  const suffix = pending && columns > 14 ? " pending" : "";
  // A long label can take at most half the space left for the label and edit.
  const space = Math.floor((columns - 3 - width(suffix)) / 2);
  const room = destination ? pin(destination, space) : fit(graphemes(safe(label)), space);
  const prefix =
    (warning
      ? fit(graphemes(warning + " "), Math.max(0, columns - width(room + suffix) - 4))
      : "") +
    room +
    "> ";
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
function erase({ caret, under, above }: typeof blank, columns: number) {
  let row = Math.ceil(width(above) / columns),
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
  const log: { display: string; question: boolean; selection?: Selection }[] = [];
  const look = lookBack(log);
  const held: typeof log = [];
  let shown = 0;
  let last = blank;
  let columns = 0;
  let history = false;
  let notes: string[] = [];
  const eraseNotes = () => {
    const n = notes.reduce((sum, line) => sum + Math.max(1, Math.ceil(width(line) / columns)), 0);
    return n ? "\x1b[" + n + "A\r\x1b[J" : "";
  };
  let started = false;
  function header(
    { rows, columns }: Edit,
    joined?: boolean,
    files?: ExportControls,
    reminder?: Reminder,
  ) {
    const lines =
      joined === undefined
        ? []
        : [
            columns > 20
              ? "Posting in " + pin(destination, columns - width("Posting in "))
              : pin(destination, columns),
            fit(graphemes(joined ? "Joined for updates   l Leave" : "j Join for updates"), columns),
          ];
    // A narrow window cuts the end, so the way out comes first.
    const actions = [
      "Esc Return",
      "m My requests",
      ...(files ? ["e Export history"] : []),
      "/ job",
      ...(joined !== undefined ? ["h Read history"] : []),
      "⇧←→ select",
      "c copy",
      "r reuse",
    ];
    if (files || joined !== undefined) lines.push(fit(graphemes(actions.join("  ")), columns));
    // A low window drops the end, so these come after the controls that were here first.
    if (joined !== undefined && reminder)
      lines.push(...reminders(reminder).map((line) => fit(graphemes(line), columns)));
    const notice = files?.dialogue ?? [
      ...(files?.message ? [files.message] : []),
      ...(reminder?.gap ? [skipped[reminder.gap]] : []),
    ];
    const controls = notice.flatMap((text) => {
      const wrapped: string[] = [];
      let line = "";
      let used = 0;
      for (const char of graphemes(text)) {
        const size = width(char);
        if (line && used + size > columns) {
          wrapped.push(line);
          line = "";
          used = 0;
        }
        line += char;
        used += size;
      }
      return [...wrapped, line];
    });
    if (files?.dialogue) return controls.slice(-Math.max(1, rows));
    const space = Math.max(0, rows - 1);
    return [...lines.slice(0, Math.max(0, space - controls.length)), ...controls].slice(0, space);
  }
  let adopted: string | undefined;
  function paint(
    edit: Edit,
    failed: boolean,
    pending: boolean,
    closing: boolean,
    place: (typeof Preferences.Type)["place"],
    list: string,
    guess?: { suffix: string; label: string },
    joined?: boolean,
    warning?: string,
    privateView?: { detail?: string; notes?: string[] },
    files?: ExportControls,
    reminder?: Reminder,
  ) {
    adopted = undefined;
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
    if (privateView?.detail && !closing) {
      bytes += history ? "" : enter;
      history = true;
      return bytes + "\x1b[H\x1b[J" + privateView.detail;
    }
    if ("offset" in edit.focus) {
      if (!history) look.open(shown);
      bytes += history ? "" : enter;
      history = true;
      const controls = header(edit, joined, files, reminder);
      const view = files?.dialogue ? controls.join("\r\n") : look.view(edit, controls);
      return bytes + "\x1b[H\x1b[J" + view;
    }
    if (history) bytes += leave;
    history = false;
    bytes += erase(last, columns) + eraseNotes();
    notes = [];
    const over = place === "over" && list && !closing;
    if (!over) for (const row of held.splice(0)) if (row.display) bytes += row.display + "\r\n";
    for (const row of log.slice(shown)) {
      if (over && row.question) held.push(row);
      else if (row.display) bytes += row.display + "\r\n";
    }
    shown = log.length;
    if (closing) {
      started = false;
      return bytes + "\x1b[?2004l";
    }
    if (!over) {
      const spare = Math.max(0, edit.rows - (list && place !== "inline" ? 2 : 1));
      notes = (privateView?.notes ?? []).slice(0, spare);
      // A waiting question keeps its row. The count takes one only when there is room.
      if (reminder?.flagged && notes.length < spare)
        notes.unshift(fit(graphemes(counts(reminder)), columns - 1));
      for (const line of notes) bytes += line + "\r\n";
    }
    last = prompt(label, destination, edit, color && failed, pending, warning);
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
    look,
    append: (selection: Selection, display: string, question = false) =>
      log.push({ selection, display, question }),
    historyRows: (...args: Parameters<typeof header>) => args[0].rows - header(...args).length,
    shownGuess: () => adopted,
    remove: (id: string) => {
      for (const row of log)
        if (row.selection?.id === id) {
          row.display = "";
          delete row.selection;
        }
    },
    close: () =>
      started ? (history ? leave : "") + erase(last, columns) + eraseNotes() + "\x1b[?2004l" : "",
  };
}
