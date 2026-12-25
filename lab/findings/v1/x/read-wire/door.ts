/**
 * COPY of `../door-rpc/door.ts` with no change but this line: its `serve.ts` is the one of this folder.
 *
 * The study's port over `serve.ts`. The wire is a web `Request` and `Response` in memory, and each carries JSON text.
 * A caller here has a name known only at run time, so it speaks upstream's wire format and not the typed client.
 */
import { type Layer, Scope } from "effect";
import type { RpcMessage } from "effect/rpc";

import type { Program as Joined } from "../../../../candidates/joined/kalfa/index.ts";
import type { App, Open, Reply } from "../../study/port.ts";
import { open as start, said } from "../../test/kit.ts";
import { contract, MessageId, serve } from "./serve.ts";

type Handler = (request: Request) => Promise<Response>;

/** One call over the wire: JSON text out, JSON text back. */
export const call = async (
  handler: Handler,
  tag: string,
  payload: unknown,
  headers: ReadonlyArray<readonly [string, string]> = [],
): Promise<RpcMessage.FromServerEncoded> => {
  const body = JSON.stringify({ _tag: "Request", id: 0, tag, payload: payload ?? null, headers });
  const response = await handler(new Request("http://door/", { method: "POST", body }));
  if (!response.ok) return { _tag: "Defect", defect: `the door is closed: ${response.status}` };
  return JSON.parse(await response.text())[0];
};

/** Upstream's answer in the port's words. A declared failure is in its declared form already. */
export const reply = (answer: RpcMessage.FromServerEncoded): Reply => {
  if (answer._tag !== "Exit") return { failed: { tag: "Refused", data: answer } };
  if (answer.exit._tag === "Success") return { ok: answer.exit.value };
  for (const reason of answer.exit.cause)
    if (reason._tag === "Fail") {
      const { _tag: tag, ...data } = reason.error as { readonly _tag: string };
      return { failed: Object.keys(data).length === 0 ? { tag } : { tag, data } };
    }
  return { failed: { tag: "Refused", data: answer.exit.cause } };
};

/** Any program of candidate 2: its contract, and the kernel's program under it. */
interface Program {
  readonly program: Joined.Any;
  readonly declaration: Parameters<typeof contract<any, any>>[0];
}

export const door =
  (program: Program, live: Layer.Layer<any>): Open =>
  async (dir) => {
    const group = contract(program.declaration);
    const opened = async () => {
      const copy = await start(dir, program, live);
      return { copy, handler: await copy.run(Scope.provide(serve(group, copy.p), copy.scope)) };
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
