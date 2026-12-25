/**
 * The engine behind the controls: the outline in plain TypeScript, saved as one JSON file in the folder.
 * `change` turns the withheld change on. `fault` plants one fault, for `wrong.ts`.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export type Fault =
  | "none"
  | "replayRunsAgain"
  | "reopenLosesEvents"
  | "raceTwoWinners"
  | "failedAddBurnsId"
  | "sameMoveAnnounces"
  | "reopenReusesIds"
  | "restoreAnnouncedTwice"
  | "restoreAlwaysTop"
  | "restoreKeepsListed";

interface Item {
  id: number;
  text: string;
  under: number | null;
  kids: number[];
}
interface Gone {
  top: number;
  under: number | null;
  at: number;
  items: Item[];
}
interface Announced {
  tag: string;
  data: unknown;
}
interface Saved {
  next: number;
  top: number[];
  items: Record<string, Item>;
  events: Announced[];
  replies: Record<string, Reply>;
  gone: Gone[];
}

const failed = (tag: string, data: unknown): Reply => ({ failed: { tag, data } });

export const make =
  (options: { readonly change: boolean; readonly fault?: Fault }): Open =>
  async (dir) => {
    const file = path.join(dir, "outline.json");
    const fault: Fault = options.fault ?? "none";

    const load = (): Saved => {
      if (!fs.existsSync(file))
        return { next: 1, top: [], items: {}, events: [], replies: {}, gone: [] };
      const got = JSON.parse(fs.readFileSync(file, "utf8")) as Saved;
      got.gone ??= [];
      if (fault === "reopenReusesIds") {
        got.next = Math.max(0, ...Object.keys(got.items).map(Number)) + 1;
      }
      return got;
    };
    let s = load();
    const save = (): void => {
      const out = fault === "reopenLosesEvents" ? { ...s, events: [] } : s;
      fs.writeFileSync(file, JSON.stringify(out));
    };

    const get = (id: unknown): Item | undefined =>
      typeof id === "number" ? s.items[String(id)] : undefined;
    const kidsOf = (under: number | null): number[] =>
      under === null ? s.top : (get(under)?.kids ?? []);
    const below = (id: number, seen: number[] = []): number[] => {
      if (seen.includes(id)) return seen;
      seen.push(id);
      for (const kid of get(id)?.kids ?? []) below(kid, seen);
      return seen;
    };
    const rising = (ids: number[]): number[] => [...ids].sort((a, b) => a - b);
    const place = (item: Item) => ({
      id: item.id,
      under: item.under,
      at: kidsOf(item.under).indexOf(item.id),
    });
    const say = (tag: string, data: unknown): void => {
      s.events.push({ tag, data });
    };
    const put = (item: Item, under: number | null, at: number): void => {
      const from = kidsOf(item.under);
      from.splice(from.indexOf(item.id), 1);
      item.under = under;
      kidsOf(under).splice(at, 0, item.id);
    };

    const run = (input: string, payload: unknown): Reply => {
      const p = (payload ?? {}) as Record<string, unknown>;
      if (input === "add") {
        const text = p.text;
        const under = (p.under ?? null) as number | null;
        if (typeof text !== "string" || text.trim() === "") {
          if (fault === "failedAddBurnsId") s.next += 1;
          return failed("Empty", {});
        }
        if (under !== null && !get(under)) return failed("NoItem", { id: under });
        const item: Item = { id: s.next, text, under, kids: [] };
        s.next += 1;
        s.items[String(item.id)] = item;
        kidsOf(under).push(item.id);
        say("added", place(item));
        return { ok: { ...place(item), text } };
      }
      if (input === "move") {
        const item = get(p.id);
        const under = (p.under ?? null) as number | null;
        const at = p.at;
        if (!item) return failed("NoItem", { id: p.id });
        if (under !== null && !get(under)) return failed("NoItem", { id: under });
        if (fault !== "raceTwoWinners" && under !== null && below(item.id).includes(under)) {
          return failed("Cycle", { id: item.id, under });
        }
        const most = kidsOf(under).filter((kid) => kid !== item.id).length;
        if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > most) {
          return failed("NoPlace", { at, most });
        }
        const now = place(item);
        if (now.under === under && now.at === at) {
          if (fault === "sameMoveAnnounces") say("moved", now);
          return { ok: now };
        }
        put(item, under, at);
        say("moved", place(item));
        return { ok: place(item) };
      }
      if (input === "indent") {
        const item = get(p.id);
        if (!item) return failed("NoItem", { id: p.id });
        const row = kidsOf(item.under);
        const at = row.indexOf(item.id);
        const above = row[at - 1];
        if (above === undefined) return failed("NoSiblingAbove", { id: item.id });
        put(item, above, kidsOf(above).length);
        say("moved", place(item));
        return { ok: place(item) };
      }
      if (input === "remove") {
        const item = get(p.id);
        if (!item) return failed("NoItem", { id: p.id });
        const ids = rising(below(item.id));
        const was = place(item);
        const items = ids.map((id) => get(id) as Item);
        const row = kidsOf(item.under);
        row.splice(row.indexOf(item.id), 1);
        for (const id of ids) delete s.items[String(id)];
        if (options.change) s.gone.push({ top: item.id, under: was.under, at: was.at, items });
        say("removed", { ids });
        return { ok: { removed: ids } };
      }
      if (input === "restore" && options.change) {
        const id = p.id;
        const index = s.gone.findIndex((gone) => gone.top === id);
        const gone = s.gone[index];
        if (!gone) {
          const larger = s.gone.find((each) => each.items.some((item) => item.id === id));
          if (larger) return failed("NotTop", { id, top: larger.top });
          return failed("NoItem", { id });
        }
        if (fault !== "restoreKeepsListed") s.gone.splice(index, 1);
        for (const item of gone.items) s.items[String(item.id)] = item;
        const top = get(gone.top) as Item;
        const home =
          fault !== "restoreAlwaysTop" && (gone.under === null || get(gone.under))
            ? gone.under
            : null;
        const row = kidsOf(home);
        top.under = home;
        row.splice(home === gone.under ? Math.min(gone.at, row.length) : row.length, 0, top.id);
        const ids = gone.items.map((item) => item.id);
        say("restored", { ids });
        if (fault === "restoreAnnouncedTwice") say("restored", { ids });
        return { ok: place(top) };
      }
      return failed("UnknownInput", { input });
    };

    const ask = (name: string, argument: unknown): Reply => {
      const a = (argument ?? {}) as Record<string, unknown>;
      if (name === "item") {
        const item = get(a.id);
        return { ok: item ? { ...place(item), text: item.text } : null };
      }
      if (name === "children") {
        const under = (a.under ?? null) as number | null;
        return { ok: kidsOf(under).map((id) => ({ id, text: get(id)?.text })) };
      }
      if (name === "path") {
        const item = get(a.id);
        if (!item) return { ok: null };
        const ids: number[] = [];
        for (let at: Item | undefined = item; at && !ids.includes(at.id); at = get(at.under))
          ids.unshift(at.id);
        return { ok: ids };
      }
      if (name === "outline") {
        const out: Array<{ id: number; text: string; depth: number }> = [];
        const walk = (ids: number[], depth: number): void => {
          for (const id of ids) {
            const item = get(id) as Item;
            out.push({ id, text: item.text, depth });
            walk(item.kids, depth + 1);
          }
        };
        walk(s.top, 0);
        return { ok: out };
      }
      if (name === "removed" && options.change) {
        return {
          ok: s.gone.map((gone) => ({
            id: gone.top,
            text: gone.items.find((i) => i.id === gone.top)?.text,
          })),
        };
      }
      return failed("UnknownQuestion", { name });
    };

    const app: App = {
      send: async (id, input, payload) => {
        const first = s.replies[id];
        if (first && fault !== "replayRunsAgain") return first;
        const reply = run(input, payload);
        s.replies[id] = reply;
        save();
        return reply;
      },
      read: async (name, argument) => ask(name, argument),
      events: async () => s.events.map((event) => ({ tag: event.tag, data: event.data })),
      reopen: async () => {
        s = load();
      },
      close: async () => {},
    };
    return app;
  };
