/**
 * The host: opens the notebook and Brief, each on its own folder, and gives the public port.
 * Brief hears the notebook through `Listen`. The host starts the feed and waits for it before an input to Brief.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Exit, Scope } from "effect";

import type { App, Open, Reply } from "../../../study/port.ts";
import { flat, open as openProgram, said } from "../../../test/kit.ts";
import * as Listen from "../Listen.ts";
import { Brief, BriefLive, ears } from "./brief.ts";
import { Notebook, NotebookLive } from "./notebook.ts";

const reply = (exit: Exit.Exit<unknown, unknown>): Reply => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const tag = /"_tag":"(Empty|NoNote|NotConnected)"/.exec(flat(exit))?.[1];
  return { failed: { tag: tag ?? "Broken", data: tag === undefined ? flat(exit) : {} } };
};

export const open: Open = async (dir) => {
  const notebookDir = join(dir, "notebook");
  const briefDir = join(dir, "brief");
  mkdirSync(notebookDir, { recursive: true });
  mkdirSync(briefDir, { recursive: true });
  const start = async () => {
    const notebook = await openProgram(notebookDir, Notebook, NotebookLive);
    const brief = await openProgram(briefDir, Brief, BriefLive);
    // Runs once in the life of a record: the ids are fixed, and so is the first `null`.
    for (let after: number | null = 0; after !== null;)
      after = await notebook.ask("retell", { after }, `retell:${after}`);
    const feed = await brief.run(
      Effect.provideService(Listen.open(ears, notebook.p, brief.p), Scope.Scope, brief.scope),
    );
    return { notebook, brief, caughtUp: () => brief.run(feed.caughtUp) };
  };
  let now = await start();
  const query = (p: (typeof now)["notebook"], tag: string, payload: unknown) =>
    p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<unknown>;
  const app: App = {
    send: async (id, input, payload) => {
      if (input === "save" || input === "edit")
        return reply(await now.notebook.exit(input, payload, id));
      if (input === "connect" || input === "changed") {
        await now.caughtUp();
        return reply(await now.brief.exit(input, payload, id));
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
    events: () => {
      const matches = said(briefDir).map(({ matched: { heard, ...data } }) => ({
        after: heard,
        tag: "matched",
        data,
      }));
      return now.brief.run(Listen.inOrder(ears, now.notebook.p, matches));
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
