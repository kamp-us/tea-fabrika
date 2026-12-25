/**
 * The client author's own small outline, in plain TypeScript with no library. It exists only so that the script
 * can be run. Its saved record is one JSON file in the folder. `fault` plants one known mistake, for the tests.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export type Fault =
  | "reuses ids"
  | "forgets replies on reopen"
  | "announces a move to the same place";

type Item = { text: string; under: number | null };
type Saved = {
  next: number;
  items: Record<string, Item>;
  /** The children of each parent, in order. The key is the parent's id, or `top`. */
  kids: Record<string, Array<number>>;
  events: Array<{ tag: string; data: unknown }>;
  replies: Record<string, Reply>;
};

const key = (under: number | null): string => (under === null ? "top" : String(under));
const fail = (tag: string, data?: unknown): Reply =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };
const field = (payload: unknown, name: string): unknown =>
  typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)[name]
    : undefined;

export const mineWith =
  (fault?: Fault): Open =>
  async (dir) => {
    const file = path.join(dir, "outline.json");
    const empty = (): Saved => ({ next: 1, items: {}, kids: { top: [] }, events: [], replies: {} });
    const load = (): Saved =>
      fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved) : empty();
    let s = load();
    const save = (): void => fs.writeFileSync(file, JSON.stringify(s));

    const has = (id: unknown): id is number =>
      typeof id === "number" && s.items[String(id)] !== undefined;
    const kidsOf = (under: number | null): Array<number> => (s.kids[key(under)] ??= []);
    const place = (id: number) => {
      const under = s.items[String(id)]!.under;
      return { id, under, at: kidsOf(under).indexOf(id) };
    };
    const below = (id: number): Array<number> => kidsOf(id).flatMap((kid) => [kid, ...below(kid)]);
    const put = (id: number, under: number | null, at: number): void => {
      const from = kidsOf(s.items[String(id)]!.under);
      from.splice(from.indexOf(id), 1);
      kidsOf(under).splice(at, 0, id);
      s.items[String(id)]!.under = under;
    };

    const act = (input: string, payload: unknown): Reply => {
      const id = field(payload, "id");
      const under = field(payload, "under") as number | null;
      switch (input) {
        case "add": {
          const text = field(payload, "text");
          if (typeof text !== "string" || text.trim() === "") return fail("Empty");
          if (under !== null && !has(under)) return fail("NoItem", { id: under });
          const fresh =
            fault === "reuses ids" ? Math.max(0, ...Object.keys(s.items).map(Number)) + 1 : s.next;
          s.next = fresh + 1;
          s.items[String(fresh)] = { text, under };
          s.kids[String(fresh)] = [];
          kidsOf(under).push(fresh);
          const at = kidsOf(under).length - 1;
          s.events.push({ tag: "added", data: { id: fresh, under, at } });
          return { ok: { id: fresh, text, under, at } };
        }
        case "move": {
          const at = field(payload, "at");
          if (!has(id)) return fail("NoItem", { id });
          if (under !== null && !has(under)) return fail("NoItem", { id: under });
          if (under !== null && (under === id || below(id).includes(under)))
            return fail("Cycle", { id, under });
          const most = kidsOf(under).filter((kid) => kid !== id).length;
          if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > most)
            return fail("NoPlace", { at, most });
          const was = place(id);
          const stays = was.under === under && was.at === at;
          if (!stays) put(id, under, at);
          if (!stays || fault === "announces a move to the same place") {
            s.events.push({ tag: "moved", data: { id, under, at } });
          }
          return { ok: { id, under, at } };
        }
        case "indent": {
          if (!has(id)) return fail("NoItem", { id });
          const was = place(id);
          if (was.at === 0) return fail("NoSiblingAbove", { id });
          const above = kidsOf(was.under)[was.at - 1]!;
          put(id, above, kidsOf(above).length);
          s.events.push({ tag: "moved", data: place(id) });
          return { ok: place(id) };
        }
        case "remove": {
          if (!has(id)) return fail("NoItem", { id });
          const removed = [id, ...below(id)].sort((a, b) => a - b);
          const from = kidsOf(s.items[String(id)]!.under);
          from.splice(from.indexOf(id), 1);
          for (const gone of removed) {
            delete s.items[String(gone)];
            delete s.kids[String(gone)];
          }
          s.events.push({ tag: "removed", data: { ids: removed } });
          return { ok: { removed } };
        }
        default:
          return fail("NoInput", { input });
      }
    };

    const outline = (
      under: number | null,
      depth: number,
    ): Array<{ id: number; text: string; depth: number }> =>
      kidsOf(under).flatMap((id) => [
        { id, text: s.items[String(id)]!.text, depth },
        ...outline(id, depth + 1),
      ]);
    const pathTo = (id: number): Array<number> => {
      const under = s.items[String(id)]!.under;
      return under === null ? [id] : [...pathTo(under), id];
    };

    const app: App = {
      send: async (messageId, input, payload) => {
        const first = s.replies[messageId];
        if (first !== undefined) return first;
        const reply = act(input, payload);
        s.replies[messageId] = reply;
        save();
        return reply;
      },
      read: async (name, argument) => {
        const id = field(argument, "id");
        switch (name) {
          case "item":
            return { ok: has(id) ? { ...place(id), text: s.items[String(id)]!.text } : null };
          case "children": {
            const under = field(argument, "under") as number | null;
            if (under !== null && !has(under)) return { ok: [] };
            return {
              ok: kidsOf(under).map((kid) => ({ id: kid, text: s.items[String(kid)]!.text })),
            };
          }
          case "path":
            return { ok: has(id) ? pathTo(id) : null };
          case "outline":
            return { ok: outline(null, 0) };
          default:
            return fail("NoQuestion", { name });
        }
      },
      events: async () => structuredClone(s.events),
      reopen: async () => {
        s = load();
        if (fault === "forgets replies on reopen") s.replies = {};
      },
      close: async () => {},
    };
    return app;
  };

export const mine: Open = mineWith();
