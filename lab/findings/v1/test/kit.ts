/** Opens a program made with the stand-in, and gives short ways to send, read and look at the record. */
import type { Layer } from "effect";

import type { Program as Joined } from "../../../candidates/joined/kalfa/index.ts";
import { folder, one, rows, said, until } from "../../../candidates/joined/test/support.ts";

export { folder, rows, said, until };
export type Opened = Awaited<ReturnType<typeof open>>;
export const flat = (value: unknown) =>
  JSON.stringify(value)?.replace(/\s+/g, " ") ?? String(value);

export const open = async (
  dir: string,
  program: { readonly program: Joined.Any },
  layer: Layer.Layer<any, never, never>,
  id = "p",
) => {
  const copy = await one(dir, program.program, layer as never, { id });
  return {
    ...copy,
    /** Sends an input and gives its answer. A failure is thrown. */
    ask: (tag: string, data: unknown = {}, message?: string) =>
      copy.tell(tag, data, message) as Promise<any>,
    /** Sends an input and gives how it ended, as text. */
    how: async (tag: string, data: unknown = {}, message?: string) =>
      flat(await copy.exit(tag, data, message)),
    /** Reads an output. */
    read: (output: string) => copy.run(copy.p.view(output as never) as never) as Promise<any>,
    /** Reads an output, or says why it cannot be read. */
    tryRead: (output: string) =>
      (copy.run(copy.p.view(output as never) as never) as Promise<any>).then(
        (value) => value,
        (error) => `FAILED ${flat(error).slice(0, 200)}`,
      ),
  };
};
