import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

/** One planted fault, for the tests. */
export type Fault = "forgets-failed" | "announces-again" | "loses-events";

interface Saved {
  holds: Record<string, string>;
  events: Array<{ tag: string; data: unknown }>;
  replies: Record<string, Reply>;
}
type Slot = { room: string; hour: number; who: string };

const key = (room: string, hour: number) => `${room}\n${hour}`;
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

export const make =
  (fault?: Fault): Open =>
  async (dir) => {
    const file = path.join(dir, "record.json");
    const load = (): Saved => {
      const s: Saved = fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved)
        : { holds: {}, events: [], replies: {} };
      if (fault === "loses-events") s.events = [];
      return s;
    };
    let s = load();
    const save = () => fs.writeFileSync(file, JSON.stringify(s));

    const apply = (input: string, p: Slot): Reply => {
      const k = key(p.room, p.hour);
      const by = s.holds[k];
      if (input === "claim") {
        if (!HOURS.includes(p.hour)) return { failed: { tag: "Closed", data: { hour: p.hour } } };
        if (by !== undefined && by !== p.who) return { failed: { tag: "Taken", data: { by } } };
        if (by === undefined || fault === "announces-again") {
          s.holds[k] = p.who;
          s.events.push({ tag: "claimed", data: { room: p.room, hour: p.hour, who: p.who } });
        }
        return { ok: { room: p.room, hour: p.hour, who: p.who } };
      }
      if (input === "cancel") {
        if (by === undefined) return { failed: { tag: "NotHeld" } };
        if (by !== p.who) return { failed: { tag: "NotYours", data: { by } } };
        delete s.holds[k];
        s.events.push({ tag: "freed", data: { room: p.room, hour: p.hour } });
        return { ok: { room: p.room, hour: p.hour } };
      }
      return { failed: { tag: "UnknownInput" } };
    };

    const app: App = {
      send: async (id, input, payload) => {
        const before = s.replies[id];
        if (before !== undefined) return before;
        const reply = apply(input, payload as Slot);
        if (!(fault === "forgets-failed" && "failed" in reply)) s.replies[id] = reply;
        save();
        return reply;
      },
      read: async (name, argument) => {
        const a = argument as { room: string; hour: number; who: string };
        if (name === "holder") return { ok: s.holds[key(a.room, a.hour)] ?? null };
        if (name === "free")
          return { ok: HOURS.filter((h) => s.holds[key(a.room, h)] === undefined) };
        if (name === "mine") {
          const slots = Object.entries(s.holds)
            .filter(([, who]) => who === a.who)
            .map(([k]) => ({ room: k.split("\n")[0]!, hour: Number(k.split("\n")[1]) }))
            .sort((x, y) => (x.room < y.room ? -1 : x.room > y.room ? 1 : x.hour - y.hour));
          return { ok: slots };
        }
        return { failed: { tag: "UnknownQuestion" } };
      },
      events: async () => s.events.slice(),
      reopen: async () => {
        s = load();
      },
      close: async () => {},
    };
    return app;
  };

export const mine: Open = make();
