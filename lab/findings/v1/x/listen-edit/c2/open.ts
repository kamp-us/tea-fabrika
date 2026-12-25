/**
 * The host: opens the notebook and Brief, each on its own folder, and gives the public port.
 * Brief hears the notebook through `Listen`. The host starts the feed and waits for it before an input to Brief.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Exit, Scope, Stream } from "effect";

import type { App, Open, Reply } from "../../../study/port.ts";
import { flat, open as openProgram, type Opened } from "../../../test/kit.ts";
import * as Listen from "../../listen/Listen.ts";
import { Brief, BriefLive, ears } from "./brief.ts";
import { Notebook, NotebookLive } from "./notebook.ts";

const reply = (exit: Exit.Exit<unknown, unknown>): Reply => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const tag = /"_tag":"(Empty|NoNote|NotConnected)"/.exec(flat(exit))?.[1];
  return { failed: { tag: tag ?? "Broken", data: tag === undefined ? flat(exit) : {} } };
};

/** Every event a program has said, each with its place in the record. */
const placed = async ({ p, run }: Opened) => {
  const newest = await run(p.store.place);
  const steps = p.store.said(0).pipe(Stream.takeUntil(({ at }) => at >= newest));
  return (await run(Stream.runCollect(steps))).flatMap(({ at, events }) =>
    events.map(({ tag, event }, index) => ({ at, index, tag, said: { tag, data: event } })),
  );
};

export const open: Open = async (dir) => {
  const notebookDir = join(dir, "notebook");
  const briefDir = join(dir, "brief");
  mkdirSync(notebookDir, { recursive: true });
  mkdirSync(briefDir, { recursive: true });
  const start = async () => {
    const notebook = await openProgram(notebookDir, Notebook, NotebookLive);
    const brief = await openProgram(briefDir, Brief, BriefLive);
    await notebook.ask("retell", {}, "retell"); // Runs once in the life of a record.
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
    // A `matched` comes after every announcement of the notebook that Brief had heard by then, and before the rest.
    events: async () => {
      const told = (await placed(now.notebook)).filter(({ tag }) => tag !== ears.event);
      const out: Array<{ tag: string; data: unknown }> = [];
      let next = 0;
      // Before `Listen` every announcement was a `saved`, so the count of notes was the count heard.
      for (const { said } of await placed(now.brief)) {
        const { heard, ...data } = said.data as any;
        while (
          next < told.length &&
          (typeof heard === "number" ? next < heard : !Listen.past(told[next]!, heard))
        )
          out.push(told[next++]!.said);
        out.push({ tag: said.tag, data });
      }
      return [...out, ...told.slice(next).map(({ said }) => said)];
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
