/** The study's port over `serve.ts`. The call and the reply are those of `../door-rpc/door.ts`, unchanged. */
import { Scope } from "effect";

import type { Machine } from "../../rival/Machine.ts";
import type { App, Open } from "../../study/port.ts";
import { open as start, said } from "../../test/kit.ts";
import { call, reply } from "../door-rpc/door.ts";
import { contract, MessageId, type Questions, serve } from "./serve.ts";

export const door = (machine: Machine, questions: Questions): Open => {
  const group = contract(machine, questions);
  return async (dir) => {
    const opened = async () => {
      const copy = await start(dir, machine, machine.layer);
      return {
        copy,
        handler: await copy.run(Scope.provide(serve(machine, group, copy.p), copy.scope)),
      };
    };
    let now = await opened();
    const app: App = {
      send: async (id, input, payload) =>
        reply(await call(now.handler, input, payload, [[MessageId, id]])),
      read: async (name, argument) => reply(await call(now.handler, `read:${name}`, argument)),
      events: async () =>
        said(dir).flatMap((event) => Object.entries(event).map(([tag, data]) => ({ tag, data }))),
      reopen: async () => {
        await now.copy.kill();
        now = await opened();
      },
      close: () => now.copy.kill(),
    };
    return app;
  };
};
