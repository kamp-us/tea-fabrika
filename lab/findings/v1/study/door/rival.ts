/**
 * One door for every program on the rival: the study's port, with no name of any application in it.
 * It is given the machine. The four jobs: send by name, ask by name, name a failure, read what was said.
 */
import { Cause, Exit } from "effect";

import { open as start, said } from "../../test/kit.ts";
import type { App, Open, Reply } from "../port.ts";
import { failed } from "./c2.ts";

const refused = (): Reply => ({ failed: { tag: "Refused" } });

export const door =
  (machine: any): Open =>
  async (dir) => {
    let running = await start(dir, machine, machine.layer);
    const app: App = {
      send: async (id, input, payload) => {
        if (!Object.hasOwn(machine.declaration.inputs, input)) return refused();
        const exit: Exit.Exit<unknown, unknown> = await running.exit(input, payload, id);
        return Exit.isSuccess(exit) ? { ok: exit.value } : failed(Cause.squash(exit.cause));
      },
      read: async (name, argument = {}) => {
        if (!Object.hasOwn(machine.declaration.outputs, name)) return refused();
        try {
          return { ok: machine.read(await running.read("model"), name, argument) };
        } catch {
          return refused();
        }
      },
      events: async () =>
        said(dir).flatMap((event) => Object.entries(event).map(([tag, data]) => ({ tag, data }))),
      reopen: async () => {
        await running.kill();
        running = await start(dir, machine, machine.layer);
      },
      close: () => running.kill(),
    };
    return app;
  };
