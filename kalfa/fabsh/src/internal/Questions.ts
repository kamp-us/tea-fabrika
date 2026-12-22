import type { Effect, Stream } from "effect";
import { CliOutput } from "effect/cli";

import { graphemes, type Edit, type Change } from "./Editor.ts";
import { safe, style } from "./Rows.ts";

type Answer = "cancel" | "share";
type Status = "Waiting" | "Closed" | "Placed in inbox";
export interface Question {
  readonly requester: string;
  readonly agent: string;
  readonly session: string;
  readonly reference: string;
  readonly path: string;
  readonly revision: string;
  readonly offer: string;
  readonly text?: string;
  readonly openedAt?: number;
  readonly status?: Status;
}
export interface Questions {
  readonly changes: Stream.Stream<void>;
  readonly read: Effect.Effect<readonly Question[]>;
  readonly answer: (offer: string, choice: Answer) => Effect.Effect<Status>;
}
const width = CliOutput.displayWidth;
const consequence = "One copy and named import only. No profile, no write, no charge.";
const help = "↑ ↓ Scroll   ← Cancel   → Share once   Enter Confirm   Esc Back";

// Only the selected offer can be answered. The latest list supplies its
// contents, never a replacement inferred from a cursor position.
export function privateChoice(color: boolean, limit = 3) {
  let list: readonly Question[] = [];
  let selected: Question | undefined;
  let action: Answer | undefined;
  let submitted: { offer: string; action: Answer } | undefined;
  let message = "";
  let waiting: string | undefined;
  let now = 0;
  const arrivals = new Map<string, { at: number; order: number }>();
  const arrival = (q: Question) => arrivals.get(q.offer)!;
  const notice = (q: Question, status: Status) => {
    waiting = status === "Waiting" ? q.offer : undefined;
    message = status + " · @" + safe(q.agent) + " · " + safe(q.reference);
  };
  const settled = new Set<string>();
  let visible = false;
  let offset = 0;
  const leave = () => {
    selected = undefined;
    action = undefined;
    offset = 0;
    visible = false;
  };
  const refresh = (items: readonly Question[], time: number) => {
    now = time;
    const active = items.filter(
      (q) => q.status === undefined && q.text !== undefined && !settled.has(q.offer),
    );
    for (const q of active)
      if (!arrivals.has(q.offer))
        arrivals.set(q.offer, { at: q.openedAt ?? now, order: arrivals.size + 1 });
    list = active.sort(
      (a, b) => arrival(a).at - arrival(b).at || arrival(a).order - arrival(b).order,
    );
    if (selected) {
      selected = list.find((q) => q.offer === selected?.offer);
      if (!selected) {
        leave();
        message = "No longer available";
      }
    }
    const result = items.find((i) => i.status && (!waiting || i.offer === waiting));
    if (result?.status && (waiting || !message)) notice(result, result.status);
  };
  const key = (event: Change, edit: Edit) => {
    if (event._tag === "tab" && !edit.text && edit.focus._tag === "line" && list.length) {
      const i = selected
        ? list.findIndex((q) => q.offer === selected?.offer)
        : event.back
          ? list.length
          : -1;
      leave();
      selected = list[i + (event.back ? -1 : 1)];
      message = "";
      return true;
    }
    if (!selected) return false;
    if (event._tag === "resize") {
      action = undefined;
      return false;
    }
    if (event._tag === "close" || event._tag === "eof") {
      leave();
      return false;
    }
    if (event._tag === "escape" || event._tag === "clear") leave();
    else if (event._tag === "up") offset = Math.max(0, offset - 1);
    else if (event._tag === "down" || event._tag === "history") offset++;
    else if (event._tag === "left" && visible) action = "cancel";
    else if (event._tag === "right" && visible) action = "share";
    else if (event._tag === "enter" && action && visible)
      submitted = { action, offer: selected.offer };
    return true;
  };
  const view = ({ columns, rows }: Edit) => {
    const q = selected;
    const clip = (value: string) => {
      let line = "";
      for (const cluster of graphemes(value)) {
        if (width(line + cluster) >= columns) break;
        line += cluster;
      }
      return line;
    };
    const index = q ? list.indexOf(q) : 0;
    const countRows = Math.min(limit, Math.max(0, rows - 1));
    const start = Math.max(0, index - countRows + 1);
    const questions = list.slice(start, start + countRows).map((item, i) => {
      const marked = start + i === index;
      const mark = marked ? "<tab>" : "     ";
      const { at, order } = arrival(item);
      const age = Math.max(0, Math.floor((now - at) / 60000));
      const more = list.length - start - countRows;
      const tail = i === countRows - 1 && more > 0 ? "   +" + more + " more" : "";
      const name = "@" + safe(item.agent) + " " + safe(item.path);
      const line = clip(
        "? " + mark + " " + name + " #" + order + "   only you may   waiting " + age + "m" + tail,
      );
      return style(line, color && marked ? "70b8ff" : undefined);
    });
    if (!q) return { notes: message ? [clip(message), ...questions] : questions };
    const blocked = () => {
      visible = false;
      return { detail: "Resize to review".slice(0, Math.max(0, columns - 1)) };
    };
    if (columns < 36 || rows < 10) return blocked();
    const wrap = (raw: string) => {
      const lines: string[] = [];
      let line = "",
        length = 0;
      for (const cluster of graphemes(raw)) {
        const n = width(cluster);
        if (length + n >= columns) {
          lines.push(line);
          line = "";
          length = 0;
        }
        line += cluster;
        length += n;
      }
      lines.push(line);
      return lines;
    };
    const title = [
      "Private · Only " + safe(q.requester) + " can answer",
      "Send " + safe(q.path) + " to @" + safe(q.agent),
      "Revision " + safe(q.revision),
      "Session " + safe(q.session),
      "Request " + safe(q.reference),
    ].flatMap(wrap);
    const footer = [
      consequence,
      help,
      action === "share"
        ? "Enter to Share once"
        : action === "cancel"
          ? "Enter to Cancel"
          : "Choose with left or right",
    ].flatMap(wrap);
    const space = rows - questions.length - title.length - footer.length - 2;
    visible = space >= 1 && [...title, ...footer].every((line) => width(line) < columns);
    if (!visible) return blocked();
    const lines = (q.text ?? "").split("\n").flatMap((line) => wrap(safe(line)));
    offset = Math.min(offset, Math.max(0, lines.length - space));
    const count = offset + 1 + "–" + Math.min(offset + space, lines.length) + " of " + lines.length;
    return {
      detail: [
        ...questions,
        ...title,
        "",
        ...lines.slice(offset, offset + space),
        count,
        ...footer,
      ].join("\r\n"),
    };
  };
  return {
    refresh,
    key,
    view,
    reviewing: () => selected !== undefined,
    answer: () => submitted,
    done: (result: Status) => {
      notice(selected!, result);
      if (result !== "Waiting") {
        settled.add(selected!.offer);
        list = list.filter((i) => i.offer !== selected?.offer);
      }
      submitted = undefined;
      leave();
    },
  };
}
