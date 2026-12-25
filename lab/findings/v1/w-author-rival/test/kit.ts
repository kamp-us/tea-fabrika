/** The `start` helper of `../../test/rival.test.ts`, copied, since it is not exported there. */
import type { Machine } from "../../rival/Machine.ts";
import { flat, folder, open, said, until } from "../../test/kit.ts";

export { flat, folder, said, until };
export const start = async (dir: string, machine: Machine, id = "p") => {
  const p = await open(dir, machine, machine.layer, id);
  return {
    ...p,
    out: async (output: string, argument?: unknown) =>
      machine.read(await p.read("model"), output, argument) as any,
    model: () => p.read("model") as Promise<any>,
  };
};
/** The tag of the failure a message ended with. */
export const ended = (how: string) =>
  /"_tag":"(?!Failure|Fail|Success)([A-Za-z]+)"/.exec(how)?.[1] ?? how;
