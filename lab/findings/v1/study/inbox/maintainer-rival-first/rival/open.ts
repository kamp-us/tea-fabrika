/**
 * Opens the build inbox for the public port (`../../../port.ts`). This file is the only bridge between the port and the
 * machine in `inbox.ts`: it turns answers and failures into the port's `Reply`, and it knows how to reopen.
 */
import { Cause, Exit, Schema } from "effect";

import { open as start, said } from "../../../../test/kit.ts";
import type { App, Open, Reply } from "../../../port.ts";
import { inbox, questions } from "./inbox.ts";

/** The one process of this application in its folder. */
const ID = "p";

/** A declared failure is a tagged error: its `_tag` is the name, its other fields are the data. */
const failed = (error: unknown): Reply => {
  if (typeof error !== "object" || error === null || !("_tag" in error))
    return { failed: { tag: "Refused", data: { problem: String(error) } } };
  const { _tag, ...fields } = { ...error };
  // An Error carries fields of its own that are not data of the failure.
  const data = Object.fromEntries(
    Object.entries(fields).filter(([key]) => !["name", "message", "stack", "cause"].includes(key)),
  );
  return Object.keys(data).length === 0
    ? { failed: { tag: String(_tag) } }
    : { failed: { tag: String(_tag), data } };
};

export const open: Open = async (dir) => {
  let running = await start(dir, inbox, inbox.layer, ID);
  const app: App = {
    send: async (id, input, payload) => {
      if (!Object.hasOwn(inbox.declaration.inputs, input))
        return { failed: { tag: "UnknownInput", data: { input } } };
      const exit = await running.exit(input, payload, id);
      return Exit.isSuccess(exit) ? { ok: exit.value } : failed(Cause.squash(exit.cause));
    },
    read: async (name, argument) => {
      const needs = Object.hasOwn(questions, name) ? questions[name] : undefined;
      if (needs === undefined) return { failed: { tag: "UnknownQuestion", data: { name } } };
      if (!Schema.is(needs)(argument)) return { failed: { tag: "BadArgument", data: { name } } };
      return { ok: inbox.read(await running.read("model"), name, argument) };
    },
    // The announcements are read from the saved record, so they are the same after a reopen.
    events: async () =>
      said(dir, ID).flatMap((event: Record<string, unknown>) =>
        Object.entries(event).map(([tag, data]) => ({ tag, data })),
      ),
    reopen: async () => {
      await running.kill();
      running = await start(dir, inbox, inbox.layer, ID);
    },
    close: async () => {
      await running.kill();
    },
  };
  return app;
};
