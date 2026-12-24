/** A `step_runner` row for every program an installation holds, for a lab whose subject is something else. */
import type { Row } from "./BranchSettings.ts";
import { programOf } from "./ProgramRights.ts";

export const stepRunnersOf = (installed: {
  readonly entries: ReadonlyMap<string, unknown>;
}): Row[] =>
  [...installed.entries.keys()].flatMap((registration) => {
    const program = programOf(registration);
    return program === undefined
      ? []
      : [{ subject: `program:${program}`, relation: "step_runner", object: `steps:${program}` }];
  });
