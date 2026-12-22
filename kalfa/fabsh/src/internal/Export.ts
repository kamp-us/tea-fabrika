import { Effect, Fiber, Queue, Stream } from "effect";

import { Change, graphemes } from "./Editor.ts";
import { safe } from "./Rows.ts";

type Format = "text" | "jsonl";
export type Save = (
  path: string,
  format: Format,
  includeMine: boolean,
  published: (point: string) => void,
) => Effect.Effect<string, unknown>;
export type ExportControls = { dialogue?: readonly string[]; message?: string };
type Choice = { format?: Format; includeMine: boolean; path: string };

// Keep the save prompt separate from the editor. Only the writer applies
// the result, so that Escape can still cancel a delayed project response.
export const exportMenu = Effect.fnUntraced(function* (save?: Save) {
  const replies = yield* Queue.unbounded<{ saved: string; attempt: number }>();
  let choice: Choice | undefined;
  let pending: Fiber.Fiber<void> | undefined;
  let committed: string | undefined;
  let attempt = 0;
  let message = "";
  const finish = (notice: string) => {
    committed = undefined;
    pending = undefined;
    choice = undefined;
    message = notice;
    attempt++;
  };
  const controls = (): ExportControls | undefined => {
    if (!save) return;
    if (pending) return { dialogue: ["Saving history…   Esc Cancel"] };
    if (!choice) return { message };
    const privacy =
      (choice.includeMine ? "[x]" : "[ ]") + " Include my private replies   Tab Toggle";
    return {
      dialogue: choice.format
        ? [
            "Export history   " + (choice.format === "text" ? "Text" : "JSON Lines"),
            privacy,
            "Save as: " + safe(choice.path),
            "Enter Save   Esc Cancel",
          ]
        : ["Export history   t Text   j JSON Lines", privacy, "Esc Cancel"],
    };
  };
  const handle = Effect.fnUntraced(function* (event: Change) {
    if (!save || Change.guards.resize(event)) return false;
    const char = Change.guards.insert(event) && !event.pasted ? event.text : undefined;
    if (!choice) {
      message = "";
      if (char !== "e") return false;
      choice = { includeMine: false, path: "" };
      return true;
    }
    const closing = Change.isAnyOf(["close", "eof"])(event);
    if (closing || Change.isAnyOf(["escape", "clear"])(event)) {
      if (pending) yield* Fiber.interrupt(pending);
      finish(committed ?? "Canceled");
      return !closing;
    }
    if (pending) return true;
    if (Change.guards.tab(event)) choice.includeMine = !choice.includeMine;
    else if (!choice.format) {
      if (char === "t" || char === "j") choice.format = char === "t" ? "text" : "jsonl";
    } else if (Change.guards.insert(event)) choice.path += event.text;
    else if (Change.guards.backspace(event))
      choice.path = graphemes(choice.path).slice(0, -1).join("");
    else if (Change.guards.enter(event) && choice.path) {
      const stamp = ++attempt;
      const published = (point: string) => {
        const notice = "Saved through " + safe(point);
        if (attempt === stamp) committed = notice;
        return notice;
      };
      pending = yield* save(choice.path, choice.format, choice.includeMine, published).pipe(
        // Losing the connection interrupts a save. Only the published link decides.
        Effect.matchCause({
          onFailure: () => committed ?? "Could not save history",
          onSuccess: published,
        }),
        Effect.flatMap((saved) => Queue.offer(replies, { saved, attempt: stamp })),
        Effect.asVoid,
        Effect.forkScoped,
      );
    }
    return true;
  });
  return {
    handle,
    controls,
    replies: Stream.fromQueue(replies),
    complete: (event: { saved: string; attempt: number }) => {
      if (event.attempt !== attempt) return false;
      finish(event.saved);
      return true;
    },
  };
});
