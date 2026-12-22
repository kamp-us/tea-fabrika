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
  readonly question?: string;
  readonly post?: boolean;
  readonly local?: boolean;
  readonly occurrences?: readonly string[];
}
type Printed = { display: string; selection?: Selection };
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
        row = Math.min(through - 1, row + Math.max(1, size));
        reset();
      }
    }
    if (command === "c" && cursor !== anchor) return "copy";
    if (command === "r" && item.source !== undefined) return "reuse";
  }
  const copy = () =>
    graphemes(selected()?.text ?? "")
      .slice(Math.min(anchor, cursor), Math.max(anchor, cursor))
      .join("");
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
    const available = Math.max(1, rows - (room || 2));
    const lines: string[] = [];
    const limit = Math.max(1, columns - 1);
    if (!requests)
      lines.push(
        ...log
          .slice(0, through - row)
          .filter((r) => r.display)
          .slice(-available)
          .map((r) => r.display),
      );
    if (item && (requests || cursor || anchor)) {
      const chars = graphemes(item.text);
      const begin = Math.min(anchor, cursor);
      const end = Math.max(anchor, cursor);
      const marked =
        chars.slice(0, begin).join("") +
        (cursor !== anchor ? "[" + copy() + "]" : cursor ? "│" : "") +
        chars.slice(end).join("");
      if (!requests) lines.pop();
      const text = wrapped(marked, limit);
      const all = [...text, ...(item.detail ?? []).flatMap((line) => wrapped(line, limit))];
      const from =
        cursor || anchor
          ? Math.max(0, wrapped(chars.slice(0, cursor).join(""), limit).length - available)
          : (page % Math.ceil(all.length / available)) * available;
      lines.push(...all.slice(from, from + available));
    }
    if (room) return [...controls, ...lines.slice(-available)].join("\r\n");
    return [wrapped(header, limit)[0], ...lines.slice(-available), wrapped(help, limit)[0]]
      .slice(0, rows)
      .join("\r\n");
  };
  return {
    open,
    show,
    move,
    filtering: () => filter !== undefined,
    copy,
    selected,
    view,
    job: () => job,
    inspecting: () => !!requests,
  };
}
