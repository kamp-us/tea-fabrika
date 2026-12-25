/**
 * The host: opens the notebook and Brief, each on its own folder, and gives the public port.
 * Brief hears the notebook this way: before `connect` and before each `changed`, the host asks the notebook's
 * public `notes` question and hands the answer to Brief.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Exit } from "effect";

import type { App, Open, Reply } from "../../../study/port.ts";
import { flat, open as openProgram, said } from "../../../test/kit.ts";
import { Brief, BriefLive } from "./brief.ts";
import { Notebook, NotebookLive } from "./notebook.ts";

const reply = (exit: Exit.Exit<unknown, unknown>): Reply => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const tag = /"_tag":"(Empty|NotConnected|NoNote)"/.exec(flat(exit))?.[1];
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
  const handed = async (id: string): Promise<object> => {
    const file = join(handedDir, `${encodeURIComponent(id)}.json`);
    if (existsSync(file)) {
      // A file from before `edit` holds the list alone. Its message was sent with no `seen`, and stays so.
      const kept = JSON.parse(readFileSync(file, "utf8"));
      return Array.isArray(kept) ? { notes: kept } : kept;
    }
    const fresh = { notes: await now.notebook.read("notes"), seen: said(notebookDir).length };
    writeFileSync(file, JSON.stringify(fresh));
    return fresh;
  };
  const app: App = {
    send: async (id, input, payload) => {
      if (input === "save" || input === "edit")
        return reply(await now.notebook.exit(input, payload, id));
      if (input === "connect" || input === "changed") {
        const { seen, ...heard } = (await handed(id)) as { seen?: number };
        const more = input === "changed" && seen !== undefined ? { seen } : {};
        return reply(
          await now.brief.exit(input, { ...(payload as object), ...heard, ...more }, id),
        );
      }
      return { failed: { tag: "UnknownInput", data: { input } } };
    },
    read: async (name, argument) => {
      try {
        if (name === "notes") return { ok: await now.notebook.read("notes") };
        if (name === "search") return { ok: await query(now.notebook, "search", argument) };
        if (name === "about") return { ok: await query(now.brief, "about", argument) };
      } catch (error) {
        return { failed: { tag: "Refused", data: flat(error) } };
      }
      return { failed: { tag: "UnknownQuestion", data: { name } } };
    },
    // A `matched` comes after every announcement of the notebook that Brief had heard by then, and before the rest.
    events: async () => {
      const told = said(notebookDir).map((one: Record<string, unknown>) => {
        const [tag, data] = Object.entries(one)[0]!;
        return { tag, data };
      });
      const out: Array<{ tag: string; data: unknown }> = [];
      let next = 0;
      for (const { matched } of said(briefDir)) {
        const { heard, ...data } = matched;
        while (next < told.length && next < heard) out.push(told[next++]!);
        out.push({ tag: "matched", data });
      }
      return [...out, ...told.slice(next)];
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
