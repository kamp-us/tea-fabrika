import type { Effect, Stream } from "effect";
import { CliOutput } from "effect/cli";

import { graphemes, type Edit, type Change } from "./Editor.ts";
import { safe } from "./Rows.ts";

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
export function privateChoice() {
  let list: readonly Question[] = [];
  let selected: Question | undefined;
  let action: Answer | undefined;
  let submitted: { offer: string; action: Answer } | undefined;
  let message = "";
  const settled = new Set<string>();
  let visible = false;
  let offset = 0;
  const leave = () => {
    selected = undefined;
    action = undefined;
    offset = 0;
    visible = false;
  };
  const refresh = (items: readonly Question[]) => {
    list = items.filter((q) => q.text !== undefined && !settled.has(q.offer));
    if (selected && !list.some((q) => q.offer === selected?.offer)) {
      leave();
      message = "No longer available";
    }
    const result = items.find((i) => i.status);
    if (result && (!message || message.startsWith("Waiting")))
      message = result.status + " · @" + safe(result.agent);
  };
  const key = (event: Change, edit: Edit) => {
    if (event._tag === "tab" && !edit.text && edit.focus._tag === "line" && list.length) {
      const i = selected ? list.findIndex((q) => q.offer === selected?.offer) : event.back ? 0 : -1;
      leave();
      selected = list[(i + (event.back ? -1 : 1) + list.length) % list.length];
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
    if (!q) {
      const hint = list.length
        ? `Tab  ${list.length} private ${list.length === 1 ? "question" : "questions"} · Only you can answer`
        : "";
      return { note: [message, hint].filter(Boolean).join("   ") };
    }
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
    const space = rows - title.length - footer.length - 2;
    visible = space >= 1 && [...title, ...footer].every((line) => width(line) < columns);
    if (!visible) return blocked();
    const lines = (q.text ?? "").split("\n").flatMap((line) => wrap(safe(line)));
    offset = Math.min(offset, Math.max(0, lines.length - space));
    const count = offset + 1 + "–" + Math.min(offset + space, lines.length) + " of " + lines.length;
    return {
      detail: [...title, "", ...lines.slice(offset, offset + space), count, ...footer].join("\r\n"),
    };
  };
  return {
    refresh,
    key,
    view,
    answer: () => submitted,
    done: (result: Status) => {
      message = result + " · @" + safe(selected!.agent);
      if (result !== "Waiting") {
        settled.add(selected!.offer);
        list = list.filter((i) => i.offer !== selected?.offer);
      }
      submitted = undefined;
      leave();
    },
  };
}
