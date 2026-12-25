/**
 * The host: opens the notebook and Brief, each on its own folder, and gives the public port.
 * Brief hears the notebook this way: before `connect` and before each `changed`, the host asks the notebook's
 * public `notes` question and hands the answer to Brief.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Exit } from "effect";

import { Brief, BriefLive } from "../../../study/notes/c2/brief.ts";
import type { App, Open, Reply } from "../../../study/port.ts";
import { flat, open as openProgram, said } from "../../../test/kit.ts";
import { Notebook, NotebookLive } from "./notebook.ts";

const reply = (exit: Exit.Exit<unknown, unknown>): Reply => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const tag = /"_tag":"(Empty|NotConnected)"/.exec(flat(exit))?.[1];
  return { failed: { tag: tag ?? "Broken", data: tag === undefined ? flat(exit) : {} } };
};

export const open: Open = async (dir) => {
  const notebookDir = join(dir, "notebook");
  const briefDir = join(dir, "brief");
  mkdirSync(notebookDir, { recursive: true });
  const handedDir = join(dir, "handed");
  mkdirSync(briefDir, { recursive: true });
  mkdirSync(handedDir, { recursive: true });
  const start = async () => ({
    notebook: await openProgram(notebookDir, Notebook, NotebookLive),
    brief: await openProgram(briefDir, Brief, BriefLive),
  });
  let now = await start();
  const query = (p: (typeof now)["notebook"], tag: string, payload: unknown) =>
    p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<unknown>;
  /**
   * The notes handed to Brief with message `id`. The kernel treats the same id with other content as a defect,
   * so a resend must carry the very same notes: they are kept in a file before the first send.
   */
  const handed = async (id: string): Promise<unknown> => {
    const file = join(handedDir, `${encodeURIComponent(id)}.json`);
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
    const notes = await now.notebook.read("notes");
    writeFileSync(file, JSON.stringify(notes));
    return notes;
  };
  const app: App = {
    send: async (id, input, payload) => {
      if (input === "save") return reply(await now.notebook.exit("save", payload, id));
      if (input === "connect" || input === "changed") {
        const notes = await handed(id);
        return reply(await now.brief.exit(input, { ...(payload as object), notes }, id));
      }
      return { failed: { tag: "UnknownInput", data: { input } } };
    },
    read: async (name, argument) => {
      try {
        if (name === "notes") return { ok: await now.notebook.read("notes") };
        if (name === "search") return { ok: await query(now.notebook, "search", argument) };
        if (name === "about") return { ok: await query(now.brief, "about", argument) };
        if (name === "words") {
          const words = await query(now.notebook, "words", argument);
          return words === null ? { failed: { tag: "NoNote", data: {} } } : { ok: words };
        }
      } catch (error) {
        return { failed: { tag: "Refused", data: flat(error) } };
      }
      return { failed: { tag: "UnknownQuestion", data: { name } } };
    },
    // A `matched` comes after the `saved` of every note Brief had heard by then, and before the rest.
    events: async () => {
      const saved: Array<{ saved: { id: number } }> = [...said(notebookDir)];
      const out: Array<{ tag: string; data: unknown }> = [];
      let next = 0;
      for (const { matched } of said(briefDir)) {
        const { heard, ...data } = matched;
        while (next < saved.length && saved[next]!.saved.id <= heard)
          out.push({ tag: "saved", data: saved[next++]!.saved });
        out.push({ tag: "matched", data });
      }
      while (next < saved.length) out.push({ tag: "saved", data: saved[next++]!.saved });
      return out;
    },
    reopen: async () => {
      await now.notebook.kill();
      await now.brief.kill();
      now = await start();
    },
    close: async () => {
      await now.notebook.stop();
      await now.brief.stop();
    },
  };
  return app;
};
