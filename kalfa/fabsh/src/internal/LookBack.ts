import { CliOutput } from "effect/cli";

import { type Change, type Edit, graphemes } from "./Editor.ts";
import { characters, type Drawn, layout, type Line, print } from "./Lines.ts";
import { lined, safe } from "./Rows.ts";

/** A selectable occurrence. Text is exact, and only a command supplies source. */
export interface Selection {
  readonly id: string;
  readonly text: string;
  readonly source?: string;
  readonly detail?: readonly string[];
  readonly warning?: string;
  readonly binding?: string;
  readonly question?: string;
  readonly post?: boolean;
  readonly local?: boolean;
  readonly occurrences?: readonly string[];
}
type Printed = { drawn?: Drawn; selection?: Selection };
/** One line on the screen, and the printed row it is a line of. */
type Part = { text: string; at?: Line["at"]; row?: Printed };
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

const parts = (row: Printed, columns: number): Part[] =>
  row.drawn ? layout(row.drawn, columns).map((line) => ({ ...line, row })) : [];

// The log itself never moves. Its visible prefix is fixed until Escape.
export function lookBack(log: Printed[]) {
  let through = 0;
  let requests: readonly Selection[] | undefined;
  let row = 0;
  let cursor = 0;
  let anchor = 0;
  // A whole message is marked behind the sign of the prompt, also when its first character would join that sign.
  let apart = false;
  let page = 0;
  let filter: string | undefined;
  let job = "";
  // The nearest row that the last view did not show whole.
  let above: Printed | undefined;
  // What the last view would show counts only once that view has reached the screen.
  let staged: { bytes: string; lines: readonly Part[] } | undefined;
  let onScreen = false;
  const shown = new Map<Printed, Set<number>>();
  const reset = () => {
    cursor = anchor = page = 0;
    apart = false;
  };
  const signs = ({ text }: Selection) =>
    apart ? [text.slice(0, 1), ...graphemes(text.slice(1))] : graphemes(text);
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
      cursor = Math.max(0, Math.min(signs(item).length, cursor + (input._tag === "left" ? -1 : 1)));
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
    if (!requests && command === "]") page++;
    if (!requests && command === "[") page = Math.max(0, page - 1);
    if (command === "w") {
      // A message is a post with a source. No other row has the sign of the prompt in front.
      apart = !!item.post && item.source !== undefined;
      anchor = apart ? 1 : 0;
      cursor = signs(item).length;
    }
    if (command === "c" && cursor !== anchor) return "copy";
    if (command === "r" && item.source !== undefined) return "reuse";
  }
  const copy = () => {
    const item = selected();
    return item
      ? signs(item).slice(Math.min(anchor, cursor), Math.max(anchor, cursor)).join("")
      : "";
  };
  // The selected row ends the view. One taller than the view starts at its first words.
  const printed = (available: number, columns: number) => {
    const rows = log.slice(0, through - row).filter((r) => r.drawn);
    let first = rows.length - 1;
    const last = rows[first];
    let lines = last ? parts(last, columns) : [];
    if (lines.length > available) {
      const space = Math.max(1, available - 1);
      const pages = Math.ceil(lines.length / space);
      page = Math.min(page, pages - 1);
      lines = lines.slice(page * space, (page + 1) * space);
      const cue = "Part " + (page + 1) + "/" + pages + "   ] Next   [ Back";
      if (available > 1) lines.push({ text: wrapped(cue, Math.max(1, columns - 1))[0]! });
    } else {
      page = 0;
      while (first > 0) {
        lines = [...parts(rows[first - 1]!, columns), ...lines];
        if (lines.length > available) break;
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
    // A narrow window cuts the end.
    const help = "w whole  c copy  r reuse  ↕ row  ⇧←→ select";
    const room = !requests && filter === undefined && controls.length;
    const limit = Math.max(1, columns - 1);
    // A control as wide as the screen or wider takes more than one line of it.
    const used = room
      ? controls.reduce((sum, line) => sum + Math.max(1, Math.ceil(width(line) / columns)), 0)
      : 2;
    const available = Math.max(1, rows - used);
    let lines = requests ? [] : printed(available, columns);
    if (item && (requests || cursor || anchor)) {
      const chars = signs(item);
      const begin = Math.min(anchor, cursor);
      const end = Math.max(anchor, cursor);
      const inside = chars.slice(begin, end).join("");
      // What stands before the caret, and what stands at it.
      const [before, sign] =
        cursor > anchor
          ? ["[" + inside, "]"]
          : cursor < anchor
            ? ["", "[" + inside + "]"]
            : ["", cursor ? "│" : ""];
      const front = chars.slice(0, begin).join("") + before;
      const bare = (text: string) => layout({ head: "", text: lined(text) }, columns);
      const text = bare(front + sign + chars.slice(end).join(""));
      const whole = [...text, ...(item.detail ?? []).flatMap(bare)];
      const caret = Array.from(lined(front)).length;
      const from =
        cursor || anchor
          ? Math.max(0, text.findIndex(({ at }) => (at.at(-1) ?? -1) >= caret) + 1 - available)
          : (page % Math.ceil(whole.length / available)) * available;
      const last = log[through - 1 - row];
      // The marked text stands in for the row, and is no evidence that all of it was shown.
      lines = [
        ...lines.filter((line) => line.row && line.row !== last),
        ...whole.slice(from, from + available),
      ];
    }
    // Whatever the view drew, only the lines that fit may count as shown.
    lines = lines.slice(-available);
    const text = (value: string): Part => ({ text: value });
    const all: Part[] = room
      ? [...controls.map(text), ...lines]
      : [text(wrapped(header, limit)[0]!), ...lines, text(wrapped(help, limit)[0]!)].slice(0, rows);
    const bytes = print(all);
    staged = { bytes, lines: all };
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
    const posts = log.slice(0, through - row).flatMap((row) =>
      row.selection?.post && row.selection.source !== undefined
        ? [
            {
              id: row.selection.id,
              whole: !!row.drawn && shown.get(row)?.size === characters(row.drawn),
            },
          ]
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
