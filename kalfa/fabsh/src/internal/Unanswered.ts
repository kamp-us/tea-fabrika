import type { Program } from "@kalfa/program";
import { CliOutput } from "effect/cli";

import { graphemes } from "./Editor.ts";
import { safe } from "./Rows.ts";
import { fit } from "./Screen.ts";

/** A start of this reader that left their computer. The host says where it stands, and `id` is the send that its answer names. */
export interface Sent {
  readonly id: string;
  /** The submission it was typed as, in the prompt where it was typed. */
  readonly entry?: Program.DeliveryId;
  readonly source: string;
  readonly since: number;
  readonly text: string;
  /**
   * What to print when no row of the job is the answer. A `quiet` one says that a job started and has told nothing yet. A row of the job
   * says it better, so it is printed only once the start is old enough for a state.
   */
  readonly end?: { readonly text: string; readonly quiet?: true };
}
interface Open extends Pick<Sent, "source" | "since" | "text" | "end"> {
  /** The host has named it at least once, so it may also stop naming it. */
  readonly named: boolean;
}

/** The starts with no answer yet. Each shows above the prompt once it is `after` old, and leaves with its answer. */
export function unanswered(after = 1000, most = 3) {
  const open = new Map<string, Open>();
  // An older list can still name a start whose answer was printed.
  const heard = new Set<string>();
  const replying = new Set<string>();
  const answer = (id: string) => {
    heard.add(id);
    return open.delete(id);
  };
  const due = (now: number) =>
    [...open.values()]
      .filter(({ since }) => now - since >= after)
      .sort((a, b) => a.since - b.since)
      .map(({ text, source }) => safe(text + " · " + source));
  return {
    after,
    answer,
    due,
    typed: (entry: string, source: string, since: number) => {
      replying.add(entry);
      open.set(entry, { source, since, text: "sending", named: false });
    },
    /** The first reply. A final one says itself how the line ended. */
    replied: (entry: string, sent: Sent | undefined, final: boolean) => {
      const typed = open.get(entry);
      open.delete(entry);
      replying.delete(entry);
      if (!sent) return;
      if (final) answer(sent.id);
      else if (!heard.has(sent.id) && !open.has(sent.id))
        open.set(sent.id, { ...sent, since: typed?.since ?? sent.since, named: false });
    },
    /** The lines to print now for the starts that ended without a row. */
    ended: (now: number) => {
      const lines: { id: string; text: string }[] = [];
      for (const [id, { end, since }] of open)
        if (end && (!end.quiet || now - since >= after)) {
          answer(id);
          lines.push({ id, text: end.text });
        }
      return lines;
    },
    /** What the host knows now. */
    list: (items: readonly Sent[]) => {
      for (const { id, entry, source, since: left, text, end } of items) {
        if (heard.has(id)) continue;
        const typed = entry === undefined ? undefined : open.get(entry);
        const since = open.get(id)?.since ?? typed?.since ?? left;
        if (entry !== undefined) open.delete(entry);
        // The reply to the typed line is still to come, and says it.
        const said = entry !== undefined && replying.has(entry);
        open.set(id, { source, since, text, named: true, ...(end && !said ? { end } : {}) });
      }
      const named = new Set(items.map(({ id }) => id));
      for (const [id, line] of open) if (line.named && !named.has(id)) open.delete(id);
    },
    /** One row for each, words first, so a narrow window loses only the end of the typed line. */
    view: (now: number, columns: number, rows: number) => {
      const all = due(now);
      const shown = all.slice(0, Math.max(0, Math.min(most, rows)));
      const extra = all.length - shown.length;
      return shown.map((line, i) => {
        const tail = extra && i === shown.length - 1 ? " +" + extra + " more" : "";
        const room = columns - 1 - CliOutput.displayWidth(tail);
        if (CliOutput.displayWidth(line) <= room) return line + tail;
        return fit(graphemes(line), room - 1) + "…" + tail;
      });
    },
  };
}
