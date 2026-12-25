/**
 * The public door of the outline: it turns the port (`../../../port.ts`) into calls on the rival program.
 * Nothing about the outline's rules is here. Those are in `program.ts`.
 */
import { Cause, Exit } from "effect";

import { open as start, rows } from "../../../../test/kit.ts";
import type { App, Open, Reply } from "../../../port.ts";
import { outline } from "./program.ts";

/** The name of the one process in the folder. Its steps are saved under it. */
const PROCESS = "p";
/** The failures `../../SPEC.md` names. Add a new one here when you add it to `program.ts`. */
const DECLARED = new Set(["Empty", "NoItem", "Cycle", "NoPlace", "NoSiblingAbove", "NotTop"]);

/**
 * A declared failure is a tagged error: `_tag` is its name, the other fields are its data.
 * Anything else (an input that is not declared, a payload that does not fit) is `Refused`, with a short reason.
 */
const failed = (error: unknown): Reply => {
  if (!(error instanceof Object && "_tag" in error && DECLARED.has(String(error._tag))))
    return { failed: { tag: "Refused", data: { problem: String(error).slice(0, 160) } } };
  const { _tag, ...data } = error;
  return { failed: { tag: String(_tag), ...(Object.keys(data).length > 0 ? { data } : {}) } };
};

export const open: Open = async (dir) => {
  let running = await start(dir, outline, outline.layer, PROCESS);
  const app: App = {
    send: async (id, input, payload) => {
      const exit = await running.exit(input, payload, id);
      return Exit.isSuccess(exit) ? { ok: exit.value } : failed(Cause.squash(exit.cause));
    },
    read: async (name, argument) => {
      if (!(name in outline.declaration.outputs)) return failed(`no question "${name}"`);
      return { ok: outline.read(await running.read("model"), name, argument ?? {}) };
    },
    events: async () =>
      rows(dir, `steps/${PROCESS}`).flatMap(({ body }) =>
        ((body.events ?? []) as ReadonlyArray<{ tag: string; event: unknown }>).map(
          ({ event, tag }) => ({ tag, data: event }),
        ),
      ),
    reopen: async () => {
      await running.kill();
      running = await start(dir, outline, outline.layer, PROCESS);
    },
    close: () => running.kill(),
  };
  return app;
};
