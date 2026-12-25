/** Short ways to open a program of candidate 2, to read with a payload, and to say how an open or a send ended. */
import { flat, open } from "../test/kit.ts";

export { flat };
export { folder, rows, said } from "../test/kit.ts";

export const start = async (
  dir: string,
  program: Parameters<typeof open>[1],
  layer: Parameters<typeof open>[2],
) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    /** A read with a payload. It is no message. */
    query: (tag: string, payload: unknown = {}) =>
      (p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>).then(
        (value) => value,
        (error) => `FAILED ${short(error)}`,
      ),
  };
};
export type Started = Awaited<ReturnType<typeof start>>;
/** The first words of a failure, with no path and no stack in them. */
export const short = (error: unknown) =>
  (flat(error) === "{}" ? String(error) : flat(error))
    .replace(/\/[\w./-]+\//g, "")
    .replace(/\\n\s+at .*/g, "")
    .replace(/,"ast":.*/, " ...")
    .slice(0, 260);
/** Opens, or says why the kernel refused. */
export const tryStart = (...args: Parameters<typeof start>): Promise<Started | string> =>
  start(...args).catch((error) => `REFUSED ${short(error)}`);
export const opened = (p: Started | string): Started => {
  if (typeof p === "string") throw new Error(p);
  return p;
};
