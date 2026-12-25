/** The port's `open` for the reservations program: it turns the kit's exits into the port's replies. */
import { Cause, Exit } from "effect";

import type { App, Open, Reply } from "../../../study/port.ts";
import { open as start, said } from "../../../test/kit.ts";
import { reservations } from "./reservations.ts";

/** A declared failure as the port wants it: its tag, and its fields when it has any. */
const failed = (error: unknown): Reply => {
  const { _tag, ...fields } = { ...(error as Record<string, unknown>) };
  const tag = typeof _tag === "string" ? _tag : "Unknown";
  return { failed: Object.keys(fields).length === 0 ? { tag } : { tag, data: fields } };
};

export const open: Open = async (dir) => {
  let running = await start(dir, reservations, reservations.layer);
  const app: App = {
    send: async (id, input, payload) => {
      if (!(input in reservations.declaration.inputs)) return { failed: { tag: "UnknownInput" } };
      const exit: Exit.Exit<unknown, unknown> = await running.exit(input, payload, id);
      return Exit.isSuccess(exit) ? { ok: exit.value } : failed(Cause.squash(exit.cause));
    },
    read: async (name, argument) => {
      if (!(name in reservations.declaration.outputs))
        return { failed: { tag: "UnknownQuestion" } };
      try {
        return { ok: reservations.read(await running.read("model"), name, argument) };
      } catch {
        return { failed: { tag: "BadArgument" } };
      }
    },
    events: async () =>
      said(dir).map((one) => {
        const [tag, data] = Object.entries(one)[0]!;
        return { tag, data };
      }),
    reopen: async () => {
      await running.kill();
      running = await start(dir, reservations, reservations.layer);
    },
    close: () => running.kill(),
  };
  return app;
};
