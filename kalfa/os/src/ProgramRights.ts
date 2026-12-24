/** What the `step_runner` rows let a program do with nobody behind it. Everything that asks about them asks here. */
import { Permission } from "@kalfa/permissions";
import { Result } from "effect";

import { model, permissions } from "./Access.ts";
import { type Row, stepsOf } from "./BranchSettings.ts";
import type { Choice } from "./ScriptRunner.ts";

class MayRunSteps extends Permission<MayRunSteps>()("@kalfa/os/MayRunSteps", {
  model,
  on: "steps",
  permission: "run",
}) {}

const installed = "/packs/";
/** A program as the rows name it: its place below `/packs`. A program anywhere else can have no row. */
export const programOf = (registration: string) =>
  registration.startsWith(installed) ? registration.slice(installed.length) : undefined;

export interface ProgramRights {
  /** Whether a script may start its own steps and pass their events along its own lines. */
  readonly runsSteps: (registration: string) => boolean;
  /** Every row that a script, and each script it calls, needs and does not have, as text for a report. */
  readonly missing: (script: Pick<typeof Choice.Type, "registration" | "owned">) => string[];
}

const row = (program: string, does: string, relation: Row["relation"], object: string) =>
  `The project does not let ${program} ${does}. Add a row [[access.relationships]] to kalfa.toml with subject 'program:${program}', relation '${relation}', object '${object}'. Then run kalfa project configure again.`;

export function programRights(rows: readonly Row[]): ProgramRights {
  const contextual = rows.filter((r) => r.relation === "step_runner");
  const runsSteps = (registration: string) => {
    const program = programOf(registration);
    return (
      program !== undefined &&
      // The reviewed file alone supplies the facts. No editable tree relation gives a program a right.
      Result.isSuccess(
        MayRunSteps.checkIn(permissions.empty, `program:${program}`, stepsOf(program), {
          contextual,
        }),
      )
    );
  };
  return {
    runsSteps,
    missing: ({ registration, owned }) => {
      const called = owned.filter(({ source }) => source !== undefined);
      return [...new Set([registration, ...called.map((step) => step.registration)])]
        .filter((script) => !runsSteps(script))
        .map((script) => {
          const program = programOf(script) ?? script;
          return row(program, "start its own steps", "step_runner", stepsOf(program));
        });
    },
  };
}
