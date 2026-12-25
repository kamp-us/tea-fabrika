/** The host's side. It opens the process, owns the transport, and so it alone says who calls. */
import { flat, open } from "../test/kit.ts";

export const host = async (dir: string, program: any, layer: any) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    query: (tag: string, payload: unknown) =>
      p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>,
    /** A door for one caller. The caller's code gives a body and an id. It has no way to give a sender. */
    door: (from: string | null) => ({
      ask: (tag: string, body: unknown = {}, id?: string) => p.ask(tag, { from, body }, id),
      how: (tag: string, body: unknown = {}, id?: string) => p.how(tag, { from, body }, id),
    }),
  };
};
export { flat };
