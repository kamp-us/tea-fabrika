/**
 * The known-good control: room reservations in plain TypeScript, no library. The saved record is one JSON file in
 * the folder. `make` also builds the changed version (the waiting list) and the wrong ones (one planted fault each).
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { App, Open, Reply } from "../../port.ts";

export type Fault =
  | "none"
  | "replay-runs-again"
  | "reopen-loses-announcements"
  | "two-at-once-both-win"
  | "failed-claim-announces"
  | "second-cancel-promotes";

interface Saved {
  holds: Record<string, string>;
  lines: Record<string, string[]>;
  events: { tag: string; data: unknown }[];
  replies: Record<string, Reply>;
}

interface Slot {
  room: string;
  hour: number;
  who: string;
}

const key = (room: string, hour: number) => `${hour}|${room}`;
const pause = () => new Promise<void>((done) => setTimeout(done, 5));

export const make =
  (changed: boolean, fault: Fault = "none"): Open =>
  async (dir) => {
    const file = path.join(dir, "record.json");
    const load = (): Saved => {
      const saved: Saved = fs.existsSync(file)
        ? (JSON.parse(fs.readFileSync(file, "utf8")) as Saved)
        : { holds: {}, lines: {}, events: [], replies: {} };
      saved.lines ??= {};
      return saved;
    };
    let state = load();
    const save = () => fs.writeFileSync(file, JSON.stringify(state));
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <A>(work: () => Promise<A>): Promise<A> => {
      const next = last.then(work, work);
      last = next.catch(() => undefined);
      return next;
    };

    const handle = async (input: string, payload: unknown): Promise<Reply> => {
      const { room, hour, who } = payload as Slot;
      const k = key(room, hour);
      if (input === "claim") {
        if (!Number.isInteger(hour) || hour < 8 || hour > 17)
          return { failed: { tag: "Closed", data: { hour } } };
        const by = state.holds[k];
        if (fault === "two-at-once-both-win") await pause();
        if (by === who) return { ok: { room, hour, who } };
        if (by !== undefined) {
          if (fault === "failed-claim-announces")
            state.events.push({ tag: "claimed", data: { room, hour, who } });
          return { failed: { tag: "Taken", data: { by } } };
        }
        state.holds[k] = who;
        state.events.push({ tag: "claimed", data: { room, hour, who } });
        return { ok: { room, hour, who } };
      }
      if (input === "cancel") {
        const by = state.holds[k];
        if (by === undefined) return { failed: { tag: "NotHeld" } };
        if (by !== who) {
          const line = state.lines[k] ?? [];
          if (fault === "second-cancel-promotes" && !line.includes(who) && line.length > 0) {
            state.holds[k] = line.shift() as string;
            state.events.push({ tag: "promoted", data: { room, hour, who: state.holds[k] } });
          }
          return { failed: { tag: "NotYours", data: { by } } };
        }
        delete state.holds[k];
        state.events.push({ tag: "freed", data: { room, hour } });
        const line = state.lines[k] ?? [];
        const next = line.shift();
        if (next !== undefined) {
          state.holds[k] = next;
          state.events.push({ tag: "promoted", data: { room, hour, who: next } });
        }
        return { ok: { room, hour } };
      }
      if (input === "wait" && changed) {
        const by = state.holds[k];
        if (by === undefined) return { failed: { tag: "Free" } };
        if (by === who) return { failed: { tag: "Yours" } };
        const line = (state.lines[k] ??= []);
        if (!line.includes(who)) line.push(who);
        return { ok: { room, hour, position: line.indexOf(who) + 1 } };
      }
      return { failed: { tag: "UnknownInput", data: { input } } };
    };

    const sendNow = async (id: string, input: string, payload: unknown): Promise<Reply> => {
      const first = state.replies[id];
      if (first !== undefined && fault !== "replay-runs-again") return first;
      const reply = await handle(input, payload);
      state.replies[id] = reply;
      save();
      return reply;
    };

    const app: App = {
      send: (id, input, payload) =>
        fault === "two-at-once-both-win"
          ? sendNow(id, input, payload)
          : inTurn(() => sendNow(id, input, payload)),
      read: (name, argument) =>
        inTurn(async (): Promise<Reply> => {
          const { room, hour, who } = (argument ?? {}) as Slot;
          if (name === "holder") return { ok: state.holds[key(room, hour)] ?? null };
          if (name === "mine") {
            const slots = Object.entries(state.holds)
              .filter(([, by]) => by === who)
              .map(([k]) => ({
                room: k.slice(k.indexOf("|") + 1),
                hour: Number(k.slice(0, k.indexOf("|"))),
              }))
              .sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.hour - b.hour));
            return { ok: slots };
          }
          if (name === "free") {
            const hours: number[] = [];
            for (let h = 8; h <= 17; h++)
              if (state.holds[key(room, h)] === undefined) hours.push(h);
            return { ok: hours };
          }
          if (name === "waiting" && changed)
            return { ok: [...(state.lines[key(room, hour)] ?? [])] };
          return { failed: { tag: "UnknownQuestion", data: { name } } };
        }),
      events: () => inTurn(async () => state.events.map((e) => ({ ...e }))),
      reopen: () =>
        inTurn(async () => {
          state = load();
          if (fault === "reopen-loses-announcements") state.events = [];
        }),
      close: () => inTurn(async () => undefined),
    };
    return app;
  };

export const open: Open = make(false);
