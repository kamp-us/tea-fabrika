import { CliOutput } from "effect/cli";

import { type Change, type Edit, graphemes } from "./Editor.ts";
import { safe } from "./Rows.ts";

/** A selectable occurrence. Text is exact, and only a command supplies source. */
export interface Selection {
  readonly id: string;
  readonly text: string;
  readonly source?: string;
  readonly detail?: readonly string[];
  readonly warning?: string;
  readonly binding?: string;
  readonly post?: boolean;
  readonly local?: boolean;
  readonly occurrences?: readonly string[];
}
type Printed = { display: string; selection?: Selection };
/** One line on the screen. A line of a printed row says which of its characters it
 * carries, and the color in force where it starts and ends. */
type Part = {
  text: string;
  row?: Printed;
  at?: readonly number[];
  start?: string;
  end?: string;
  /** The row goes on here, so the terminal's own wrapping makes the break. */
  joined?: boolean;
};
const width = CliOutput.displayWidth;
function wrapped(text: string, columns: number) {
  const lines: string[] = [];
  let line = "";
  for (const part of graphemes(safe(text))) {
    if (width(line + part) > columns) {
      lines.push(line);
      line = "";
    }
    if (width(part) <= columns) line += part;
  }
  lines.push(line);
  return lines;
}

const color = /(\p{Cc}\[[\d;]*m)/u;
const characters = (display: string) =>
  display.split(color).reduce((sum, token, i) => sum + (i % 2 ? 0 : graphemes(token).length), 0);
// Count the lines that the terminal will wrap a row into, so that none is pushed
// off the screen unseen. Its text stays unbroken for the terminal's own selection.
function parts(row: Printed, columns: number): Part[] {
  const lines: Part[] = [];
  let text = "";
  let style = "";
  let start = "";
  let used = 0;
  let at: number[] = [];
  let index = 0;
  const cut = () => lines.push({ text, row, at, start, end: style, joined: lines.length > 0 });
  for (const [i, token] of row.display.split(color).entries()) {
    if (i % 2) {
      style = token.endsWith("[0m") ? "" : token;
      text += token;
      continue;
    }
    for (const char of graphemes(token)) {
      const n = width(char);
      if (used + n > columns) {
        cut();
        text = "";
        start = style;
        used = 0;
        at = [];
      }
      // A character wider than the whole line never appears, so it is never shown.
      if (n <= columns) {
        text += char;
        used += n;
        at.push(index);
      }
      index++;
    }
  }
  cut();
  return lines;
}
function join(lines: readonly Part[]) {
  let bytes = "";
  for (const [i, line] of lines.entries()) {
    const goesOn = i > 0 && line.joined && lines[i - 1]?.row === line.row;
    if (!goesOn) {
      if (lines[i - 1]?.end) bytes += "\x1b[0m";
      bytes += (i ? "\r\n" : "") + (line.start ?? "");
    }
    bytes += line.text;
  }
  return bytes + (lines.at(-1)?.end ? "\x1b[0m" : "");
}

// The log itself never moves. Its visible prefix is fixed until Escape.
export function lookBack(log: Printed[]) {
  let through = 0;
  let requests: readonly Selection[] | undefined;
  let row = 0;
  let cursor = 0;
  let anchor = 0;
  let page = 0;
  let filter: string | undefined;
  let job = "";
  let pages = 1;
  // The nearest row that the last view did not show whole.
  let above: Printed | undefined;
  // What the last view would show counts only once that view has reached the screen.
  let staged: { bytes: string; lines: readonly Part[] } | undefined;
  let onScreen = false;
  const shown = new Map<Printed, Set<number>>();
  const reset = () => {
    cursor = anchor = page = 0;
  };
  const selected = () => (requests ? requests[row] : log[through - 1 - row]?.selection);
  const open = (count: number) => {
    through = count;
    requests = undefined;
    filter = undefined;
    job = "";
    row = 0;
    staged = undefined;
    onScreen = false;
    shown.clear();
    reset();
  };
  const show = (items: readonly Selection[], same = false) => {
    const old = same ? selected() : undefined;
    requests = items;
    row = old ? items.findIndex((r) => r.id === old.id) : 0;
    if (row < 0 || !old || old.text !== selected()?.text) {
      row = Math.max(0, row);
      reset();
      return;
    }
    return selected();
  };
  function move(input: Change, size: number) {
    const command = input._tag === "insert" && !input.pasted ? input.text : "";
    if (filter !== undefined) {
      if (input._tag === "backspace") filter = graphemes(filter).slice(0, -1).join("");
      else if (input._tag === "enter") {
        job = filter;
        filter = undefined;
        return "inspect";
      } else filter += command;
      return;
    }
    if (command === "m") return "inspect";
    if (command === "/") {
      filter = "";
      return;
    }
    if (input._tag === "up" || input._tag === "down") {
      const forward = (input._tag === "down") === !!requests;
      const count = requests?.length ?? through;
      row = Math.max(0, Math.min(count - 1, row + (forward ? 1 : -1)));
      reset();
    }
    const item = selected();
    if (!item) return;
    if (input._tag === "left" || input._tag === "right") {
      cursor = Math.max(
        0,
        Math.min(graphemes(item.text).length, cursor + (input._tag === "left" ? -1 : 1)),
      );
      if (!input.shift) anchor = cursor;
    }
    if (input._tag === "history") {
      if (requests) page++;
      else {
        row = Math.min(
          through - 1,
          above ? through - 1 - log.indexOf(above) : row + Math.max(1, size),
        );
        reset();
      }
    }
    if (!requests && command === "]") page = Math.min(pages - 1, page + 1);
    if (!requests && command === "[") page = Math.max(0, page - 1);
    if (command === "c" && cursor !== anchor) return "copy";
    if (command === "r" && item.source !== undefined) return "reuse";
  }
  const copy = () =>
    graphemes(selected()?.text ?? "")
      .slice(Math.min(anchor, cursor), Math.max(anchor, cursor))
      .join("");
  // The selected row ends the view. One taller than the view starts at its first words.
  const printed = (available: number, columns: number) => {
    const rows = log.slice(0, through - row).filter((r) => r.display);
    let first = rows.length - 1;
    const last = rows[first];
    let lines = last ? parts(last, columns) : [];
    pages = 1;
    if (lines.length > available) {
      const space = Math.max(1, available - 1);
      pages = Math.ceil(lines.length / space);
      page = Math.min(page, pages - 1);
      lines = lines.slice(page * space, (page + 1) * space);
      const cue = "Part " + (page + 1) + "/" + pages + "   ] Next   [ Back";
      if (available > 1) lines.push({ text: wrapped(cue, Math.max(1, columns - 1))[0]! });
    } else {
      page = 0;
      while (first > 0 && lines.length < available) {
        const room = available - lines.length;
        const more = parts(rows[first - 1]!, columns);
        lines = [...more.slice(-room), ...lines];
        if (more.length > room) break;
        first--;
      }
    }
    above = rows[first - 1];
    return lines;
  };
  const view = ({ columns, rows }: Edit, controls: readonly string[]) => {
    const item = selected();
    const header =
      filter !== undefined
        ? "Filter job /" + filter
        : requests
          ? "My requests " + (job || "· all jobs") + "  " + (row + 1) + "/" + requests.length
          : "m My requests   / job   Esc back";
    const help = "↕ row  ⇧←→ select  c copy  r reuse";
    const room = !requests && filter === undefined && controls.length;
    const limit = Math.max(1, columns - 1);
    // A control as wide as the screen or wider takes more than one line of it.
    const used = room
      ? controls.reduce((sum, line) => sum + Math.max(1, Math.ceil(width(line) / columns)), 0)
      : 2;
    const available = Math.max(1, rows - used);
    let lines = requests ? [] : printed(available, columns);
    if (item && (requests || cursor || anchor)) {
      const chars = graphemes(item.text);
      const begin = Math.min(anchor, cursor);
      const end = Math.max(anchor, cursor);
      const marked =
        chars.slice(0, begin).join("") +
        (cursor !== anchor ? "[" + copy() + "]" : cursor ? "│" : "") +
        chars.slice(end).join("");
      const text = wrapped(marked, limit);
      const whole = [...text, ...(item.detail ?? []).flatMap((line) => wrapped(line, limit))];
      const from =
        cursor || anchor
          ? Math.max(0, wrapped(chars.slice(0, cursor).join(""), limit).length - available)
          : (page % Math.ceil(whole.length / available)) * available;
      const last = log[through - 1 - row];
      // The marked text stands in for the row, and is no evidence that all of it was shown.
      lines = [
        ...lines.filter((line) => line.row && line.row !== last),
        ...whole.slice(from, from + available).map((text) => ({ text })),
      ];
    }
    lines = lines.slice(-available);
    const text = (value: string): Part => ({ text: value });
    const all: Part[] = room
      ? [...controls.map(text), ...lines]
      : [text(wrapped(header, limit)[0]!), ...lines, text(wrapped(help, limit)[0]!)].slice(0, rows);
    const bytes = join(all);
    staged = requests || filter !== undefined ? undefined : { bytes, lines: all };
    return bytes;
  };
  // Tell the view what reached the screen. Any frame that does not end in it covers it.
  const painted = (frame: string) => {
    const lines = staged && frame.endsWith(staged.bytes) ? staged.lines : [];
    onScreen = lines.some((line) => line.row);
    for (const { row, at = [] } of lines) {
      if (!row) continue;
      const seen = shown.get(row) ?? new Set();
      for (const index of at) seen.add(index);
      shown.set(row, seen);
    }
    staged = undefined;
  };
  // The nearest post at or above the selected row, and every post up to it that
  // this view has shown in full. A mention report repeats a post's id without its words.
  const choice = () => {
    if (!onScreen || requests || filter !== undefined) return;
    const posts = log
      .slice(0, through - row)
      .flatMap((row) =>
        row.selection?.post && row.selection.source !== undefined
          ? [{ id: row.selection.id, whole: shown.get(row)?.size === characters(row.display) }]
          : [],
      );
    const last = posts.at(-1);
    if (!last) return;
    return { through: last.id, displayed: posts.filter((p) => p.whole).map((p) => p.id) };
  };
  return {
    open,
    show,
    move,
    filtering: () => filter !== undefined,
    copy,
    selected,
    view,
    painted,
    choice,
    job: () => job,
    inspecting: () => !!requests,
  };
}
