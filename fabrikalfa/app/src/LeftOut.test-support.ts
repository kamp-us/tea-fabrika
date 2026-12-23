// The scripts of the Fabrika pack that this kalfa leaves out, as `kalfa project serve` names them.
import { expect } from "@effect/vitest";

import type { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";

/** The first lines of `serve`, whole and in this order, each time. */
export const leftOut = ["build", "land"].map((script) => ({
  state: "unloaded",
  program: "/packs/fabrika/" + script,
  reason:
    'It names a role with "use @config". This kalfa cannot start such a script. It needs a later kalfa.',
}));

/** Opens the project and reads those lines. The caller reads the next one, so one more left out fails there. */
export const serve = async (
  { service }: Pick<ReturnType<typeof installed>, "service">,
  home: string,
  line: string,
) => {
  const project = await service(home, line, "unloaded");
  while (project.said.length < leftOut.length) await project.ask("");
  expect(project.said).toEqual(leftOut);
  return project;
};
